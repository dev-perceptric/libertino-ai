# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Putting a sent invoice right. It never changes: a credit note takes off a part of it, or all of it."""

# Python imports
from collections import defaultdict
from dataclasses import dataclass
from decimal import Decimal
from uuid import UUID

# Django imports
from django.db import transaction

# Module imports
from plane.db.models import ClientCompany, Invoice, InvoiceKind, InvoiceLine, InvoiceTime, PaymentPlanPart
from plane.utils.activity import record_activity
from plane.utils.budget import ZERO
from plane.utils.invoice_files import add_files
from plane.utils.invoice_sums import split_amount
from plane.utils.invoices import InvoiceConflict, InvoiceRefusal, money_words

WHOLE_LINES = "Only a whole line can be billed again."
SEND_FIRST = "Send the invoice first."


@dataclass(frozen=True)
class CreditPick:
    """A line to credit. Without an amount it's everything that's left of it."""

    line_id: UUID
    amount: Decimal | None = None
    # Whether the work goes on another invoice. If not, it's given away
    bill_again: bool = False


def _hold(invoice_id) -> Invoice:
    """Lock a sent invoice, and see that nobody is crediting it already."""
    client_id = Invoice.objects.values_list("client_id", flat=True).get(pk=invoice_id)
    ClientCompany.objects.select_for_update(no_key=True, of=("self",)).get(pk=client_id)
    invoices = Invoice.objects.select_for_update(no_key=True, of=("self",)).select_related("workspace", "client")
    invoice = invoices.get(pk=invoice_id)
    if invoice.is_credit:
        raise InvoiceRefusal("A credit note can't be credited.")
    if not invoice.sent_at:
        raise InvoiceConflict("draft", SEND_FIRST)
    draft = invoice.credit_notes.filter(sent_at__isnull=True).first()
    if draft:
        text = "There's a draft credit note for this invoice already. Send it or delete it first."
        raise InvoiceConflict("has_draft", text, id=str(draft.id))
    return invoice


@transaction.atomic
def make_credit(invoice_id, picks: list[CreditPick], *, by, note="") -> Invoice:
    """Make a draft credit note for these lines of a sent invoice."""
    invoice = _hold(invoice_id)
    lines, left = invoice.lines.select_related("tax_rate").in_bulk(), left_of(invoice)
    if any(pick.line_id not in lines for pick in picks):
        raise InvoiceLine.DoesNotExist
    picked = {pick.line_id: pick for pick in picks}
    credit = _new(invoice, InvoiceKind.CREDIT_NOTE, by, credits=invoice, note=note)
    rows = _rows_by_line(invoice)
    # In the order of the invoice
    for line in lines.values():
        if line.id in picked:
            _credit_line(credit, line, rows[line.id], picked[line.id], left[line.id])
    record_activity(credit, "created", actor=by)
    return credit


@transaction.atomic
def make_fix(invoice_id, *, by, files=()) -> Invoice:
    """Make a credit note for all of an invoice, and a draft with the same on it to put right. They go out together.

    ``files`` are copies of the ones on the invoice, see ``copies_of``.
    """
    invoice = _hold(invoice_id)
    if invoice.credit_notes.exists():
        text = "Part of this invoice is credited already. Credit the rest, and make a new one."
        raise InvoiceConflict("credited", text)
    credit = _new(invoice, InvoiceKind.CREDIT_NOTE, by, credits=invoice)
    draft = _new(
        *(invoice, InvoiceKind.INVOICE, by),
        replaces=invoice,
        note=invoice.note,
        reference=invoice.reference,
        po_number=invoice.po_number,
        shows_hours=invoice.shows_hours,
    )
    rows = _rows_by_line(invoice)
    for line in invoice.lines.select_related("tax_rate"):
        if line.amount or rows[line.id]:
            pick = CreditPick(line.id, bill_again=line.budget_id is not None)
            _credit_line(credit, line, rows[line.id], pick, line.amount)
        _copy_line(draft, line, rows[line.id])
    add_files(draft, files, by=by)
    for made in (credit, draft):
        record_activity(made, "created", actor=by)
    return draft


def pair_of(draft) -> Invoice | None:
    """The other draft of a fix: the credit note of the new invoice, or the other way round."""
    if draft.replaces_id:
        return Invoice.objects.filter(credits=draft.replaces_id, sent_at__isnull=True).first()
    if draft.is_credit:
        return Invoice.objects.filter(replaces=draft.credits_id, sent_at__isnull=True).first()
    return None


def _new(invoice, kind, by, **fields) -> Invoice:
    draft = Invoice(
        workspace=invoice.workspace,
        client=invoice.client,
        kind=kind,
        currency=invoice.currency,
        owner_id=invoice.owner_id,
        created_by=by,
        **fields,
    )
    draft.save(disable_auto_set_user=True)
    return draft


def _rows_by_line(invoice) -> dict[UUID, list[InvoiceTime]]:
    rows = defaultdict(list)
    for row in InvoiceTime.objects.filter(line__invoice=invoice).order_by("created_at", "id"):
        rows[row.line_id].append(row)
    return rows


def left_of(invoice) -> dict[UUID, Decimal]:
    """What's left to credit on each line."""
    left = dict(invoice.lines.values_list("id", "amount"))
    credited = InvoiceLine.objects.filter(credits_line__invoice=invoice, invoice__sent_at__isnull=False)
    for line_id, amount in credited.values_list("credits_line_id", "amount"):
        left[line_id] += amount
    return left


def _credit_line(credit, line, rows, pick, left):
    is_whole = pick.amount is None or pick.amount == line.amount
    was_credited = left != line.amount
    amount = left if pick.amount is None else pick.amount
    if not left and line.amount:
        raise InvoiceRefusal("All of this line is credited already.", field="amount")
    if amount > left:
        text = f"There's {money_words(left, credit.currency)} left to credit on this line."
        raise InvoiceRefusal(text, field="amount")
    if pick.bill_again and not line.budget_id:
        text = "This line isn't from a budget, so it can't be billed again."
        raise InvoiceRefusal(text, field="bill_again")
    if pick.bill_again and (not is_whole or was_credited):
        raise InvoiceRefusal(WHOLE_LINES, field="bill_again")
    is_whole = is_whole and not was_credited
    made = InvoiceLine.objects.create(
        invoice=credit,
        budget_id=line.budget_id,
        service_id=line.service_id,
        month=line.month,
        text=line.text,
        # Given away: the hours stay on the invoice they were on
        minutes=-line.minutes if pick.bill_again else 0,
        # A part of a line isn't a number of hours at a price
        quantity=line.quantity if is_whole else None,
        unit=line.unit,
        price=line.price if is_whole else None,
        discount=line.discount if is_whole else ZERO,
        tax_rate=line.tax_rate,
        usual=-line.usual if pick.bill_again else 0,
        amount=-amount,
        is_over=line.is_over,
        group_by=line.group_by,
        credits_line=line,
        bill_again=pick.bill_again,
        sort_order=line.sort_order,
    )
    # A whole line gives back what each entry came to. A part goes over them in proportion
    amounts = [row.amount for row in rows]
    if not is_whole:
        amounts = split_amount(amount, amounts, credit.currency) if rows else []
    InvoiceTime.objects.bulk_create(
        InvoiceTime(
            line=made,
            service_id=row.service_id,
            entry_id=row.entry_id,
            expense_id=row.expense_id,
            minutes=-row.minutes if pick.bill_again else 0,
            price=row.price,
            usual=-row.usual if pick.bill_again else 0,
            amount=-part,
        )
        for row, part in zip(rows, amounts)
    )


def _copy_line(draft, line, rows):
    names = (
        "budget_id",
        "service_id",
        "month",
        "text",
        "is_text_typed",
        "minutes",
        "quantity",
        "unit",
        "price",
        "discount",
    )
    names += ("tax_rate_id", "usual", "amount", "is_custom", "is_over", "group_by", "sort_order")
    made = InvoiceLine(invoice=draft, **{name: getattr(line, name) for name in names})
    if line.is_custom:
        # What was typed, without the discount that's in it already
        made.price, made.discount = line.amount, ZERO
    made.save()
    InvoiceTime.objects.bulk_create(
        InvoiceTime(
            line=made,
            service_id=row.service_id,
            entry_id=row.entry_id,
            expense_id=row.expense_id,
            minutes=row.minutes,
            price=row.price,
            usual=row.usual,
            amount=row.amount,
        )
        for row in rows
    )
    # Its part of a payment plan goes along. Without this draft it's on the old line again
    PaymentPlanPart.objects.filter(invoice_line=line).update(invoice_line=made, earlier_line=line)
