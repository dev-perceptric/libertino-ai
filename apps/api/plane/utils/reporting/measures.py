# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""The numbers about money and the team that a chart on a dashboard can show.

What there's to count comes from ``money_rows``, ``money_now`` and the questions, so a chart and an answer never
disagree. ``data`` is the ``ChartData`` of ``plane.utils.dashboard`` everywhere: who's asking, the days and the filters.
"""

# Python imports
from collections import defaultdict
from decimal import Decimal

# Django imports
from django.db.models import Case, F, Q, Sum, When

# Module imports
from plane.db.models import Billing, Invoice, StageKind, User
from plane.utils.budget import ZERO, approved_time, live_time, round_money
from plane.utils.client_portal import person_name
from plane.utils.profit import Profit
from plane.utils.reporting.money_now import (
    active_sums,
    budgets_to_look_at,
    has_active_budgets,
    open_invoices,
    ready_now,
)
from plane.utils.reporting.money_rows import (
    EARNING,
    cells,
    currencies_of,
    earned_rows,
    invoiced_rows,
    profit_of,
    spent_rows,
)
from plane.utils.reporting.questions import money_data

CLIENT, PERSON, PROJECT, BUDGET = "client", "person", "project", "budget"
WEEK, MONTH = "week", "month"
CHART_KINDS = ("number", "bars", "donut", "line")


def picked(field: str, ids) -> Q:
    """None stands for nobody."""
    found = Q(**{f"{field}__in": [id for id in ids if id]})
    return found | Q(**{f"{field}__isnull": True}) if None in ids else found


class Measure:
    key: str
    # The parts of the app it can't be counted without
    needs: tuple[str, ...] = ()
    splits: tuple[str, ...] = ()
    # About now, whatever the period
    is_now = False
    # Which filters of a dashboard it can follow
    filters: tuple[str, ...] = (CLIENT, PROJECT)
    # How it can be drawn, as far as its split allows
    kinds: tuple[str, ...] = CHART_KINDS
    # Without a split it's one number
    can_be_whole = True

    def may_see(self, money) -> bool:
        return money.sees_some

    def chart(self, data, split: str) -> dict:
        raise NotImplementedError

    def narrowed(self, data, rows, **fields):
        """The rows for the picked clients, projects and people. ``fields`` say where each of those is."""
        for name in self.filters:
            if data.filters.get(name):
                rows = rows.filter(picked(fields.get(name, f"{name}_id"), data.filters[name]))
        return rows


def amounts_data(data, split, found, names) -> dict:
    """``found`` has a key, a currency and an amount for each part. Other currencies are never added up."""
    own = data.reader.workspace.currency
    totals, parts = defaultdict(lambda: ZERO), defaultdict(lambda: ZERO)
    for key, currency, amount in found:
        totals[currency] += amount
        if currency == own:
            parts[key] += amount
    total = totals.pop(own, ZERO)
    return {
        "total": float(total),
        "rows": data.rows(split, {key: float(value) for key, value in parts.items()}, names) if split else [],
        "others": [{"currency": key, "amount": str(amount)} for key, amount in sorted(totals.items()) if amount],
    }


class BudgetMeasure(Measure):
    needs = ("budgets",)
    splits = (CLIENT, PROJECT, BUDGET, MONTH)

    def budgets(self, data):
        budgets = data.reader.money_budgets().select_related("client__workspace", "project")
        return list(self.narrowed(data, budgets))


class Earned(BudgetMeasure):
    key = "earned"

    def chart(self, data, split):
        budgets, spans = self.budgets(data), data.spans(split)
        rows = earned_rows(budgets, spans, data.today)
        names = {
            CLIENT: {row.client_id: row.client.name for row in budgets},
            PROJECT: {row.project_id: row.project.name for row in budgets if row.project_id},
            BUDGET: {row.id: row.name for row in budgets},
        }
        key = key_of(data, split)
        found = ((key(row), row.currency, row.amount) for row in rows)
        answer = amounts_data(data, split, found, names.get(split, {}))
        return {**answer, "waiting_minutes": waiting_minutes(budgets, spans)}


def key_of(data, split):
    """What tells which part of a chart a row of ``money_rows`` is in."""
    if split == MONTH:
        return lambda row: data.months[row.span][0].replace(day=1)
    return lambda row: getattr(row, f"{split}_id") if split else None


def waiting_minutes(budgets, spans) -> int:
    """Time on these budgets that earns nothing yet, because nobody approved it."""
    entries = live_time().filter(
        ~approved_time(),
        service__budget__in=budgets,
        service__billing__in=EARNING,
        date__range=(spans[0][0], spans[-1][1]),
    )
    minutes = Case(When(service__billing=Billing.HOURS, then=F("billable_minutes")), default=F("minutes"))
    return entries.aggregate(total=Sum(minutes, default=0))["total"]


class ResultMeasure(BudgetMeasure):
    """What work costs, and what's left of what it earned. Only for people who see all money, and never by person:
    someone who works alone on something would have their cost on a page."""

    def may_see(self, money):
        return money.sees_all

    def spent(self, data, split):
        """Also of work without a budget."""
        spent = spent_rows(data.slug, data.spans(split), data.today)
        asked = [(f"{name}_id", data.filters[name]) for name in self.filters if data.filters.get(name)]
        return spent.only(lambda row: all(getattr(row, name) in ids for name, ids in asked)) if asked else spent

    def rows(self, data, split):
        """What was earned, and what was spent."""
        earned = earned_rows(self.budgets(data), data.spans(split), data.today)
        return earned, self.spent(data, split)

    @staticmethod
    def key_of(data, split):
        """A project this person isn't on, with work on no budget, has no name for them."""
        key = key_of(data, split)
        if split != PROJECT:
            return key
        known = data.reader.projects
        return lambda row: key(row) if row.budget_id or key(row) in known else None

    @staticmethod
    def names(data, split):
        if split == PROJECT:
            budgets = data.reader.money_budgets().filter(project__isnull=False)
            return {**dict(budgets.values_list("project_id", "project__name")), **data.reader.names(PROJECT)}
        if split == BUDGET:
            return dict(data.reader.money_budgets().values_list("id", "name"))
        return data.client_names if split == CLIENT else {}

    @staticmethod
    def people_without(spent) -> list[dict]:
        """People whose hours count as nothing, by name."""
        minutes = defaultdict(int)
        for row in spent.without:
            minutes[row.user_id] += row.minutes
        people = User.objects.filter(id__in=minutes)
        rows = [{"user_id": str(user.id), "name": person_name(user), "minutes": minutes[user.id]} for user in people]
        return sorted(rows, key=lambda row: row["name"])


class Cost(ResultMeasure):
    key = "cost"

    def chart(self, data, split):
        spent, key = self.spent(data, split), self.key_of(data, split)
        found = ((key(row), row.currency, row.amount) for row in spent.rows)
        answer = amounts_data(data, split, found, self.names(data, split))
        return {**answer, "people_without": self.people_without(spent)}


class ProfitMade(ResultMeasure):
    """Worked out from everything in it, and only when all of that is in one currency."""

    key = "profit"
    # A part of a whole can't be below zero
    kinds = ("number", "bars", "line")
    is_amount = True

    def value(self, numbers) -> float | None:
        return float(numbers.profit)

    def chart(self, data, split):
        earned, spent = self.rows(data, split)
        own = data.reader.workspace.currency
        answer = {"total": None, "rows": [], "others": []}
        found = currencies_of(earned, spent) or {own}
        if len(found) > 1:
            answer["problem"] = "currencies"
        else:
            [currency] = found
            value = self.value(profit_of(earned, spent, currency))
            if currency == own or not self.is_amount:
                answer["total"] = value
            elif value is not None:
                answer["others"] = [money_data(Decimal(str(value)), currency)]
        if split:
            answer.update(self.parts(data, split, earned, spent, own))
        answer["people_without"] = self.people_without(spent)
        answer["waiting_minutes"] = waiting_minutes(self.budgets(data), data.spans(split))
        return answer

    def parts(self, data, split, earned, spent, own) -> dict:
        names, values, left_out = self.names(data, split), {}, []
        if split == MONTH:
            # A month without anything has no margin, and a zero would say that it has
            nothing = self.value(Profit(own))
            values = {first.replace(day=1): nothing for first, _ in data.months}
        for key, cell in cells(earned, spent, self.key_of(data, split)).items():
            found = currencies_of(*cell) or {own}
            if len(found) > 1 or (self.is_amount and found != {own}):
                values[key] = None
                name = None if split == MONTH else names.get(key)
                # A month is a date, which reads the same as its key in the rows
                left_out.append({"key": str(key) if key else None, "name": name})
            else:
                values[key] = self.value(profit_of(*cell, *found))
        rows = data.rows(split, values, names)
        left_out.sort(key=lambda row: (row["name"] or "", row["key"] or ""))
        return {"rows": rows, **({"left_out": left_out} if left_out else {})}


class Margin(ProfitMade):
    key = "margin"
    is_amount = False

    def value(self, numbers):
        return None if numbers.margin is None else float(numbers.margin)


class PricePerHour(ProfitMade):
    """What an hour of work brought in, without expenses. Hours on no budget have no price, so they aren't in it."""

    key = "price_per_hour"

    def value(self, numbers):
        hour = numbers.hour_brought_in
        return None if hour is None else float(round_money(hour, numbers.currency))


class EarnedAndCost(ResultMeasure):
    """Two columns for each month."""

    key = "earned_and_cost"
    splits = (MONTH,)
    kinds = ("columns",)
    can_be_whole = False

    def chart(self, data, split):
        earned, spent = self.rows(data, split)
        key = key_of(data, split)
        both = [
            amounts_data(data, split, ((key(row), row.currency, row.amount) for row in rows), {})
            for rows in (earned, spent.rows)
        ]
        return {
            "total": both[0]["total"],
            "cost_total": both[1]["total"],
            "rows": [
                {
                    **month,
                    "parts": [
                        {"key": name, "name": None, "value": part["value"]}
                        for name, part in (("earned", month), ("cost", cost))
                    ],
                }
                for month, cost in zip(both[0]["rows"], both[1]["rows"])
            ],
            "others": both[0]["others"],
            "other_costs": both[1]["others"],
            "people_without": self.people_without(spent),
            "waiting_minutes": waiting_minutes(self.budgets(data), data.spans(split)),
        }


class Invoiced(Measure):
    key = "invoiced"
    needs = ("billing",)
    splits = (CLIENT, MONTH)
    filters = (CLIENT,)

    def rows(self, data, split):
        invoices = self.narrowed(data, Invoice.readable_by(data.user, data.slug))
        return invoiced_rows(invoices, data.spans(split))

    def chart(self, data, split):
        rows = self.rows(data, split)
        key = key_of(data, split)
        return amounts_data(data, split, ((key(row), row.currency, row.amount) for row in rows), data.client_names)


class NowMeasure(Measure):
    is_now = True
    splits = (CLIENT,)

    def keeps(self, data, **ids) -> bool:
        """Whether something with these ids is in what the dashboard is about."""
        return all(ids.get(name) in data.filters[name] for name in self.filters if data.filters.get(name))


class ToInvoice(NowMeasure):
    key = "to_invoice"
    needs = ("budgets", "billing")

    def rows(self, data):
        rows = ready_now(data.reader)
        return [row for row in rows if self.keeps(data, client=row.budget.client_id, project=row.budget.project_id)]

    def chart(self, data, split):
        rows = self.rows(data)
        names = {row.budget.client_id: row.budget.client.name for row in rows}
        return amounts_data(
            data, split, ((row.budget.client_id, row.budget.currency, row.amount) for row in rows), names
        )


class Unpaid(NowMeasure):
    key = "unpaid"
    needs = ("billing",)
    filters = (CLIENT,)

    def rows(self, data):
        return [row for row in open_invoices(data.reader) if self.keeps(data, client=row.invoice.client_id)]

    def chart(self, data, split):
        rows = self.rows(data)
        names = {row.invoice.client_id: row.invoice.client.name for row in rows}
        return amounts_data(
            data, split, ((row.invoice.client_id, row.invoice.currency, row.left) for row in rows), names
        )


class Overdue(Unpaid):
    key = "overdue"

    def rows(self, data):
        return [row for row in super().rows(data) if row.days_late]


class HoursLeft(NowMeasure):
    """What's left of the planned hours. A budget that's over takes nothing from the others."""

    key = "hours_left"
    needs = ("budgets",)
    splits = (CLIENT, PROJECT, BUDGET)

    def may_see(self, money):
        return True

    def rows(self, data):
        for sums in active_sums(data.reader):
            budget, left = sums.budget, max(0, sums.left_minutes or 0)
            if left and self.keeps(data, client=budget.client_id, project=budget.project_id):
                yield budget, left

    @staticmethod
    def part(budget, split):
        return {
            "": (None, None),
            CLIENT: (budget.client_id, budget.client.name),
            PROJECT: (budget.project_id, budget.project.name if budget.project_id else None),
            BUDGET: (budget.id, budget.name),
        }[split]

    def chart(self, data, split):
        parts, names = defaultdict(int), {}
        for budget, left in self.rows(data):
            key, name = self.part(budget, split)
            parts[key] += left
            names[key] = name
        return {"total": sum(parts.values()), "rows": data.rows(split, parts, names) if split else []}


class Attention(NowMeasure):
    """The budgets themselves, each with why someone should look at it."""

    key = "attention"
    needs = ("budgets",)
    splits = (BUDGET,)
    kinds = ("number", "list")

    def may_see(self, money):
        return True

    def rows(self, data):
        rows = budgets_to_look_at(data.reader)
        return [row for row in rows if self.keeps(data, client=row.budget.client_id, project=row.budget.project_id)]

    def chart(self, data, split):
        rows = self.rows(data)
        return {
            "total": len(rows),
            # Nothing to look at is only good news when there's something
            "has_budgets": bool(rows) or has_active_budgets(data.reader),
            "rows": [
                {
                    "key": str(row.budget.id),
                    "name": row.budget.name,
                    "value": row.percent,
                    "reason": row.reason,
                    "url": f"/{data.slug}/budgets/{row.budget.id}/",
                }
                for row in rows
            ]
            if split
            else [],
        }


class OpenDeals(NowMeasure):
    key = "open_deals"
    needs = ("sales",)
    splits = (CLIENT, PERSON)
    filters = (CLIENT, PERSON)

    def rows(self, data):
        deals = data.reader.money.deals().filter(stage__kind=StageKind.OPEN)
        return self.narrowed(data, deals, person="owner_id").select_related("client", "owner").order_by("name", "id")

    def chart(self, data, split):
        parts, names = defaultdict(int), {}
        for deal in self.rows(data):
            if split == PERSON:
                key, name = deal.owner_id, person_name(deal.owner) if deal.owner_id else None
            else:
                key, name = deal.client_id, deal.client.name
            parts[key] += 1
            names[key] = name
        return {"total": sum(parts.values()), "rows": data.rows(split, parts, names) if split else []}


class Busy(Measure):
    """How much of everyone's time is billed, in percent. A member sees their own."""

    key = "busy"
    needs = ("time",)
    splits = (PERSON, WEEK)
    filters = (PERSON,)

    def may_see(self, money):
        return True

    def people(self, data, first, last) -> dict:
        """The days of everyone who counts. Without working hours there's nothing to compare with."""
        # The questions reach the dashboards
        from plane.utils.reporting.work_questions import Billed

        return {
            user_id: days
            for user_id, days in Billed().days(data.reader, first, last).items()
            if (not data.filters.get(PERSON) or user_id in data.filters[PERSON])
            and any(room for room, *_ in days.values())
        }

    def chart(self, data, split):
        [(first, last)] = data.spans(split)
        room, billed = defaultdict(int), defaultdict(int)
        for user_id, days in self.people(data, first, min(last, data.today)).items():
            for day, (own_room, _, own_billed) in days.items():
                key = data.week_of(day) if split == WEEK else user_id
                room[key] += own_room
                billed[key] += own_billed
        total = sum(room.values())
        parts = {key: _percent(billed[key], room[key]) or 0 for key in room}
        return {
            "total": _percent(sum(billed.values()), total),
            "rows": data.rows(split, parts, data.reader.names(PERSON)) if split else [],
        }


def _percent(part, whole) -> float | None:
    return float(round(Decimal(part) * 100 / whole, 1)) if whole else None


MEASURES = {
    measure.key: measure
    for measure in (
        *(Earned(), Cost(), ProfitMade(), Margin(), PricePerHour(), EarnedAndCost()),
        *(Invoiced(), ToInvoice(), Unpaid(), Overdue()),
        *(Busy(), HoursLeft(), Attention(), OpenDeals()),
    )
}


def money_charts() -> list[dict]:
    """The dashboard about money that comes with a workspace. The page leaves out charts of modules that are off, so
    they're there when someone turns one on later."""
    charts = [
        ("earned_and_cost", MONTH, "columns", 4),
        ("attention", BUDGET, "list", 2),
        ("profit", CLIENT, "bars", 2),
        ("to_invoice", CLIENT, "bars", 2),
        ("overdue", CLIENT, "bars", 2),
    ]
    return [
        {"id": str(number), "name": "", "measure": measure, "split": split, "kind": kind, "width": width}
        for number, (measure, split, kind, width) in enumerate(charts, start=1)
    ]
