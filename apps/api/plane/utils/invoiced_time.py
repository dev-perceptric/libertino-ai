# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Hours that can't change anymore because they're on an invoice. A draft follows its hours, so it locks none.

Hours that were credited to bill again are free again. Hours that were given away aren't: they were invoiced.
"""

# Python imports
from collections import defaultdict
from uuid import UUID

# Module imports
from plane.db.models import Invoice, InvoiceKind, InvoiceTime
from plane.utils.money import Money
from plane.utils.time_locks import COUNTS, KEYS, Lock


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


def invoiced_locks(entries, user) -> dict[UUID, Lock]:
    """Only their note can still change. Someone who sees the money of the budget also hears which invoice it is."""
    entries = list(entries)
    found = invoiced_on(entries)
    if not found:
        return {}
    money = Money(user, entries[0].workspace.slug)
    return {
        entry.id: _lock(found[entry.id] if entry.service and money.sees(entry.service.budget) else None)
        for entry in entries
        if entry.id in found
    }


def _lock(invoice) -> Lock:
    if invoice is None:
        text = "This time is on an invoice your client has, so only the note can change."
        opens = "Ask an admin if the hours are wrong."
        return Lock("invoiced", text, opens, COUNTS, f"{KEYS}.invoiced", f"{KEYS}.ask_if_wrong")
    text = f"This time is on {invoice.number}, so only the note can change."
    params = {"number": invoice.number, "invoice_id": str(invoice.id)}
    keys = f"{KEYS}.invoiced_number", f"{KEYS}.credit_first"
    return Lock("invoiced", text, "Credit the invoice first if the hours are wrong.", COUNTS, *keys, params)
