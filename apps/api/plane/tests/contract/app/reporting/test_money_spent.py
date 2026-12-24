# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""What was spent on which day, and what that leaves. The values are those of "The numbers" in the plan."""

from dataclasses import fields
from datetime import date
from decimal import ROUND_HALF_UP
from decimal import Decimal as D

import pytest
from django.db import connection
from django.test.utils import CaptureQueriesContext

from plane.db.models import (
    ApprovalSetting,
    Budget,
    BudgetPeriod,
    Expense,
    PeriodState,
    PersonCost,
    Service,
    ServicePeriod,
    TimeEntry,
)
from plane.tests.contract.app.budget.conftest import southside  # noqa: F401
from plane.tests.contract.app.reporting.test_money_rows import BY_HOUR, DECEMBER, NOVEMBER, budgets
from plane.utils.reporting.money_rows import MoneyRow, cells, currencies_of, earned_rows, profit_of, spent_rows

pytestmark = [pytest.mark.contract, pytest.mark.django_db]

HOUR = 60
TODAY = date(2026, 12, 31)
BOTH = (NOVEMBER[0], DECEMBER[1])


def numbers(profit):
    """As in the table: earned, cost, profit, margin and price per hour."""
    hour = profit.hour_brought_in
    rounded = None if hour is None else hour.quantize(D("0.01"), ROUND_HALF_UP)
    return [None if value is None else str(value) for value in (profit.earned, profit.cost, profit.profit)] + [
        None if value is None else str(value) for value in (profit.margin, rounded)
    ]


def asked(span, slug="northside", only=lambda row: True, currency="USD"):
    earned = [row for row in earned_rows(budgets(), [span], TODAY) if only(row)]
    return profit_of(earned, spent_rows(slug, [span], TODAY).only(only), currency)


class TestTheNumbers:
    @pytest.mark.parametrize(
        "name, span, expected",
        [
            ("bakery", DECEMBER, ["3200.00", "1670.00", "1530.00", "47.8", "100.00"]),
            ("lumen", DECEMBER, ["4400.00", "1980.00", "2420.00", "55.0", "100.00"]),
            ("harbor", DECEMBER, ["3100.00", "2250.00", "850.00", "27.4", "62.00"]),
            (None, DECEMBER, ["0", "900.00", "-900.00", None, None]),
            ("bakery", NOVEMBER, ["1400.00", "630.00", "770.00", "55.0", "100.00"]),
            ("bakery", BOTH, ["4600.00", "2300.00", "2300.00", "50.0", "100.00"]),
        ],
    )
    def test_each_client(self, agency_with_costs, name, span, expected):
        client_id = getattr(agency_with_costs, name).id if name else None
        assert numbers(asked(span, only=lambda row: row.client_id == client_id)) == expected

    def test_together(self, agency_with_costs):
        assert numbers(asked(DECEMBER)) == ["10700.00", "6800.00", "3900.00", "36.4", "84.17"]

    def test_group_margin_is_total_by_total(self, agency_with_costs):
        clients = asked(DECEMBER, only=lambda row: row.client_id)
        assert numbers(clients) == ["10700.00", "5900.00", "4800.00", "44.9", "84.17"]

    def test_cells(self, agency_with_costs):
        earned = earned_rows(budgets(), [NOVEMBER, DECEMBER], TODAY)
        spent = spent_rows("northside", [NOVEMBER, DECEMBER], TODAY)
        parts = cells(earned, spent, lambda row: row.span)
        assert [str(profit_of(*parts[span], "USD").profit) for span in (0, 1)] == ["770.00", "3900.00"]


def test_waiting_hours_cost_and_earn_nothing_yet(ws, admin, web, bakery, log, costs):
    line = _line(admin.make_budget([BY_HOUR], project_id=str(web.id)))
    costs(admin, 45)
    log(admin, line, 10, date(2026, 12, 1), approval="approved")
    ApprovalSetting.objects.create(workspace=ws, kind="time", is_on=True)
    log(admin, line, 8, date(2026, 12, 2))
    found = asked(DECEMBER)
    assert (found.earned, found.cost, found.worked) == (D("1000.00"), D("810.00"), 18 * HOUR)


def _line(budget):
    return Service.objects.select_related("budget__project").filter(budget=budget["id"]).first()


class TestCurrencies:
    @pytest.fixture
    def euros(self, admin, web, bakery, costs, log):
        costs(admin, 45)
        line = _line(admin.make_budget([{**BY_HOUR, "price": "80"}], project_id=str(web.id), currency="EUR"))
        log(admin, line, 10, date(2026, 12, 1))
        return line

    def test_two_currencies_never_make_a_profit(self, euros):
        found = asked(DECEMBER, currency="EUR")
        assert (found.earned, found.profit, found.margin) == (D("800.00"), None, None)
        assert found.other_costs == {"USD": D("450.00")}

    def test_also_before_it_earned_anything(self, ws, euros):
        ApprovalSetting.objects.create(workspace=ws, kind="time", is_on=True)
        earned, spent = earned_rows(budgets(), [DECEMBER], TODAY), spent_rows("northside", [DECEMBER], TODAY)
        assert not earned
        assert currencies_of(earned, spent) == {"EUR", "USD"}
        assert profit_of(earned, spent, "EUR").profit is None


class TestWithoutABudget:
    def test_work_for_no_client(self, agency_with_costs):
        [row] = [row for row in spent_rows("northside", [DECEMBER], TODAY).rows if row.budget_id is None]
        assert (row.amount, row.client_id, row.project_id, row.line_id) == (
            *(D("900.00"), None, agency_with_costs.own.id, None),
        )
        assert (row.what, row.source, row.minutes, row.day) == ("spent", "people", 0, DECEMBER[0])

    def test_hours_for_a_client_go_to_that_client(self, agency_with_costs, admin, log):
        log(admin, None, 2, date(2026, 12, 11), project=agency_with_costs.care)
        found = asked(DECEMBER, only=lambda row: row.client_id == agency_with_costs.lumen.id)
        # An hour on no budget says nothing about the price
        assert numbers(found) == ["4400.00", "2070.00", "2330.00", "53.0", "100.00"]

    def test_a_month_that_was_skipped(self, agency_with_costs):
        BudgetPeriod.objects.filter(budget=agency_with_costs.care_plan["id"]).update(state=PeriodState.SKIPPED)
        spent = spent_rows("northside", [DECEMBER], TODAY)
        [row] = [row for row in spent.rows if row.client_id == agency_with_costs.lumen.id]
        assert (row.budget_id, row.line_id, row.amount) == (None, None, D("1980.00"))
        assert not [row for row in spent.worked if row.client_id == agency_with_costs.lumen.id]

    def test_a_line_that_was_not_there_that_month(self, agency_with_costs, spent):
        care = agency_with_costs.lines["care"]
        spent(agency_with_costs.care_plan, 100, care.id)
        ServicePeriod.objects.filter(service=care).delete()
        found = spent_rows("northside", [DECEMBER], TODAY)
        rows = [row for row in found.rows if row.client_id == agency_with_costs.lumen.id]
        assert [(row.source, row.budget_id, str(row.amount)) for row in rows] == [
            *(("people", None, "1980.00"), ("expense", None, "100.00")),
        ]

    def test_an_expense_without_a_budget(self, ws, agency_with_costs):
        Expense.objects.create(
            **{"workspace": ws, "number": "EXP-9", "client": agency_with_costs.harbor, "date": date(2026, 12, 3)},
            **{"text": "Fonts", "payer": "us", "amount": 60, "net_amount": 50, "currency": "EUR"},
        )
        [row] = [row for row in spent_rows("northside", [DECEMBER], TODAY).rows if row.currency == "EUR"]
        assert (row.budget_id, row.client_id, row.amount) == (None, agency_with_costs.harbor.id, D("50.00"))
        assert (row.source, row.day) == ("expense", date(2026, 12, 3))

    def test_a_budget_that_is_only_proposed(self, agency_with_costs):
        Budget.objects.filter(pk=agency_with_costs.launch["id"]).update(state="proposed")
        spent = spent_rows("northside", [DECEMBER], TODAY)
        [row] = [row for row in spent.rows if row.client_id == agency_with_costs.harbor.id]
        assert (row.budget_id, row.line_id, row.amount) == (None, None, D("2250.00"))


def test_only_what_is_on_some_budgets(agency_with_costs, spent, admin, log):
    spent(agency_with_costs.launch, 10)
    log(admin, None, 1, date(2026, 12, 11), project=agency_with_costs.web)
    website = [budget for budget in budgets() if budget.name == "Website"]
    found = spent_rows("northside", [DECEMBER], TODAY, website)
    assert {row.budget_id for row in (*found.rows, *found.worked)} == {website[0].id}
    assert sum(row.amount for row in found.rows) == D("1670.00")
    assert spent_rows("northside", [DECEMBER], TODAY, []) == spent_rows("nowhere", [DECEMBER], TODAY)


def test_a_person_without_a_cost_is_named(agency_with_costs, person, log):
    noor = person(name="Noor")
    log(noor, agency_with_costs.lines["design"], 2, date(2026, 12, 12))
    spent = spent_rows("northside", [DECEMBER], TODAY)
    [row] = spent.without
    assert (row.user_id, row.minutes, row.client_id) == (noor.user.id, 2 * HOUR, agency_with_costs.bakery.id)
    found = asked(DECEMBER, only=lambda row: row.client_id == agency_with_costs.bakery.id)
    assert (found.cost, found.worked, found.people_without) == (D("1670.00"), 28 * HOUR, {noor.user.id: 2 * HOUR})


def test_no_row_says_who():
    assert not {field.name for field in fields(MoneyRow)} & {"user_id", "person_id"}


def test_one_row_for_each_line(agency_with_costs, person, costs, log):
    """Two people on one line are one amount, so nobody reads what one of them costs."""
    ana = person(name="Ana")
    costs(ana, 61)
    log(ana, agency_with_costs.lines["design"], 1, date(2026, 12, 12))
    rows = [
        row
        for row in spent_rows("northside", [DECEMBER], TODAY).rows
        if row.line_id == agency_with_costs.lines["design"].id
    ]
    assert [(str(row.amount), row.minutes, row.source_id) for row in rows] == [("331.00", 0, None)]


def test_another_workspace(agency_with_costs, southside):  # noqa: F811
    assert spent_rows("southside", [DECEMBER], TODAY).rows == []
    before = spent_rows("northside", [DECEMBER], TODAY)
    entry = TimeEntry.objects.filter(service=None).get()
    PersonCost.objects.create(workspace=southside.client.workspace, person=entry.user, amount=999, currency="USD")
    assert spent_rows("northside", [DECEMBER], TODAY) == before


def test_queries_stay_flat(admin, web, bakery, costs, log, spent):
    costs(admin, 45)

    def make():
        for make_one in (admin.make_budget, admin.make_retainer):
            budget = make_one([BY_HOUR], project_id=str(web.id))
            log(admin, _line(budget), 1, date(2026, 12, 10))
            spent(budget, 50)

    def count(which=None):
        with CaptureQueriesContext(connection) as queries:
            spent_rows("northside", [NOVEMBER, DECEMBER], TODAY, which and which())
        return len(queries)

    make()
    everything, some = count(), count(budgets)
    for _ in range(5):
        make()
    assert (count(), count(budgets)) == (everything, some)
