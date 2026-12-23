# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

# Django imports
from django.db import models
from django.db.models import Q

# Module imports
from .base import BaseModel


class WorkspaceModule(BaseModel):
    """Whether a part of the app is turned on. Without a row, the default in ``plane.utils.modules`` counts."""

    workspace = models.ForeignKey("db.Workspace", on_delete=models.CASCADE, related_name="workspace_modules")
    module = models.CharField(max_length=32)
    is_on = models.BooleanField()

    class Meta:
        constraints = [
            models.UniqueConstraint(
                fields=["workspace", "module"],
                condition=Q(deleted_at__isnull=True),
                name="workspace_module_unique_when_deleted_at_null",
            )
        ]
        verbose_name = "Workspace Module"
        verbose_name_plural = "Workspace Modules"
        db_table = "workspace_modules"
        ordering = ("created_at",)
