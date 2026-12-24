# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Money by day: what was earned and invoiced, one row for each piece of work, fee or invoice.

How a line earns is decided in ``plane.utils.budget`` and ``plane.utils.budget_periods``. This only asks for the
days that count, and reads no more time than those days need. Who may see the amounts is up to whoever asks.
"""

# Python imports
from collections import defaultdict
from dataclasses import dataclass
from datetime import date, timedelta
from decimal import Decimal
from itertools import groupby
from operator import itemgetter
from uuid import UUID

# Django imports
from django.db.models import Count, Q, Sum

# Module imports
from plane.db.models import Billing, BudgetState, InvoiceTime, Service
from plane.utils.budget import (
    ZERO,
    Earned,
    LineSums,
    approved_time,
    finish_rows,
    left_of,
    live_time,
    span_of,
    taken_rows,
)
from plane.utils.budget_periods import retainer_periods
from plane.utils.expense_sums import expense_rows
from plane.utils.reporting.periods import add_months

EARNING = (Billing.HOURS, Billing.FIXED)


@dataclass(frozen=True)
class MoneyRow:
    # "earned" or "invoiced"
    what: str
    # Which of the asked days it's in
    span: int
    day: date
    amount: Decimal
    currency: str
    minutes: int
    budget_id: UUID | None
    # Empty: an expense on none of the lines, and what finishing the budget did to those
    line_id: UUID | None
    client_id: UUID
    project_id: UUID | None
    # "time", "fee", "extra", "invoice", "rest", "expense" or "finish", see ``Earned``. An invoice's own rows say
    # "invoice"
    source: str
    source_id: UUID | None
    # Of a fee, the last day it's for
    last: date | None = None


def months(last: date, count: int = 6) -> list[tuple[date, date]]:
    """The month ``last`` is in, and the ones before it. The oldest comes first."""
    starts = [add_months(last.replace(day=1), -back) for back in reversed(range(count))]
    return [(start, add_months(start, 1) - timedelta(days=1)) for start in starts]


def invoiced_rows(invoices, spans) -> list[MoneyRow]:
    """What went out, without tax. A credit note is below zero."""
    rows = invoices.filter(sent_at__isnull=False, date__range=(spans[0][0], spans[-1][1])).order_by("date", "number")
    return [
        MoneyRow("invoiced", span, day, amount, currency, 0, None, None, client_id, None, "invoice", invoice_id)
        for invoice_id, day, amount, currency, client_id in rows.values_list(
            "id", "date", "subtotal", "currency", "client_id"
        )
        if (span := span_of(spans, day)) is not None
    ]


def earned_rows(budgets, spans, today: date) -> list[MoneyRow]:
    """What these budgets earned on the days of the spans, which are in order and never overlap.

    ``budgets`` have their client and workspace with them. It takes the same few queries for one budget as for
    hundreds, and reads the time of the lines that earned something on these days.
    """
    budgets = [budget for budget in budgets if budget.state != BudgetState.PROPOSED]
    if not budgets or not spans:
        return []
    bought = Bought(budgets)
    found = [
        *_one_off([budget for budget in budgets if not budget.has_months], spans, today, bought),
        *_retainers([budget for budget in budgets if budget.has_months], spans, today, bought),
    ]
    return [
        MoneyRow(
            *("earned", row.span, row.day, row.amount, budget.currency, row.minutes),
            *(budget.id, line_id, budget.client_id, budget.project_id),
            *(row.source, row.source_id, row.last),
        )
        for budget, line_id, row in found
    ]


class Bought:
    """What the expenses of these budgets earned. Takes three queries, however many budgets there are."""

    def __init__(self, budgets):
        ids = [budget.id for budget in budgets]
        self.expenses, self.sent = defaultdict(list), defaultdict(list)
        for row in sorted(expense_rows(ids), key=lambda row: (row.date, row.id)):
            self.expenses[row.budget_id, row.line_id].append(row)
        lines = dict(Service.objects.filter(budget__in=ids, billing=Billing.COST).values_list("id", "budget_id"))
        self.lines_of = defaultdict(list)
        for line_id, budget_id in lines.items():
            self.lines_of[budget_id].append(line_id)
        names = ("expense__budget_id", "expense_id", "line__invoice_id", "line__invoice__date")
        for line_id, budget_id, *row, part in taken_rows(lines, *names, budget_ids=ids):
            if part.is_sent:
                self.sent[lines[line_id] if line_id else budget_id, line_id].append((*row, part))

    def rows(self, budget, spans, today, line_id=None, period=None):
        """Of a line, or of the expenses on none of them. In a retainer that's for one month."""
        first, last = (period.starts_on, period.ends_on) if period else (date.min, date.max)
        expenses = [row for row in self.expenses[budget.id, line_id] if first <= row.date <= last]
        sent = [
            (expense_id, day if day and first <= day <= last else last, invoice_id, part)
            for expense_id, invoice_id, day, part in self.sent[budget.id, line_id]
            if not period or part.month == period.starts_on
        ]
        still_open = left_of(sum((row.billed for row in expenses), ZERO), [part for *_, part in sent])
        is_settled = budget.state == BudgetState.FINISHED and budget.nothing_more_on
        if is_settled and not budget.finished_on:
            still_open = ZERO
        for row in expense_parts(spans, expenses, sent, still_open):
            yield budget, line_id, row
        if is_settled and budget.finished_on:
            day = min(budget.finished_on, today)
            for row in finish_rows(spans, day if first <= day <= last else last, -still_open):
                yield budget, line_id, row


def expense_parts(spans, expenses, sent, still_open) -> list[Earned]:
    """What each expense earned, on its own day. Together it's what was invoiced and what's still open.

    ``expenses`` are in order of date. ``sent`` has ``(expense id, day, invoice id, Taken)`` for what went out. An
    invoiced expense earned what the invoice said, and what was invoiced for one that's gone is on the day of the
    invoice. ``still_open`` goes to the ones that aren't invoiced, for what they are.
    """
    earned, open_amounts = {}, {}
    for row in expenses:
        earned[row.id], open_amounts[row.id] = ZERO, row.billed
    parts = []
    for expense_id, day, invoice_id, part in sent:
        if expense_id in earned:
            earned[expense_id] += part.amount
            open_amounts[expense_id] -= part.usual
        elif part.amount and (span := span_of(spans, day)) is not None:
            parts.append(Earned(span, day, part.amount, "invoice", invoice_id))
    for row in expenses:
        amount = max(ZERO, min(open_amounts[row.id], still_open))
        earned[row.id] += amount
        still_open -= amount
    if expenses:
        # Only something that was credited for one that's gone is left here
        earned[expenses[-1].id] += still_open
    for row in expenses:
        if earned[row.id] and (span := span_of(spans, row.date)) is not None:
            parts.append(Earned(span, row.date, earned[row.id], "expense", row.id))
    return parts


def _one_off(budgets, spans, today, bought):
    budgets = {budget.id: budget for budget in budgets}
    lines = {line.id: line for line in Service.objects.filter(budget__in=budgets, billing__in=EARNING)}
    for budget in budgets.values():
        for line_id in (None, *bought.lines_of[budget.id]):
            yield from bought.rows(budget, spans, today, line_id)
    days = (spans[0][0], spans[-1][1])
    counted = {
        line_id: counts
        for line_id, *counts in live_time()
        .filter(approved_time(), service__in=lines)
        .order_by()
        .values_list("service_id")
        .annotate(Sum("minutes"), Sum("billable_minutes"), inside=Count("id", filter=Q(date__range=days)))
    }
    invoiced_now = set(
        InvoiceTime.objects.filter(
            service__in=lines, line__invoice__sent_at__isnull=False, line__invoice__date__range=days
        ).values_list("service_id", flat=True)
    )
    # What each entry earned depends on the ones before it, so of these lines all time is read
    worked_now = {line_id for line_id, (*_, inside) in counted.items() if inside}
    needed = {
        line_id
        for line_id, line in lines.items()
        if line_id in worked_now
        or line.billing == Billing.HOURS
        and (line_id in invoiced_now or _stopped_in(spans, budgets[line.budget_id], today))
    }
    entries = _time_of(needed)
    held = _held(needed | {line.id for line in lines.values() if line.billing == Billing.FIXED})
    for line_id, line in lines.items():
        line.budget = budgets[line.budget_id]
        is_hours = line.billing == Billing.HOURS
        if is_hours and line_id not in needed:
            continue
        worked, billed, _ = counted.get(line_id, (0, 0, 0))
        parts, on_entries, loose = held(line_id, own_time := entries.get(line_id, []))
        if is_hours and on_entries:
            rows = [
                (day, entry_id, minutes, *on_entries.get(entry_id, (0, ZERO))) for day, entry_id, _, minutes in own_time
            ]
        else:
            rows = [(day, entry_id, row[is_hours], 0, ZERO) for day, entry_id, *row in own_time]
        sums = LineSums(line, worked, billed, today, taken=parts)
        for row in sums.earned_between(spans, rows, loose):
            yield line.budget, line_id, row


def _stopped_in(spans, budget, today) -> bool:
    """Whether hours nobody invoices anymore went off what it earned on one of these days."""
    if not (budget.state == BudgetState.FINISHED and budget.nothing_more_on and budget.finished_on):
        return False
    return span_of(spans, min(budget.finished_on, today)) is not None


def _retainers(budgets, spans, today, bought):
    if not budgets:
        return
    first, last = spans[0][0], spans[-1][1]
    asked = []
    for months_of_one in retainer_periods(budgets, today).values():
        for month in months_of_one:
            is_now = month.period.starts_on <= last and month.period.ends_on >= first
            # What was invoiced on top of a fee can be from another month
            asked += [sums for sums in month.lines if not sums.is_cost and (is_now or sums.extra_before)]
            if is_now:
                yield from bought.rows(month.budget, spans, today, period=month.period)
                for sums in month.lines:
                    if sums.is_cost:
                        yield from bought.rows(month.budget, spans, today, sums.line.id, month.period)
    extra_ids = {sums.line.id for sums in asked if sums.extra_before}
    entries, held = _time_of(extra_ids), _held(extra_ids)
    for sums in asked:
        rows, loose = [], []
        if sums.extra_before:
            period = sums.period
            rows = [
                (day, entry_id, billed)
                for day, entry_id, _, billed in entries.get(sums.line.id, [])
                if period.starts_on <= day <= period.ends_on
            ]
            _, _, loose = held(sums.line.id, [], month=period.starts_on)
        for row in sums.earned_between(spans, rows, loose):
            yield sums.budget, sums.line.id, row


def _time_of(line_ids) -> dict:
    """The approved time of each line in order: ``(day, id, worked, billed)``."""
    if not line_ids:
        return {}
    rows = live_time().filter(approved_time(), service__in=line_ids).order_by("service_id", "date", "created_at", "id")
    rows = rows.values_list("service_id", "date", "id", "minutes", "billable_minutes")
    return {line_id: [row[1:] for row in found] for line_id, found in groupby(rows, key=itemgetter(0))}


def _held(line_ids):
    """What invoices took of these lines. Ask for one with its entries, or for one month of a retainer."""
    found = defaultdict(list)
    if line_ids:
        names = ("entry_id", "line__invoice_id", "line__invoice__date")
        for line_id, *row in taken_rows(line_ids, *names):
            found[line_id].append(row)

    def of(line_id, entries, month=None):
        on_entries, loose, parts = {}, [], found.get(line_id, [])
        # Most lines were never invoiced by the hour
        entry_ids = {entry_id for _, entry_id, *_ in entries} if parts else ()
        if month:
            parts = [row for row in parts if row[-1].month == month and row[-1].price is not None]
        for entry_id, invoice_id, day, part in parts:
            if not part.is_sent:
                continue
            if entry_id in entry_ids:
                minutes, amount = on_entries.get(entry_id, (0, ZERO))
                on_entries[entry_id] = (minutes + part.minutes, amount + part.amount)
            elif day:
                loose.append((day, invoice_id, part.amount))
        return [row[-1] for row in parts], on_entries, loose

    return of
