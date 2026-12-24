# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Retainers that make their invoices by themselves, at the start or the end of each month.

"Month" stands for a period of any length. What a month still owes comes from the same source as an invoice by hand,
so nothing is billed twice, and hours that were added late follow on the next one.
"""

# Python imports
from collections import defaultdict
from dataclasses import dataclass, field
from datetime import date, timedelta
from decimal import Decimal
from types import SimpleNamespace

# Django imports
from django.db import transaction

# Module imports
from plane.db.models import (
    Billing,
    BillsAs,
    BillsAt,
    Budget,
    BudgetPeriod,
    Invoice,
    InvoiceKind,
    InvoiceLine,
)
from plane.utils.billing import billing_settings, invoice_contacts, missing_for, rate_for, who_answers_for_budget
from plane.utils.budget import ZERO, minutes_of, round_money
from plane.utils.budget_periods import (
    MonthSums,
    PeriodSums,
    next_start,
    period_name,
    period_of,
    retainer_periods,
    running_retainers,
    terms_for,
    today_in,
    with_terms,
)
from plane.utils.exception_logger import log_exception
from plane.utils.invoice_sending import Recipient, send
from plane.utils.invoice_sources import claims_of, work_of
from plane.utils.invoices import NOTHING_TO_BILL, InvoiceRefusal, Pick, follow_one, make_draft, money_words
from plane.utils.notify import notify

FIRST_BY_HAND = "first_by_hand"
# Why an invoice stayed a draft, for its owner. ``client`` is their name
WHY = {
    FIRST_BY_HAND: "Send the first one yourself. After that they go out by themselves.",
    "legal_name": "Your own company has no name on invoices yet.",
    "address": "Your own company has no address on invoices yet.",
    "bank": "Your bank details aren't filled in yet.",
    "payment_days": "Nobody said how many days clients have to pay.",
    "tax": "Nobody said yet if you add tax.",
    "tax_number": "Your own tax number isn't filled in yet.",
    "client_address": "{client} has no billing address.",
    "client_tax_number": "{client} has no tax number, and this tax rate needs one.",
    "recipient": "Nobody at {client} gets invoices yet.",
}


@dataclass
class Billed:
    """Which months of a retainer are on an invoice, by their first day."""

    # Its fee, also on a draft
    fee: set = field(default_factory=set)
    # Anything of it
    any: set = field(default_factory=set)
    # Credited, to bill it again. That's up to a person
    given_back: set = field(default_factory=set)


def billed_months(budgets) -> dict:
    """By budget id. Takes one query."""
    found = defaultdict(Billed)
    rows = InvoiceLine.objects.filter(budget__in=budgets, month__isnull=False, invoice__deleted_at__isnull=True)
    names = ("budget_id", "month", "group_by", "invoice__kind", "bill_again", "invoice__sent_at")
    for budget_id, month, group_by, kind, bill_again, sent_at in rows.values_list(*names):
        billed = found[budget_id]
        if kind == InvoiceKind.CREDIT_NOTE:
            if bill_again and sent_at:
                billed.given_back.add(month)
            continue
        billed.any.add(month)
        if not group_by:
            billed.fee.add(month)
    return found


# Which month goes on which invoice


def due_on(budget, period) -> date:
    """The day its invoice is made."""
    return period.starts_on if budget.bills_at == BillsAt.START else period.ends_on + timedelta(days=1)


def _fee_left(month: MonthSums) -> Decimal:
    lines = (line for line in month.lines if line.line.billing in (Billing.HOURS, Billing.FIXED))
    return sum((line.fee_left for line in lines), ZERO)


def _with_extras(budget, period, months, billed, today) -> list[MonthSums]:
    """The months whose extra hours go along with this one: those that ended, also earlier ones with late hours."""
    return [
        month
        for month in months
        if month.period.starts_on <= period.starts_on
        and month.period.ends_on < today
        and (not budget.bills_from or month.period.starts_on >= budget.bills_from or month.period.id == period.id)
        and (month.period.id == period.id or not _is_up_to_someone(month, billed))
    ]


def _is_up_to_someone(month, billed) -> bool:
    """Its invoice was credited, so something was wrong. Nothing of it is billed again by itself."""
    return month.period.starts_on in billed.given_back and bool(_fee_left(month))


def choices_for(budget, period, months, billed, today, with_extras=True) -> list[dict]:
    """What goes on the invoice of a month, as someone would pick it: its fee, and extra hours of what ended."""
    choices = [{"key": "month", "month": period.starts_on, "parts": ("fee",)}]
    for month in _with_extras(budget, period, months, billed, today) if with_extras else ():
        if month.period.id == period.id:
            choices[0]["parts"] = ("fee", "extra")
        elif any(line.free_minutes for line in month.lines):
            choices.append({"key": "month", "month": month.period.starts_on, "parts": ("extra",)})
    return choices


def waits_until(budget, period, months, billed, today) -> date | None:
    """Until when this invoice waits for someone to approve its extra hours. None: there's nothing to wait for."""
    waiting = _with_extras(budget, period, months, billed, today)
    if not any(line.waiting_to_bill for month in waiting for line in month.lines):
        return None
    until = due_on(budget, period) + timedelta(days=budget.approval_wait_days)
    return until if today < until else None


def due_months(budget, months, billed, today) -> list[MonthSums]:
    """The months that still need their invoice, the oldest first."""
    if not budget.bills_at or not budget.bills_from:
        return []
    return [
        month
        for month in months
        if month.period.starts_on >= budget.bills_from
        and due_on(budget, month.period) <= today
        and month.period.starts_on not in billed.fee
        and (_fee_left(month) or month.period.starts_on not in billed.any)
        and (month.fee or any(line.free_minutes or line.waiting_to_bill for line in month.lines))
    ]


def _last_extras(budget, months, billed, today) -> MonthSums | None:
    """The last month of a retainer that stopped, when hours of it still have to be billed. No next one takes them."""
    last = months[-1] if months else None
    if last is None or not budget.bills_at or not budget.bills_from or last.period.ends_on >= today:
        return None
    if next_start(budget, months, today) or last.period.starts_on not in billed.any:
        return None
    ended = _with_extras(budget, last.period, months, billed, today)
    return last if any(line.free_minutes for month in ended for line in month.lines) else None


def make_retainer_invoice(budget, period, months, billed, today, *, by=None, with_extras=True) -> Invoice | None:
    """A draft for this month. None when there's nothing left to bill, for example because someone was first."""
    pick = Pick(budget, choices_for(budget, period, months, billed, today, with_extras))
    source = "app" if by else "schedule"
    try:
        return make_draft(budget.client, budget.currency, [pick], by=by, until=today, source=source)
    except InvoiceRefusal as refusal:
        if refusal.detail["error"] != NOTHING_TO_BILL:
            raise
        return None


# What happens by itself


def billing_retainers():
    return running_retainers().exclude(bills_at="").filter(bills_from__isnull=False, nothing_more_on__isnull=True)


def bill_retainers(workspace) -> None:
    """Each budget on its own, so one that fails stops no other."""
    today = today_in(workspace)
    budgets = billing_retainers().filter(workspace=workspace)
    budgets = list(budgets.select_related("client__workspace", "client__tax_rate", "workspace", "owner").order_by("id"))
    billed, months = billed_months(budgets), retainer_periods(budgets, today)
    for budget in budgets:
        try:
            _bill(budget, months[budget.id], billed[budget.id], today)
            _tell_too_much(budget, months[budget.id])
        except Exception as error:
            log_exception(error)


def _bill(budget, months, billed, today) -> None:
    if budget.billed_on == today:
        return
    due = due_months(budget, months, billed, today)
    if not due:
        last = _last_extras(budget, months, billed, today)
        due = [last] if last else []
    for month in due:
        # Extra hours go on the last one, which is the only one that waits for them
        is_last = month is due[-1]
        if is_last and waits_until(budget, month.period, months, billed, today):
            return
        with transaction.atomic():
            draft = make_retainer_invoice(budget, month.period, months, billed, today, with_extras=is_last)
            if draft is None:
                continue
            Budget.objects.filter(pk=budget.pk).update(billed_on=today)
        _send_or_tell(budget, month.period, draft)


def why_a_draft(budget) -> list[dict]:
    """What keeps its invoices from going out by themselves: a key, and where to fill it in."""
    by_hand = InvoiceLine.objects.filter(
        budget=budget, invoice__sent_at__isnull=False, invoice__sent_by__isnull=False, invoice__kind=InvoiceKind.INVOICE
    )
    first = [] if by_hand.exists() else [{"key": FIRST_BY_HAND, "url": None}]
    client = budget.client
    return first + missing_for(client, billing_settings(client.workspace), [rate_for(client)])


def _send_or_tell(budget, period, draft) -> None:
    if budget.bills_as != BillsAs.SEND:
        _tell_draft(budget, period, draft, "")
        return
    problems = why_a_draft(budget)
    if problems:
        _tell_draft(budget, period, draft, WHY[problems[0]["key"]].format(client=budget.client.name))
        return
    try:
        _send(draft)
    except InvoiceRefusal as refusal:
        # Something changed in the same moment
        _tell_draft(budget, period, draft, refusal.detail["error"])
    except Exception as error:
        log_exception(error)
        _tell_draft(budget, period, draft, "Something went wrong while we sent it. Check it, and send it yourself.")


def _send(draft) -> None:
    recipients = [
        Recipient(contact.email, contact.name, str(contact.id), handles_invoices=True)
        for contact in invoice_contacts(draft.client)
    ]
    draft = Invoice.objects.select_related("workspace", "client").get(pk=draft.pk)
    send(draft.id, by=None, version=draft.version, total=follow_one(draft).total, how="email", recipients=recipients)


def _period_params(budget, period) -> dict:
    """A period in a message, which the app writes in the reader's language."""
    return {"starts_on": str(period.starts_on), "ends_on": str(period.ends_on), "every": budget.every}


def _tell_draft(budget, period, draft, why) -> None:
    """Someone who wants drafts reads it in the app. An invoice that should've gone out is worth an email."""
    month = period_name(period.starts_on, budget.every)
    subject = f"{budget.name}'s {month} invoice is a draft"
    if budget.every == "week":
        subject = f"{budget.name}'s invoice for {month} is a draft"
    notify(
        who_answers_for_budget(budget),
        workspace=budget.workspace,
        module="billing",
        record=draft,
        text_key="payments.notify.retainer_draft",
        params={"budget": budget.name, "why": why, **_period_params(budget, period)},
        url=f"/{budget.workspace.slug}/invoices/{draft.id}/",
        email={"subject": subject, "heading": subject, "body": why, "button": "Open the draft"} if why else None,
    )


# Extra hours that went out, and aren't extra anymore


def billed_too_much(budget, months) -> dict[date, Decimal]:
    """By month: what extra hours were billed for that fit in the fee since, because other hours went away."""
    found = {}
    for month in months:
        amount = sum((_too_much_on(line) for line in month.lines), ZERO)
        if amount:
            found[month.period.starts_on] = round_money(amount, budget.currency)
    return found


def _too_much_on(line: PeriodSums) -> Decimal:
    """At the price of the hours that went out, after their discounts."""
    parts = [part for part in line.sent_extra if part.minutes]
    minutes, everything = line.not_extra_anymore, minutes_of(parts)
    if not minutes or not everything:
        return ZERO
    return sum((part.amount for part in parts), ZERO) * minutes / everything


def _tell_too_much(budget, months) -> None:
    amounts = billed_too_much(budget, months)
    for month in months:
        amount, told = amounts.get(month.period.starts_on), month.period.told_too_much
        if amount == told:
            continue
        with transaction.atomic():
            period = BudgetPeriod.objects.filter(pk=month.period.pk, told_too_much=told)
            if period.update(told_too_much=amount) and amount:
                _tell_extra(budget, month.period, amount)


def _tell_extra(budget, period, amount) -> None:
    lines = InvoiceLine.objects.filter(budget=budget, month=period.starts_on, invoice__sent_at__isnull=False)
    lines = lines.filter(invoice__kind=InvoiceKind.INVOICE).exclude(group_by="").select_related("invoice")
    line = lines.order_by("-invoice__sent_at").first()
    if line is None:
        return
    words, month = money_words(amount, budget.currency), period_name(period.starts_on, budget.every)
    subject = f"{words} of {month}'s extra hours on {budget.name} aren't extra anymore"
    notify(
        who_answers_for_budget(budget),
        workspace=budget.workspace,
        module="billing",
        record=line.invoice,
        text_key="payments.notify.not_extra",
        params={
            **{"budget": budget.name, "number": line.invoice.number, **_period_params(budget, period)},
            **{"amount": str(round_money(amount, budget.currency)), "currency": budget.currency},
        },
        url=f"/{budget.workspace.slug}/invoices/{line.invoice_id}/",
        email={
            **{"subject": subject, "heading": subject},
            "body": f"They're on {line.invoice.number}, and other hours went away since. You can credit them.",
            "button": "Open the invoice",
        },
    )


# What the page of a retainer says


@dataclass(frozen=True)
class NextInvoice:
    on: date
    month: date
    amount: Decimal
    extra: Decimal
    is_estimate: bool
    waits_until: date | None = None


def next_invoice(budget, months, billed, today) -> NextInvoice | None:
    """When the next one is made, and what would be on it as things are now."""
    if not budget.bills_at or not budget.bills_from:
        return None
    due = due_months(budget, months, billed, today)
    if due:
        # It waits for a yes, for the morning, or for tomorrow when today's was deleted
        month, until = due[0], waits_until(budget, due[-1].period, months, billed, today)
        # With more than one, extra hours go on the last
        going_along = _with_extras(budget, month.period, months, billed, today) if len(due) == 1 else []
        extra = _extra_of(budget, going_along, today)
        until = until if len(due) == 1 else None
        fee = _fee_left(month)
        return NextInvoice(until or today, month.period.starts_on, fee + extra, extra, bool(until), until)
    month = _coming(budget, months, billed, today)
    if month is None:
        return None
    # What's worked now, on a month that ends before that day
    on = due_on(budget, month.period)
    extra = _extra_of(budget, _with_extras(budget, month.period, months, billed, on), today)
    return NextInvoice(on, month.period.starts_on, _fee_left(month) + extra, extra, True)


def _extra_of(budget, months, today) -> Decimal:
    """What the extra hours of these months come to, less what's on a draft already."""
    [work] = work_of([budget], today, today).values()
    choices = [{"key": "month", "month": month.period.starts_on, "parts": ("extra",)} for month in months]
    return sum((claim.usual for choice in choices for claim in claims_of(work, choice)), ZERO)


def _coming(budget, months, billed, today) -> MonthSums | None:
    """The month of the next invoice. It may not have been opened yet."""
    for month in months:
        starts_on = month.period.starts_on
        if starts_on >= budget.bills_from and due_on(budget, month.period) > today and starts_on not in billed.fee:
            return month
    starts_on = next_start(budget, months, max(today, budget.bills_from))
    if starts_on is None:
        return None
    period = BudgetPeriod(budget=budget, starts_on=starts_on, ends_on=period_of(starts_on, budget.every)[1])
    lines = []
    for service in budget.services.filter(closed_at__isnull=True):
        service.budget = budget
        line = with_terms(service, SimpleNamespace(**terms_for(service, starts_on)))
        lines.append(PeriodSums(line, today=today, period=period))
    return MonthSums(budget, lines, today, period=period)


def invoices_by_month(budget) -> dict[date, list[Invoice]]:
    """The invoices each month is on, without credit notes."""
    lines = InvoiceLine.objects.filter(budget=budget, month__isnull=False, invoice__kind=InvoiceKind.INVOICE)
    found = defaultdict(dict)
    for line in lines.select_related("invoice").order_by("invoice__created_at"):
        found[line.month][line.invoice_id] = line.invoice
    return {month: list(rows.values()) for month, rows in found.items()}
