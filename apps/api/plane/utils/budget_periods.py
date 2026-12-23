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
    ServicePeriod,
)
from plane.utils.budget import (
    ZERO,
    BudgetSums,
    LineSums,
    approved_time,
    client_price_of,
    live_time,
    planned_minutes_of,
    share_out,
    unit_minutes,
)
from plane.utils.registry import PERIOD_CLOSE_CHECKS, load
from plane.utils.rollover import Hours, Terms, carry_on
from plane.utils.time_tracking import latest_date

# What a line keeps for each period, and what the next one starts with
TERMS = ("quantity", "price", "discount", "unused", "unused_lasts", "extra")
# A period takes time for at least this long after it was made, so a retainer that starts in the past can be filled
OPEN_DAYS = 10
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


def by_the_day(quantity: Decimal, starts_on: date, every: str) -> Decimal:
    """How much of a first period that starts halfway counts, when it's charged by the day."""
    first, last = period_of(starts_on, every)
    share = Decimal(quantity) * ((last - starts_on).days + 1) / ((last - first).days + 1)
    return share.quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)


def spans(budget, through: date) -> dict[date, date]:
    """The first and last day of each period of a retainer that has begun by ``through``. Pauses are in it too."""
    found, start = {}, budget.starts_on
    while start and start <= through and (not budget.ends_on or start <= budget.ends_on):
        _, found[start] = period_of(start, budget.every)
        start = found[start] + timedelta(days=1)
    return found


def is_paused(budget, day: date) -> bool:
    return bool(budget.paused_from and budget.paused_from <= day <= (budget.paused_until or day))


def terms_for(line, period) -> dict:
    """What this line keeps for a period, from how it is now."""
    terms = {name: getattr(line, name) for name in TERMS}
    if terms["price"] is None:
        terms["price"] = client_price_of(line)
    if line.budget.is_first_by_day and period.starts_on == line.budget.starts_on and line.quantity is not None:
        terms["quantity"] = by_the_day(line.quantity, period.starts_on, line.budget.every)
    return terms


def add_to_periods(lines, periods) -> None:
    """Put lines in periods, with the terms they have now."""
    ServicePeriod.objects.bulk_create(
        ServicePeriod(service=line, period=period, **terms_for(line, period)) for period in periods for line in lines
    )


def empty_periods(budget, periods) -> list[BudgetPeriod]:
    """The ones of these without any time."""
    if not periods:
        return []
    days = set(live_time().filter(service__budget=budget).order_by().values_list("date", flat=True).distinct())
    return [period for period in periods if not any(period.starts_on <= day <= period.ends_on for day in days)]


def arrange_periods(budget, through: date | None = None, skip_missed: bool = False) -> None:
    """Make the periods of a retainer fit its dates and its pause. It's safe to run twice.

    Opens the ones that are missing until today in the workspace, or until ``through``. Periods that ended stay
    as they are, whatever changed since. Ones that don't belong anymore go, unless they have time.
    ``skip_missed`` is for a budget that's reopened: nothing ran in the meantime, so nobody owes a fee for it.
    Call it inside a transaction. It takes turns with others who change this budget.
    """
    if budget.kind != BudgetKind.RETAINER:
        return
    budgets = Budget.objects.select_for_update(of=("self",)).select_related("workspace", "client__workspace")
    budget = budgets.filter(pk=budget.pk).first()
    if budget is None:
        return
    today = today_in(budget.workspace)
    is_finished = budget.state == BudgetState.FINISHED
    existing = list(budget.periods.all())
    wanted = spans(budget, max([today, through or today, *(period.starts_on for period in existing)]))

    strangers = [
        period
        for period in existing
        if wanted.get(period.starts_on) != period.ends_on or (is_finished and period.starts_on > today)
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
    )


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
