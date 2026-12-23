# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Time off: its kinds, everyone's days per year, and the requests.

Why someone is away can be about their health. Only they, whoever decides for them and admins may read the kind, the
note and the file. Everything that shows time off asks ``plane.utils.time_off.access`` first.
"""

# Django imports
from django.conf import settings
from django.db import models
from django.db.models import F, Q

# Module imports
from .base import BaseModel
from .record_access import rows_for_admins


def first_years():
    return [{"on": "2000-01-01"}]


class TimeOffSettings(BaseModel):
    workspace = models.ForeignKey("db.Workspace", on_delete=models.CASCADE, related_name="time_off_settings")
    # When the year starts, with every change so far. ``plane.utils.time_off.count`` reads it
    years = models.JSONField(default=first_years)
    # An admin went through the first step
    is_set_up = models.BooleanField(default=False)

    class Meta:
        constraints = [
            models.UniqueConstraint(
                fields=["workspace"],
                condition=Q(deleted_at__isnull=True),
                name="time_off_settings_unique_when_deleted_at_null",
            )
        ]
        verbose_name = "Time Off Settings"
        verbose_name_plural = "Time Off Settings"
        db_table = "time_off_settings"
        ordering = ("created_at",)

    RECORD_TYPE = "time_off_settings"
    RECORD_MODULE = "time_off"
    PUBLISHES_EVENTS = False

    @classmethod
    def readable_by(cls, user, slug):
        return rows_for_admins(cls, user, slug)


class TimeOffType(models.TextChoices):
    AWAY = "away"
    # They work, but somewhere else. Changes nothing about their hours
    REMOTE = "remote"


class TimeOffUnit(models.TextChoices):
    DAYS = "days"
    HOURS = "hours"


class TimeOffKind(BaseModel):
    workspace = models.ForeignKey("db.Workspace", on_delete=models.CASCADE, related_name="time_off_kinds")
    # holiday, sick, unpaid or elsewhere for the four from the start
    preset = models.CharField(max_length=20, blank=True)
    # Empty for a preset nobody renamed: the app shows it in the reader's language
    name = models.CharField(max_length=80, blank=True)
    color = models.CharField(max_length=20)
    icon = models.CharField(max_length=30)
    type = models.CharField(max_length=10, choices=TimeOffType.choices, default=TimeOffType.AWAY)
    is_paid = models.BooleanField(default=True)
    unit = models.CharField(max_length=10, choices=TimeOffUnit.choices, default=TimeOffUnit.DAYS)
    has_limit = models.BooleanField(default=False)
    per_year = models.DecimalField(max_digits=6, decimal_places=2, null=True, blank=True)
    # Another number for the years that start on ``next_from`` or later
    next_per_year = models.DecimalField(max_digits=6, decimal_places=2, null=True, blank=True)
    next_from = models.DateField(null=True, blank=True)
    # How many unused days go along to the next year, and until which month and day, such as 03-31
    carry_limit = models.DecimalField(max_digits=6, decimal_places=2, default=0)
    carry_until = models.CharField(max_length=5, blank=True)
    needs_approval = models.BooleanField(default=True)
    # Only for remote kinds: colleagues don't see it. They never see the kind of an absence anyway
    is_private = models.BooleanField(default=True)
    archived_at = models.DateTimeField(null=True, blank=True)
    sort_order = models.FloatField(default=65535)

    class Meta:
        constraints = [
            models.UniqueConstraint(
                fields=["workspace", "preset"],
                condition=Q(deleted_at__isnull=True) & ~Q(preset=""),
                name="time_off_kind_unique_preset_when_deleted_at_null",
            )
        ]
        verbose_name = "Time Off Kind"
        verbose_name_plural = "Time Off Kinds"
        db_table = "time_off_kinds"
        ordering = ("sort_order", "created_at")

    RECORD_TYPE = "time_off_kind"
    RECORD_MODULE = "time_off"
    PUBLISHES_EVENTS = False

    @classmethod
    def readable_by(cls, user, slug):
        return rows_for_admins(cls, user, slug)


class TimeOffAllowance(BaseModel):
    """Someone's days of one kind in one year. Made when the year starts."""

    workspace = models.ForeignKey("db.Workspace", on_delete=models.CASCADE, related_name="time_off_allowances")
    person = models.ForeignKey(
        settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="time_off_allowances_person"
    )
    kind = models.ForeignKey(TimeOffKind, on_delete=models.CASCADE, related_name="time_off_allowances")
    year_start = models.DateField()
    amount = models.DecimalField(max_digits=6, decimal_places=2)
    # Empty: worked out from what was left of the year before
    carried_over = models.DecimalField(max_digits=6, decimal_places=2, null=True, blank=True)
    # The rule of the kind when this year started, so a new rule leaves it alone
    carry_limit = models.DecimalField(max_digits=6, decimal_places=2, default=0)
    carried_until = models.DateField(null=True, blank=True)
    # This person's own number, from this year on
    own_per_year = models.DecimalField(max_digits=6, decimal_places=2, null=True, blank=True)
    # An admin corrected this year's number
    is_by_hand = models.BooleanField(default=False)
    # Why it was corrected. The person reads it
    note = models.CharField(max_length=500, blank=True)
    changed_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        related_name="time_off_allowances_changed_by",
        null=True,
        blank=True,
    )

    class Meta:
        constraints = [
            models.UniqueConstraint(
                fields=["workspace", "person", "kind", "year_start"],
                condition=Q(deleted_at__isnull=True),
                name="time_off_allowance_unique_when_deleted_at_null",
            )
        ]
        verbose_name = "Time Off Allowance"
        verbose_name_plural = "Time Off Allowances"
        db_table = "time_off_allowances"
        ordering = ("year_start",)

    RECORD_TYPE = "time_off_allowance"
    RECORD_MODULE = "time_off"
    PUBLISHES_EVENTS = False

    @classmethod
    def readable_by(cls, user, slug):
        """Admins read everyone's, members their own."""
        me = Q(workspace__workspace_member__member=user, workspace__workspace_member__is_active=True)
        return cls.objects.filter(
            me & (Q(workspace__workspace_member__role=20) | Q(workspace__workspace_member__role=15, person=user)),
            workspace__slug=slug,
        )


class TimeOffState(models.TextChoices):
    WAITING = "waiting"
    APPROVED = "approved"
    SENT_BACK = "sent_back"
    WITHDRAWN = "withdrawn"
    # After a yes. The days are given back
    CANCELLED = "cancelled"


class TimeOffApprovedAs(models.TextChoices):
    ANSWER = "answer"
    # An admin with nobody else to ask
    ALONE = "alone"
    # The kind needs no yes
    NO_NEED = "no_need"
    # An admin added it for them
    ADDED = "added"
    SICK = "sick"


class TimeOff(BaseModel):
    """Days that someone asked for or got. How many days that takes is counted each time, never stored."""

    workspace = models.ForeignKey("db.Workspace", on_delete=models.CASCADE, related_name="time_off_requests")
    person = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="time_off_requests")
    # A kind in use can't be deleted, except together with the whole workspace
    kind = models.ForeignKey(TimeOffKind, on_delete=models.RESTRICT, related_name="time_off_requests")
    first_day = models.DateField()
    # Empty while someone is sick and doesn't know until when
    last_day = models.DateField(null=True, blank=True)
    # Half of a single day is ``first_is_half``
    first_is_half = models.BooleanField(default=False)
    last_is_half = models.BooleanField(default=False)
    # For one day of a kind in hours. Empty: the whole day
    minutes = models.PositiveIntegerField(null=True, blank=True)
    state = models.CharField(max_length=20, choices=TimeOffState.choices, default=TimeOffState.WAITING)
    approved_as = models.CharField(max_length=10, choices=TimeOffApprovedAs.choices, blank=True)
    note = models.TextField(blank=True)
    file = models.ForeignKey(
        "db.FileAsset", on_delete=models.SET_NULL, related_name="time_off_requests", null=True, blank=True
    )
    # The ids of everyone who was told about a sick day, so they also hear when it was a mistake
    told = models.JSONField(default=list, blank=True)

    class Meta:
        constraints = [
            models.CheckConstraint(
                condition=Q(last_day__isnull=True) | Q(last_day__gte=F("first_day")), name="time_off_days_in_order"
            )
        ]
        indexes = [
            models.Index(fields=["workspace", "person", "first_day"], name="time_off_person_idx"),
            models.Index(fields=["workspace", "state", "first_day"], name="time_off_state_idx"),
        ]
        verbose_name = "Time Off"
        verbose_name_plural = "Time Off"
        db_table = "time_off_requests"
        ordering = ("-first_day", "-created_at")

    RECORD_TYPE = "time_off"
    RECORD_MODULE = "time_off"

    @classmethod
    def readable_by(cls, user, slug):
        from plane.utils.time_off.access import Reader

        return Reader(user, slug).rows()

    def webhook_data(self):
        """That someone is away, and never why. An open sick day would give itself away by having no end."""
        from plane.utils.approvals import today_of
        from plane.utils.client_portal import person_name
        from plane.utils.time_off.away import counted_until

        return {
            "person": {"id": str(self.person_id), "name": person_name(self.person)},
            "first_day": self.first_day,
            "last_day": counted_until(self, today_of(self.person)),
            "away": self.kind.type == TimeOffType.AWAY,
        }
