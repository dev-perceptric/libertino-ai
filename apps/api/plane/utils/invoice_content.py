# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""The document itself: what the page, the PDF and the client get of an invoice, all from the same fields.

Of a draft it's made on each read. When it's sent, it's kept on the invoice for good.
"""

# Python imports
from collections import defaultdict

# Module imports
from plane.db.models import BillingSettings, Budget, ClientSees, TimeEntry
from plane.utils.billing import billing_settings, full_address
from plane.utils.budget import ZERO, round_money
from plane.utils.client_portal import visible_client_items
from plane.utils.invoice_files import file_refs
from plane.utils.invoices import LiveDraft
from plane.utils.payments import credit_of
from plane.utils.portal_budget import client_time_data


def plain_number(value) -> str | None:
    """Without zeros that say nothing: "21", "7.5"."""
    return None if value is None else f"{value.normalize():f}"


def _day(value) -> str | None:
    return value.isoformat() if value else None


def credit_for(invoice, total):
    """What comes off an invoice from the client's credit when it's sent. ``total`` is what it comes to.

    One that replaces another takes over what was paid on that one, so it leaves the credit alone.
    """
    if invoice.is_credit or invoice.replaces_id or not invoice.uses_credit or total <= 0:
        return ZERO
    return min(credit_of(invoice.client_id, invoice.currency), total)


def draft_content(invoice, live: LiveDraft, settings: BillingSettings | None = None) -> dict:
    credit = credit_for(invoice, live.total)
    return _content(invoice, live, "", invoice.date, invoice.due_date, settings, credit)


def frozen_content(invoice, live: LiveDraft, number, date, due_date, settings=None, credit=ZERO) -> dict:
    """What's sent, with its number and dates. ``credit`` comes off: the client's, or what was paid on the invoice
    that this one replaces."""
    return _content(invoice, live, number, date, due_date, settings, credit)


def _content(invoice, live, number, date, due_date, settings, credit) -> dict:
    settings = settings or billing_settings(invoice.workspace)
    client, currency = invoice.client, invoice.currency
    # A credit note says how much comes off. Its amounts are below zero everywhere else
    sign = -1 if invoice.is_credit else 1

    def amount(value):
        return None if value is None else str(round_money(sign * value, currency))

    lines = [line for line in live.lines if not line.is_empty]
    return {
        "kind": str(invoice.kind),
        "number": number,
        "date": _day(date),
        "due_date": _day(due_date),
        "language": client.language or settings.language,
        "currency": currency,
        "seller": {
            "name": settings.legal_name or invoice.workspace.name,
            "address": full_address(settings.address),
            "tax_number": settings.tax_number,
            "company_number": settings.company_number,
            "bank": settings.bank,
        },
        "buyer": {
            "name": client.legal_name or client.name,
            "address": full_address(client.billing_address),
            "tax_number": client.tax_number,
            "company_number": client.company_number,
        },
        "reference": invoice.reference,
        "po_number": invoice.po_number,
        "note": invoice.note,
        "period": invoice.credits.content.get("period") if invoice.credits else _period(lines),
        "corrects": {"number": invoice.credits.number, "date": _day(invoice.credits.date)} if invoice.credits else None,
        "lines": [
            {
                "text": line.text,
                "minutes": sign * line.minutes,
                "quantity": plain_number(line.quantity),
                "unit": line.line.unit,
                # What one unit costs is above zero, also on a credit note
                "price": None if line.price is None else str(round_money(line.price, currency)),
                "discount": f"{line.line.discount:.2f}",
                "tax_percent": plain_number(line.line.tax_rate.percent) if line.line.tax_rate else None,
                "amount": amount(line.amount),
            }
            for line in lines
        ],
        "subtotal": amount(live.subtotal),
        "taxes": [
            {
                "name": tax.name,
                "percent": plain_number(tax.percent),
                "note": tax.note,
                "subtotal": amount(tax.subtotal),
                "amount": amount(tax.amount),
            }
            for tax in live.taxes
        ],
        "total": amount(live.total),
        # Only with credit. Invoices from before don't have these two either
        **({"credit_used": amount(credit), "to_pay": amount(live.total - credit)} if credit else {}),
        "files": file_refs(invoice),
        "hours": None if invoice.is_credit else _hours(invoice, lines),
    }


def _hours(invoice, lines) -> list[dict] | None:
    """What the hours on it went to, by date. Each budget has its own rules for what a client reads of them.

    Empty when it isn't with the invoice. What's behind a fixed price never is.
    """
    lines = [line for line in lines if line.is_hours and line.line.budget_id]
    budgets = Budget.objects.in_bulk({line.line.budget_id for line in lines})
    is_shared = all(budget.client_sees != ClientSees.NOTHING for budget in budgets.values())
    if not budgets or not (is_shared if invoice.shows_hours is None else invoice.shows_hours):
        return None
    minutes = defaultdict(int)
    # An entry that's cut at a ceiling can be on two lines
    for line in lines:
        for row in line.rows:
            if row.entry:
                minutes[row.entry.id, line.line.budget_id] += row.minutes
    entries = TimeEntry.objects.select_related("service", "user").in_bulk({entry_id for entry_id, _ in minutes})
    issue_ids = {entry.issue_id for entry in entries.values() if entry.issue_id}
    shared = visible_client_items([invoice.client_id]).filter(issue_id__in=issue_ids)
    items = {item.issue_id: item for item in shared}
    found = [
        (entries[entry_id], number, budgets[budget_id])
        for (entry_id, budget_id), number in minutes.items()
        if number and entry_id in entries
    ]
    found.sort(key=lambda row: (row[0].date, row[0].created_at, row[0].id))
    return [_hours_row(client_time_data(entry, number, budget, items), budget) for entry, number, budget in found]


def _hours_row(data, budget) -> dict:
    # Names and notes may still be on from when the budget was shared
    more = () if budget.client_sees == ClientSees.NOTHING else ("person", "note")
    return {
        "date": _day(data["date"]),
        "text": data["work_item"] or "Other work",
        "minutes": data["minutes"],
        **{key: data[key] for key in more if key in data},
    }


def _period(lines) -> dict | None:
    """The first and last day of the work on it."""
    days = [row.entry.date for line in lines for row in line.rows if row.entry and row.minutes]
    return {"from": _day(min(days)), "to": _day(max(days))} if days else None
