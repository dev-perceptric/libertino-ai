# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

# Python imports
import uuid

# Django imports
from django.conf import settings
from django.db import models
from django.utils import timezone


def refuse_change():
    raise TypeError("History can't be changed.")


class RecordActivityQuerySet(models.QuerySet):
    def update(self, **kwargs):
        refuse_change()

    def delete(self):
        refuse_change()


class RecordActivity(models.Model):
    """One changed field of a record: who, when, from what and to what.

    Written by ``plane.utils.activity.record_activity`` and never changed afterwards. Rows of one
    change share an ``event_id``. Only deleting the whole workspace takes its history along.
    """

    id = models.UUIDField(default=uuid.uuid4, primary_key=True, editable=False)
    workspace = models.ForeignKey("db.Workspace", on_delete=models.CASCADE, related_name="record_activities")
    # Plain ids, so the history outlives the project and the record
    project_id = models.UUIDField(null=True, blank=True)
    record_type = models.CharField(max_length=40)
    record_id = models.UUIDField()
    event_id = models.UUIDField()
    verb = models.CharField(max_length=20)
    # Empty when the change isn't about one field, such as "created"
    field = models.CharField(max_length=80, blank=True)
    old_value = models.JSONField(null=True, blank=True)
    new_value = models.JSONField(null=True, blank=True)
    # Only shown to people who may see the money
    is_money = models.BooleanField(default=False)
    actor = models.ForeignKey(
        settings.AUTH_USER_MODEL, on_delete=models.SET_NULL, related_name="record_activities", null=True, blank=True
    )
    # Where the change came from: app, api, bulk, import, template or rule
    source = models.CharField(max_length=10, default="app")
    created_at = models.DateTimeField(default=timezone.now, editable=False)

    objects = RecordActivityQuerySet.as_manager()

    class Meta:
        indexes = [
            models.Index(
                fields=["workspace", "record_type", "record_id", "-created_at"], name="record_activity_record_idx"
            )
        ]
        verbose_name = "Record Activity"
        verbose_name_plural = "Record Activities"
        db_table = "record_activities"
        ordering = ("-created_at",)

    def save(self, *args, **kwargs):
        if not self._state.adding:
            refuse_change()
        super().save(*args, **kwargs)

    def delete(self, *args, **kwargs):
        refuse_change()
