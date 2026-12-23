# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""What can't change anymore because it's on an invoice. A draft follows its hours, so it locks none.

Hours that were credited to bill again are free again. Hours that were given away aren't: they were invoiced.
"""

# Python imports
from collections import defaultdict
from datetime import date
from uuid import UUID

# Django imports
from django.db.models import Sum

# Third party imports
from rest_framework import serializers

# Module imports
from plane.db.models import Invoice, InvoiceKind, InvoiceLine, InvoiceTime
from plane.utils.budget import ZERO


def refuse(message, **extra):
    raise serializers.ValidationError({"error": message, **extra})


def invoiced_on(entries) -> dict[UUID, Invoice]:
    """The sent invoice each of these entries is on, by entry id. Entries that can still change are left out.

    Takes one query.
    """
    rows = InvoiceTime.objects.filter(
        entry__in=[entry.id for entry in entries], line__invoice__sent_at__isnull=False
    ).select_related("line__invoice")
    minutes, found = defaultdict(int), {}
    for row in rows.order_by("line__invoice__sent_at"):
        minutes[row.entry_id] += row.minutes
        if row.line.invoice.kind == InvoiceKind.INVOICE and row.minutes:
            found[row.entry_id] = row.line.invoice
    return {entry_id: invoice for entry_id, invoice in found.items() if minutes[entry_id] > 0}


def check_not_invoiced(entries, money) -> None:
    """Refuse a change to hours that were invoiced. The caller holds the lock on them."""
    entries = list(entries)
    found = invoiced_on(entries)
    entry = next((entry for entry in entries if entry.id in found), None)
    if entry is None:
        return
    if entry.service and money.sees(entry.service.budget):
        number = found[entry.id].number
        refuse(f"These hours are on invoice {number}, so they stay as they are. Credit it first if they're wrong.")
    refuse("These hours are on an invoice, so they stay as they are. Ask an admin if they're wrong.")


def invoiced_months(budget, service=None) -> dict[date, bool]:
    """The first day of each period of a retainer with something on an invoice, and whether that was sent.

    A period that was credited to bill again isn't in it.
    """
    rows = InvoiceTime.objects.filter(
        service__budget=budget,
        line__month__isnull=False,
        **({"service": service} if service else {}),
    )
    drafts = rows.filter(line__invoice__sent_at__isnull=True).order_by().values_list("line__month", flat=True)
    found = {month: False for month in drafts.distinct()}
    sent = rows.filter(line__invoice__sent_at__isnull=False).order_by().values_list("line__month")
    for month, minutes, usual in sent.annotate(Sum("minutes"), Sum("usual")):
        if minutes or usual:
            found[month] = True
    return found


def _check_drafts(lines) -> None:
    line = lines.filter(invoice__sent_at__isnull=True).select_related("invoice__client").first()
    if line:
        refuse(f"This is on a draft invoice for {line.invoice.client.name}. Delete the draft first.")


def check_can_delete_budget(budget) -> None:
    lines = InvoiceLine.objects.filter(budget=budget)
    if lines.filter(invoice__sent_at__isnull=False).exists():
        refuse("This budget is on an invoice, so it can't be deleted. Finish it instead.")
    _check_drafts(lines)


def lines_with(service):
    """The invoice lines with something of this budget line on them."""
    return InvoiceLine.objects.filter(times__service=service, times__deleted_at__isnull=True).distinct()


def check_can_delete_line(service) -> None:
    lines = lines_with(service)
    if lines.filter(invoice__sent_at__isnull=False).exists():
        refuse("This line is on an invoice. Close it instead.")
    _check_drafts(lines)


def check_can_bill_otherwise(service) -> None:
    """Whether a line can be billed in another way, or in another unit. What was invoiced was counted in the old one."""
    sent = InvoiceTime.objects.filter(service=service, line__invoice__sent_at__isnull=False)
    left = sent.aggregate(minutes=Sum("minutes", default=0), usual=Sum("usual", default=ZERO))
    if left["minutes"] or left["usual"]:
        refuse("This line was invoiced. Close it, and add a new one instead.")
    _check_drafts(lines_with(service))


def check_can_change_client(budget, field) -> None:
    if InvoiceLine.objects.filter(budget=budget).exists():
        refuse("This budget is on an invoice, so its client and currency stay.", field=field)
