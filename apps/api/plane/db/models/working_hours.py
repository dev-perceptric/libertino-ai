# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

# Django imports
from django.conf import settings
from django.db import models
from django.db.models import Q

# Module imports
from .base import BaseModel


class HolidayCalendar(BaseModel):
    """The public holidays a person follows. Filled in by ``plane.utils.public_holidays``."""

    workspace = models.ForeignKey("db.Workspace", on_delete=models.CASCADE, related_name="holiday_calendars")
    name = models.CharField(max_length=255)
    country = models.CharField(max_length=2)
    region = models.CharField(max_length=20, blank=True)
    # The calendar of everyone who has no other
    is_default = models.BooleanField(default=False)
    # The last year whose days are in
    filled_to = models.PositiveSmallIntegerField(default=0)

    class Meta:
        constraints = [
            models.UniqueConstraint(
                fields=["workspace"],
                condition=Q(deleted_at__isnull=True, is_default=True),
                name="holiday_calendar_one_default_when_deleted_at_null",
            )
        ]
        verbose_name = "Holiday Calendar"
        verbose_name_plural = "Holiday Calendars"
        db_table = "holiday_calendars"
        ordering = ("created_at",)


class Holiday(BaseModel):
    calendar = models.ForeignKey(HolidayCalendar, on_delete=models.CASCADE, related_name="holidays")
    workspace = models.ForeignKey("db.Workspace", on_delete=models.CASCADE, related_name="holidays")
    date = models.DateField()
    name = models.CharField(max_length=255)
    is_half_day = models.BooleanField(default=False)
    # False for a day someone added by hand
    is_from_country = models.BooleanField(default=False)
    # Kept, so the day doesn't come back when the calendar fills in again
    is_removed = models.BooleanField(default=False)

    class Meta:
        constraints = [
            models.UniqueConstraint(
                fields=["calendar", "date"],
                condition=Q(deleted_at__isnull=True),
                name="holiday_unique_date_when_deleted_at_null",
            )
        ]
        verbose_name = "Holiday"
        verbose_name_plural = "Holidays"
        db_table = "holidays"
        ordering = ("date",)


class WorkingHoursState(models.TextChoices):
    CONFIRMED = "confirmed"
    # Asked for by the person, and without effect until an admin confirms
    SUGGESTED = "suggested"


class WorkingHours(BaseModel):
    """Someone's normal week from a date on. Earlier weeks keep the row they had."""

    workspace = models.ForeignKey("db.Workspace", on_delete=models.CASCADE, related_name="working_hours")
    # Empty: the hours of everyone without their own
    user = models.ForeignKey(
        settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="working_hours_user", null=True, blank=True
    )
    starts_on = models.DateField()
    # Minutes for each day, Monday first. 14 numbers for a two-week pattern.
    # Null for a person: the same as everyone from this day on, also when that changes later
    minutes = models.JSONField(null=True, blank=True)
    # Empty: the workspace's default calendar
    calendar = models.ForeignKey(
        HolidayCalendar, on_delete=models.SET_NULL, related_name="working_hours", null=True, blank=True
    )
    state = models.CharField(max_length=20, choices=WorkingHoursState.choices, default=WorkingHoursState.CONFIRMED)
    confirmed_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        related_name="working_hours_confirmed_by",
        null=True,
        blank=True,
    )

    class Meta:
        constraints = [
            models.UniqueConstraint(
                fields=["workspace", "user", "starts_on"],
                condition=Q(deleted_at__isnull=True, state="confirmed"),
                nulls_distinct=False,
                name="working_hours_unique_start_when_deleted_at_null",
            ),
            models.UniqueConstraint(
                fields=["workspace", "user"],
                condition=Q(deleted_at__isnull=True, state="suggested"),
                name="working_hours_one_suggestion_when_deleted_at_null",
            ),
        ]
        verbose_name = "Working Hours"
        verbose_name_plural = "Working Hours"
        db_table = "working_hours"
        ordering = ("-starts_on",)

    RECORD_TYPE = "working_hours"
    PUBLISHES_EVENTS = False

    @classmethod
    def readable_by(cls, user, slug):
        """Admins read everyone's, members their own."""
        me = Q(
            workspace__workspace_member__member=user,
            workspace__workspace_member__is_active=True,
        )
        return cls.objects.filter(
            me & (Q(workspace__workspace_member__role=20) | Q(workspace__workspace_member__role=15, user=user)),
            workspace__slug=slug,
        )
