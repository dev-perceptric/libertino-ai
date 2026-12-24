# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

# Django imports
from django.db import models
from django.db.models import Q

# Module imports
from .base import BaseModel


class ReportingSettings(BaseModel):
    """What was set up for the reports of a workspace."""

    workspace = models.ForeignKey("db.Workspace", on_delete=models.CASCADE, related_name="reporting_settings")
    # It was made once. Someone who deletes it doesn't get it back
    has_money_dashboard = models.BooleanField(default=False)

    class Meta:
        constraints = [
            models.UniqueConstraint(
                fields=["workspace"],
                condition=Q(deleted_at__isnull=True),
                name="reporting_settings_one_per_workspace_when_deleted_at_null",
            )
        ]
        verbose_name = "Reporting Settings"
        verbose_name_plural = "Reporting Settings"
        db_table = "reporting_settings"
        ordering = ("created_at",)
