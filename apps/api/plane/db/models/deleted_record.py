# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

# Django imports
from django.db import models

# Module imports
from .base import BaseModel


class DeletedRecord(BaseModel):
    """What it takes to bring back something that was deleted. ``created_by`` deleted it, at ``created_at``.

    It holds ids and nothing else. Someone who asks to be forgotten can't be found in here, so no names or addresses.
    """

    workspace = models.ForeignKey("db.Workspace", on_delete=models.CASCADE, related_name="deleted_records")
    # As in the history: "client", "deal"
    record_type = models.CharField(max_length=30)
    record_id = models.UUIDField()
    # What pointed to it and doesn't anymore: [{"model": "timeentry", "field": "service", "value": id, "ids": [ids]}]
    links = models.JSONField(default=list)

    class Meta:
        verbose_name = "Deleted Record"
        verbose_name_plural = "Deleted Records"
        db_table = "deleted_records"
        ordering = ("-created_at",)
        indexes = [models.Index(fields=["workspace", "-created_at"], name="deleted_record_newest_idx")]
