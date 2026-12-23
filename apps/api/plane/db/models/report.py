# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

# Python imports
import hashlib
import json

# Django imports
from django.conf import settings
from django.db import models
from django.db.models import Exists, OuterRef, Q

# Module imports
from .base import BaseModel
from .workspace import WorkspaceMember

ADMIN, MEMBER = 20, 15


class ReportSharing(models.TextChoices):
    # Its maker and admins
    PRIVATE = "private"
    PEOPLE = "people"
    TEAM = "team"


class Report(BaseModel):
    """What someone wants to know, saved. Its numbers are worked out for whoever opens it."""

    RECORD_TYPE = "report"
    # The parts that decide what a report shows. See utils/reporting/definition.py
    DEFINITION = ("source", "date", "period", "filters", "groups", "columns", "sort", "chart")

    workspace = models.ForeignKey("db.Workspace", on_delete=models.CASCADE, related_name="reports")
    # Who made it. Empty: that account is gone
    owner = models.ForeignKey(
        settings.AUTH_USER_MODEL, on_delete=models.SET_NULL, related_name="reports", null=True, blank=True
    )
    name = models.CharField(max_length=100)
    text = models.CharField(max_length=500, blank=True)
    source = models.CharField(max_length=30)
    date = models.CharField(max_length=30, blank=True)
    period = models.JSONField(default=dict)
    filters = models.JSONField(default=list)
    groups = models.JSONField(default=list)
    columns = models.JSONField(default=list)
    sort = models.JSONField(default=dict)
    chart = models.JSONField(default=dict)
    # Placed in a project: it counts that project only. It's deleted with it, or else it would count all the others
    project = models.ForeignKey("db.Project", on_delete=models.CASCADE, related_name="reports", null=True, blank=True)
    sharing = models.CharField(max_length=20, choices=ReportSharing.choices, default=ReportSharing.PRIVATE)
    people = models.ManyToManyField(settings.AUTH_USER_MODEL, blank=True, related_name="shared_reports")
    last_opened_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        indexes = [models.Index(fields=["workspace", "source"], name="report_workspace_source_idx")]
        verbose_name = "Report"
        verbose_name_plural = "Reports"
        db_table = "reports"
        ordering = ("name", "created_at")

    @classmethod
    def readable_by(cls, user, slug):
        """Admins open every report. Others open their own, and those shared or emailed to them."""
        reports = cls.objects.filter(workspace__slug=slug)
        role = (
            WorkspaceMember.objects.filter(workspace__slug=slug, member=user, is_active=True)
            .values_list("role", flat=True)
            .first()
        )
        if role == ADMIN:
            return reports
        if role != MEMBER:
            return reports.none()
        shared = cls.people.through.objects.filter(report_id=OuterRef("pk"), user=user)
        emailed = ReportSchedule.objects.filter(report_id=OuterRef("pk"), people=user)
        return reports.filter(
            Q(owner=user)
            | Q(sharing=ReportSharing.TEAM)
            | (Q(sharing=ReportSharing.PEOPLE) & Exists(shared))
            | Exists(emailed)
        )

    def can_be_changed_by(self, user, is_admin):
        return is_admin or self.owner_id == user.id

    def own_definition(self):
        """What its maker chose to see."""
        return {field: getattr(self, field) for field in self.DEFINITION}

    def place(self):
        """The project it's placed in, as a filter."""
        return {"field": "project", "op": "is", "value": [str(self.project_id)]} if self.project_id else None

    def definition(self):
        """What to work out: its own definition, kept to the project it's placed in."""
        definition = self.own_definition()
        return {**definition, "filters": [*self.filters, self.place()]} if self.project_id else definition

    def version(self):
        """Changes with what an email of this report says: its numbers and its name."""
        said = {"name": self.name, "definition": self.definition()}
        return hashlib.sha256(json.dumps(said, sort_keys=True).encode()).hexdigest()[:16]

    def webhook_data(self):
        return {"id": str(self.id), "name": self.name, "source": self.source}


class ReportSchedule(BaseModel):
    """Emails a report every day, week or month. The clock is the workspace's."""

    class Every(models.TextChoices):
        DAY = "day"
        WEEK = "week"
        MONTH = "month"

    class State(models.TextChoices):
        ON = "on"
        OFF = "off"
        # Its owner left. An admin can take over
        STOPPED = "stopped"

    workspace = models.ForeignKey("db.Workspace", on_delete=models.CASCADE, related_name="report_schedules")
    report = models.ForeignKey(Report, on_delete=models.CASCADE, related_name="schedules")
    # Mail to people outside the team is made with this person's access
    owner = models.ForeignKey(
        settings.AUTH_USER_MODEL, on_delete=models.SET_NULL, related_name="report_schedules", null=True, blank=True
    )
    every = models.CharField(max_length=10, choices=Every.choices)
    # Monday is 0
    weekday = models.PositiveSmallIntegerField(default=0)
    # A month without this day uses its last one
    day = models.PositiveSmallIntegerField(default=1)
    time = models.TimeField()
    people = models.ManyToManyField(settings.AUTH_USER_MODEL, blank=True, related_name="received_reports")
    # Addresses outside the team
    emails = models.JSONField(default=list)
    format = models.CharField(max_length=10)
    skips_empty = models.BooleanField(default=True)
    state = models.CharField(max_length=10, choices=State.choices, default=State.ON)
    stop_reason = models.CharField(max_length=30, blank=True)
    next_at = models.DateTimeField(null=True, blank=True)
    last_sent_at = models.DateTimeField(null=True, blank=True)
    # What its owner last agreed to send outside the team: the definition and name of the report, and for each
    # address the clients it was a contact of. Empty: nothing
    confirmed = models.JSONField(default=dict)

    class Meta:
        constraints = [
            models.UniqueConstraint(
                fields=["report"],
                condition=Q(deleted_at__isnull=True),
                name="report_schedule_unique_report_when_deleted_at_null",
            )
        ]
        indexes = [models.Index(fields=["state", "next_at"], name="report_schedule_due_idx")]
        verbose_name = "Report Schedule"
        verbose_name_plural = "Report Schedules"
        db_table = "report_schedules"
        ordering = ("created_at",)


class ReportExport(BaseModel):
    """A file that takes too long to wait for. Only the person who asked can get it."""

    class State(models.TextChoices):
        WAITING = "waiting"
        READY = "ready"
        FAILED = "failed"

    workspace = models.ForeignKey("db.Workspace", on_delete=models.CASCADE, related_name="report_exports")
    owner = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="report_exports")
    report = models.ForeignKey(Report, on_delete=models.SET_NULL, related_name="exports", null=True, blank=True)
    name = models.CharField(max_length=100)
    format = models.CharField(max_length=10)
    definition = models.JSONField()
    # The reader's own day, first day of the week, and words
    options = models.JSONField(default=dict)
    state = models.CharField(max_length=10, choices=State.choices, default=State.WAITING)
    rows = models.PositiveIntegerField(default=0)
    asset = models.ForeignKey(
        "db.FileAsset", on_delete=models.SET_NULL, related_name="report_exports", null=True, blank=True
    )
    expires_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        verbose_name = "Report Export"
        verbose_name_plural = "Report Exports"
        db_table = "report_exports"
        ordering = ("-created_at",)
