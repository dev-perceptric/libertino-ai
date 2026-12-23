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
from collections import defaultdict
from datetime import timedelta
from decimal import ROUND_FLOOR, ROUND_HALF_UP, Decimal

# Django imports
from django.db.models import Sum

# Module imports
from plane.db.models import Billing, BudgetState, PriceUnit, Service, TimeEntry

# Currencies without cents
NO_CENTS = {
    *("BIF", "CLP", "DJF", "GNF", "ISK", "JPY", "KMF", "KRW", "PYG"),
    *("RWF", "UGX", "UYI", "VND", "VUV", "XAF", "XOF", "XPF"),
}
ZERO = Decimal(0)
# From here on, a budget is nearly used up
NEARLY = Decimal("0.8")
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


class LineSums:
    """The numbers of one line, from the minutes that were worked and billed on it."""

    def __init__(self, line, worked=0, billed=0, today=None):
        self.line = line
        self.budget = line.budget
        self.currency = line.budget.currency
        self.worked = worked
        self.billed = billed
        self.today = today
        self.is_finished = self.budget.state == BudgetState.FINISHED
        self.price = price_of(line)
        self.planned_minutes = planned_minutes_of(line)
        # Hours lines count what's billed, the others what's worked
        self.used_minutes = billed if line.billing == Billing.HOURS else worked
        self.total = self._total()
        self.earned = self._earned()
        self.used = self._used()

    @property
    def left(self):
        """Below zero, the line is over."""
        return None if self.total is None else self.total - self.used

    @property
    def left_minutes(self):
        return None if self.planned_minutes is None else self.planned_minutes - self.used_minutes

    @property
    def given_away_minutes(self):
        """Hours past the ceiling, which nobody pays for."""
        return max(0, -self.left_minutes) if self._ceiling is not None else 0

    @property
    def _ceiling(self):
        return self.total if self.line.billing == Billing.HOURS and self.line.has_ceiling else None

    def _round(self, amount):
        return round_money(amount, self.currency)

    def _total(self):
        if self.line.billing == Billing.NOT_BILLED:
            return ZERO
        return None if self.line.quantity is None else self._round(self.line.quantity * self.price)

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
            return minutes * self.total / self.planned_minutes
        return None

    def _used(self):
        # A fixed price without planned hours goes by as it's earned
        amount = self._amount(self.used_minutes)
        return self.earned if amount is None else self._round(amount)

    def _earned(self):
        if self.line.billing in (Billing.COST, Billing.NOT_BILLED):
            return ZERO
        if self.line.billing == Billing.HOURS:
            amount = self._round(self._amount(self.used_minutes))
            return amount if self._ceiling is None else min(amount, self._ceiling)
        if self.is_finished:
            return self.total
        amount = self._amount(self.used_minutes)
        return self._earned_by_the_day() if amount is None else min(self._round(amount), self.total)

    def _earned_by_the_day(self):
        """Evenly between the start and the end. Without both, it's earned once the budget is finished."""
        start, end = self.budget.starts_on, self.budget.ends_on
        if not (start and end and self.today):
            return ZERO
        days = (end - start).days + 1
        passed = min(max((self.today - start).days + 1, 0), days)
        return self._round(self.total * passed / days)

    def share_out(self, minutes):
        """What each of these minutes earned. They're all the used minutes of the line, in order of date.

        Past a ceiling, or past the plan of a fixed price, time earns nothing.
        """
        everything = sum(minutes)
        follows_the_hours = self._amount(0) is not None and not (
            self.is_finished and self.line.billing == Billing.FIXED
        )
        amount = self._amount if follows_the_hours else lambda so_far: self.earned * so_far / everything
        return share_out(minutes, self.earned, amount, self.currency)


def add_up(values):
    """The sum of what's known, or None when nothing is."""
    known = [value for value in values if value is not None]
    return sum(known) if known else None


class BudgetSums:
    """The numbers of its lines, added up. Lines without a total or planned hours don't count towards what's left.

    So what's used is in two parts: ``total - used_of_total`` is what's left, and ``used_open`` is what was
    used on lines without a total. The same goes for minutes.
    """

    def __init__(self, budget, lines, today):
        self.budget = budget
        self.lines = lines
        self.today = today
        self.total = add_up(line.total for line in lines)
        self.used = sum((line.used for line in lines), ZERO)
        self.earned = sum((line.earned for line in lines), ZERO)
        self.left = add_up(line.left for line in lines)
        self.worked = sum(line.worked for line in lines)
        self.used_minutes = sum(line.used_minutes for line in lines)
        self.planned_minutes = add_up(line.planned_minutes for line in lines)
        self.left_minutes = add_up(line.left_minutes for line in lines)
        self.used_of_total = sum((line.used for line in lines if line.total is not None), ZERO)
        self.used_open = self.used - self.used_of_total
        self.used_of_planned_minutes = sum(line.used_minutes for line in lines if line.planned_minutes is not None)
        self.used_open_minutes = self.used_minutes - self.used_of_planned_minutes

    @property
    def is_past_end(self):
        return bool(
            self.budget.state == BudgetState.ACTIVE and self.budget.ends_on and self.budget.ends_on < self.today
        )

    def attention(self, with_money):
        """Why someone should look at this budget: it's over, nearly used up, or past its end date."""
        if self.budget.state != BudgetState.ACTIVE:
            return ""
        pairs = [(self.planned_minutes, self.left_minutes)]
        if with_money:
            # Only lines that time uses up. A cost, or a price that goes by the day, isn't a warning
            timed = [line for line in self.lines if line.planned_minutes and line.total]
            pairs.append((sum(line.total for line in timed), sum(line.left for line in timed)))
        pairs = [(total, left) for total, left in pairs if total]
        if any(left < 0 for _, left in pairs):
            return "over"
        if any(total - left >= NEARLY * total for total, left in pairs):
            return "nearly"
        return "past_end" if self.is_past_end else ""


def live_time():
    """Time that counts. A deleted project takes its hours along."""
    return TimeEntry.objects.filter(project__deleted_at__isnull=True)


def budget_sums(budgets, today):
    """The sums of each of these budgets, by id. Takes two queries, however many there are."""
    budgets = {budget.id: budget for budget in budgets}
    minutes = {
        row["service_id"]: (row["worked"], row["billed"])
        for row in live_time()
        .filter(service__budget__in=budgets)
        .order_by()
        .values("service_id")
        .annotate(worked=Sum("minutes"), billed=Sum("billable_minutes"))
    }
    lines = defaultdict(list)
    for line in Service.objects.filter(budget__in=budgets).select_related("kind"):
        # The budget came with its client and workspace already
        line.budget = budgets[line.budget_id]
        lines[line.budget_id].append(LineSums(line, *minutes.get(line.id, (0, 0)), today=today))
    return {budget_id: BudgetSums(budget, lines[budget_id], today) for budget_id, budget in budgets.items()}


def line_worths(line_ids, today):
    """What each entry on these lines is worth, by entry id: its currency and the amount.

    It looks at all the time on a line, so any way of grouping it adds up to what the line earned.
    """
    lines = Service.objects.filter(id__in=line_ids).select_related("budget__client__workspace")
    rows = defaultdict(list)
    entries = live_time().filter(service_id__in=line_ids).order_by("date", "created_at", "id")
    for line_id, *row in entries.values_list("service_id", "id", "minutes", "billable_minutes"):
        rows[line_id].append(row)
    worths = {}
    for line in lines:
        ids, worked, billed = zip(*rows[line.id]) if rows[line.id] else ((), (), ())
        sums = LineSums(line, sum(worked), sum(billed), today)
        amounts = sums.share_out(billed if line.billing == Billing.HOURS else worked)
        worths.update({entry_id: (line.budget.currency, amount) for entry_id, amount in zip(ids, amounts)})
    return worths


def entry_worths(entries, clients, today):
    """What each of these entries is worth, by id: its currency and the amount.

    On a budget it's the entry's share of what the line earned. Without a line it's the client's
    hourly rate, and time without a client has no worth. ``entries`` come from ``entries_with_client``.
    """
    rows = list(
        entries.order_by("date", "created_at", "id").values_list(
            "id", "service_id", "item_client_id", "project_id", "billable_minutes"
        )
    )
    worths = line_worths({line_id for _, line_id, *_ in rows if line_id}, today)
    for entry_id, line_id, item_client_id, project_id, billed in rows:
        client_id = clients.client_id(item_client_id, project_id)
        if not line_id and client_id:
            client = clients.companies[client_id]
            # Each on its own. There's no agreed amount to add up to, and an entry is worth the same on every page
            amount = round_money(billed * (client.hourly_rate or ZERO) / 60, client.pays_in)
            worths[entry_id] = (client.pays_in, amount)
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
