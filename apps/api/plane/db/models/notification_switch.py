# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

# Django imports
from django.conf import settings
from django.db import models
from django.db.models import Q

# Module imports
from .base import BaseModel


class NotificationSwitch(BaseModel):
    """How someone wants to hear about one part of the app. Without a row, in the app and by email."""

    workspace = models.ForeignKey("db.Workspace", on_delete=models.CASCADE, related_name="notification_switches")
    user = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="notification_switches")
    module = models.CharField(max_length=32)
    in_app = models.BooleanField(default=True)
    email = models.BooleanField(default=True)

    class Meta:
        constraints = [
            models.UniqueConstraint(
                fields=["workspace", "user", "module"],
                condition=Q(deleted_at__isnull=True),
                name="notification_switch_unique_when_deleted_at_null",
            )
        ]
        verbose_name = "Notification Switch"
        verbose_name_plural = "Notification Switches"
        db_table = "notification_switches"
        ordering = ("created_at",)
