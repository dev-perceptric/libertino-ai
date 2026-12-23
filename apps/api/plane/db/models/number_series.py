# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

# Django imports
from django.db import models
from django.db.models import Q

# Module imports
from .base import BaseModel


class NumberSeries(BaseModel):
    """Counts one kind of document, such as invoices. Take numbers with ``plane.utils.numbers.next_number``."""

    workspace = models.ForeignKey("db.Workspace", on_delete=models.CASCADE, related_name="number_series")
    series = models.CharField(max_length=20)
    prefix = models.CharField(max_length=8)
    next_number = models.PositiveIntegerField(default=1)
    has_year = models.BooleanField(default=False)
    restarts_yearly = models.BooleanField(default=False)
    # Years up to and including this one still count on ``next_number``
    restarts_from = models.PositiveSmallIntegerField(default=0)
    # The next number of each later year: {"2027": 4}
    next_by_year = models.JSONField(default=dict, blank=True)

    class Meta:
        constraints = [
            models.UniqueConstraint(
                fields=["workspace", "series"],
                condition=Q(deleted_at__isnull=True),
                name="number_series_unique_when_deleted_at_null",
            ),
            # Without the year in the number, a restart would use numbers twice
            models.CheckConstraint(
                condition=Q(restarts_yearly=False) | Q(has_year=True), name="number_series_restart_needs_year"
            ),
        ]
        verbose_name = "Number Series"
        verbose_name_plural = "Number Series"
        db_table = "number_series"
        ordering = ("created_at",)

    RECORD_TYPE = "number_series"
    PUBLISHES_EVENTS = False

    @classmethod
    def readable_by(cls, user, slug):
        """Admins only."""
        return cls.objects.filter(
            workspace__slug=slug,
            workspace__workspace_member__member=user,
            workspace__workspace_member__role=20,
            workspace__workspace_member__is_active=True,
        )
