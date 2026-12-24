# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""The files a bookkeeper gets: invoices, tax and payments of a period, with all PDFs."""

# Django imports
from django.conf import settings
from django.db import models

# Module imports
from .base import BaseModel


class ExportState(models.TextChoices):
    MAKING = "making"
    READY = "ready"
    FAILED = "failed"


class InvoiceExport(BaseModel):
    workspace = models.ForeignKey("db.Workspace", on_delete=models.CASCADE, related_name="invoice_exports")
    made_by = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="invoice_exports")
    first_day = models.DateField()
    last_day = models.DateField()
    state = models.CharField(max_length=10, choices=ExportState.choices, default=ExportState.MAKING)
    # Deleted after a week
    asset = models.ForeignKey(
        "db.FileAsset", on_delete=models.SET_NULL, related_name="invoice_exports", null=True, blank=True
    )
    invoice_count = models.PositiveIntegerField(default=0)

    class Meta:
        verbose_name = "Invoice Export"
        verbose_name_plural = "Invoice Exports"
        db_table = "invoice_exports"
        ordering = ("-created_at",)
