# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Reminders about invoices: the plan, and what's planned for each invoice."""

# Django imports
from django.conf import settings
from django.db import models
from django.db.models import Q

# Module imports
from .base import BaseModel


class ReminderPlan(BaseModel):
    """When clients are reminded, and with what words. Changing it changes invoices that are sent after that."""

    RECORD_TYPE = "reminder_plan"
    RECORD_MODULE = "billing"
    PUBLISHES_EVENTS = False

    workspace = models.ForeignKey("db.Workspace", on_delete=models.CASCADE, related_name="reminder_plans")
    name = models.CharField(max_length=120)
    # For every client without a plan of their own
    is_default = models.BooleanField(default=False)
    # Someone looks at each before it goes
    asks_first = models.BooleanField(default=False)
    # [{"days": -3, "subject": "…", "text": "…"}], where days count from the due date
    steps = models.JSONField(default=list, blank=True)

    class Meta:
        constraints = [
            models.UniqueConstraint(
                fields=["workspace"],
                condition=Q(is_default=True, deleted_at__isnull=True),
                name="reminder_plan_one_default_per_workspace",
            )
        ]
        verbose_name = "Reminder Plan"
        verbose_name_plural = "Reminder Plans"
        db_table = "reminder_plans"
        ordering = ("created_at",)

    def __str__(self):
        return self.name

    @classmethod
    def readable_by(cls, user, slug):
        """Whoever sees invoices reads the plans."""
        from plane.utils.money import Money

        plans = cls.objects.filter(workspace__slug=slug)
        return plans if Money(user, slug).sees_some else plans.none()


class ReminderState(models.TextChoices):
    PLANNED = "planned"
    # Someone has to look at it first
    WAITING = "waiting"
    SENT = "sent"
    SKIPPED = "skipped"


class ReminderReason(models.TextChoices):
    """Why one was skipped."""

    PERSON = "person"
    PAID = "paid"
    ON_ITS_WAY = "on_its_way"
    CREDITED = "credited"
    PAUSED = "paused"
    PASSED = "passed"
    NO_ADDRESS = "no_address"


class InvoiceReminder(BaseModel):
    workspace = models.ForeignKey("db.Workspace", on_delete=models.CASCADE, related_name="invoice_reminders")
    invoice = models.ForeignKey("db.Invoice", on_delete=models.CASCADE, related_name="reminders")
    # From the due date. Empty: someone sent one by hand
    days = models.IntegerField(null=True, blank=True)
    # The working day it goes out
    on = models.DateField()
    subject = models.CharField(max_length=200)
    text = models.TextField()
    # As the plan was on the day the invoice went out
    asks_first = models.BooleanField(default=False)
    state = models.CharField(max_length=10, choices=ReminderState.choices, default=ReminderState.PLANNED)
    reason = models.CharField(max_length=20, choices=ReminderReason.choices, blank=True)
    # What was left to pay when it went
    amount = models.DecimalField(max_digits=14, decimal_places=2, null=True, blank=True)
    sent_at = models.DateTimeField(null=True, blank=True)
    # Empty: it went by itself
    by = models.ForeignKey(
        settings.AUTH_USER_MODEL, on_delete=models.SET_NULL, related_name="sent_reminders", null=True, blank=True
    )

    class Meta:
        constraints = [
            models.UniqueConstraint(
                fields=["invoice", "days"], condition=Q(deleted_at__isnull=True), name="invoice_reminder_unique_days"
            )
        ]
        indexes = [models.Index(fields=["state", "on"], name="invoice_reminder_state_idx")]
        verbose_name = "Invoice Reminder"
        verbose_name_plural = "Invoice Reminders"
        db_table = "invoice_reminders"
        ordering = ("on", "created_at")
