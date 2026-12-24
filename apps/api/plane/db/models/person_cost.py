# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""What an hour of each person costs the agency. Only people who see all money read it, see ``plane.utils.money``."""

# Django imports
from django.conf import settings
from django.db import models
from django.db.models import Q

# Module imports
from .base import BaseModel


class PersonCost(BaseModel):
    """What an hour of someone costs from a day on. A raise is a new row, so earlier work keeps the old one."""

    RECORD_TYPE = "person_cost"
    RECORD_MODULE = "budgets"
    # These never leave the app
    PUBLISHES_EVENTS = False

    workspace = models.ForeignKey("db.Workspace", on_delete=models.CASCADE, related_name="person_costs")
    person = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="hourly_costs")
    amount = models.DecimalField(max_digits=14, decimal_places=2)
    # The one of the workspace when it was typed
    currency = models.CharField(max_length=3)
    # Empty: from the start
    starts_on = models.DateField(null=True, blank=True)

    class Meta:
        constraints = [
            models.UniqueConstraint(
                fields=["workspace", "person", "starts_on"],
                condition=Q(deleted_at__isnull=True),
                nulls_distinct=False,
                name="person_cost_unique_day_when_deleted_at_null",
            ),
            models.CheckConstraint(condition=Q(amount__gte=0), name="person_cost_not_below_zero"),
        ]
        verbose_name = "Person Cost"
        verbose_name_plural = "Person Costs"
        db_table = "person_costs"
        ordering = ("-starts_on", "-created_at")

    @classmethod
    def readable_by(cls, user, slug):
        from plane.utils.money import Money

        rows = cls.objects.filter(workspace__slug=slug)
        return rows if Money(user, slug).sees_all else rows.none()

    def shows_money_to(self, user):
        from plane.utils.money import Money

        return Money(user, self.workspace.slug).sees_all


class CostSettings(BaseModel):
    """One for each workspace that changed something."""

    workspace = models.ForeignKey("db.Workspace", on_delete=models.CASCADE, related_name="cost_settings")
    # Whether everyone can read what they cost themselves
    people_see_own = models.BooleanField(default=False)

    class Meta:
        constraints = [
            models.UniqueConstraint(
                fields=["workspace"],
                condition=Q(deleted_at__isnull=True),
                name="cost_settings_unique_when_deleted_at_null",
            )
        ]
        verbose_name = "Cost Settings"
        verbose_name_plural = "Cost Settings"
        db_table = "cost_settings"
        ordering = ("created_at",)
