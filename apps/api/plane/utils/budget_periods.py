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
from datetime import date
from uuid import UUID

# Django imports
from django.db.models import Q, Sum

# Module imports
from plane.db.models import Billing, BudgetPeriod, ExtraHours, PeriodState, ServicePeriod
from plane.utils.budget import (
    ZERO,
    BudgetSums,
    LineSums,
    approved_time,
    live_time,
    planned_minutes_of,
    share_out,
    unit_minutes,
)
from plane.utils.rollover import Hours, Terms, carry_on

# What a line keeps for each period, and what the next one starts with
TERMS = ("quantity", "price", "discount", "unused", "unused_lasts", "extra")
NO_HOURS = Hours(own=0, rolled=0, worked_out=0, available=0, used=0, extra=0, sources=())


class PeriodSums(LineSums):
    """One line of a retainer in one period. ``line`` is a copy with the terms of that period.

    The fee is earned by the day, whether the hours are used or not. Only hours say whether it's over.
    ``approved`` are the billed minutes that were approved: extra hours are only charged once they are.
    Without a ``period`` the line isn't in the one that's shown, and it comes to nothing.
    """

    def __init__(self, line, worked=0, billed=0, today=None, *, period=None, hours=NO_HOURS, approved=None, row=None):
        self.period = period
        self.hours = hours
        # The stored ServicePeriod, and the first day of each period the carried hours come from
        self.row = row
        self.sources = ()
        self.approved = billed if approved is None else approved
        super().__init__(line, worked, billed, today)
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

    def _total(self):
        self.fee = (super()._total() or ZERO) if self.period else ZERO
        self.extra = self._extra_amount()
        return self.fee + self.extra

    def _extra_amount(self):
        if not self.rolls_over or self.line.extra != ExtraHours.BILLED:
            return ZERO
        minutes = max(0, self.approved - self.hours.available)
        return self._round(minutes * self.price / unit_minutes(self.line.unit, self.budget))

    def _earned(self):
        if self.line.billing in (Billing.COST, Billing.NOT_BILLED):
            return ZERO
        return self._earned_by_the_day() + self.extra

    def _earned_by_the_day(self):
        if self.period is None or self.today is None or self.today < self.period.starts_on:
            return ZERO
        days = (self.period.ends_on - self.period.starts_on).days + 1
        # Nothing is added to a finished budget anymore, so a period that began has earned its fee
        passed = days if self.is_finished else min((self.today - self.period.starts_on).days + 1, days)
        return self._round(self.fee * passed / days)

    def _used(self):
        return self.earned

    def share_out(self, minutes):
        """The hours that were available share the fee, and the ones past them share what's billed for them."""
        everything = sum(minutes)
        fee = self.earned - self.extra
        inside = min(everything, self.hours.available) if self.rolls_over else everything
        if not inside:
            return share_out(minutes, self.earned, lambda so_far: self.earned * so_far / everything, self.currency)

        def amount(so_far):
            if so_far <= inside:
                return fee * so_far / inside
            return fee + self.extra * (so_far - inside) / (everything - inside)

        return share_out(minutes, self.earned, amount, self.currency)


class MonthSums(BudgetSums):
    """A retainer in one period. ``absent`` are the lines of the budget that aren't in it."""

    def __init__(self, budget, lines, today, period=None):
        super().__init__(budget, lines, today)
        self.period = period
        self.absent = []
        self.fee = sum((line.fee for line in lines), ZERO)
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


def line_months(rows, minutes, today) -> list[PeriodSums]:
    """One line in each period that ran, the oldest first.

    ``rows`` are its ``ServicePeriod``s, and ``minutes`` has what was worked, billed and approved by period id.
    """
    lines = [with_terms(row.service, row) for row in rows]
    used = [minutes.get(row.period_id, (0, 0, 0)) for row in rows]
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
                for line, row, (_, billed, _) in zip(lines, rows, used)
            ]
        )
    else:
        hours = [NO_HOURS] * len(rows)
    months = []
    for line, row, (worked, billed, approved), own_hours in zip(lines, rows, used, hours):
        sums = PeriodSums(line, worked, billed, today, period=row.period, hours=own_hours, approved=approved, row=row)
        sums.sources = tuple(
            (rows[index].period.starts_on if index >= 0 else None, minutes) for index, minutes in own_hours.sources
        )
        months.append(sums)
    return months


def retainer_periods(budgets, today: date, entries: Q = Q()) -> dict[UUID, list[MonthSums]]:
    """Every period of these retainers that wasn't skipped, the oldest first. Takes three queries.

    ``entries`` narrows which time counts, for the portal.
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
    lines = defaultdict(list)
    for service_id, line_rows in rows.items():
        for sums in line_months(line_rows, minutes[service_id], today):
            lines[sums.period.id].append(sums)
    return {
        budget_id: [MonthSums(budget, lines[period.id], today, period=period) for period in periods[budget_id]]
        for budget_id, budget in budgets.items()
    }


def _minutes_by_period(rows, entries):
    """What was worked, billed and approved on each line in each period. Time finds its period by its date."""
    minutes = defaultdict(lambda: defaultdict(lambda: (0, 0, 0)))
    days = (
        live_time()
        .filter(entries, service__in=rows)
        .order_by()
        .values("service_id", "date")
        .annotate(
            worked=Sum("minutes"),
            billed=Sum("billable_minutes"),
            approved=Sum("billable_minutes", filter=approved_time(), default=0),
        )
    )
    for day in days:
        row = row_on(rows[day["service_id"]], day["date"])
        if row:
            so_far = minutes[row.service_id][row.period_id]
            added = (day["worked"], day["billed"], day["approved"])
            minutes[row.service_id][row.period_id] = tuple(map(sum, zip(so_far, added)))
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
