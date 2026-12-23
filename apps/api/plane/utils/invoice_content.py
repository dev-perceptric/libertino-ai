# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""The document itself: what the page, the PDF and the client get of an invoice, all from the same fields.

Of a draft it's made on each read. When it's sent, it's kept on the invoice for good.
"""

# Module imports
from plane.db.models import BillingSettings
from plane.utils.billing import billing_settings, full_address
from plane.utils.budget import round_money
from plane.utils.invoice_files import file_refs
from plane.utils.invoices import LiveDraft


def plain_number(value) -> str | None:
    """Without zeros that say nothing: "21", "7.5"."""
    return None if value is None else f"{value.normalize():f}"


def _day(value) -> str | None:
    return value.isoformat() if value else None


def draft_content(invoice, live: LiveDraft, settings: BillingSettings | None = None) -> dict:
    return _content(invoice, live, "", invoice.date, invoice.due_date, settings)


def frozen_content(invoice, live: LiveDraft, number, date, due_date, settings=None) -> dict:
    """What's sent, with its number and dates."""
    return _content(invoice, live, number, date, due_date, settings)


def _content(invoice, live, number, date, due_date, settings) -> dict:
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
                "text": line.line.text,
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
        "files": file_refs(invoice),
    }


def _period(lines) -> dict | None:
    """The first and last day of the work on it."""
    days = [row.entry.date for line in lines for row in line.rows if row.entry and row.minutes]
    return {"from": _day(min(days)), "to": _day(max(days))} if days else None
