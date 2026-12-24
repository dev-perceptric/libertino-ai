# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""How a fixed price is paid in parts, such as half at the start and half at launch."""

# Django imports
from django.db import models
from django.db.models import Q

# Module imports
from .base import BaseModel


class PartWhen(models.TextChoices):
    DATE = "date"
    MILESTONE = "milestone"
    # Someone says when
    CLICK = "click"


class PaymentPlanPart(BaseModel):
    """One part. Whether it's billed and paid is worked out from the invoice line it's on."""

    workspace = models.ForeignKey("db.Workspace", on_delete=models.CASCADE, related_name="payment_plan_parts")
    service = models.ForeignKey("db.Service", on_delete=models.CASCADE, related_name="payment_plan")
    text = models.CharField(max_length=200)
    # In percent. Empty: an amount was typed
    share = models.DecimalField(max_digits=5, decimal_places=2, null=True, blank=True)
    amount = models.DecimalField(max_digits=14, decimal_places=2)
    when = models.CharField(max_length=10, choices=PartWhen.choices, default=PartWhen.CLICK)
    on = models.DateField(null=True, blank=True)
    milestone = models.ForeignKey(
        "db.Milestone", on_delete=models.SET_NULL, related_name="payment_plan_parts", null=True, blank=True
    )
    invoice_line = models.ForeignKey(
        "db.InvoiceLine", on_delete=models.SET_NULL, related_name="plan_parts", null=True, blank=True
    )
    # Why the owner was told that no draft was made, so they hear it once
    told = models.CharField(max_length=60, blank=True)
    sort_order = models.FloatField(default=0)

    class Meta:
        constraints = [models.CheckConstraint(condition=Q(amount__gt=0), name="payment_plan_part_above_zero")]
        verbose_name = "Payment Plan Part"
        verbose_name_plural = "Payment Plan Parts"
        db_table = "payment_plan_parts"
        ordering = ("sort_order", "created_at")
