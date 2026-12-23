# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

# Django imports
from django.conf import settings
from django.db import models
from django.db.models import Q
from django.utils import timezone

# Module imports
from .base import BaseModel


class ProjectClosing(BaseModel):
    """A project someone closed: what its clients keep, and what comes back when it's opened again."""

    project = models.ForeignKey("db.Project", on_delete=models.CASCADE, related_name="project_closings")
    closed_by = models.ForeignKey(
        settings.AUTH_USER_MODEL, on_delete=models.SET_NULL, related_name="project_closings_closed_by", null=True
    )
    closed_at = models.DateTimeField(default=timezone.now)
    client_keeps_access = models.BooleanField(default=True)
    # {key of a check: what it needs to put things back}
    kept = models.JSONField(default=dict)
    reopened_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        related_name="project_closings_reopened_by",
        null=True,
        blank=True,
    )
    reopened_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        constraints = [
            models.UniqueConstraint(
                fields=["project"],
                condition=Q(reopened_at__isnull=True, deleted_at__isnull=True),
                name="project_closing_one_open",
            )
        ]
        verbose_name = "Project Closing"
        verbose_name_plural = "Project Closings"
        db_table = "project_closings"
        ordering = ("-closed_at",)
