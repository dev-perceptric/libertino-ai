# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

# Django imports
from django.conf import settings
from django.db import models

# Module imports
from .base import BaseModel


class Dashboard(BaseModel):
    """A page of charts that everyone on the team can open."""

    workspace = models.ForeignKey("db.Workspace", on_delete=models.CASCADE, related_name="dashboards")
    # Who made it. Empty: it came ready-made with the workspace
    owner = models.ForeignKey(
        settings.AUTH_USER_MODEL, on_delete=models.SET_NULL, related_name="dashboards", null=True, blank=True
    )
    # Empty: the ready-made dashboard, which the app names in the reader's language
    name = models.CharField(max_length=100, blank=True)
    # What each chart counts and how it looks, in the order they're shown. See ChartSerializer
    charts = models.JSONField(default=list)
    # One period and filters for every chart. Empty: each chart's own. See DashboardSerializer
    period = models.JSONField(default=dict)
    filters = models.JSONField(default=dict)

    class Meta:
        verbose_name = "Dashboard"
        verbose_name_plural = "Dashboards"
        db_table = "workspace_dashboards"
        ordering = ("created_at",)
