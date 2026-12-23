# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

# Django imports
from django.db import models
from django.db.models import Q

# Module imports
from .base import BaseModel

# What a copy can take along
COPIES = ("text", "people", "sub_items", "checklists", "files", "labels")


def get_default_copies():
    return list(COPIES)


class RepeatRule(BaseModel):
    """When a work item comes back, and what its copies take along."""

    RECORD_TYPE = "repeat_rule"

    class Unit(models.TextChoices):
        DAY = "day"
        WEEK = "week"
        MONTH = "month"
        YEAR = "year"

    workspace = models.ForeignKey("db.Workspace", on_delete=models.CASCADE, related_name="repeat_rules")
    project = models.ForeignKey("db.Project", on_delete=models.CASCADE, related_name="repeat_rules")
    # The work item it copies. Empty: someone deleted it, so nothing repeats anymore
    issue = models.ForeignKey("db.Issue", on_delete=models.SET_NULL, related_name="repeat_rules", null=True)
    unit = models.CharField(max_length=10, choices=Unit.choices)
    every = models.PositiveSmallIntegerField(default=1)
    # Only for weeks, 0 is Monday
    weekdays = models.JSONField(default=list)
    # Only for months and years. In a shorter month it's the last day
    month_day = models.PositiveSmallIntegerField(null=True)
    # "Every 2 weeks" counts from here
    starts_on = models.DateField()
    # Empty: the rule ended
    next_date = models.DateField(null=True)
    ends_on = models.DateField(null=True)
    paused_at = models.DateTimeField(null=True)
    waits_for_last = models.BooleanField(default=False)
    copies = models.JSONField(default=get_default_copies)
    # Days between the day a copy appears and its due date. Empty: no due date
    due_after = models.PositiveSmallIntegerField(null=True)

    class Meta:
        constraints = [
            models.UniqueConstraint(
                fields=["issue"], condition=Q(deleted_at__isnull=True), name="repeat_rule_unique_issue"
            )
        ]
        verbose_name = "Repeat Rule"
        verbose_name_plural = "Repeat Rules"
        db_table = "repeat_rules"
        ordering = ("next_date", "created_at")

    def save(self, *args, **kwargs):
        self.workspace_id = self.project.workspace_id
        super().save(*args, **kwargs)

    @classmethod
    def readable_by(cls, user, slug):
        """Rules of the projects this person works in. Guests get none."""
        return cls.objects.filter(
            workspace__slug=slug,
            project__project_projectmember__member=user,
            project__project_projectmember__role__gte=15,
            project__project_projectmember__is_active=True,
            project__project_projectmember__deleted_at__isnull=True,
        )


class RepeatedWorkItem(BaseModel):
    """One copy a rule made. It claims the date, so no date gets two copies."""

    rule = models.ForeignKey(RepeatRule, on_delete=models.CASCADE, related_name="copies_made")
    date = models.DateField()
    issue = models.ForeignKey("db.Issue", on_delete=models.SET_NULL, related_name="repeated_from", null=True)

    class Meta:
        constraints = [
            # Without a condition on deleted_at, so a deleted copy doesn't come back
            models.UniqueConstraint(fields=["rule", "date"], name="repeated_work_item_unique_date")
        ]
        verbose_name = "Repeated Work Item"
        verbose_name_plural = "Repeated Work Items"
        db_table = "repeated_work_items"
        ordering = ("-date",)
