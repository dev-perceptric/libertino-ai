# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""The months of a retainer, and what someone was told about the hours of a budget."""

# Django imports
from django.conf import settings
from django.db import models
from django.db.models import Q

# Module imports
from .base import BaseModel
from .budget import Budget, ExtraHours, Service, UnusedHours


class PeriodState(models.TextChoices):
    OPEN = "open"
    # Takes no time anymore, only what an admin puts there
    CLOSED = "closed"
    # The retainer was paused. The row stays, so catching up later never fills it
    SKIPPED = "skipped"


class BudgetPeriod(BaseModel):
    """One stretch of a retainer: a week, month, quarter or year of the calendar."""

    budget = models.ForeignKey(Budget, on_delete=models.CASCADE, related_name="periods")
    # Both days are included
    starts_on = models.DateField()
    ends_on = models.DateField()
    state = models.CharField(max_length=10, choices=PeriodState.choices, default=PeriodState.OPEN)
    # Invoiced as extra hours that aren't extra anymore, when the owner last heard about it
    told_too_much = models.DecimalField(max_digits=14, decimal_places=2, null=True, blank=True)

    class Meta:
        constraints = [
            models.UniqueConstraint(
                fields=["budget", "starts_on"],
                condition=Q(deleted_at__isnull=True),
                name="budget_period_unique_start_when_deleted_at_null",
            )
        ]
        indexes = [models.Index(fields=["state", "ends_on"], name="budget_period_state_end_idx")]
        verbose_name = "Budget Period"
        verbose_name_plural = "Budget Periods"
        db_table = "budget_periods"
        ordering = ("starts_on",)


class ServicePeriod(BaseModel):
    """What one line of a retainer comes to in one period, so a later change never touches an earlier one.

    How many hours roll over isn't stored. It's worked out from the time each time, see ``plane.utils.rollover``.
    """

    service = models.ForeignKey(Service, on_delete=models.CASCADE, related_name="periods")
    period = models.ForeignKey(BudgetPeriod, on_delete=models.CASCADE, related_name="lines")
    quantity = models.DecimalField(max_digits=10, decimal_places=2, null=True, blank=True)
    # Filled in with the client's rate when the line has none, so a new rate starts with the next period
    price = models.DecimalField(max_digits=14, decimal_places=2, null=True, blank=True)
    discount = models.DecimalField(max_digits=5, decimal_places=2, default=0)
    unused = models.CharField(max_length=20, choices=UnusedHours.choices, default=UnusedHours.END)
    unused_lasts = models.PositiveSmallIntegerField(null=True, blank=True)
    extra = models.CharField(max_length=20, choices=ExtraHours.choices, default=ExtraHours.GIVEN_AWAY)
    # The hours carried into this period, when someone set them by hand. Below zero they're taken off
    corrected_minutes = models.IntegerField(null=True, blank=True)
    correction_note = models.CharField(max_length=500, blank=True)
    corrected_by = models.ForeignKey(
        settings.AUTH_USER_MODEL, on_delete=models.SET_NULL, related_name="corrected_periods", null=True, blank=True
    )
    corrected_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        constraints = [
            models.UniqueConstraint(
                fields=["service", "period"],
                condition=Q(deleted_at__isnull=True),
                name="service_period_unique_when_deleted_at_null",
            )
        ]
        verbose_name = "Budget Line Period"
        verbose_name_plural = "Budget Line Periods"
        db_table = "service_periods"
        ordering = ("created_at",)


class BudgetWarning(BaseModel):
    """Whether a level was reached, so each message goes out once until use has dropped below it again."""

    budget = models.ForeignKey(Budget, on_delete=models.CASCADE, related_name="warnings")
    # Empty: the message for the client, which is about the whole budget
    service = models.ForeignKey(Service, on_delete=models.CASCADE, related_name="warnings", null=True, blank=True)
    # Empty: a one-off budget
    period = models.ForeignKey(BudgetPeriod, on_delete=models.CASCADE, related_name="warnings", null=True, blank=True)
    # 1 is the budget's first percentage, 2 the second
    level = models.PositiveSmallIntegerField()
    is_reached = models.BooleanField(default=False)
    # Empty: nobody was told, for example because a higher message went out
    sent_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        constraints = [
            models.UniqueConstraint(
                fields=["budget", "service", "period", "level"],
                condition=Q(deleted_at__isnull=True),
                nulls_distinct=False,
                name="budget_warning_unique_level_when_deleted_at_null",
            )
        ]
        verbose_name = "Budget Warning"
        verbose_name_plural = "Budget Warnings"
        db_table = "budget_warnings"
        ordering = ("created_at",)
