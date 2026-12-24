# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

# Python imports
from uuid import uuid4

# Django imports
from django.conf import settings
from django.db import models
from django.db.models import F, Q

# Module imports
from .base import BaseModel


class BookingDivide(models.TextChoices):
    """How the hours of a booking fall on its days."""

    # All the room there is, each day
    FULL = "full"
    PER_DAY = "per_day"
    # Spread evenly over the days with room
    TOTAL = "total"


class Placeholder(BaseModel):
    """Someone who isn't known yet: a role to plan with. It can't sign in and isn't on the team."""

    workspace = models.ForeignKey("db.Workspace", on_delete=models.CASCADE, related_name="placeholders")
    name = models.CharField(max_length=100)
    role = models.CharField(max_length=100, blank=True)
    color = models.CharField(max_length=7, default="#6b7280")
    # Empty: nothing to compare with, and a full day is eight hours
    minutes_per_week = models.PositiveIntegerField(null=True, blank=True)

    class Meta:
        verbose_name = "Placeholder"
        verbose_name_plural = "Placeholders"
        db_table = "placeholders"
        ordering = ("created_at",)

    RECORD_TYPE = "placeholder"
    RECORD_MODULE = "planning"
    WEBHOOK_FIELDS = ("name", "role", "minutes_per_week")

    @classmethod
    def readable_by(cls, user, slug):
        """Everyone on the team."""
        return cls.objects.filter(
            workspace__slug=slug,
            workspace__workspace_member__member=user,
            workspace__workspace_member__is_active=True,
            workspace__workspace_member__role__gte=15,
        )

    def webhook_data(self):
        return {"name": self.name, "role": self.role, "minutes_per_week": self.minutes_per_week}


class Booking(BaseModel):
    """Someone works on a project from one day to another.

    Which hours that gives per day comes from ``plane.utils.planning.days``, never from these columns.
    Change bookings through ``plane.utils.planning.saver``: it keeps the history, undo and messages.
    """

    workspace = models.ForeignKey("db.Workspace", on_delete=models.CASCADE, related_name="bookings")
    project = models.ForeignKey("db.Project", on_delete=models.CASCADE, related_name="bookings")
    # One of these two
    user = models.ForeignKey(
        settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="bookings", null=True, blank=True
    )
    placeholder = models.ForeignKey(
        Placeholder, on_delete=models.CASCADE, related_name="bookings", null=True, blank=True
    )
    issue = models.ForeignKey("db.Issue", on_delete=models.SET_NULL, related_name="bookings", null=True, blank=True)
    # The budget line these hours are meant for. One that was deleted counts as none
    service = models.ForeignKey("db.Service", on_delete=models.SET_NULL, related_name="bookings", null=True, blank=True)
    first_day = models.DateField()
    last_day = models.DateField()
    divide = models.CharField(max_length=10, choices=BookingDivide.choices, default=BookingDivide.FULL)
    # Of a day or of the whole booking. Empty for full days
    minutes = models.PositiveIntegerField(null=True, blank=True)
    # False: a maybe. It's counted apart
    is_firm = models.BooleanField(default=True)
    note = models.CharField(max_length=500, blank=True)
    # Shared by the bookings of one repeat
    series = models.UUIDField(null=True, blank=True, db_index=True)
    # New on every save, so two people can't overwrite each other. The same stamp is the same content
    stamp = models.UUIDField(default=uuid4)

    class Meta:
        constraints = [
            models.CheckConstraint(
                condition=Q(user__isnull=False, placeholder__isnull=True)
                | Q(user__isnull=True, placeholder__isnull=False),
                name="booking_for_one_person_or_placeholder",
            ),
            models.CheckConstraint(condition=Q(first_day__lte=F("last_day")), name="booking_days_in_order"),
            models.CheckConstraint(
                condition=Q(divide="full", minutes__isnull=True)
                | (~Q(divide="full") & Q(minutes__isnull=False, minutes__gt=0)),
                name="booking_minutes_go_with_divide",
            ),
        ]
        indexes = [
            models.Index(fields=["workspace", "first_day", "last_day"], name="booking_workspace_days_idx"),
            models.Index(fields=["user", "last_day"], name="booking_user_last_day_idx"),
        ]
        verbose_name = "Booking"
        verbose_name_plural = "Bookings"
        db_table = "bookings"
        ordering = ("first_day", "created_at")

    RECORD_TYPE = "booking"
    RECORD_MODULE = "planning"
    WEBHOOK_FIELDS = ("first_day", "last_day", "divide", "minutes", "is_firm", "person")

    @classmethod
    def readable_by(cls, user, slug):
        """What the plan shows this person by name."""
        from plane.db.models import Workspace
        from plane.utils.planning.access import PlanAccess

        return PlanAccess(user, Workspace.objects.get(slug=slug)).bookings()

    def history_for(self, user):
        from plane.utils.planning.access import PlanAccess
        from plane.utils.planning.history import BookingHistory

        return BookingHistory(PlanAccess(user, self.workspace), self)

    def webhook_data(self):
        return {
            "project_id": self.project_id,
            "user_id": self.user_id,
            "placeholder_id": self.placeholder_id,
            "first_day": self.first_day,
            "last_day": self.last_day,
            "divide": self.divide,
            "minutes": self.minutes,
            "is_firm": self.is_firm,
        }

    def save(self, *args, keep_stamp=False, **kwargs):
        if not keep_stamp:
            self.stamp = uuid4()
        super().save(*args, **kwargs)


class PlanSettings(BaseModel):
    """What an admin chose for the plan. Without a row, the defaults count."""

    workspace = models.ForeignKey("db.Workspace", on_delete=models.CASCADE, related_name="plan_settings")
    # Members book themselves on the projects they're on
    can_book_self = models.BooleanField(default=False)
    # Everyone sees maybe-bookings. Off: only admins, the project's admins and whoever made them
    shows_maybe = models.BooleanField(default=True)

    class Meta:
        constraints = [
            models.UniqueConstraint(
                fields=["workspace"],
                condition=Q(deleted_at__isnull=True),
                name="plan_settings_one_per_workspace_when_deleted_at_null",
            )
        ]
        verbose_name = "Plan Settings"
        verbose_name_plural = "Plan Settings"
        db_table = "plan_settings"
        ordering = ("created_at",)


class PlanView(BaseModel):
    """Filters, grouping and span that someone saved for themselves."""

    workspace = models.ForeignKey("db.Workspace", on_delete=models.CASCADE, related_name="plan_views")
    user = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="plan_views")
    name = models.CharField(max_length=100)
    settings = models.JSONField(default=dict)

    class Meta:
        verbose_name = "Plan View"
        verbose_name_plural = "Plan Views"
        db_table = "plan_views"
        ordering = ("created_at",)


class PlanChange(BaseModel):
    """One of the last ten things someone did in the plan, so they can undo it."""

    workspace = models.ForeignKey("db.Workspace", on_delete=models.CASCADE, related_name="plan_changes")
    user = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="plan_changes")
    action = models.CharField(max_length=20)
    count = models.PositiveIntegerField()
    # The rows as they were and as they became, from ``plane.utils.planning.undo``
    before = models.JSONField(default=list)
    after = models.JSONField(default=list)

    class Meta:
        indexes = [models.Index(fields=["workspace", "user", "-created_at"], name="plan_change_latest_idx")]
        verbose_name = "Plan Change"
        verbose_name_plural = "Plan Changes"
        db_table = "plan_changes"
        ordering = ("-created_at",)


class PlanMessage(BaseModel):
    """A change to someone's plan that they'll hear about once it's been quiet for a while."""

    workspace = models.ForeignKey("db.Workspace", on_delete=models.CASCADE, related_name="plan_messages")
    user = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="plan_messages_user")
    # Not a relation: the booking can be gone by then
    booking_id = models.UUIDField()
    # The booking before the first change. Null: they weren't booked
    before = models.JSONField(null=True)
    actor = models.ForeignKey(
        settings.AUTH_USER_MODEL, on_delete=models.SET_NULL, related_name="plan_messages_actor", null=True
    )
    first_at = models.DateTimeField()
    last_at = models.DateTimeField()

    class Meta:
        # Rows are deleted for good, so this needs no condition, and saving can be one statement
        constraints = [models.UniqueConstraint(fields=["user", "booking_id"], name="plan_message_unique_user_booking")]
        verbose_name = "Plan Message"
        verbose_name_plural = "Plan Messages"
        db_table = "plan_messages"
        ordering = ("first_at",)
