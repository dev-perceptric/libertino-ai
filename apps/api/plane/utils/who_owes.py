# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Who owes what: the filters of the invoice list, and what each group of invoices comes to."""

# Python imports
from collections import defaultdict
from datetime import date, timedelta
from functools import reduce
from operator import or_

# Django imports
from django.db.models import Count, Exists, OuterRef, Q, Sum

# Module imports
from plane.db.models import Invoice, InvoiceKind, InvoiceLine, InvoiceState, Payment, PaymentKind, PaymentState
from plane.utils.budget import ZERO, round_money
from plane.utils.invoices import follow
from plane.utils.payments import settled, unanswered_refunds

UNPAID = (InvoiceState.SENT, InvoiceState.PARTLY_PAID)
DRAFTS = (InvoiceState.DRAFT, InvoiceState.SCHEDULED)
# Next to the states an invoice has. Together with drafts, paid and credited, each invoice is in one of them
OPEN, OVERDUE = "open", "overdue"
AGES = ("not_due", "up_to_30", "up_to_60", "older")


def _of_age(age, today) -> Q:
    """By how long ago it was due."""
    late = {
        "up_to_30": Q(due_date__lt=today, due_date__gte=today - timedelta(days=30)),
        "up_to_60": Q(due_date__lt=today - timedelta(days=30), due_date__gte=today - timedelta(days=60)),
        "older": Q(due_date__lt=today - timedelta(days=60)),
    }
    return late.get(age) or _not_due(today)


def _not_due(today) -> Q:
    return Q(due_date__gte=today) | Q(due_date=None)


def age_of(due_date, today) -> str:
    """The same as ``_of_age``, for one that's here already."""
    days = (today - due_date).days if due_date else 0
    return "not_due" if days <= 0 else "up_to_30" if days <= 30 else "up_to_60" if days <= 60 else "older"


def _in_period(first_day, last_day, today, by_payment) -> Q:
    """By the date on it. What's paid goes by the day it was, and a draft without a date gets today's."""
    found = Q(date__range=(first_day, last_day))
    if by_payment:
        return Q(paid_on__range=(first_day, last_day)) | Q(paid_on=None) & found
    return found | Q(date=None) if first_day <= today <= last_day else found


def filter_invoices(
    invoices, *, today, states=(), client_id=None, budget_id=None, first_day=None, last_day=None, age=None, search=""
):
    """``states`` can have ``open`` and ``overdue`` in them. Credit notes only show without any."""
    if client_id:
        invoices = invoices.filter(client=client_id)
    if budget_id:
        lines = InvoiceLine.objects.filter(invoice=OuterRef("pk"), budget=budget_id)
        invoices = invoices.filter(Exists(lines))
    if states:
        found = Q(state__in=[state for state in states if state not in (OPEN, OVERDUE)])
        if OPEN in states:
            found |= Q(state__in=UNPAID) & _not_due(today)
        if OVERDUE in states:
            found |= Q(state__in=UNPAID, due_date__lt=today)
        invoices = invoices.filter(found, kind=InvoiceKind.INVOICE)
    if search:
        names = ("number", "client__name", "reference", "po_number")
        invoices = invoices.filter(reduce(or_, (Q(**{f"{name}__icontains": search}) for name in names)))
    if age:
        invoices = invoices.filter(_of_age(age, today), kind=InvoiceKind.INVOICE, state__in=UNPAID)
    if first_day or last_day:
        first_day, last_day = first_day or date.min, last_day or date.max
        by_payment = set(states) == {InvoiceState.PAID}
        invoices = invoices.filter(_in_period(first_day, last_day, today, by_payment))
    return invoices


def totals(invoices, today, **filters) -> list[dict]:
    """What each group comes to, by currency. ``filters`` are those of ``filter_invoices``, without the states.

    Takes as many queries for one invoice as for a thousand.
    """
    found = defaultdict(lambda: {**{key: [0, ZERO] for key in GROUPS}, "ages": dict.fromkeys(AGES, ZERO)})

    def add(currency, group, amount, count=1):
        found[currency][group][0] += count
        found[currency][group][1] += amount

    drafts = filter_invoices(invoices, today=today, states=DRAFTS, **filters)
    drafts = list(drafts.select_related("workspace", "client__workspace", "client__tax_rate", "credits"))
    live = follow(drafts) if drafts else {}
    for draft in drafts:
        add(draft.currency, "drafts", live[draft.id].total)
    unpaid = filter_invoices(invoices, today=today, states=(OPEN, OVERDUE), **filters)
    unpaid = list(unpaid.only("id", "currency", "total", "due_date"))
    stands = settled(unpaid) if unpaid else {}
    for invoice in unpaid:
        left, age = stands[invoice.id].still_to_pay, age_of(invoice.due_date, today)
        add(invoice.currency, "open" if age == "not_due" else "overdue", left)
        found[invoice.currency]["ages"][age] += left
    # There can be many of these, so the database adds them up
    paid = filter_invoices(invoices, today=today, states=(InvoiceState.PAID,), **filters).order_by()
    for currency, count, amount in paid.values_list("currency").annotate(Count("id"), Sum("total")):
        add(currency, "paid", amount, count)
    credited = Invoice.objects.filter(credits__in=paid.values("pk"), sent_at__isnull=False).order_by()
    for currency, amount in credited.values_list("currency").annotate(Sum("total")):
        # The total of a credit note is below zero
        add(currency, "paid", amount, 0)
    return [_totals_data(currency, groups) for currency, groups in sorted(found.items())]


GROUPS = ("drafts", "open", "overdue", "paid")


def unpaid_by(company, user) -> list[dict]:
    """What a client still has to pay, by currency, on the invoices this person can open."""
    invoices = Invoice.readable_by(user, company.workspace.slug)
    invoices = invoices.filter(client=company, kind=InvoiceKind.INVOICE, state__in=UNPAID)
    invoices = list(invoices.only("id", "currency", "total"))
    stands = settled(invoices) if invoices else {}
    left = defaultdict(lambda: ZERO)
    for invoice in invoices:
        left[invoice.currency] += stands[invoice.id].still_to_pay
    return [
        {"currency": currency, "amount": str(round_money(amount, currency))}
        for currency, amount in sorted(left.items())
        if amount > 0
    ]


def _totals_data(currency, groups) -> dict:
    def amount(value):
        return str(round_money(value, currency))

    return {
        "currency": currency,
        **{key: {"count": groups[key][0], "amount": amount(groups[key][1])} for key in GROUPS},
        "ages": {age: amount(value) for age, value in groups["ages"].items()},
    }


def waiting_for(invoices) -> tuple[dict, set]:
    """For these invoices what's on its way, and which have a refund nobody answered yet. Takes two queries."""
    ids = [invoice.id for invoice in invoices]
    waiting = Payment.objects.filter(invoice__in=ids, kind=PaymentKind.PAYMENT, state=PaymentState.WAITING)
    on_its_way = dict(waiting.order_by().values_list("invoice_id").annotate(Sum("amount")))
    return on_its_way, set(unanswered_refunds(ids).values_list("invoice_id", flat=True))


def days_late(invoice, stand, today) -> int:
    is_late = stand and stand.still_to_pay and invoice.due_date and invoice.due_date < today
    return (today - invoice.due_date).days if is_late else 0
