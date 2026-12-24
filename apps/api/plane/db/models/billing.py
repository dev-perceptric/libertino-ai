# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""How a workspace sends invoices: who it is, where the money goes, and its tax rates."""

# Django imports
from django.db import models
from django.db.models import Q

# Module imports
from .base import BaseModel
from .record_access import rows_for_admins


class BillingSettings(BaseModel):
    workspace = models.OneToOneField("db.Workspace", on_delete=models.CASCADE, related_name="billing_settings")
    legal_name = models.CharField(max_length=200, blank=True)
    # {line1, line2, postal_code, city, region, country}
    address = models.JSONField(default=dict, blank=True)
    tax_number = models.CharField(max_length=40, blank=True)
    company_number = models.CharField(max_length=40, blank=True)
    # {holder, bank_name, iban, bic, account_number, bank_code, note}. Every change is mailed to all admins
    bank = models.JSONField(default=dict, blank=True)
    # How long clients have to pay. Empty: nobody said yet
    payment_days = models.PositiveSmallIntegerField(null=True, blank=True)
    # Someone said whether we add tax. Until then, nobody knows if an invoice without it is right
    answered_tax = models.BooleanField(default=False)
    language = models.CharField(max_length=10, default="en")
    # Whether an invoice can be grouped by person, with their names
    names_people = models.BooleanField(default=False)
    # What each new invoice starts with
    note = models.TextField(blank=True)
    email_text = models.TextField(blank=True)

    RECORD_TYPE = "billing_settings"
    RECORD_MODULE = "billing"
    PUBLISHES_EVENTS = False

    class Meta:
        verbose_name = "Billing Settings"
        verbose_name_plural = "Billing Settings"
        db_table = "billing_settings"
        ordering = ("created_at",)

    @classmethod
    def readable_by(cls, user, slug):
        return rows_for_admins(cls, user, slug)


class TaxRate(BaseModel):
    """Such as "VAT 21%". Once an invoice went out with it, its percentage stays."""

    workspace = models.ForeignKey("db.Workspace", on_delete=models.CASCADE, related_name="tax_rates")
    name = models.CharField(max_length=60)
    percent = models.DecimalField(max_digits=6, decimal_places=3)
    # Printed on the invoice, such as "VAT reverse charged"
    note = models.CharField(max_length=200, blank=True)
    is_default = models.BooleanField(default=False)
    # Can't be picked anymore. Invoices that have it keep it
    archived_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        constraints = [
            models.UniqueConstraint(
                fields=["workspace"],
                condition=Q(is_default=True, deleted_at__isnull=True),
                name="tax_rate_one_default_per_workspace",
            )
        ]
        verbose_name = "Tax Rate"
        verbose_name_plural = "Tax Rates"
        db_table = "tax_rates"
        ordering = ("created_at",)

    def __str__(self):
        return self.name
