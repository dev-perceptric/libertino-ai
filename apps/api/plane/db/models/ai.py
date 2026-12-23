# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

# Django imports
from django.conf import settings
from django.db import models
from django.db.models import Q

# Module imports
from .base import BaseModel

AI_FEATURES = ("writing", "summary", "updates", "work_items")


def every_feature():
    return list(AI_FEATURES)


class AIProvider(models.TextChoices):
    CLAUDE = "claude", "Claude"
    OPENAI = "openai", "OpenAI"
    GOOGLE = "google", "Google"


class AISettings(BaseModel):
    """How a workspace uses AI help. Off until an admin turns it on."""

    workspace = models.OneToOneField("db.Workspace", on_delete=models.CASCADE, related_name="ai_settings")
    is_on = models.BooleanField(default=False)
    provider = models.CharField(max_length=20, choices=AIProvider.choices, blank=True)
    # Use the key of this server in place of the agency's own
    uses_server_key = models.BooleanField(default=False)
    # Encrypted. No endpoint ever returns it
    api_key = models.TextField(blank=True)
    key_added_at = models.DateTimeField(null=True, blank=True)
    quick_model = models.CharField(max_length=200, blank=True)
    strong_model = models.CharField(max_length=200, blank=True)
    # US dollars per million tokens, typed by the admin: providers don't return prices
    quick_input_price = models.DecimalField(max_digits=10, decimal_places=4, null=True, blank=True)
    quick_output_price = models.DecimalField(max_digits=10, decimal_places=4, null=True, blank=True)
    strong_input_price = models.DecimalField(max_digits=10, decimal_places=4, null=True, blank=True)
    strong_output_price = models.DecimalField(max_digits=10, decimal_places=4, null=True, blank=True)
    # US dollars
    monthly_limit = models.DecimalField(max_digits=10, decimal_places=2, default=50)
    # The month admins were last told that the limit is near
    warned_month = models.DateField(null=True, blank=True)
    features = models.JSONField(default=every_feature)
    left_out_projects = models.ManyToManyField("db.Project", related_name="ai_left_out_by", blank=True)
    left_out_clients = models.ManyToManyField("db.ClientCompany", related_name="ai_left_out_by", blank=True)

    class Meta:
        verbose_name = "AI Settings"
        verbose_name_plural = "AI Settings"
        db_table = "ai_settings"
        ordering = ("-created_at",)


class AIUsage(BaseModel):
    """What one person used of one feature in one month. Numbers only, never what they asked."""

    workspace = models.ForeignKey("db.Workspace", on_delete=models.CASCADE, related_name="ai_usage")
    # The first day of the month, by the workspace's clock
    month = models.DateField()
    person = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.SET_NULL, related_name="ai_usage", null=True)
    feature = models.CharField(max_length=20)
    questions = models.PositiveIntegerField(default=0)
    input_tokens = models.BigIntegerField(default=0)
    output_tokens = models.BigIntegerField(default=0)
    # US dollars, from the prices at the time of each question
    cost = models.DecimalField(max_digits=12, decimal_places=6, default=0)

    class Meta:
        constraints = [
            models.UniqueConstraint(
                fields=["workspace", "month", "person", "feature"],
                condition=Q(deleted_at__isnull=True),
                name="ai_usage_unique_month_person_feature",
            )
        ]
        verbose_name = "AI Usage"
        verbose_name_plural = "AI Usage"
        db_table = "ai_usage"
        ordering = ("-month",)


class LastVisit(BaseModel):
    """When someone was last at a work item, a project or a client, so a summary can start there.

    ``UserRecentVisit`` can't tell: it's the short list of recent pages, and forgets the rest.
    """

    workspace = models.ForeignKey("db.Workspace", on_delete=models.CASCADE, related_name="last_visits")
    user = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="last_visits")
    # "work_item", "project" or "client"
    record_type = models.CharField(max_length=30)
    record_id = models.UUIDField()
    visited_at = models.DateTimeField()
    # The visit before this one. Opening the page again within half an hour is the same visit
    previous_visited_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        constraints = [
            models.UniqueConstraint(
                fields=["user", "record_id", "record_type"],
                condition=Q(deleted_at__isnull=True),
                name="last_visit_unique_user_record",
            )
        ]
        verbose_name = "Last Visit"
        verbose_name_plural = "Last Visits"
        db_table = "last_visits"
        ordering = ("-created_at",)


class AIAction(BaseModel):
    """Something AI suggested to one person, and whether they used it."""

    workspace = models.ForeignKey("db.Workspace", on_delete=models.CASCADE, related_name="ai_actions")
    project = models.ForeignKey("db.Project", on_delete=models.CASCADE, related_name="ai_actions", null=True)
    person = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="ai_actions")
    feature = models.CharField(max_length=20)
    # What kind of help it was, such as "shorter" or "summary"
    kind = models.CharField(max_length=30)
    # Only for the person who asked. Emptied after 30 days
    suggestion = models.JSONField(default=dict)
    # The client a text was written for
    reader_company = models.ForeignKey(
        "db.ClientCompany", on_delete=models.SET_NULL, related_name="ai_actions", null=True, blank=True
    )
    accepted_at = models.DateTimeField(null=True, blank=True)
    # What it was about (a summary), or where the accepted text went
    record_type = models.CharField(max_length=30, blank=True)
    record_id = models.UUIDField(null=True, blank=True)

    class Meta:
        indexes = [
            models.Index(fields=["record_type", "record_id"], name="ai_action_record_idx"),
            models.Index(fields=["person", "kind", "record_id"], name="ai_action_person_kind_idx"),
        ]
        verbose_name = "AI Action"
        verbose_name_plural = "AI Actions"
        db_table = "ai_actions"
        ordering = ("-created_at",)
