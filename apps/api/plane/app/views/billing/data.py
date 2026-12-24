# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""How the team reads an invoice."""

# Django imports
from django.db.models import Prefetch

# Module imports
from plane.app.views.budget.base import amount_text
from plane.bgtasks.invoice_task import link_path
from plane.db.models import Budget, Invoice, InvoiceLine, InvoiceState
from plane.utils.billing import billing_settings, contact_ref, invoice_contacts
from plane.utils.budget import ZERO, add_up
from plane.utils.budget_periods import today_in
from plane.utils.client_portal import person_name
from plane.utils.invoice_content import draft_content, plain_number
from plane.utils.invoice_credits import left_of, pair_of
from plane.utils.invoice_sending import what_is_missing
from plane.utils.invoice_sources import Ledger, key_of
from plane.utils.invoices import LiveDraft, LiveLine, follow, hide_names, stored_line
from plane.utils.payments import credit_of, settled
from plane.utils.portal_invoices import invoice_style, question_data
from plane.utils.who_owes import days_late, waiting_for


def with_related(invoices):
    """Everything the answers below read."""
    credit_notes = Invoice.objects.select_related("client").order_by("created_at")
    return invoices.select_related(
        "workspace", "client__workspace", "client__tax_rate", "owner", "credits", "replaces"
    ).prefetch_related(Prefetch("credit_notes", queryset=credit_notes))


def _ref(invoice):
    return {"id": str(invoice.id), "number": invoice.number} if invoice else None


def rows_data(invoices, money, today) -> list[dict]:
    """Rows of the list. Takes as many queries for one as for a page full."""
    invoices = list(invoices)
    live = follow([invoice for invoice in invoices if not invoice.sent_at])
    stands = settled([invoice for invoice in invoices if invoice.sent_at and not invoice.is_credit])
    on_its_way, asked = waiting_for(invoices)
    return [
        {
            **_row(invoice, live.get(invoice.id), stands.get(invoice.id), money, today),
            "days_late": days_late(invoice, stands.get(invoice.id), today),
            "on_its_way": amount_text(on_its_way.get(invoice.id), invoice.currency),
            "has_question": invoice.id in asked,
        }
        for invoice in invoices
    ]


def _row(invoice, live, stand, money, today) -> dict:
    sums = live or invoice
    is_draft = invoice.state == InvoiceState.DRAFT
    currency = invoice.currency
    return {
        "id": str(invoice.id),
        "kind": invoice.kind,
        "number": invoice.number,
        "state": invoice.state,
        "is_overdue": bool(stand and stand.still_to_pay and invoice.due_date and invoice.due_date < today),
        "client_id": str(invoice.client_id),
        "client_name": invoice.client.name,
        "owner_id": str(invoice.owner_id) if invoice.owner_id else None,
        "owner_name": person_name(invoice.owner),
        "currency": currency,
        "date": invoice.date.isoformat() if invoice.date else None,
        "due_date": invoice.due_date.isoformat() if invoice.due_date else None,
        "send_on": invoice.send_on.isoformat() if invoice.send_on else None,
        "subtotal": amount_text(sums.subtotal, currency),
        "tax": amount_text(sums.tax, currency),
        "total": amount_text(sums.total, currency),
        "still_to_pay": amount_text(stand.still_to_pay, currency) if stand else None,
        "version": invoice.version,
        "can_edit": is_draft,
        "can_send": is_draft and money.sees_all,
        "sent_at": invoice.sent_at,
        "opened_at": invoice.first_opened_at,
        "credits": _ref(invoice.credits),
        "replaces": _ref(invoice.replaces),
        "credit_notes": [
            {
                **_ref(note),
                "state": note.state,
                "date": note.date.isoformat() if note.date else None,
                # A draft has no total of its own yet
                "total": amount_text(note.total, currency),
            }
            for note in invoice.credit_notes.all()
        ],
    }


def without_credit(content, money) -> dict:
    """A draft for this reader. Its credit can come from invoices they can't open, so then it says no amount."""
    hidden = () if money.sees_all else ("credit_used", "to_pay")
    return {name: value for name, value in content.items() if name not in hidden}


def invoice_data(invoice, money, today) -> dict:
    """All of one invoice. A draft follows its hours."""
    settings = billing_settings(invoice.workspace)
    if invoice.sent_at:
        live = _stored(invoice)
        stand = None if invoice.is_credit else settled([invoice])[invoice.id]
        content, missing, warning = invoice.content, [], None
    else:
        live, stand = follow([invoice])[invoice.id], None
        hide_names(invoice, live)
        content = draft_content(invoice, live, settings)
        missing = what_is_missing(invoice, live, settings)
        # About an invoice that others may not open. They can't send this one either
        warning = date_warning(invoice, today) if money.sees_all else None
    pair = None if invoice.sent_at else pair_of(invoice)
    left = left_of(invoice) if invoice.sent_at and not invoice.is_credit else {}
    row = _row(invoice, live, stand, money, today)
    return {
        **row,
        "can_send": row["can_send"] and not (invoice.is_credit and pair),
        # The other draft of a fix. Sending the new invoice sends both
        "goes_with": str(pair.id) if pair else None,
        "reference": invoice.reference,
        "po_number": invoice.po_number,
        "note": invoice.note,
        "shows_hours": invoice.shows_hours,
        "uses_credit": invoice.uses_credit,
        # Whether credit comes off when it's sent. Also for who can't read how much
        "may_use_credit": not invoice.sent_at and "credit_used" in content,
        # It can come from invoices they can't open
        "client_credit": amount_text(credit_of(invoice.client_id, invoice.currency), invoice.currency)
        if money.sees_all
        else None,
        "paid_on": invoice.paid_on.isoformat() if invoice.paid_on else None,
        "content": content if invoice.sent_at else without_credit(content, money),
        "style": invoice_style(invoice),
        "lines": [line_data(line, invoice.currency, left.get(line.line.id)) for line in live.lines],
        "budgets": _budgets_data(invoice, live),
        "missing": missing,
        "date_warning": warning,
        # Opens it without signing in. For whoever sends it themselves
        "link": link_path(invoice) if invoice.sent_at and money.sees_all else None,
        "emails": [_email_data(email) for email in invoice.emails.all()] if invoice.sent_at else [],
        "files": content.get("files", []),
        # What the message in the email starts with. Not everyone who sends it can open the settings
        "email_text": "" if invoice.sent_at or invoice.is_credit else settings.email_text,
        "questions": [question_data(question) for question in invoice.questions.all()] if invoice.sent_at else [],
        "recipients": [contact_ref(contact) for contact in invoice_contacts(invoice.client)],
    }


def _email_data(email) -> dict:
    return {
        "id": str(email.id),
        "email": email.email,
        "name": email.name,
        "state": email.state,
        "problem": email.problem,
        "sent_at": email.sent_at,
    }


def _stored(invoice) -> LiveDraft:
    lines = [stored_line(line) for line in InvoiceLine.objects.filter(invoice=invoice).select_related("tax_rate")]
    return _Sent(lines, invoice)


class _Sent:
    """A sent invoice, with the same names as a draft."""

    ledger = None

    def __init__(self, lines, invoice):
        self.lines = lines
        self.subtotal, self.tax, self.total = invoice.subtotal, invoice.tax, invoice.total


def date_warning(invoice, today) -> dict | None:
    """The newest invoice that went out with a later date than this one would get. Numbers and dates run together."""
    later = (
        Invoice.objects.filter(
            workspace=invoice.workspace,
            kind=invoice.kind,
            sent_at__isnull=False,
            date__gt=invoice.date or today,
        )
        .order_by("-date", "-sent_at")
        .first()
    )
    return {"number": later.number, "date": later.date.isoformat()} if later else None


def line_data(live: LiveLine, currency, left=None) -> dict:
    line, changed = live.line, live.changed
    return {
        "id": str(line.id),
        "budget_id": str(line.budget_id) if line.budget_id else None,
        "service_id": str(line.service_id) if line.service_id else None,
        "month": line.month.isoformat() if line.month else None,
        "text": live.text,
        "minutes": live.minutes,
        "quantity": plain_number(live.quantity),
        "unit": line.unit,
        "price": amount_text(live.price, currency),
        "discount": f"{line.discount:.2f}",
        "tax_rate_id": str(line.tax_rate_id) if line.tax_rate_id else None,
        "usual": amount_text(live.usual, currency),
        "amount": amount_text(live.amount, currency),
        # What nobody credited yet, once it's sent
        "left": amount_text(left, currency),
        "is_custom": line.is_custom,
        "is_over": line.is_over,
        "is_hours": live.is_hours,
        "is_expense": any(row.row.expense_id for row in live.rows),
        "changed": changed
        and {
            "minutes_before": changed["minutes_before"],
            "price_before": amount_text(changed["price_before"], currency),
            "amount_before": amount_text(changed["amount_before"], currency),
        },
    }


def _budgets_data(invoice, live) -> list[dict]:
    """The side panel: what each budget on it agreed on, and how much of that is invoiced."""
    lines = {}
    for line in live.lines:
        if line.line.budget_id:
            lines.setdefault(line.line.budget_id, []).append(line)
    if live.ledger:
        ledger = live.ledger
    else:
        budgets = Budget.objects.filter(id__in=lines).select_related("client__workspace")
        ledger = Ledger(budgets, today_in(invoice.workspace)) if lines else None
    # What the others came to. An invoice that replaces another takes the place of that one
    counted = [invoice.id] if invoice.sent_at else []
    counted += [invoice.replaces_id] if invoice.replaces_id and not invoice.sent_at else []
    own = {}
    if counted:
        for line in InvoiceLine.objects.filter(invoice__in=counted, budget__in=lines):
            own.setdefault(line.budget_id, []).append(line)
    return [
        _budget_data(ledger, budget_id, rows, own.get(budget_id, []), invoice, live)
        for budget_id, rows in lines.items()
        if ledger.sums.get(budget_id)
    ]


def _budget_data(ledger, budget_id, lines, own, invoice, live) -> dict:
    """Of a retainer, it's about the periods that are on the invoice."""
    currency, budget = invoice.currency, ledger.budgets[budget_id]
    months = {line.line.month for line in lines}
    sums = [found for found in ledger.sums[budget_id] if found.period is None or found.period.starts_on in months]
    agreed = add_up(found.total for found in sums)
    here = sum((line.amount for line in lines), ZERO)
    invoiced = sum((found.invoiced for found in sums), ZERO) - sum((line.amount for line in own), ZERO)
    budget_lines = [line for found in sums for line in found.lines]
    # Expenses that nobody planned and hours without a total aren't part of what was agreed, so they take nothing off
    totals = {line.line.id for line in budget_lines if line.total is not None}
    extra = invoiced + here - sum((line.invoiced for line in budget_lines if line.line.id in totals), ZERO)
    extra += sum((line.amount for line in own if line.service_id in totals), ZERO)
    extra -= sum((line.amount for line in lines if line.line.service_id in totals), ZERO)
    over = {}
    if live.ledger:
        today = today_in(invoice.workspace)
        for line in budget_lines:
            pot = ledger.pots.get(key_of(line))
            minutes = sum(pot.unbilled(invoice.id, today).values()) if pot else 0
            if minutes:
                over[str(line.line.id)] = minutes
    return {
        "id": str(budget_id),
        "name": budget.name,
        "agreed": amount_text(agreed, currency),
        "invoiced": amount_text(invoiced, currency),
        "this_invoice": amount_text(here, currency),
        "extra": amount_text(extra, currency),
        "left": None if agreed is None else amount_text(agreed + extra - invoiced - here, currency),
        # Hours past a ceiling that nobody bills yet, and the lines they're on
        "over_minutes": sum(over.values()),
        "service_ids_over": list(over),
        "waiting_minutes": sum(line.waiting_to_bill for line in budget_lines),
        # Hours a retainer billed on top of its fee, which fit in the month since. Time for a credit
        "not_extra_anymore": sum(getattr(line, "not_extra_anymore", 0) for line in budget_lines),
        "group_by": next((line.line.group_by for line in lines if line.is_hours and not line.line.is_over), None),
    }
