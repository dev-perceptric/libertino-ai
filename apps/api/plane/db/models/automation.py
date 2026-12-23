# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

# Django imports
from django.conf import settings
from django.db import models
from django.db.models import Q

# Module imports
from .base import BaseModel


class AutomationState(models.TextChoices):
    ON = "on"
    OFF = "off"
    # Stopped by itself. ``pause_reason`` says why
    PAUSED = "paused"


class RunState(models.TextChoices):
    WAITING = "waiting"
    DONE = "done"
    SKIPPED = "skipped"
    FAILED = "failed"


class Automation(BaseModel):
    """A rule: when this happens, if this is true, do this. It acts as its owner and never does more than they can."""

    RECORD_TYPE = "automation"
    RECORD_MODULE = "automations"

    workspace = models.ForeignKey("db.Workspace", on_delete=models.CASCADE, related_name="automations")
    name = models.CharField(max_length=120)
    state = models.CharField(max_length=10, choices=AutomationState.choices, default=AutomationState.OFF)
    pause_reason = models.CharField(max_length=30, blank=True)
    pause_detail = models.JSONField(default=dict)
    # Whoever wrote what the rule does now
    owner = models.ForeignKey(
        settings.AUTH_USER_MODEL, on_delete=models.SET_NULL, related_name="automations", null=True
    )
    # Its own field, so an empty list of projects never means "everywhere"
    is_everywhere = models.BooleanField(default=False)
    project_ids = models.JSONField(default=list)
    # The same as ``trigger["key"]``, to find rules by
    trigger_key = models.CharField(max_length=60, blank=True)
    # See ``plane.utils.automations.content`` for what these hold
    trigger = models.JSONField(default=dict)
    conditions = models.JSONField(default=dict)
    actions = models.JSONField(default=list)
    # The ready-made rule it was made from
    recipe = models.CharField(max_length=40, blank=True)
    version = models.PositiveIntegerField(default=1)
    # Failed runs in a row
    failures = models.PositiveSmallIntegerField(default=0)
    # The last day a rule on the clock was started
    clock_done_on = models.DateField(null=True, blank=True)
    # The projects it looked at last time, as ids. What's in a new one is left alone. Empty: it was stopped for all,
    # so it starts from now
    seen_projects = models.JSONField(null=True, blank=True)

    class Meta:
        indexes = [models.Index(fields=["workspace", "state", "trigger_key"], name="automation_trigger_idx")]
        verbose_name = "Automation"
        verbose_name_plural = "Automations"
        db_table = "automations"
        ordering = ("created_at",)

    def __str__(self):
        return self.name

    @classmethod
    def readable_by(cls, user, slug):
        from plane.utils.automations.access import visible_automations

        return visible_automations(user, slug)

    def webhook_data(self):
        return {"name": self.name, "state": self.state}


class AutomationVersion(BaseModel):
    """One change to a rule, and what the rule said from then on. Written once."""

    automation = models.ForeignKey(Automation, on_delete=models.CASCADE, related_name="versions")
    number = models.PositiveIntegerField()
    content = models.JSONField(default=dict)
    # Any of: name, where, when, if, then, owner, on, off
    changed = models.JSONField(default=list)
    # Empty: the rule paused itself
    made_by = models.ForeignKey(
        settings.AUTH_USER_MODEL, on_delete=models.SET_NULL, related_name="automation_versions", null=True
    )

    class Meta:
        constraints = [
            models.UniqueConstraint(fields=["automation", "number"], name="automation_version_unique_number")
        ]
        verbose_name = "Automation Version"
        verbose_name_plural = "Automation Versions"
        db_table = "automation_versions"
        ordering = ("-number",)


class AutomationRun(BaseModel):
    """What a rule did for one event, one record or one day."""

    workspace = models.ForeignKey("db.Workspace", on_delete=models.CASCADE, related_name="automation_runs")
    automation = models.ForeignKey(Automation, on_delete=models.CASCADE, related_name="runs")
    version = models.PositiveIntegerField()
    # What started it. The same event never starts a rule twice
    event_key = models.CharField(max_length=160)
    # Set when a rule on the clock goes through a list: one run for the list, and one for each record
    parent = models.ForeignKey("self", on_delete=models.CASCADE, related_name="children", null=True, blank=True)
    record_type = models.CharField(max_length=40, blank=True)
    record_id = models.UUIDField(null=True, blank=True)
    record_name = models.CharField(max_length=300, blank=True)
    # No foreign key: when a project goes, its runs must stay hidden from people who weren't on it
    project_id = models.UUIDField(null=True, blank=True)
    # The client it wrote to
    client = models.ForeignKey(
        "db.ClientCompany", on_delete=models.SET_NULL, related_name="automation_runs", null=True, blank=True
    )
    # {kind: event | mark | clock, actor}
    started_by = models.JSONField(default=dict)
    # What changed in the event: [{field, old, new}]
    changes = models.JSONField(default=list)
    # How many rules ran one after the other before this one
    depth = models.PositiveSmallIntegerField(default=0)
    state = models.CharField(max_length=10, choices=RunState.choices, default=RunState.WAITING)
    # {code, params}
    reason = models.JSONField(default=dict)
    steps = models.JSONField(default=list)
    # The work items it changed, and how: [{id, fields}]
    touched = models.JSONField(default=list)
    # How many of the client's messages for the day it used
    client_messages = models.PositiveSmallIntegerField(default=0)
    attempts = models.PositiveSmallIntegerField(default=0)
    started_at = models.DateTimeField(null=True, blank=True)
    finished_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        constraints = [models.UniqueConstraint(fields=["automation", "event_key"], name="automation_run_unique_event")]
        indexes = [
            models.Index(fields=["automation", "created_at"], name="automation_run_created_idx"),
            models.Index(fields=["record_type", "record_id"], name="automation_run_record_idx"),
            models.Index(fields=["workspace", "created_at"], name="automation_run_workspace_idx"),
            # Looked through every few minutes, and nearly always empty
            models.Index(fields=["created_at"], condition=Q(state=RunState.WAITING), name="automation_run_waiting_idx"),
        ]
        verbose_name = "Automation Run"
        verbose_name_plural = "Automation Runs"
        db_table = "automation_runs"
        ordering = ("-created_at",)


class AutomationMark(BaseModel):
    """A record that is over a rule's line, such as "late by two days". The rule ran for it, or was turned on later.

    Removed for good once the record goes back, so the rule can run for it again.
    """

    automation = models.ForeignKey(Automation, on_delete=models.CASCADE, related_name="marks")
    record_id = models.UUIDField()
    # The conditions weren't true for it. The rule starts once they are, while the record is still over the line
    is_open = models.BooleanField(default=False)

    class Meta:
        constraints = [
            models.UniqueConstraint(fields=["automation", "record_id"], name="automation_mark_unique_record")
        ]
        verbose_name = "Automation Mark"
        verbose_name_plural = "Automation Marks"
        db_table = "automation_marks"
        ordering = ("created_at",)


class AutomationTrace(BaseModel):
    """What a rule did to a record, for the history of that record. Stays when the rule and its runs are gone."""

    workspace = models.ForeignKey("db.Workspace", on_delete=models.CASCADE, related_name="automation_traces")
    # No foreign keys: these outlive what they name
    automation_id = models.UUIDField()
    run_id = models.UUIDField()
    rule_name = models.CharField(max_length=120)
    # Where the rule worked, so only people who could see it read its name
    is_everywhere = models.BooleanField(default=False)
    project_ids = models.JSONField(default=list)
    record_type = models.CharField(max_length=40)
    record_id = models.UUIDField()
    do = models.CharField(max_length=30)
    # Finds the lines in the history of the work item
    epoch = models.FloatField(null=True, blank=True)
    comment_id = models.UUIDField(null=True, blank=True)

    class Meta:
        indexes = [
            models.Index(fields=["record_type", "record_id", "created_at"], name="automation_trace_record_idx"),
            # What a rule only said leaves after a while
            models.Index(fields=["created_at"], condition=Q(epoch__isnull=True), name="automation_trace_said_idx"),
        ]
        verbose_name = "Automation Trace"
        verbose_name_plural = "Automation Traces"
        db_table = "automation_traces"
        ordering = ("-created_at",)


class AutomationSettings(BaseModel):
    """The switch that pauses every rule of a workspace at once."""

    workspace = models.ForeignKey("db.Workspace", on_delete=models.CASCADE, related_name="automation_settings")
    is_paused = models.BooleanField(default=False)
    paused_by = models.ForeignKey(
        settings.AUTH_USER_MODEL, on_delete=models.SET_NULL, related_name="automation_settings", null=True, blank=True
    )
    paused_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        constraints = [
            models.UniqueConstraint(
                fields=["workspace"],
                condition=Q(deleted_at__isnull=True),
                name="automation_settings_unique_workspace_when_deleted_at_null",
            )
        ]
        verbose_name = "Automation Settings"
        verbose_name_plural = "Automation Settings"
        db_table = "automation_settings"
        ordering = ("-created_at",)
