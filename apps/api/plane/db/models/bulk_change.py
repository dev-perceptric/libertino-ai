# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

# Django imports
from django.conf import settings
from django.db import models

# Module imports
from .base import BaseModel


class BulkChangeKind(models.TextChoices):
    SET = "set"
    MOVE_DATES = "move_dates"
    COPY = "copy"
    MOVE = "move"


class BulkChangeState(models.TextChoices):
    WAITING = "waiting"
    RUNNING = "running"
    DONE = "done"
    # Stopped halfway. What's done can still be undone
    FAILED = "failed"
    UNDOING = "undoing"
    UNDONE = "undone"


class BulkChange(BaseModel):
    """One change to many work items, with what each of them was before, so it can be undone as a whole."""

    workspace = models.ForeignKey("db.Workspace", on_delete=models.CASCADE, related_name="bulk_changes")
    actor = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="bulk_changes")
    kind = models.CharField(max_length=20, choices=BulkChangeKind.choices)
    state = models.CharField(max_length=20, choices=BulkChangeState.choices, default=BulkChangeState.WAITING)
    # What was asked for, after checking it. Ids are strings
    request = models.JSONField(default=dict)
    # The work items to change, in this order
    issue_ids = models.JSONField(default=list)
    # [{id, reason}]
    skipped = models.JSONField(default=list)
    # One per changed work item, see plane.utils.bulk_changes
    results = models.JSONField(default=list)
    # Work items the undo left alone, at least partly, because someone changed them since
    kept = models.PositiveIntegerField(default=0)
    error = models.CharField(max_length=255, blank=True)
    finished_at = models.DateTimeField(null=True, blank=True)
    undone_at = models.DateTimeField(null=True, blank=True)
    # When the email to the clients was settled
    clients_told_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        verbose_name = "Bulk Change"
        verbose_name_plural = "Bulk Changes"
        db_table = "bulk_changes"
        ordering = ("-created_at",)
