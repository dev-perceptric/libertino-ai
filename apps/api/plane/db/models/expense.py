# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""What was bought for a client or a budget. Everything that shows expenses asks ``plane.utils.expenses`` first."""

# Django imports
from django.conf import settings
from django.db import models
from django.db.models import F, Q

# Module imports
from .base import BaseModel


class Payer(models.TextChoices):
    # Billed on top of the work, with a markup if there is one
    CLIENT = "client"
    # Part of the price that was agreed
    INCLUDED = "included"
    # The agency's own cost
    US = "us"


class Expense(BaseModel):
    workspace = models.ForeignKey("db.Workspace", on_delete=models.CASCADE, related_name="expenses")
    # Such as EXP-0001, see plane.utils.numbers
    number = models.CharField(max_length=40)
    # Empty: saved for later
    budget = models.ForeignKey("db.Budget", on_delete=models.SET_NULL, related_name="expenses", null=True, blank=True)
    service = models.ForeignKey("db.Service", on_delete=models.SET_NULL, related_name="expenses", null=True, blank=True)
    # Only as long as there's no budget, which has a client of its own
    client = models.ForeignKey(
        "db.ClientCompany", on_delete=models.SET_NULL, related_name="expenses", null=True, blank=True
    )
    # Who bought it
    person = models.ForeignKey(
        settings.AUTH_USER_MODEL, on_delete=models.SET_NULL, related_name="expenses", null=True, blank=True
    )
    date = models.DateField()
    vendor = models.CharField(max_length=255, blank=True)
    text = models.CharField(max_length=500)
    payer = models.CharField(max_length=20, choices=Payer.choices)
    # As it is on the receipt
    amount = models.DecimalField(max_digits=14, decimal_places=2)
    tax = models.DecimalField(max_digits=14, decimal_places=2, default=0)
    currency = models.CharField(max_length=3)
    # Without tax, in the currency of the budget
    net_amount = models.DecimalField(max_digits=14, decimal_places=2)
    # In percent
    markup = models.DecimalField(max_digits=6, decimal_places=2, default=0)
    # What the client pays for it, in the currency of the budget
    billable_amount = models.DecimalField(max_digits=14, decimal_places=2, default=0)
    receipt = models.ForeignKey("db.FileAsset", on_delete=models.SET_NULL, related_name="+", null=True, blank=True)
    # Whether the client can open the receipt
    show_client = models.BooleanField(default=False)

    class Meta:
        constraints = [
            # Also counts deleted ones, so a number never comes back
            models.UniqueConstraint(fields=["workspace", "number"], name="expense_unique_number_per_workspace"),
            models.CheckConstraint(
                condition=Q(service__isnull=True) | Q(budget__isnull=False), name="expense_line_needs_a_budget"
            ),
            models.CheckConstraint(
                condition=Q(client__isnull=True) | Q(budget__isnull=True), name="expense_client_or_budget"
            ),
            models.CheckConstraint(condition=Q(amount__gt=0), name="expense_amount_above_zero"),
            models.CheckConstraint(condition=Q(tax__gte=0, tax__lte=F("amount")), name="expense_tax_within_amount"),
        ]
        verbose_name = "Expense"
        verbose_name_plural = "Expenses"
        db_table = "expenses"
        ordering = ("-date", "-created_at")

    def __str__(self):
        return self.text
