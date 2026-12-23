# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

# Django imports
from django.conf import settings
from django.db import models
from django.db.models import F, Q

# Module imports
from .base import BaseModel
from .record_access import rows_for_admins


class ApprovalState(models.TextChoices):
    WAITING = "waiting"
    APPROVED = "approved"
    SENT_BACK = "sent_back"
    WITHDRAWN = "withdrawn"


class Approval(BaseModel):
    """Someone's yes or no to a record. The rules are in ``plane.utils.approvals``.

    Asking again after it was sent back makes a new row, so the earlier answer stays.
    """

    workspace = models.ForeignKey("db.Workspace", on_delete=models.CASCADE, related_name="approvals")
    # The key of an ApprovalKind
    kind = models.CharField(max_length=32)
    record_id = models.UUIDField()
    person = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="approvals_person")
    # Who the record itself names, such as the owner of a budget. They decide when the person has no manager
    approver = models.ForeignKey(
        settings.AUTH_USER_MODEL, on_delete=models.SET_NULL, related_name="approvals_approver", null=True, blank=True
    )
    state = models.CharField(max_length=20, choices=ApprovalState.choices, default=ApprovalState.WAITING)
    note = models.TextField(blank=True)
    decided_by = models.ForeignKey(
        settings.AUTH_USER_MODEL, on_delete=models.SET_NULL, related_name="approvals_decided_by", null=True, blank=True
    )
    decided_at = models.DateTimeField(null=True, blank=True)
    # When the admins heard that this waits too long
    reminded_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        constraints = [
            models.UniqueConstraint(
                fields=["workspace", "kind", "record_id"],
                condition=Q(deleted_at__isnull=True, state="waiting"),
                name="approval_one_waiting_when_deleted_at_null",
            )
        ]
        indexes = [
            models.Index(fields=["workspace", "state"], name="approval_workspace_state_idx"),
            # A module answers by its record, without the workspace
            models.Index(fields=["record_id"], name="approval_record_idx"),
        ]
        verbose_name = "Approval"
        verbose_name_plural = "Approvals"
        db_table = "approvals"
        ordering = ("created_at",)


class ApprovalSetting(BaseModel):
    """Whether a kind of record needs a yes. Off until an admin turns it on."""

    workspace = models.ForeignKey("db.Workspace", on_delete=models.CASCADE, related_name="approval_settings")
    kind = models.CharField(max_length=32)
    is_on = models.BooleanField(default=False)

    class Meta:
        constraints = [
            models.UniqueConstraint(
                fields=["workspace", "kind"],
                condition=Q(deleted_at__isnull=True),
                name="approval_setting_unique_when_deleted_at_null",
            )
        ]
        verbose_name = "Approval Setting"
        verbose_name_plural = "Approval Settings"
        db_table = "approval_settings"
        ordering = ("created_at",)

    RECORD_TYPE = "approval_setting"
    PUBLISHES_EVENTS = False

    @classmethod
    def readable_by(cls, user, slug):
        return rows_for_admins(cls, user, slug)


class ApprovalStandIn(BaseModel):
    """Who decides for someone while they're away. The first and last day are both included."""

    workspace = models.ForeignKey("db.Workspace", on_delete=models.CASCADE, related_name="approval_stand_ins")
    person = models.ForeignKey(
        settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="approval_stand_ins_person"
    )
    stand_in = models.ForeignKey(
        settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="approval_stand_ins_stand_in"
    )
    first_day = models.DateField()
    last_day = models.DateField()

    class Meta:
        constraints = [
            models.UniqueConstraint(
                fields=["workspace", "person"],
                condition=Q(deleted_at__isnull=True),
                name="approval_stand_in_unique_when_deleted_at_null",
            ),
            models.CheckConstraint(condition=Q(first_day__lte=F("last_day")), name="approval_stand_in_days_in_order"),
        ]
        verbose_name = "Approval Stand In"
        verbose_name_plural = "Approval Stand Ins"
        db_table = "approval_stand_ins"
        ordering = ("created_at",)

    RECORD_TYPE = "approval_stand_in"
    PUBLISHES_EVENTS = False

    @classmethod
    def readable_by(cls, user, slug):
        """Admins read everyone's, members their own."""
        return cls.objects.filter(Q(pk__in=rows_for_admins(cls, user, slug)) | Q(person=user), workspace__slug=slug)
