# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""The money by day, added up again, is what the Profit tab of the budget says. To the cent, whatever happened to it."""

from datetime import date, timedelta
from decimal import Decimal as D

import pytest

from plane.app.views.budget.profit import other_costs_data, profit_data
from plane.db.models import ApprovalSetting, Budget
from plane.tests.contract.app.reporting.test_money_rows import (  # noqa: F401
    BY_HOUR,
    HOUR,
    LINES,
    WORK,
    add,
    budgets,
    make,
)
from plane.utils.budget_periods import retainer_periods
from plane.utils.reporting.money_rows import cells, earned_rows, months, profit_of, spent_rows

pytestmark = [pytest.mark.contract, pytest.mark.django_db]

TODAY = date(2026, 12, 23)
WIDE = (date(2026, 6, 1), date(2027, 6, 30))
DAYS = [WIDE[0] + timedelta(days=number) for number in range((WIDE[1] - WIDE[0]).days + 1)]
WEEKS = [(day, min(day + timedelta(days=6), WIDE[1])) for day in DAYS[::7]]


def tab(admin, period="all"):
    """What the budget says itself."""
    [budget] = Budget.objects.all()
    answer = admin.ok("get", f"budgets/{budget.id}/profit/?period={period}")
    return {**answer["total"], "other_costs": answer["other_costs"]}


def by_span(spans):
    [budget] = budgets()
    earned = earned_rows([budget], spans, TODAY)
    found = cells(earned, spent_rows("northside", spans, TODAY, [budget]), lambda row: row.span)
    return {span: profit_of(*parts, budget.currency) for span, parts in found.items()}


def said(numbers):
    return {**profit_data(numbers), "other_costs": other_costs_data(numbers)}


@pytest.fixture
def build(make):  # noqa: F811
    def run(name):
        line, fields, happens = LINES[name]
        book = make(line, WORK, today=str(TODAY), **{"starts_on": "2026-10-01", **fields})
        if happens:
            happens(book)
        return book

    return run


@pytest.mark.parametrize("name", LINES)
def test_every_budget_matches_its_profit_tab(build, admin, costs, name):
    build(name)
    costs(admin, 45)
    asked = tab(admin)
    assert said(by_span([WIDE]).get(0) or profit_of([], spent_rows("northside", [], TODAY), "USD")) == asked
    assert D(asked["people_cost"]) > 0 or name.startswith("finished_without")


@pytest.mark.parametrize("name", [name for name, (_, fields, _) in LINES.items() if fields.get("retainer")])
def test_every_month_matches(build, admin, costs, name):
    build(name)
    costs(admin, "33.33")
    [budget] = budgets()
    periods = [month.period for month in retainer_periods([budget], TODAY)[budget.id]]
    found = by_span([(period.starts_on, period.ends_on) for period in periods])
    assert len(periods) > 2
    for number, period in enumerate(periods):
        empty = profit_of([], spent_rows("northside", [], TODAY), budget.currency)
        assert said(found.get(number, empty)) == tab(admin, period.id), period.starts_on


@pytest.mark.parametrize("name", ["hours", "a_third", "bought", "retainer"])
@pytest.mark.parametrize("spans", [[(day, day) for day in DAYS], WEEKS], ids=["days", "weeks"])
def test_the_days_add_up(build, admin, costs, name, spans):
    build(name)
    costs(admin, "33.33")
    found, asked = by_span(spans).values(), tab(admin)
    for key in ("earned", "people_cost", "expense_cost", "profit"):
        assert sum(getattr(part, key) for part in found) == D(asked[key]), key
    assert sum(part.worked for part in found) == asked["worked_minutes"]


class TestPeople:
    """20 minutes on six days, where every amount has a part of a cent."""

    @pytest.fixture
    def book(self, make):  # noqa: F811
        return make({**BY_HOUR, "price": "33.33"}, today=str(TODAY), starts_on="2026-10-01")

    def work(self, book, *people):
        for number in range(6):
            for one in people:
                add(book, date(2026, 11, 28) + timedelta(days=number), 20, user=one.user)

    def matches(self, admin):
        asked = tab(admin)
        assert said(by_span([WIDE])[0]) == asked
        found = by_span([(day, day) for day in DAYS]).values()
        assert sum(part.people_cost for part in found) == D(asked["people_cost"])
        return asked

    def test_two_people(self, book, admin, person, costs):
        ana = person(name="Ana")
        costs(admin, 45)
        costs(ana, "33.33")
        self.work(book, admin, ana)
        assert self.matches(admin)["people_cost"] == "156.66"

    def test_a_raise(self, book, admin, costs):
        costs(admin, "33.33")
        costs(admin, "41.17", starts_on=date(2026, 12, 1))
        self.work(book, admin)
        assert D(self.matches(admin)["people_cost"]) > D("66.66")

    def test_someone_paid_in_another_currency(self, book, admin, person, costs):
        ana = person(name="Ana")
        costs(admin, 45)
        costs(ana, 40, currency="EUR")
        self.work(book, admin, ana)
        asked = self.matches(admin)
        assert (asked["profit"], asked["margin"]) == (None, None)
        assert asked["other_costs"] == [{"currency": "EUR", "amount": "80.00"}]

    def test_someone_without_a_cost(self, book, admin, person, costs):
        ana = person(name="Ana")
        costs(admin, 45)
        self.work(book, admin, ana)
        asked = self.matches(admin)
        assert (asked["people_cost"], asked["worked_minutes"]) == ("90.00", 4 * HOUR)

    def test_time_that_waits(self, book, ws, admin, costs):
        """It costs money from the day it was worked, and earns something once it's approved."""
        costs(admin, 45)
        add(book, date(2026, 12, 1), 90, approval="approved")
        ApprovalSetting.objects.create(workspace=ws, kind="time", is_on=True)
        self.work(book, admin)
        asked = self.matches(admin)
        assert (asked["earned"], asked["people_cost"]) == ("50.00", "157.50")


@pytest.mark.parametrize("name", LINES)
def test_a_month_on_its_own_says_the_same(build, admin, costs, name):
    """What was before it and after it still counts for where the cents go, though it isn't read one by one."""
    build(name)
    costs(admin, "33.33")
    spans = months(date(2027, 1, 31), 8)
    together = by_span(spans)
    for number, span in enumerate(spans):
        assert by_span([span]).get(0) == together.get(number), span
