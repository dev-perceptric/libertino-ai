# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""The numbers of a budget: what was agreed, what's used, what's earned and what's left.

Every number about money in the app comes from here, so two pages can't disagree. Amounts are
decimals. A line is rounded once, and then lines are added up. Who may see the amounts is
decided in ``plane.utils.money``.
"""

# Python imports
import math
from bisect import bisect_right
from collections import defaultdict
from dataclasses import dataclass
from datetime import date, timedelta
from decimal import ROUND_FLOOR, ROUND_HALF_UP, Decimal

# Django imports
from django.db.models import BooleanField, Exists, ExpressionWrapper, OuterRef, Q, Sum

# Module imports
from plane.db.models import (
    ApprovalSetting,
    Billing,
    BudgetKind,
    BudgetState,
    EntryApproval,
    InvoiceKind,
    InvoiceTime,
    PriceUnit,
    Service,
    TimeEntry,
)
from plane.utils.expense_sums import ExpenseSums, expense_rows, expense_sums
from plane.utils.profit import BudgetAfterCost, LineAfterCost

# Currencies without cents
NO_CENTS = {
    *("BIF", "CLP", "DJF", "GNF", "ISK", "JPY", "KMF", "KRW", "PYG"),
    *("RWF", "UGX", "UYI", "VND", "VUV", "XAF", "XOF", "XPF"),
}
ZERO = Decimal(0)
# How far back the pace looks, and how much of it is needed to say something about the future
PACE_DAYS = 28
PACE_NEEDS_DAYS = 14
# A date further away than this says nothing
MAX_PACE_DAYS = 730
MAX_WEEKS = 12


def decimals(currency):
    return 0 if currency in NO_CENTS else 2


def round_money(amount, currency, rounding=ROUND_HALF_UP):
    return Decimal(amount).quantize(Decimal(1).scaleb(-decimals(currency)), rounding=rounding)


def share_out(minutes, everything, amount, currency):
    """Split an amount over minutes. Each part is rounded down, and the last one takes what's left over.

    ``amount`` says what the first so many minutes come to. That way no part is ever more than a
    cent off, however many there are.
    """
    last = max((index for index, part in enumerate(minutes) if part), default=None)
    parts, handed_out, so_far = [], ZERO, 0
    for index, part in enumerate(minutes):
        so_far += part
        if not part:
            parts.append(ZERO)
            continue
        reached = everything
        if index != last:
            reached = min(round_money(amount(so_far), currency, ROUND_FLOOR), everything)
        parts.append(reached - handed_out)
        handed_out = reached
    return parts


@dataclass(frozen=True)
class Earned:
    """What a line earned on a day, or from a day on for a fee. ``span`` is which of the asked days it's in."""

    span: int
    day: date
    amount: Decimal
    # "time", "fee" for what's earned by the day, "extra" for hours on top of a fee, "invoice" for what was invoiced
    # without hours or an expense that's still there, "expense" for something that was bought, "finish" for what
    # finishing the budget did, or "rest" for a finished price nobody worked on, when nobody knows which day that was
    source: str
    # The entry, the expense or the invoice
    source_id: object = None
    minutes: int = 0
    # A fee is earned up to and including this day
    last: date | None = None


def span_of(spans, day):
    """Which of these spans a day is in. They're in order, with both days included."""
    index = bisect_right(spans, day, key=lambda span: span[0]) - 1
    return index if index >= 0 and day <= spans[index][1] else None


def fee_rows(spans, starts_on, ends_on, reached):
    """What's earned by the day. Each span is the rounded amount at its end less the one at its start, so however the
    days are cut, together they're the whole amount.
    """
    for index, (first, last) in enumerate(spans):
        amount = reached(last) - reached(first - timedelta(days=1))
        if amount:
            yield Earned(index, max(first, starts_on), amount, "fee", last=min(last, ends_on))


def merge_outside(spans, entries):
    """Entries outside the spans only matter for how far a line was, so those in a row become one.

    An entry is ``(day, id, minutes, invoiced minutes, invoiced amount)``. Gives ``(span, entry)``.
    """
    merged = []
    for entry in entries:
        span = span_of(spans, entry[0])
        if span is None and merged and merged[-1][0] is None:
            _, (day, _, minutes, held, amount) = merged[-1]
            # What's free on one never makes up for what was invoiced on another
            free = max(0, minutes - held) + max(0, entry[2] - entry[3])
            merged[-1] = (None, (day, None, free, 0, amount + entry[4]))
        else:
            merged.append((span, entry))
    return merged


def unit_minutes(unit, budget):
    """How long one unit takes on this budget. A piece says nothing about time."""
    if unit == PriceUnit.PIECE:
        return None
    return 60 * (Decimal(budget.hours_per_day) if unit == PriceUnit.DAY else Decimal(1))


def usual_price(budget, unit):
    """What work for this client costs when nobody says otherwise: their hourly rate, if it's in the same currency."""
    minutes, client = unit_minutes(unit, budget), budget.client
    if minutes is None or client.hourly_rate is None or client.pays_in != budget.currency:
        return None
    return round_money(client.hourly_rate * minutes / 60, budget.currency)


def client_price_of(line):
    """The price an hours line follows as long as nobody typed one."""
    is_open = line.price is None and line.billing == Billing.HOURS
    return usual_price(line.budget, line.unit) if is_open else None


def price_of(line):
    """What one unit costs after the discount: the line's price, else what the client usually pays, else nothing."""
    price = client_price_of(line) if line.price is None else line.price
    return ZERO if price is None else Decimal(price) * (100 - Decimal(line.discount)) / 100


def planned_minutes_of(line):
    """The hours that were planned, or None when nobody said how many."""
    if line.unit == PriceUnit.PIECE:
        return line.planned_minutes
    if line.quantity is None:
        return None
    return round(line.quantity * unit_minutes(line.unit, line.budget))


@dataclass(frozen=True)
class Taken:
    """What invoices took from a line at one price. A credit note gives back, so its numbers are below zero."""

    # For one unit, after the discount. Empty: a draft at today's price, a fixed price, or an expense
    price: Decimal | None
    # Hours past the ceiling that someone chose to bill anyway
    is_over: bool
    is_sent: bool
    minutes: int
    # What it would have come to without a discount or a typed amount, and what it did come to
    usual: Decimal
    amount: Decimal
    # The first day of the period of a retainer
    month: date | None = None


def taken_rows(line_ids, *names, budget_ids=()):
    """What invoices took from these lines, as ``(service_id, *names, Taken)``.

    ``budget_ids`` adds the expenses on none of the lines of those budgets. They have no ``service_id``.
    """
    which = Q(service__in=line_ids)
    if budget_ids:
        which |= Q(service__isnull=True, expense__budget__in=budget_ids)
    rows = (
        InvoiceTime.objects.filter(which, line__invoice__deleted_at__isnull=True)
        .order_by()
        # A draft credit note gives nothing back yet, and a draft that replaces an invoice has the same work on it
        .exclude(line__invoice__sent_at__isnull=True, line__invoice__kind=InvoiceKind.CREDIT_NOTE)
        .exclude(line__invoice__sent_at__isnull=True, line__invoice__replaces__isnull=False)
        .annotate(is_sent=ExpressionWrapper(Q(line__invoice__sent_at__isnull=False), output_field=BooleanField()))
        .values_list("service_id", *names, "price", "line__is_over", "is_sent", "line__month")
        .annotate(Sum("minutes"), Sum("usual"), Sum("amount"))
    )
    for *key, price, is_over, is_sent, month, minutes, usual, amount in rows:
        yield (*key, Taken(price, is_over, is_sent, minutes, usual, amount, month))


def taken_of(line_ids, budget_ids=()):
    """What invoices took from each of these lines, by line id. Takes one query.

    What they took of expenses on none of the lines is there by budget id.
    """
    taken = defaultdict(list)
    names = ("expense__budget_id",) if budget_ids else ()
    for line_id, *budget_id, part in taken_rows(line_ids, *names, budget_ids=budget_ids):
        taken[line_id or budget_id[0]].append(part)
    return taken


def minutes_of(parts):
    return sum(part.minutes for part in parts)


def usual_of(parts):
    return sum((part.usual for part in parts), ZERO)


def amount_of(parts):
    return sum((part.amount for part in parts), ZERO)


def left_of(billed, sent):
    """What expenses still come to, once the invoiced ones are taken off for what they were."""
    return max(ZERO, billed - usual_of(sent))


class LineSums(LineAfterCost):
    """The numbers of one line, from the minutes that were worked and billed on it, its expenses, and what invoices
    took of it.

    ``approved`` are the minutes that were approved, billed ones on an hours line and else worked ones. Left out:
    all of them. Everything counts as used, and only approved time is earned and can be invoiced. What was invoiced
    keeps the price it had. The rest follows today's.

    ``people`` is what those people cost, a ``PeopleCost``. Only whoever asks for it gets it.
    """

    def __init__(
        self,
        line,
        worked=0,
        billed=0,
        today=None,
        *,
        taken=(),
        approved=None,
        expenses=ExpenseSums(),
        people=None,
    ):
        self.line = line
        self.budget = line.budget
        self.currency = line.budget.currency
        self.worked = worked
        self.billed = billed
        self.today = today
        self.expenses = expenses
        self.people = people
        self.is_cost = line.billing == Billing.COST
        self.is_finished = self.budget.state == BudgetState.FINISHED
        self.price = price_of(line)
        self.planned_minutes = planned_minutes_of(line)
        # Hours lines count what's billed, the others what's worked
        self.used_minutes = billed if line.billing == Billing.HOURS else worked
        self.approved_minutes = self.used_minutes if approved is None else approved
        self._sent = [part for part in taken if part.is_sent]
        self.invoiced = amount_of(self._sent)
        # Waits on a draft. It's still part of what there's to invoice
        self.on_drafts = amount_of(part for part in taken if not part.is_sent)
        # ``settle`` changes the total. What each hour comes to still follows this one
        self.total = self._whole = self._total()
        self.to_invoice = self._still_open = self._to_invoice()
        self.earned = self._earned(today, self.is_finished)
        self.used = self._used()
        # What it earned by itself until the day the budget was finished. The rest came with finishing it
        self.earned_before = self.earned
        if self.is_finished and self.budget.finished_on:
            self.earned_before = self._earned(self.budget.finished_on, False)
        if self.is_settled:
            self._settle()

    @property
    def is_settled(self):
        """Nothing more gets invoiced, so it's worth what was invoiced."""
        return self.is_finished and self.budget.nothing_more_on is not None

    def _settle(self):
        self.total = self.used = self.earned = self.invoiced
        self.to_invoice = ZERO

    @property
    def earned_at_finish(self):
        """What it earned on the day the budget was finished, on top of the work. Below zero with nothing more to
        invoice and more work than was invoiced."""
        return self.earned - self.earned_before

    @property
    def left(self):
        """Below zero, the line is over."""
        return None if self.total is None else self.total - self.used

    @property
    def left_minutes(self):
        return None if self.planned_minutes is None else self.planned_minutes - self.used_minutes

    @property
    def waiting_minutes(self):
        """Used, and not approved: it waits, was sent back, or was never sent."""
        return self.used_minutes - self.approved_minutes

    @property
    def given_away_minutes(self):
        """Hours past the ceiling, which nobody pays for."""
        return max(0, -self.left_minutes - self.billed_over_minutes) if self._ceiling is not None else 0

    @property
    def billed_over_minutes(self):
        """Hours past the ceiling that were invoiced anyway."""
        return minutes_of(part for part in self._sent if part.is_over)

    @property
    def was_invoiced(self):
        return bool(self._sent)

    @property
    def adjusted(self):
        """What was invoiced less what it would have come to. Below zero, that much was given away."""
        return self.invoiced - usual_of(self._sent)

    @property
    def free_minutes(self):
        """Hours that may be charged and aren't on an invoice yet. Those on a draft are in it."""
        return self._free(self.approved_minutes)

    @property
    def waiting_to_bill(self):
        """Hours that can be charged once someone approved them."""
        return max(0, self.waiting_minutes) if self.line.billing == Billing.HOURS else 0

    @property
    def room(self):
        """How many minutes can still be invoiced under the ceiling, or None without one."""
        return None if self._ceiling is None else max(0, self.planned_minutes - minutes_of(self._inside))

    @property
    def over_minutes(self):
        """Hours past the ceiling that aren't on an invoice."""
        return 0 if self.room is None else max(0, self.free_minutes - self.room)

    @property
    def _inside(self):
        """What was invoiced of the hours that were agreed. Billing extra hours takes nothing off those."""
        return [part for part in self._sent if not part.is_over]

    @property
    def hour_agreed(self):
        """What an hour brings in when the work takes as long as planned. Not rounded."""
        if self.line.billing == Billing.HOURS:
            return self.price * 60 / unit_minutes(self.line.unit, self.budget)
        if self.line.billing != Billing.FIXED or not self.planned_minutes or self.line.quantity is None:
            return None
        return self.line.quantity * self.price * 60 / self.planned_minutes

    @property
    def _ceiling(self):
        return self._whole if self.line.billing == Billing.HOURS and self.line.has_ceiling else None

    def _free(self, minutes):
        return max(0, minutes - minutes_of(self._sent)) if self.line.billing == Billing.HOURS else 0

    def _reached(self, minutes):
        """What the next so many minutes come to, before rounding.

        They go on from what was invoiced at the same price, so many small invoices lose no cent.
        """
        if not minutes:
            return ZERO
        now = [part for part in self._sent if part.price == self.price]
        return max(ZERO, self._amount(minutes_of(now) + minutes) - usual_of(now))

    def usual_for(self, minutes, after=0):
        """What the next minutes on an invoice come to, once ``after`` others are taken."""
        return self._round(self._reached(after + minutes)) - self._round(self._reached(after))

    def _round(self, amount):
        return round_money(amount, self.currency)

    @property
    def agreed(self):
        """The quantity times the price, whatever was invoiced."""
        return None if self.line.quantity is None else self._round(self.line.quantity * self.price)

    def _total(self):
        """What was agreed. What went out at another price, or with a discount, counts for what it was."""
        if self.line.billing == Billing.NOT_BILLED:
            return ZERO
        agreed = self.agreed
        if agreed is None or not self._sent:
            return agreed
        if self.line.billing == Billing.FIXED:
            return self.invoiced + max(ZERO, agreed - usual_of(self._sent))
        if self.line.billing == Billing.HOURS:
            earlier = [part for part in self._inside if part.price != self.price]
            return usual_of(earlier) + self._round(self._amount(max(0, self.planned_minutes - minutes_of(earlier))))
        return agreed

    def _to_invoice(self):
        if self.is_cost:
            return left_of(self.expenses.billed, self._sent)
        if self.line.billing == Billing.FIXED:
            return self._whole - self.invoiced
        if self.line.billing != Billing.HOURS:
            return ZERO
        rest = self._round(self._reached(self.free_minutes))
        return rest if self._ceiling is None else min(rest, max(ZERO, self._ceiling - usual_of(self._inside)))

    def _amount(self, minutes):
        """What this many minutes use up, before rounding. None when the line isn't used up by time."""
        if self.line.billing == Billing.HOURS:
            amount = minutes * self.price / unit_minutes(self.line.unit, self.budget)
            if self.planned_minutes is None or minutes > self.planned_minutes:
                return amount
            # A quantity isn't always a whole number of minutes, but a line that's exactly full is worth its total
            total = self.line.quantity * self.price
            return total if 0 < minutes == self.planned_minutes else min(amount, total)
        if self.line.billing == Billing.FIXED and self.planned_minutes:
            return minutes * self._whole / self.planned_minutes
        return None

    def _used(self):
        if self.line.billing == Billing.HOURS:
            return usual_of(self._sent) + self._round(self._reached(self._free(self.used_minutes)))
        # A fixed price without planned hours goes by as it's earned
        amount = self._amount(self.used_minutes)
        return self.earned if amount is None else self._round(amount)

    def _earned(self, today, is_finished):
        if self.is_cost:
            return self.invoiced + self._still_open
        if self.line.billing == Billing.NOT_BILLED:
            return ZERO
        if self.line.billing == Billing.HOURS:
            return self.invoiced + self._still_open
        if is_finished:
            return self._whole
        amount = self._amount(self.approved_minutes)
        return self._earned_by_the_day(today) if amount is None else min(self._round(amount), self._whole)

    def _earned_by_the_day(self, today):
        """Evenly between the start and the end. Without both, it's earned once the budget is finished."""
        start, end = self.budget.starts_on, self.budget.ends_on
        if not (start and end and today):
            return ZERO
        days = (end - start).days + 1
        passed = min(max((today - start).days + 1, 0), days)
        return self._round(self._whole * passed / days)

    def share_out(self, minutes, invoiced=None, *, with_rest=True):
        """What each of these minutes earned. They're all the approved minutes of the line, in order of date.

        Past a ceiling, or past the plan of a fixed price, time earns nothing. On a cost line the expenses do.
        ``invoiced`` has the minutes and the amount of each that went out on invoices. That's what those are worth.
        ``with_rest=False`` leaves out what finishing the budget did: that's ``earned_at_finish``, on that day.
        """
        if self.is_cost:
            return [ZERO] * len(minutes)
        # Nobody wrote down the day of a budget that was finished before we kept it
        is_whole = self.is_finished and (with_rest or not self.budget.finished_on)
        if self.line.billing == Billing.HOURS:
            invoiced = invoiced or [(0, ZERO)] * len(minutes)
            still_open = self.to_invoice if is_whole else self._still_open
            free = [max(0, own - held) for own, (held, _) in zip(minutes, invoiced)]
            parts = share_out(free, still_open, self._reached, self.currency)
            return [amount + part for (_, amount), part in zip(invoiced, parts)]
        everything = sum(minutes)
        earned = self.earned if is_whole else self.earned_before
        is_spread = is_whole and (self.is_settled or self.line.billing == Billing.FIXED)
        follows_the_hours = self._amount(0) is not None and not is_spread
        amount = self._amount if follows_the_hours else lambda so_far: earned * so_far / everything
        return share_out(minutes, earned, amount, self.currency)

    def earned_between(self, spans, entries, loose=()):
        """What was earned on the days of these spans, as a list of ``Earned``. Together all days are ``earned``.

        ``entries`` are all the approved ones of the line in order of date, as ``(day, id, minutes, invoiced minutes,
        invoiced amount)``, with the billed minutes on an hours line and else the worked ones. ``loose`` has what was
        invoiced without an entry that's still there, as ``(day, invoice id, amount)``.
        """
        if self.line.billing in (Billing.COST, Billing.NOT_BILLED):
            return []
        finish = self.finish_rows(spans)
        if self.line.billing == Billing.HOURS:
            return [*self._shared_between(spans, entries), *loose_rows(spans, loose), *finish]
        # Nobody wrote down the day of a budget that was finished before we kept it
        is_known = not self.is_finished or self.budget.finished_on
        if is_known and self._amount(0) is None:
            start = self.budget.starts_on
            if not (start and self.budget.ends_on and self.today):
                return finish
            ends_on = min(self.budget.ends_on, self._last_day)
            return [*fee_rows(spans, start, ends_on, self._reached_by_the_day), *finish]
        if self.approved_minutes:
            return [*self._shared_between(spans, entries), *finish]
        if is_known:
            return finish
        # Finished, and nobody worked on it
        day = self.budget.ends_on or self.budget.created_at.date()
        span = span_of(spans, min(day, self.today) if self.today else day)
        return [Earned(span, day, self.earned, "rest")] if self.earned and span is not None else []

    @property
    def _last_day(self):
        """The last day it earned something by itself."""
        return min(filter(None, (self.today, self.is_finished and self.budget.finished_on)), default=None)

    def finish_rows(self, spans):
        """What finishing the budget did, on that day. Nothing when nobody knows the day."""
        return finish_rows(spans, self._last_day, self.earned_at_finish)

    def _shared_between(self, spans, entries, source="time"):
        merged = merge_outside(spans, entries)
        minutes, invoiced = [row[2] for _, row in merged], [(row[3], row[4]) for _, row in merged]
        amounts = self.share_out(minutes, invoiced, with_rest=False)
        return [
            Earned(span, row[0], amount, source, row[1], row[2])
            for (span, row), amount in zip(merged, amounts)
            if span is not None and (amount or row[2])
        ]

    def _reached_by_the_day(self, day):
        """What was earned by the day up to and including this one, before finishing the budget added the rest."""
        if day >= self._last_day:
            return self.earned_before
        start = self.budget.starts_on
        days = (self.budget.ends_on - start).days + 1
        return self._round(self._whole * min(max((day - start).days + 1, 0), days) / days)


def loose_rows(spans, loose):
    placed = ((span_of(spans, day), day, invoice_id, amount) for day, invoice_id, amount in loose if amount)
    return [
        Earned(span, day, amount, "invoice", invoice_id) for span, day, invoice_id, amount in placed if span is not None
    ]


def finish_rows(spans, day, amount):
    span = span_of(spans, day) if amount and day else None
    return [] if span is None else [Earned(span, day, amount, "finish")]


def add_up(values):
    """The sum of what's known, or None when nothing is."""
    known = [value for value in values if value is not None]
    return sum(known) if known else None


class BudgetSums(BudgetAfterCost):
    """The numbers of its lines, added up. Lines without a total or planned hours don't count towards what's left.

    So what's used is in two parts: ``total - used_of_total`` is what's left, and ``used_open`` is what was
    used on lines without a total.

    Hours that are over on one line never take from what's left on another, so with minutes these are apart too:
    ``used_of_planned_minutes`` and ``left_minutes`` make up ``planned_minutes``, and ``over_minutes`` come on top.
    With nothing left, ``left_minutes`` says how far it's over. Work that isn't billed has its own ``included``
    numbers, because the client doesn't read about it. That way both read the same hours.

    ``off_lines`` are the expenses on none of its lines, and ``off_lines_taken`` is what invoices took of those.
    They're used and earned, and nobody planned them.
    """

    # The month of a retainer these are for, see ``plane.utils.budget_periods``
    period = None

    def __init__(self, budget, lines, today, *, off_lines=ExpenseSums(), off_lines_taken=()):
        self.budget = budget
        self.lines = lines
        self.today = today
        sent = [part for part in off_lines_taken if part.is_sent]
        off_invoiced, off_open = amount_of(sent), left_of(off_lines.billed, sent)
        # What was earned on the day the budget was finished, see ``LineSums``
        self.earned_at_finish = sum((line.earned_at_finish for line in lines), ZERO)
        if budget.state == BudgetState.FINISHED and budget.nothing_more_on:
            self.earned_at_finish -= off_open
            off_open = ZERO
        self.off_lines = off_lines._replace(billed=off_invoiced + off_open)
        self.total = add_up(line.total for line in lines)
        self.used = sum((line.used for line in lines), self.off_lines.billed)
        self.earned = sum((line.earned for line in lines), self.off_lines.billed)
        self.invoiced = sum((line.invoiced for line in lines), off_invoiced)
        self.to_invoice = sum((line.to_invoice for line in lines), off_open)
        off_drafts = amount_of(part for part in off_lines_taken if not part.is_sent)
        self.on_drafts = sum((line.on_drafts for line in lines), off_drafts)
        self.left = add_up(line.left for line in lines)
        self.worked = sum(line.worked for line in lines)
        self.used_minutes = sum(line.used_minutes for line in lines)
        self.waiting_minutes = sum(line.waiting_minutes for line in lines)
        planned = [line for line in lines if line.planned_minutes is not None]
        billed = [line for line in planned if line.line.billing != Billing.NOT_BILLED]
        # Without anything to bill, the team's own hours are what the budget is about
        self.planned_lines = billed or planned
        included = [line for line in planned if line.line.billing == Billing.NOT_BILLED] if billed else []
        self.planned_minutes = add_up(line.planned_minutes for line in self.planned_lines)
        self.over_minutes = sum(max(0, -line.left_minutes) for line in self.planned_lines)
        self.left_minutes = add_up(max(0, line.left_minutes) for line in self.planned_lines) or (
            -self.over_minutes if self.planned_lines else None
        )
        self.included_minutes = add_up(line.planned_minutes for line in included)
        self.included_left_minutes = add_up(line.left_minutes for line in included)
        self.used_included_minutes = sum(line.used_minutes for line in included)
        self.used_of_total = sum((line.used for line in lines if line.total is not None), ZERO)
        self.used_open = self.used - self.used_of_total
        self.used_of_planned_minutes = sum(line.used_minutes for line in self.planned_lines) - self.over_minutes
        self.used_open_minutes = sum(line.used_minutes for line in lines if line.planned_minutes is None)

    @property
    def is_past_end(self):
        return bool(
            self.budget.state == BudgetState.ACTIVE and self.budget.ends_on and self.budget.ends_on < self.today
        )

    def attention(self, with_money):
        """Why someone should look at this budget: it's over, nearly used up, or past its end date."""
        if self.budget.state != BudgetState.ACTIVE:
            return ""
        used = self.used_of_planned_minutes + self.over_minutes
        pairs = [(self.planned_minutes, (self.planned_minutes or 0) - used)]
        # Bought for more than was agreed. Spending all of it is fine
        if with_money and any(line.is_cost and line.total and line.left < 0 for line in self.lines):
            return "over"
        # A retainer earns its fee whether the hours are used or not
        if with_money and self.budget.kind != BudgetKind.RETAINER:
            # Only lines that time uses up. A cost, or a price that goes by the day, isn't a warning
            timed = [line for line in self.lines if line.planned_minutes and line.total and not line.is_cost]
            pairs.append((sum(line.total for line in timed), sum(line.left for line in timed)))
        pairs = [(total, left) for total, left in pairs if total]
        if any(left < 0 for _, left in pairs):
            return "over"
        # The same percentage as the first message to the owner
        if any((total - left) * 100 >= self.budget.warn_first * total for total, left in pairs):
            return "nearly"
        return "past_end" if self.is_past_end else ""


def live_time():
    """Time that counts. A deleted project takes its hours along."""
    return TimeEntry.objects.filter(project__deleted_at__isnull=True)


def approved_time():
    """The time that may be charged and shown to a client. All of it where nobody has to approve time.

    Always use it on a query of time entries, never through a relation.
    """
    asks = ApprovalSetting.objects.filter(workspace=OuterRef("workspace_id"), kind="time", is_on=True)
    return Q(approval=EntryApproval.APPROVED) | ~Q(Exists(asks))


def budget_sums(budgets, today, entries=Q(), *, with_cost=False):
    """The sums of each of these budgets, by id. Of a retainer they're the ones of the month that's shown.

    Takes four queries, and three more for retainers, however many there are. ``entries`` narrows which
    time counts. ``with_cost`` takes one more, for what people cost.
    """
    budgets = {budget.id: budget for budget in budgets}
    retainers = [budget for budget in budgets.values() if budget.has_months]
    minutes = {
        row["service_id"]: row
        for row in live_time()
        .filter(entries, service__budget__in=set(budgets) - {budget.id for budget in retainers})
        .order_by()
        .values("service_id")
        .annotate(
            worked=Sum("minutes"),
            billed=Sum("billable_minutes"),
            approved_worked=Sum("minutes", filter=approved_time(), default=0),
            approved_billed=Sum("billable_minutes", filter=approved_time(), default=0),
        )
    }
    services = defaultdict(list)
    for line in Service.objects.filter(budget__in=budgets).select_related("kind"):
        # The budget came with its client and workspace already
        line.budget = budgets[line.budget_id]
        services[line.budget_id].append(line)
    line_ids = [line.id for lines in services.values() for line in lines]
    taken, spent = taken_of(line_ids, budgets), expense_rows(budgets)
    costs = _cost_rows(line_ids) if with_cost else None
    sums = {}
    if retainers:
        # It builds on the sums in this file
        from plane.utils.budget_periods import retainer_periods, shown_sums

        periods = retainer_periods(retainers, today, entries, expenses=spent, costs=costs, taken=taken)
        for budget in retainers:
            sums[budget.id] = shown_sums(budget, periods[budget.id], services[budget.id], today)
    expenses, people = expense_sums(spent), people_by_line(costs)
    for budget_id, budget in budgets.items():
        if budget_id not in sums:
            lines = [
                _line_sums(
                    line,
                    minutes.get(line.id),
                    today,
                    taken=taken[line.id],
                    expenses=expenses[budget_id, line.id],
                    people=people(line.id),
                )
                for line in services[budget_id]
            ]
            sums[budget_id] = BudgetSums(
                budget, lines, today, off_lines=expenses[budget_id, None], off_lines_taken=taken[budget_id]
            )
    return sums


def _line_sums(line, row, today, **parts):
    if row is None:
        return LineSums(line, today=today, **parts)
    approved = row["approved_billed" if line.billing == Billing.HOURS else "approved_worked"]
    return LineSums(line, row["worked"], row["billed"], today, approved=approved, **parts)


def _cost_rows(line_ids):
    # It builds on the sums in this file
    from plane.utils.person_costs import cost_rows

    return cost_rows(line_ids)


def people_by_line(costs):
    """A function that says what the people on a line cost, between two days if there are any. It answers None when
    nobody asked for the cost."""
    if costs is None:
        return lambda line_id, first=None, last=None: None
    from plane.utils.person_costs import people_cost

    rows = defaultdict(list)
    for row in costs:
        rows[row.line_id].append(row)
    return lambda line_id, first=None, last=None: people_cost(rows.get(line_id, ()), first, last)


def line_worths(line_ids, today):
    """What each approved entry on these lines is worth, by entry id: its currency and the amount.

    It looks at all the approved time on a line, so any way of grouping it adds up to what the line earned. In a
    retainer that goes for each month. Time outside its months is worth nothing.
    """
    lines = Service.objects.filter(id__in=line_ids).select_related("budget__client__workspace")
    rows = defaultdict(list)
    entries = live_time().filter(approved_time(), service_id__in=line_ids).order_by("date", "created_at", "id")
    for line_id, *row in entries.values_list("service_id", "date", "id", "minutes", "billable_minutes"):
        rows[line_id].append(row)
    taken, on_entries = defaultdict(list), defaultdict(lambda: (0, ZERO))
    for line_id, entry_id, part in taken_rows(line_ids, "entry_id"):
        taken[line_id].append(part)
        if part.is_sent and entry_id:
            minutes, amount = on_entries[entry_id]
            on_entries[entry_id] = (minutes + part.minutes, amount + part.amount)
    worths = {}

    def share(sums, rows):
        _, ids, worked, billed = zip(*rows) if rows else ((), (), (), ())
        if sums.line.billing == Billing.HOURS:
            amounts = sums.share_out(billed, [on_entries[entry_id] for entry_id in ids])
        else:
            amounts = sums.share_out(worked)
        worths.update({entry_id: (sums.currency, amount) for entry_id, amount in zip(ids, amounts)})

    retainers = {line.budget_id: line.budget for line in lines if line.budget.kind == BudgetKind.RETAINER}
    if retainers:
        from plane.utils.budget_periods import retainer_periods

        worths.update(
            {
                entry_id: (line.budget.currency, ZERO)
                for line in lines
                if line.budget_id in retainers
                for _, entry_id, *_ in rows[line.id]
            }
        )
        for months in retainer_periods(retainers.values(), today).values():
            for month in months:
                first, last = month.period.starts_on, month.period.ends_on
                for sums in month.lines:
                    share(sums, [row for row in rows.get(sums.line.id, ()) if first <= row[0] <= last])
    for line in lines:
        if line.budget_id not in retainers:
            _, _, worked, billed = zip(*rows[line.id]) if rows[line.id] else ((), (), (), ())
            share(LineSums(line, sum(worked), sum(billed), today, taken=taken[line.id]), rows[line.id])
    return worths


def unplaced_worth(client, billed) -> Decimal:
    """What an entry without a budget line comes to.

    Each on its own. There's no agreed amount to add up to, and an entry is worth the same on every page.
    """
    return round_money(billed * (client.hourly_rate or ZERO) / 60, client.pays_in)


def entry_worths(entries, clients, today):
    """What each of these entries is worth, by id: its currency and the amount.

    On a budget it's the entry's share of what the line earned. Without a line it's the client's
    hourly rate, and time without a client has no worth. Nor has time that isn't approved yet. ``entries`` come from
    ``entries_with_client``.
    """
    rows = list(
        entries.filter(approved_time())
        .order_by("date", "created_at", "id")
        .values_list("id", "service_id", "item_client_id", "project_id", "billable_minutes")
    )
    worths = line_worths({line_id for _, line_id, *_ in rows if line_id}, today)
    for entry_id, line_id, item_client_id, project_id, billed in rows:
        client_id = clients.client_id(item_client_id, project_id)
        if not line_id and client_id:
            client = clients.companies[client_id]
            worths[entry_id] = (client.pays_in, unplaced_worth(client, billed))
    return {entry_id: worths[entry_id] for entry_id, *_ in rows if entry_id in worths}


def first_day_of_week(day, week_start):
    """The first day of the week ``day`` is in, where Sunday is 0."""
    return day - timedelta(days=(day.isoweekday() - week_start) % 7)


def use_per_week(days, today, week_start):
    """Minutes per week from the first one with time until now. ``days`` are dates with their minutes."""
    if not days:
        return []
    totals = defaultdict(int)
    for day, minutes in days:
        totals[first_day_of_week(day, week_start)] += minutes
    this_week = first_day_of_week(today, week_start)
    count = min(max((this_week - min(totals)).days // 7 + 1, 1), MAX_WEEKS)
    weeks = [this_week - timedelta(weeks=back) for back in reversed(range(count))]
    return [{"start": week, "minutes": totals.get(week, 0)} for week in weeks]


def pace_per_week(budget, planned_minutes):
    """How many minutes a week use the plan up evenly between the start and the end."""
    if not (budget.starts_on and budget.ends_on and planned_minutes):
        return None
    return round(planned_minutes * 7 / ((budget.ends_on - budget.starts_on).days + 1))


def runs_out_on(days, left_minutes, today):
    """The day the hours are used up when work goes on as in the last four weeks."""
    if not days or not left_minutes or left_minutes < 0:
        return None
    known_days = (today - min(day for day, _ in days)).days + 1
    if known_days < PACE_NEEDS_DAYS:
        return None
    since = today - timedelta(days=PACE_DAYS - 1)
    recent = sum(minutes for day, minutes in days if since <= day <= today)
    if not recent:
        return None
    needed = math.ceil(left_minutes * min(known_days, PACE_DAYS) / recent)
    return today + timedelta(days=needed) if needed <= MAX_PACE_DAYS else None
