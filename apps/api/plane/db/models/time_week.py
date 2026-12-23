# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Someone's week of hours, how the workspace deals with weeks, and what people were told about them."""

# Python imports
from datetime import time

# Django imports
from django.conf import settings
from django.db import models
from django.db.models import Q

# Module imports
from .base import BaseModel
from .record_access import rows_for_admins


class WeekState(models.TextChoices):
    OPEN = "open"
    # Waits for the approver
    SENT = "sent"
    # Some hours need a change, the rest is approved
    SENT_BACK = "sent_back"
    APPROVED = "approved"


class TimeWeek(BaseModel):
    """One person's week, once it was sent or decided. Each entry carries its own approval.

    ``state`` is a copy of what the entries say, see ``plane.utils.time_weeks.state_of``.
    """

    RECORD_TYPE = "time_week"
    RECORD_MODULE = "time"
    WEBHOOK_FIELDS = ("state",)

    workspace = models.ForeignKey("db.Workspace", on_delete=models.CASCADE, related_name="time_weeks")
    user = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="time_weeks")
    first_day = models.DateField()
    state = models.CharField(max_length=20, choices=WeekState.choices, default=WeekState.OPEN)
    sent_at = models.DateTimeField(null=True, blank=True)
    decided_at = models.DateTimeField(null=True, blank=True)
    decided_by = models.ForeignKey(
        settings.AUTH_USER_MODEL, on_delete=models.SET_NULL, related_name="decided_time_weeks", null=True, blank=True
    )

    class Meta:
        constraints = [
            models.UniqueConstraint(
                fields=["workspace", "user", "first_day"],
                condition=Q(deleted_at__isnull=True),
                name="time_week_unique_first_day_when_deleted_at_null",
            )
        ]
        verbose_name = "Time Week"
        verbose_name_plural = "Time Weeks"
        db_table = "time_weeks"
        ordering = ("-first_day",)

    @classmethod
    def readable_by(cls, user, slug):
        """Their own, those of people they manage, and everyone's for workspace admins."""
        from plane.utils.approvals import Approvers

        weeks = cls.objects.filter(workspace__slug=slug).select_related("workspace")
        team = Approvers(slug)
        if user in team.admins:
            return weeks
        managed = [person_id for person_id in team.members if team.manages(user, person_id)]
        return weeks.filter(Q(user=user) | Q(user_id__in=managed))

    def webhook_data(self):
        return {
            "id": str(self.id),
            "user_id": str(self.user_id),
            "first_day": self.first_day.isoformat(),
            "state": str(self.state),
        }


class TimeSettings(BaseModel):
    """How a workspace deals with weeks. Whether hours need a yes is in ``ApprovalSetting``."""

    RECORD_TYPE = "time_settings"
    RECORD_MODULE = "time"
    PUBLISHES_EVENTS = False

    workspace = models.OneToOneField("db.Workspace", on_delete=models.CASCADE, related_name="time_settings")
    # Sunday is 0
    week_starts_on = models.PositiveSmallIntegerField(default=1)
    # Weeks that began before this day count as approved. The day approval was last turned on
    approval_from = models.DateField(null=True, blank=True)
    # When people hear that hours are missing. Sunday is 0. Empty: never
    reminder_weekday = models.PositiveSmallIntegerField(null=True, blank=True)
    # In the timezone of the workspace
    reminder_time = models.TimeField(default=time(9))

    class Meta:
        verbose_name = "Time Settings"
        verbose_name_plural = "Time Settings"
        db_table = "time_settings"
        ordering = ("created_at",)

    @classmethod
    def readable_by(cls, user, slug):
        return rows_for_admins(cls, user, slug)


class ReminderKind(models.TextChoices):
    MISSING_HOURS = "missing_hours"
    TO_APPROVE = "to_approve"


class TimeReminder(BaseModel):
    """A message that went out about a week, so nobody gets it twice."""

    workspace = models.ForeignKey("db.Workspace", on_delete=models.CASCADE, related_name="time_reminders")
    user = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="time_reminders")
    kind = models.CharField(max_length=20, choices=ReminderKind.choices)
    first_day = models.DateField()

    class Meta:
        constraints = [
            models.UniqueConstraint(
                fields=["workspace", "user", "kind", "first_day"],
                condition=Q(deleted_at__isnull=True),
                name="time_reminder_once_when_deleted_at_null",
            )
        ]
        verbose_name = "Time Reminder"
        verbose_name_plural = "Time Reminders"
        db_table = "time_reminders"
        ordering = ("created_at",)


class ChangeKind(models.TextChoices):
    CHANGED = "changed"
    DELETED = "deleted"


class TimeChange(BaseModel):
    """Many entries that were changed or deleted in one go. ``created_by`` did it."""

    RECORD_TYPE = "time_change"
    RECORD_MODULE = "time"

    workspace = models.ForeignKey("db.Workspace", on_delete=models.CASCADE, related_name="time_changes")
    what = models.CharField(max_length=20, choices=ChangeKind.choices, default=ChangeKind.CHANGED)
    # What was filled in, with the names people read
    values = models.JSONField(default=dict)
    # [{id, date, work_item, user_name, before}], how each one was
    entries = models.JSONField(default=list)
    count = models.PositiveIntegerField(default=0)

    class Meta:
        verbose_name = "Time Change"
        verbose_name_plural = "Time Changes"
        db_table = "time_changes"
        ordering = ("-created_at",)

    @classmethod
    def readable_by(cls, user, slug):
        """Admins read them all, others the ones they made."""
        rows = cls.objects.filter(workspace__slug=slug).select_related("workspace")
        return rows.filter(Q(pk__in=rows_for_admins(cls, user, slug)) | Q(created_by=user))

    def webhook_data(self):
        return {"id": str(self.id), "what": str(self.what), "count": self.count}
