# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""The months of a retainer: what each one comes to, and when it opens and closes.

In here a week, month, quarter or year is called a period. Each line keeps its own hours, price and
rules per period in ``ServicePeriod``, so a later change never touches an earlier one.
"""

# Python imports
from bisect import bisect_right
from collections import defaultdict
from copy import copy
from datetime import date, timedelta
from decimal import ROUND_HALF_UP, Decimal
from uuid import UUID
from zoneinfo import ZoneInfo

# Django imports
from django.db import transaction
from django.db.models import Exists, F, Max, OuterRef, Q, Sum
from django.utils import timezone

# Module imports
from plane.db.models import (
    Billing,
    Budget,
    BudgetKind,
    BudgetPeriod,
    BudgetState,
    ExtraHours,
    PeriodLength,
    PeriodState,
    PriceUnit,
    ServicePeriod,
)
from plane.utils.budget import (
    ZERO,
    BudgetSums,
    Earned,
    LineSums,
    amount_of,
    approved_time,
    client_price_of,
    fee_rows,
    finish_rows,
    left_of,
    live_time,
    loose_rows,
    minutes_of,
    people_by_line,
    planned_minutes_of,
    share_out,
    span_of,
    taken_of,
    unit_minutes,
    usual_of,
)
from plane.utils.expense_sums import expense_rows, expense_sums
from plane.utils.invoice_locks import invoiced_months, refuse
from plane.utils.registry import PERIOD_CLOSE_CHECKS, load
from plane.utils.rollover import Hours, Terms, carry_on
from plane.utils.time_tracking import latest_date

# In these states no more months come
STANDS_STILL = (BudgetState.PROPOSED, BudgetState.FINISHED)
# What a line keeps for each period, and what the next one starts with
TERMS = ("quantity", "price", "discount", "unused", "unused_lasts", "extra")
# A period takes time for at least this long after it was made, so a retainer that starts in the past can be filled
OPEN_DAYS = 10
# Of those, what the fee comes from
FEE = {"quantity", "price", "discount"}
NO_HOURS = Hours(own=0, rolled=0, worked_out=0, available=0, used=0, extra=0, sources=())


class PeriodSums(LineSums):
    """One line of a retainer in one period. ``line`` is a copy with the terms of that period.

    The fee is earned by the day, whether the hours are used or not. Only hours say whether it's over.
    ``approved`` are the billed minutes that were approved: extra hours are only charged once they are.
    ``approved_worked`` are the worked ones, for a line with a fixed price. ``taken`` is what invoices took of this
    period: parts of the fee without a price, and extra hours at the price they had.
    Without a ``period`` the line isn't in the one that's shown, and it comes to nothing. The other ``parts`` are the
    ones of ``LineSums``.
    """

    def __init__(
        self,
        line,
        worked=0,
        billed=0,
        today=None,
        *,
        period=None,
        hours=NO_HOURS,
        approved=None,
        approved_worked=None,
        row=None,
        **parts,
    ):
        self.period = period
        self.hours = hours
        # The stored ServicePeriod, and the first day of each period the carried hours come from
        self.row = row
        self.sources = ()
        self.approved = billed if approved is None else approved
        used = self.approved if line.billing == Billing.HOURS else approved_worked
        super().__init__(line, worked, billed, today, approved=used, **parts)
        self.planned_minutes = self._available()

    @property
    def rolls_over(self):
        """Only hours do. A fixed line in a retainer is a fee, such as hosting."""
        return self.line.billing == Billing.HOURS

    @property
    def own_minutes(self):
        """The hours of this period itself, without what was carried in."""
        return self.hours.own if self.rolls_over else self.planned_minutes

    @property
    def rolled_minutes(self):
        return self.hours.rolled

    @property
    def extra_minutes(self):
        """Hours past what was available, whatever happens with them."""
        return self.hours.extra

    @property
    def given_away_minutes(self):
        return self.extra_minutes if self.line.extra == ExtraHours.GIVEN_AWAY else 0

    def _available(self):
        if self.period is None:
            return None
        return self.hours.available if self.rolls_over else planned_minutes_of(self.line)

    @property
    def sent_extra(self):
        return [part for part in self._sent if part.price is not None]

    @property
    def free_minutes(self):
        """Extra hours that may be charged and aren't on an invoice yet."""
        return max(0, self._extra_of(self.approved) - minutes_of(self.sent_extra))

    @property
    def waiting_to_bill(self):
        """Extra hours that someone still has to approve."""
        return self._extra_of(self.billed) - self._extra_of(self.approved)

    @property
    def not_extra_anymore(self):
        """Minutes that were invoiced as extra hours, and fit in the period since."""
        return max(0, minutes_of(self.sent_extra) - self._extra_of(self.approved))

    def _extra_of(self, minutes):
        """How many of the minutes that were billed are charged on top of the fee."""
        if self.period is None or not self.rolls_over or self.line.extra != ExtraHours.BILLED:
            return 0
        return max(0, minutes - self.hours.available)

    def _total(self):
        self.fee = self.fee_left = self.extra = self.extra_left = ZERO
        # What the fee and the extra hours came to before ``settle`` changed them
        self.fee_before = self.extra_before = ZERO
        if self.period is None:
            return ZERO
        if self.is_cost:
            # What was planned to be bought. The client pays for it once it is
            self.fee = self._agreed_fee()
            return self.fee
        sent_fee = [part for part in self._sent if part.price is None]
        self.fee_left = max(ZERO, self._agreed_fee() - usual_of(sent_fee))
        # What went out at another price, or with a discount, counts for what it was
        self.fee = sum((part.amount for part in sent_fee), self.fee_left)
        self.extra_left = self._round(self._reached(self.free_minutes))
        self.extra = sum((part.amount for part in self.sent_extra), self.extra_left)
        self.fee_before, self.extra_before = self.fee, self.extra
        return self.fee + self.extra

    def _agreed_fee(self):
        if self.line.billing == Billing.NOT_BILLED:
            return ZERO
        fee = self.agreed or ZERO
        if self.line.unit != PriceUnit.PIECE or not is_by_the_day(self.budget, self.period.starts_on):
            return fee
        # Hours were counted by the day already. Of one piece only the price can be
        return self._round(by_the_day(fee, self.period.starts_on, self.budget.every))

    def _amount(self, minutes):
        if not self.rolls_over:
            return None
        return minutes * self.price / unit_minutes(self.line.unit, self.budget)

    def _earned(self, today, is_finished):
        if self.is_cost:
            return self.invoiced + self._still_open
        if self.line.billing == Billing.NOT_BILLED:
            return ZERO
        return self._earned_by_the_day(today, is_finished) + self.extra

    def _earned_by_the_day(self, today, is_finished=False):
        if is_finished:
            # Nothing is added to a finished budget anymore, so a period that had begun by then has earned its fee
            today = self.budget.finished_on or today
        if self.period is None or today is None or today < self.period.starts_on:
            return ZERO
        days = (self.period.ends_on - self.period.starts_on).days + 1
        passed = days if is_finished else min((today - self.period.starts_on).days + 1, days)
        return self._round(self.fee * passed / days)

    def _used(self):
        return self.earned

    def _to_invoice(self):
        if self.is_cost:
            return left_of(self.expenses.billed, self._sent)
        has_begun = self.period and self.today and self.period.starts_on <= self.today
        if not has_begun or self.line.billing not in (Billing.HOURS, Billing.FIXED):
            return ZERO
        return self.fee_left + self.extra_left

    def _settle(self):
        super()._settle()
        if not self.is_cost:
            self.extra = amount_of(self.sent_extra)
            self.fee = self.invoiced - self.extra
            self.fee_left = self.extra_left = ZERO

    def share_out(self, minutes, invoiced=None, *, with_rest=True):
        """The hours that were available share the fee, and the ones past them share what's billed for them."""
        if self.is_cost:
            return [ZERO] * len(minutes)
        everything = sum(minutes)
        earned = self.earned if with_rest else self.earned_before
        fee = earned - self.extra
        inside = min(everything, self.hours.available) if self.rolls_over else everything
        if not inside or fee < 0:
            return share_out(minutes, earned, lambda so_far: earned * so_far / everything, self.currency)

        def amount(so_far):
            if so_far <= inside:
                return fee * so_far / inside
            return fee + self.extra * (so_far - inside) / (everything - inside)

        return share_out(minutes, earned, amount, self.currency)

    def earned_between(self, spans, entries, loose=()):
        """The fee goes by the day, and extra hours are on the days they were worked. ``entries`` are the approved ones
        of this period. Whatever was invoiced on them is in what's extra already."""
        if self.line.billing in (Billing.COST, Billing.NOT_BILLED):
            return []
        ends_on = min(self.period.ends_on, self._last_day)
        rows = list(fee_rows(spans, self.period.starts_on, ends_on, self._reached_by_the_day))
        rows += self.finish_rows(spans)
        if not self.extra_before:
            return rows
        left, extra = self.hours.available, []
        for day, entry_id, minutes, *_ in entries:
            inside = min(left, minutes)
            left -= inside
            if minutes > inside:
                extra.append((day, entry_id, minutes - inside))
        everything = sum(minutes for *_, minutes in extra)
        if not everything:
            # They were invoiced, and are gone or fit in the period since
            day, invoice_id = max(((day, invoice_id) for day, invoice_id, _ in loose), default=(self.today, None))
            return rows + loose_rows(spans, [(day, invoice_id, self.extra_before)])
        amounts = share_out(
            [minutes for *_, minutes in extra],
            self.extra_before,
            lambda so_far: self.extra_before * so_far / everything,
            self.currency,
        )
        for (day, entry_id, minutes), amount in zip(extra, amounts):
            span = span_of(spans, day)
            if span is not None:
                rows.append(Earned(span, day, amount, "extra", entry_id, minutes))
        return rows

    def day_inside(self, day):
        """The same day, or the last one of the period. So what happened later still counts in its period."""
        return day if self.period.starts_on <= day <= self.period.ends_on else self.period.ends_on

    def finish_rows(self, spans):
        return finish_rows(spans, self.day_inside(self._last_day), self.earned_at_finish)

    def _reached_by_the_day(self, day):
        if day >= self._last_day:
            return self.earned_before - self.extra_before
        days = (self.period.ends_on - self.period.starts_on).days + 1
        return self._round(self.fee_before * min(max((day - self.period.starts_on).days + 1, 0), days) / days)


class MonthSums(BudgetSums):
    """A retainer in one period. ``absent`` are the lines of the budget that aren't in it."""

    def __init__(self, budget, lines, today, period=None, **off_lines):
        super().__init__(budget, lines, today, **off_lines)
        self.period = period
        # The periods right before and after it
        self.previous = self.next = None
        self.absent = []
        # Without what was planned to be bought: the client pays for that once it is
        self.fee = sum((line.fee for line in lines if not line.is_cost), ZERO)
        self.extra = sum((line.extra for line in lines), ZERO)
        hours = [line for line in lines if line.rolls_over]
        self.own_minutes = sum(line.own_minutes for line in hours)
        self.rolled_minutes = sum(line.rolled_minutes for line in hours)
        self.extra_minutes = sum(line.extra_minutes for line in hours)


def with_terms(line, terms):
    """A copy of the line as it was in one period. The line itself is never changed."""
    line, service = copy(line), line
    for name in TERMS:
        setattr(line, name, getattr(terms, name))
    # Without a price nobody had one when the period opened, so it doesn't follow what the client pays now
    line.price = ZERO if terms.price is None else terms.price
    line.has_ceiling = False
    line.budget = service.budget
    return line


def line_months(rows, minutes, today, taken=(), extras=None) -> list[PeriodSums]:
    """One line in each period that ran, the oldest first.

    ``rows`` are its ``ServicePeriod``s. ``minutes`` has by period id what was worked, billed and approved, and how
    much of the approved time was worked. ``taken`` is what invoices took of the line, in whatever period.
    ``extras`` answers the expenses and the cost of a row, as ``PeriodSums`` takes them.
    """
    lines = [with_terms(row.service, row) for row in rows]
    used = [minutes.get(row.period_id, (0, 0, 0, 0)) for row in rows]
    if rows and rows[0].service.billing == Billing.HOURS:
        hours = carry_on(
            [
                Terms(
                    own=planned_minutes_of(line) or 0,
                    used=billed,
                    unused=row.unused,
                    lasts=row.unused_lasts,
                    extra=row.extra,
                    corrected=row.corrected_minutes,
                )
                for line, row, (_, billed, *_) in zip(lines, rows, used)
            ]
        )
    else:
        hours = [NO_HOURS] * len(rows)
    months = []
    for line, row, (worked, billed, *approved), own_hours in zip(lines, rows, used, hours):
        counts = dict(zip(("approved", "approved_worked"), approved))
        about = {"period": row.period, "hours": own_hours, "row": row, "taken": taken_in(row.period, taken)}
        sums = PeriodSums(line, worked, billed, today, **about, **counts, **(extras(row) if extras else {}))
        sums.sources = tuple(
            (rows[index].period.starts_on if index >= 0 else None, minutes) for index, minutes in own_hours.sources
        )
        months.append(sums)
    return months


def taken_in(period, taken) -> list:
    """What invoices took of one period."""
    return [part for part in taken if part.month == period.starts_on]


def retainer_periods(
    budgets, today: date, entries: Q = Q(), *, with_cost=False, expenses=None, costs=None, taken=None
) -> dict[UUID, list[MonthSums]]:
    """Every period of these retainers that wasn't skipped, the oldest first. Takes five queries.

    ``entries`` narrows which time counts, for the portal. ``with_cost`` takes one more, for what people cost.
    ``expenses``, ``costs`` and ``taken`` are the ones of these budgets, when someone loaded them already.
    """
    budgets = {budget.id: budget for budget in budgets}
    periods = defaultdict(list)
    live = BudgetPeriod.objects.filter(budget__in=budgets).exclude(state=PeriodState.SKIPPED)
    for period in live.order_by("starts_on"):
        period.budget = budgets[period.budget_id]
        periods[period.budget_id].append(period)
    by_id = {period.id: period for rows in periods.values() for period in rows}

    services, rows = {}, defaultdict(list)
    stored = (
        ServicePeriod.objects.filter(period__in=by_id, service__deleted_at__isnull=True)
        .select_related("service__kind", "corrected_by")
        .order_by("service__sort_order", "service__created_at", "period__starts_on")
    )
    for row in stored:
        row.period = by_id[row.period_id]
        # One object for each line, with the budget that came with its client and workspace already
        row.service = services.setdefault(row.service_id, row.service)
        row.service.budget = row.period.budget
        rows[row.service_id].append(row)

    minutes = _minutes_by_period(rows, entries)
    taken = taken_of(rows, budgets) if taken is None else taken
    if with_cost and costs is None:
        from plane.utils.person_costs import cost_rows

        costs = cost_rows(list(rows))
    people, spent = people_by_line(costs), _expenses_by_period(expenses, budgets, periods)

    def extras(row):
        first, last = row.period.starts_on, row.period.ends_on
        return {
            "expenses": spent[row.period_id][row.period.budget_id, row.service_id],
            "people": people(row.service_id, first, last),
        }

    lines = defaultdict(list)
    for service_id, line_rows in rows.items():
        for sums in line_months(line_rows, minutes[service_id], today, taken[service_id], extras):
            lines[sums.period.id].append(sums)
    months = {}
    for budget_id, budget in budgets.items():
        months[budget_id] = [
            MonthSums(
                budget,
                lines[period.id],
                today,
                period=period,
                off_lines=spent[period.id][budget_id, None],
                off_lines_taken=taken_in(period, taken[budget_id]),
            )
            for period in periods[budget_id]
        ]
    for rows in months.values():
        for earlier, later in zip(rows, rows[1:]):
            earlier.next, later.previous = later.period, earlier.period
    return months


def _expenses_by_period(rows, budgets, periods):
    """What the expenses in each period come to, by budget and line. They find their period by their date."""
    by_budget = defaultdict(list)
    for row in expense_rows(budgets) if rows is None else rows:
        by_budget[row.budget_id].append(row)
    return {
        period.id: expense_sums(by_budget[budget_id], period.starts_on, period.ends_on)
        for budget_id, own in periods.items()
        for period in own
    }


def _minutes_by_period(rows, entries):
    """What was worked, billed and approved on each line in each period, the last one as billed and as worked.

    Time finds its period by its date.
    """
    minutes = defaultdict(lambda: defaultdict(lambda: (0, 0, 0, 0)))
    found = (
        live_time()
        .filter(entries, service__in=rows)
        .filter(
            service__periods__in=[row.id for line_rows in rows.values() for row in line_rows],
            service__periods__period__starts_on__lte=F("date"),
            service__periods__period__ends_on__gte=F("date"),
        )
        .order_by()
        .values_list("service_id", "service__periods__period_id")
        .annotate(
            worked=Sum("minutes"),
            billed=Sum("billable_minutes"),
            approved=Sum("billable_minutes", filter=approved_time(), default=0),
            approved_worked=Sum("minutes", filter=approved_time(), default=0),
        )
    )
    for service_id, period_id, *counts in found:
        minutes[service_id][period_id] = tuple(counts)
    return minutes


def row_on(rows, day):
    """The one of these ``ServicePeriod``s that ``day`` is in, if there is one. They're the oldest first."""
    index = bisect_right(rows, day, key=lambda row: row.period.starts_on) - 1
    return rows[index] if index >= 0 and day <= rows[index].period.ends_on else None


def shown_period(periods: list[MonthSums], today: date) -> MonthSums | None:
    """The one with today in it, else the last one that began, else the first one to come."""
    began = [sums for sums in periods if sums.period.starts_on <= today]
    return began[-1] if began else next(iter(periods), None)


def shown_sums(budget, periods, services, today) -> MonthSums:
    """What a retainer shows today. Without any period its lines are there, and they come to nothing."""
    return with_absent(shown_period(periods, today) or MonthSums(budget, [], today), services)


def with_absent(sums: MonthSums, services) -> MonthSums:
    """Add the lines that aren't in this period, such as one that starts next month."""
    present = {line.line.id for line in sums.lines}
    sums.absent = [PeriodSums(service, today=sums.today) for service in services if service.id not in present]
    return sums


def today_in(workspace) -> date:
    """The day it is where the workspace is."""
    return timezone.now().astimezone(ZoneInfo(workspace.timezone)).date()


def period_of(day: date, every: str) -> tuple[date, date]:
    """The first and last day of the week, month, quarter or year ``day`` is in. Weeks start on Monday."""
    if every == PeriodLength.WEEK:
        first = day - timedelta(days=day.weekday())
        return first, first + timedelta(days=6)
    length = {PeriodLength.MONTH: 1, PeriodLength.QUARTER: 3, PeriodLength.YEAR: 12}[every]
    month = (day.month - 1) // length * length + 1
    after = month + length
    return date(day.year, month, 1), date(day.year + after // 13, (after - 1) % 12 + 1, 1) - timedelta(days=1)


def by_the_day(whole: Decimal, starts_on: date, every: str) -> Decimal:
    """How much of a first period that starts halfway counts, when it's charged by the day. Not rounded yet."""
    first, last = period_of(starts_on, every)
    return Decimal(whole) * ((last - starts_on).days + 1) / ((last - first).days + 1)


def is_by_the_day(budget, starts_on: date) -> bool:
    """Whether the period that starts on this day is a first one that's charged by the day."""
    return budget.is_first_by_day and starts_on == budget.starts_on


def first_terms(quantity: Decimal, price: Decimal, unit: str, starts_on: date, every: str) -> tuple[Decimal, Decimal]:
    """The quantity and the fee of a first period by the day. Hours are counted in hundredths, and then they make
    the fee. A fee without hours is one piece, so there the amount goes by the day."""
    if unit == PriceUnit.PIECE:
        return quantity, by_the_day(quantity * price, starts_on, every)
    quantity = by_the_day(quantity, starts_on, every).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)
    return quantity, quantity * price


def period_name(first_day: date, every: str, with_year: bool = False) -> str:
    """What people call it, in the middle of a sentence: "June", "June 2026", "the week of June 1"."""
    year = f" {first_day.year}" if with_year else ""
    if every == PeriodLength.WEEK:
        return f"the week of {day_name(first_day)}" + (f", {first_day.year}" if with_year else "")
    if every == PeriodLength.YEAR:
        return str(first_day.year)
    if every == PeriodLength.QUARTER:
        first, last = period_of(first_day, every)
        return f"{first:%B} to {last:%B}{year}"
    return f"{first_day:%B}{year}"


def day_name(day: date) -> str:
    return f"{day:%B} {day.day}"


def at_the_start(text: str) -> str:
    """For the start of a sentence."""
    return text[:1].upper() + text[1:]


def spans(budget, through: date) -> dict[date, date]:
    """The first and last day of each period of a retainer that has begun by ``through``. Pauses are in it too."""
    found, start = {}, budget.starts_on
    while start and start <= through and (not budget.ends_on or start <= budget.ends_on):
        _, found[start] = period_of(start, budget.every)
        start = found[start] + timedelta(days=1)
    return found


def is_paused(budget, day: date) -> bool:
    return bool(budget.paused_from and budget.paused_from <= day <= (budget.paused_until or day))


def terms_for(line, starts_on: date) -> dict:
    """What this line keeps for the period that starts on this day, from how it is now."""
    terms = {name: getattr(line, name) for name in TERMS}
    if terms["price"] is None:
        terms["price"] = client_price_of(line)
    if is_by_the_day(line.budget, starts_on) and line.quantity is not None:
        terms["quantity"], _ = first_terms(line.quantity, ZERO, line.unit, starts_on, line.budget.every)
    return terms


def add_to_periods(lines, periods) -> None:
    """Put lines in periods, with the terms they have now."""
    ServicePeriod.objects.bulk_create(
        ServicePeriod(service=line, period=period, **terms_for(line, period.starts_on))
        for period in periods
        for line in lines
    )


def used_days(entries, expenses) -> set[date]:
    """The days something is on. A month or a line with one of them has to stay, or its money leaves every sum."""
    return {day for rows in (entries, expenses) for day in rows.order_by().values_list("date", flat=True).distinct()}


def empty_periods(budget, periods) -> list[BudgetPeriod]:
    """The ones of these without any time or expenses, and without anything on an invoice."""
    if not periods:
        return []
    days = used_days(live_time().filter(service__budget=budget), budget.expenses.all())
    days |= set(invoiced_months(budget))
    return [period for period in periods if not any(period.starts_on <= day <= period.ends_on for day in days)]


def arrange_periods(budget, through: date | None = None, skip_missed: bool = False) -> None:
    """Make the periods of a retainer fit its dates and its pause. It's safe to run twice.

    Opens the ones that are missing until today in the workspace, or until ``through``. Periods that ended stay
    as they are, whatever changed since. Ones that don't belong anymore go, unless they have time or expenses.
    ``skip_missed`` is for a budget or a client that comes back: nothing ran in the meantime, so nobody owes a fee
    for it. Call it inside a transaction. It takes turns with others who change this budget.
    """
    if budget.kind != BudgetKind.RETAINER:
        return
    budgets = Budget.objects.select_for_update(of=("self",)).select_related("workspace", "client__workspace")
    budget = budgets.filter(pk=budget.pk).first()
    if budget is None or budget.state == BudgetState.PROPOSED:
        return
    today = today_in(budget.workspace)
    is_finished = budget.state == BudgetState.FINISHED
    existing = list(budget.periods.all())
    wanted = spans(budget, max([today, through or today, *(period.starts_on for period in existing)]))

    last_day = budget.finished_on or today
    strangers = [
        period
        for period in existing
        if wanted.get(period.starts_on) != period.ends_on or (is_finished and period.starts_on > last_day)
    ]
    gone = empty_periods(budget, strangers)
    remove_periods(gone)
    if is_finished:
        return
    kept = {period.starts_on: period for period in existing if period not in gone}

    # What the pause changes in a period that didn't end yet
    still_going = [period for period in kept.values() if period.ends_on >= today and period not in strangers]
    pausing = [
        period for period in still_going if period.state == PeriodState.OPEN and is_paused(budget, period.starts_on)
    ]
    pausing = empty_periods(budget, pausing)
    BudgetPeriod.objects.filter(id__in=[period.id for period in pausing]).update(state=PeriodState.SKIPPED)
    ServicePeriod.objects.filter(period__in=pausing).delete()
    opening = [
        period
        for period in still_going
        if period.state == PeriodState.SKIPPED and not is_paused(budget, period.starts_on)
    ]
    BudgetPeriod.objects.filter(id__in=[period.id for period in opening]).update(state=PeriodState.OPEN)

    for start, end in wanted.items():
        if start in kept or any(period.starts_on <= end and start <= period.ends_on for period in kept.values()):
            continue
        is_skipped = is_paused(budget, start) or (skip_missed and end < today)
        period = BudgetPeriod.objects.create(
            budget=budget,
            starts_on=start,
            ends_on=end,
            state=PeriodState.SKIPPED if is_skipped else PeriodState.OPEN,
        )
        if not is_skipped:
            opening.append(period)
    if opening:
        lines = list(budget.services.filter(closed_at__isnull=True))
        for line in lines:
            line.budget = budget
        add_to_periods(lines, opening)
        # It builds on this file
        from plane.utils.budget_limits import budget_changed

        budget_changed(budget.id)


def rearrange_periods(budget, moved, skip_missed: bool = False) -> None:
    """The same, after someone changed its dates. ``moved`` names the fields that are different now."""
    if "is_first_by_day" in moved:
        # The hours of the first period are worked out again
        remove_periods(budget.periods.filter(starts_on=budget.starts_on))
    arrange_periods(budget, skip_missed=skip_missed)


def remove_periods(periods) -> None:
    ServicePeriod.objects.filter(period__in=periods).delete()
    BudgetPeriod.objects.filter(id__in=[period.id for period in periods]).delete()


def open_for(slug: str, project_id, client_id, day: date) -> None:
    """Open the period ``day`` is in, when it isn't there yet. For the retainers this time could go on.

    That way the first hours of a month never wait for the midnight job, and someone in Sydney can log
    time on the first while it's still the day before in the workspace.
    """
    if not client_id:
        return
    there = BudgetPeriod.objects.filter(budget=OuterRef("pk"), starts_on__lte=day, ends_on__gte=day)
    missing = Budget.objects.filter(
        ~Exists(there),
        Q(project_id=project_id) | Q(project__isnull=True),
        Q(ends_on__isnull=True) | Q(ends_on__gte=day),
        workspace__slug=slug,
        client_id=client_id,
        client__archived_at__isnull=True,
        state=BudgetState.ACTIVE,
        kind=BudgetKind.RETAINER,
        starts_on__lte=day,
    )
    for budget in missing.order_by("id"):
        with transaction.atomic():
            arrange_periods(budget, through=day)


def running_retainers():
    """Retainers that open and close months by themselves."""
    return Budget.objects.filter(
        kind=BudgetKind.RETAINER, client__archived_at__isnull=True, workspace__deleted_at__isnull=True
    ).exclude(state=BudgetState.PROPOSED)


def retainers_to_open():
    """The ones that miss a period somewhere on earth. ``arrange_periods`` looks at the workspace's own day."""
    last = Max("periods__ends_on", filter=Q(periods__deleted_at__isnull=True))
    return (
        running_retainers()
        .filter(state=BudgetState.ACTIVE, starts_on__lte=latest_date())
        .annotate(last=last)
        .filter(Q(last__isnull=True) | Q(last__lt=latest_date()))
        .filter(Q(ends_on__isnull=True) | Q(last__isnull=True) | Q(last__lt=F("ends_on")))
    )


def close_periods(workspace) -> int:
    """Close the periods that took time for long enough. Answers how many."""
    today, checks, closed = today_in(workspace), load(PERIOD_CLOSE_CHECKS), 0
    ended = BudgetPeriod.objects.filter(
        budget__in=running_retainers().filter(workspace=workspace), state=PeriodState.OPEN, ends_on__lt=today
    )
    for period in ended.select_related("budget__workspace"):
        made_on = period.created_at.astimezone(ZoneInfo(workspace.timezone)).date()
        takes_time_until = max(
            period.ends_on + timedelta(days=period.budget.closes_after_days), made_on + timedelta(days=OPEN_DAYS)
        )
        if today > takes_time_until and all(check(period) for check in checks):
            still_open = BudgetPeriod.objects.filter(pk=period.pk, state=PeriodState.OPEN)
            closed += still_open.update(state=PeriodState.CLOSED)
    return closed


def next_start(budget, months: list[MonthSums], today: date) -> date | None:
    """The first day of the period that opens next. None when there won't be one."""
    if not budget.starts_on or budget.state in STANDS_STILL:
        return None
    start = max(budget.starts_on, period_of(today, budget.every)[0])
    if months:
        start = max(start, months[-1].period.ends_on + timedelta(days=1))
    while is_paused(budget, start):
        if budget.paused_until is None:
            return None
        start = period_of(start, budget.every)[1] + timedelta(days=1)
    return None if budget.ends_on and start > budget.ends_on else start


def changes_from(budget, applies_from: str, today: date) -> date:
    """The first day new terms count: this period, or the next one."""
    first, last = period_of(today, budget.every)
    return first if applies_from == "current" else last + timedelta(days=1)


def open_rows(line, starts_on: date):
    """What this line keeps for the periods from this day on that aren't closed. With a lock."""
    return (
        ServicePeriod.objects.select_for_update(of=("self",))
        .filter(service=line, period__starts_on__gte=starts_on, period__state=PeriodState.OPEN)
        .filter(period__deleted_at__isnull=True)
        .select_related("period")
        .order_by("period__starts_on")
    )


def change_terms(line, applies_from: str, today: date, changed=TERMS) -> None:
    """Give the periods that are open the terms the line has now, from this one or the next. ``applies_from``
    is ``current`` or ``next``. Corrections stay, and so does everything that isn't in ``changed``.
    """
    names = [name for name in TERMS if name in changed]
    starts_on = first_day_changed(line.budget, applies_from, today)
    sent = invoiced_months(line.budget, line) if names else {}
    for row in open_rows(line, starts_on) if names else ():
        terms = terms_for(line, row.period.starts_on)
        is_other_fee = any(terms[name] != getattr(row, name) for name in FEE & set(names))
        if sent.get(row.period.starts_on) and is_other_fee:
            every = line.budget.every
            name = at_the_start(period_name(row.period.starts_on, every))
            following = period_name(row.period.ends_on + timedelta(days=1), every)
            refuse(f"{name} is invoiced, so its price stays. Change it from {following}.", field="applies_from")
        for name in names:
            setattr(row, name, terms[name])
        row.save(update_fields=[*names, "updated_at", "updated_by"])


def first_day_changed(budget, applies_from: str, today: date) -> date:
    """The same, for a retainer that may still have to start, or that starts halfway this period."""
    first = changes_from(budget, applies_from, today)
    return max(first, budget.starts_on or first)


def start_line(line, applies_from: str, today: date) -> None:
    """Put a new or reopened line in the periods that are open, from this one or the next."""
    starts_on = first_day_changed(line.budget, applies_from, today)
    there = ServicePeriod.objects.filter(service=line).values("period_id")
    periods = line.budget.periods.filter(starts_on__gte=starts_on, state=PeriodState.OPEN).exclude(id__in=there)
    add_to_periods([line], periods)


def planned_change(line, today: date) -> dict:
    """The terms of this line for now that differ from its own, because a later period already has new ones."""
    row = open_rows(line, first_day_changed(line.budget, "current", today)).first()
    if row is None or row.period.starts_on > today:
        return {}
    own = terms_for(line, row.period.starts_on)
    return {name: getattr(row, name) for name in TERMS if getattr(row, name) != own[name]}


def stop_line(line, today: date) -> None:
    """Take a closed line out of the periods after this one, so its fee stops. A period with time or
    expenses on it keeps it."""
    rows = list(open_rows(line, changes_from(line.budget, "next", today)))
    days = used_days(live_time().filter(service=line), line.expenses.all()) if rows else set()
    gone = [row.id for row in rows if not any(row.period.starts_on <= day <= row.period.ends_on for day in days)]
    ServicePeriod.objects.filter(id__in=gone).delete()


def upcoming_terms(service, months: list[MonthSums], shown: MonthSums, today: date) -> dict | None:
    """What this line changes to after the period that's shown, with the day it starts. None when nothing does."""
    budget = service.budget
    if service.closed_at or budget.state in STANDS_STILL:
        return None
    current = shown_period(months, today)
    if current and shown.period and shown.period.starts_on < current.period.starts_on:
        return None

    def terms_in(month):
        row = next((line.row for line in month.lines if line.line.id == service.id), None)
        return row and {name: getattr(row, name) for name in TERMS}

    now = terms_in(shown)
    for month in months:
        if shown.period is None or month.period.starts_on > shown.period.starts_on:
            terms = terms_in(month)
            if terms and terms != now:
                return {"starts_on": month.period.starts_on, **terms}
    starts_on = next_start(budget, months, today)
    terms = terms_for(service, starts_on) if starts_on else None
    return {"starts_on": starts_on, **terms} if terms and terms != now else None


def left_on(line, day: date, without=None) -> int | None:
    """Minutes left on a line on this day, as if the entry ``without`` wasn't there. Below zero, it's over.

    In a retainer that's what's left in the period of the day. None means there's no limit.
    """
    entries = ~Q(id=without.id) if without is not None and without.id else Q()
    if line.budget.kind != BudgetKind.RETAINER:
        used = (
            live_time()
            .filter(entries, service=line)
            .aggregate(worked=Sum("minutes", default=0), billed=Sum("billable_minutes", default=0))
        )
        return LineSums(line, used["worked"], used["billed"], day).left_minutes
    months = retainer_periods([line.budget], day, entries)[line.budget_id]
    return next(
        (
            sums.left_minutes
            for month in months
            if month.period.starts_on <= day <= month.period.ends_on
            for sums in month.lines
            if sums.line.id == line.id
        ),
        None,
    )
