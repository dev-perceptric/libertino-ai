# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""What people's time costs the agency: worked minutes times what an hour of that person costs on that day.

Whoever calls this decides who may see it: only people with ``Money.sees_all``. It counts all the time that was
logged, approved and billed or not, because work costs money the moment it's done.
"""

# Python imports
from collections import defaultdict
from dataclasses import dataclass, field
from datetime import date
from decimal import Decimal
from typing import NamedTuple
from uuid import UUID

# Django imports
from django.db.models import F, OuterRef, Q, Subquery, Sum

# Module imports
from plane.db.models import BudgetKind, BudgetPeriod, PeriodState, PersonCost, Service, TimeEntry
from plane.utils.budget import live_time, round_money, share_out


class CostRow(NamedTuple):
    """The time of one person on one line and day."""

    line_id: UUID
    date: date
    person_id: UUID
    # Empty, like the last one: nobody said what they cost
    currency: str | None
    minutes: int
    minutes_times_cost: Decimal | None


@dataclass
class PeopleCost:
    # By currency, rounded. They're never added up
    amounts: dict[str, Decimal] = field(default_factory=dict)
    # Minutes of everyone who has no cost set
    people_without: dict[UUID, int] = field(default_factory=dict)


def with_hourly_cost(entries):
    """Time entries with what an hour of that person cost on that day, and its currency."""
    costs = (
        PersonCost.objects.filter(
            Q(starts_on__isnull=True) | Q(starts_on__lte=OuterRef("date")),
            workspace=OuterRef("workspace_id"),
            person=OuterRef("user_id"),
        )
        .order_by(F("starts_on").desc(nulls_last=True))
        .values("amount", "currency")
    )
    return entries.annotate(
        hourly=Subquery(costs.values("amount")[:1]), hourly_currency=Subquery(costs.values("currency")[:1])
    )


def cost_rows(line_ids) -> list[CostRow]:
    """The time on these lines, added up per line, day and person. Takes one query."""
    rows = (
        with_hourly_cost(live_time().filter(service_id__in=line_ids))
        .order_by()
        .values_list("service_id", "date", "user_id", "hourly_currency")
        .annotate(worked=Sum("minutes"), cost=Sum(F("minutes") * F("hourly")))
    )
    return [CostRow(*row) for row in rows]


def people_cost(rows, first: date | None = None, last: date | None = None) -> PeopleCost:
    """What these rows come to, from ``first`` to ``last``. Each currency is added up and then rounded once."""
    amounts, without = defaultdict(Decimal), defaultdict(int)
    for row in rows:
        if (first and row.date < first) or (last and row.date > last):
            continue
        if row.currency is None:
            without[row.person_id] += row.minutes
        else:
            amounts[row.currency] += row.minutes_times_cost
    return PeopleCost(
        {currency: round_money(amount / 60, currency) for currency, amount in amounts.items()}, dict(without)
    )


def entry_costs(entries) -> dict[UUID, tuple[str, Decimal]]:
    """What each of these entries cost, by id: its currency and the amount. One without a cost is left out.

    It adds up all the time on a line, in a retainer all of one month, and shares what that came to. So any part of
    the entries adds up to what the budget shows. Time on no line is shared per person and month. Of a one-off budget
    only the days that were asked for are read one by one.
    """
    wanted, lines, people, days, on_lines = set(), set(), set(), [], []
    for entry_id, line_id, person_id, workspace_id, day in entries.order_by().values_list(
        "id", "service_id", "user_id", "workspace_id", "date"
    ):
        wanted.add(entry_id)
        if line_id:
            lines.add(line_id)
            on_lines.append(day)
        else:
            people.add((workspace_id, person_id))
            days.append(day)
    if not wanted:
        return {}
    retainers = _retainer_of(lines)
    one_offs = [line_id for line_id in lines if line_id not in retainers]
    groups = defaultdict(list)
    together = Q(service_id__in=list(retainers))
    if one_offs:
        first, last = min(on_lines), max(on_lines)
        together |= Q(service_id__in=one_offs, date__range=(first, last))
        groups.update(_in_one_piece(one_offs, date__lt=first))
    if people:
        together |= Q(
            service__isnull=True,
            workspace_id__in={workspace_id for workspace_id, _ in people},
            user_id__in={person_id for _, person_id in people},
            date__gte=min(days).replace(day=1),
            date__lt=_next_month(max(days)),
        )
    month_of = _months_of(retainers)
    rows = with_hourly_cost(live_time().filter(together)).order_by("date", "created_at", "id")
    for entry_id, line_id, person_id, workspace_id, day, minutes, hourly, currency in rows.values_list(
        "id", "service_id", "user_id", "workspace_id", "date", "minutes", "hourly", "hourly_currency"
    ):
        if currency is None:
            continue
        place = (line_id, month_of(line_id, day)) if line_id else (workspace_id, person_id, day.year, day.month)
        groups[place, currency].append((entry_id, minutes * hourly))
    if one_offs:
        for key, parts in _in_one_piece(one_offs, date__gt=last).items():
            groups[key] += parts
    costs = {}
    for (_, currency), parts in groups.items():
        whole = round_money(sum(cost for _, cost in parts) / 60, currency)
        amounts = share_out([cost for _, cost in parts], whole, lambda so_far: so_far / 60, currency)
        costs.update(
            {entry_id: (currency, amount) for (entry_id, _), amount in zip(parts, amounts) if entry_id in wanted}
        )
    return costs


def _next_month(day: date) -> date:
    return date(day.year + day.month // 12, day.month % 12 + 1, 1)


def _in_one_piece(line_ids, **on) -> dict:
    """What the time on these days came to, for each line and currency. As one entry without an id."""
    rows = (
        with_hourly_cost(live_time().filter(service_id__in=line_ids, **on))
        .order_by()
        .values_list("service_id", "hourly_currency")
        .annotate(cost=Sum(F("minutes") * F("hourly")))
    )
    return {((line_id, None), currency): [(None, cost)] for line_id, currency, cost in rows if currency}


def _retainer_of(line_ids) -> dict:
    """The budget of each line that's in a retainer."""
    rows = Service.objects.filter(id__in=line_ids, budget__kind=BudgetKind.RETAINER)
    return dict(rows.values_list("id", "budget_id"))


def _months_of(retainers):
    """Answers a function that says which month of its retainer a day on a line is in. None on a one-off budget."""
    periods = defaultdict(list)
    if retainers:
        live = BudgetPeriod.objects.filter(budget_id__in=set(retainers.values())).exclude(state=PeriodState.SKIPPED)
        for budget_id, period_id, first, last in live.values_list("budget_id", "id", "starts_on", "ends_on"):
            periods[budget_id].append((first, last, period_id))

    def month_of(line_id, day):
        months = periods.get(retainers.get(line_id), ())
        return next((period_id for first, last, period_id in months if first <= day <= last), None)

    return month_of


def people_with_time(workspace):
    """Everyone who ever logged time here, whether or not they're still on the team."""
    return TimeEntry.objects.filter(workspace=workspace).order_by().values("user_id").distinct()
