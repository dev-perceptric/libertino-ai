# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""What a budget earned after cost, down to the last cent, and that nobody else gets to read it."""

from calendar import monthrange

import pytest
from django.db import connection
from django.test.utils import CaptureQueriesContext

from plane.db.models import Budget, TimeEntry
from plane.tests.contract.app.budget.conftest import Person
from plane.tests.factories import UserFactory, WorkspaceFactory, WorkspaceMemberFactory
from plane.utils.modules import turn_on

pytestmark = [pytest.mark.contract, pytest.mark.django_db]

DESIGN = {"name": "Design", "quantity": "40", "price": "100"}
BUILDING = {"name": "Building", "billing": "fixed", "price": "6000", "planned_minutes": 60 * 60}
PHOTOS = {"name": "Photos", "billing": "cost", "price": "800"}
COLUMNS = {"cost", "profit", "margin", "other_costs", "people_without_cost"}


@pytest.fixture
def marco(person, web, costs):
    someone = person(projects=[web], name="Marco")
    costs(someone, 45)
    return someone


@pytest.fixture
def website(admin, web, bakery, marco, worked):
    """The budget of the spec: ten hours of design and 30 of building."""
    budget = admin.make_budget([DESIGN, BUILDING, PHOTOS], project_id=str(web.id))
    design, building, _ = _ids(budget)
    worked(design, 10, marco)
    worked(building, 30, marco)
    return budget


def _ids(budget):
    return [line["id"] for line in budget["lines"]]


def _profit(admin, budget, query=""):
    return admin.ok("get", f"budgets/{budget['id']}/profit/{query}")


def _numbers(row):
    return [row[name] for name in ("earned", "cost", "profit", "margin", "hour_brought_in")]


class TestTheExampleInTheSpec:
    def test_each_line_and_together(self, admin, website):
        answer = _profit(admin, website)
        design, building, photos = answer["lines"]
        assert _numbers(design) == ["1000.00", "450.00", "550.00", "55.0", "100.00"]
        assert _numbers(building) == ["3000.00", "1350.00", "1650.00", "55.0", "100.00"]
        assert _numbers(answer["total"]) == ["4000.00", "1800.00", "2200.00", "55.0", "100.00"]
        assert [line["hour_agreed"] for line in answer["lines"]] == ["100.00", "100.00", None]
        assert _numbers(photos) == ["0.00", "0.00", "0.00", None, None]
        assert (answer["off_lines"], answer["other_costs"], answer["people_without_cost"]) == (None, [], [])
        assert "period" not in answer

    def test_building_takes_80_hours(self, admin, website, worked, marco):
        worked(_ids(website)[1], 50, marco)
        building = _profit(admin, website)["lines"][1]
        assert _numbers(building) == ["6000.00", "3600.00", "2400.00", "40.0", "75.00"]
        assert building["hour_agreed"] == "100.00"

    def test_with_expenses(self, admin, website, spent):
        spent(website, 500, _ids(website)[2], billed=600)
        answer = _profit(admin, website)
        assert _numbers(answer["total"]) == ["4600.00", "2300.00", "2300.00", "50.0", "100.00"]
        assert _numbers(answer["lines"][2])[:4] == ["600.00", "500.00", "100.00", "16.7"]
        spent(website, 50)
        answer = _profit(admin, website)
        assert _numbers(answer["total"]) == ["4600.00", "2350.00", "2250.00", "48.9", "100.00"]
        assert (answer["total"]["people_cost"], answer["total"]["expense_cost"]) == ("1800.00", "550.00")
        assert answer["off_lines"] == {"earned": "0.00", "cost": "50.00", "profit": "-50.00"}

    def test_an_expense_that_is_part_of_the_price(self, admin, website, spent):
        spent(website, 500, _ids(website)[0], payer="included")
        design = _profit(admin, website)["lines"][0]
        assert (design["earned"], design["expense_cost"], design["profit"]) == ("1000.00", "500.00", "50.00")


class TestWhatItSays:
    def test_cost_in_another_currency(self, admin, bakery, web, marco, worked, costs, person):
        budget = admin.make_budget([DESIGN, {**DESIGN, "name": "Text"}], project_id=str(web.id), currency="EUR")
        noor = person(projects=[web], name="Noor")
        costs(noor, 50, "EUR")
        worked(_ids(budget)[0], 1, marco)
        worked(_ids(budget)[1], 1, noor)
        answer = _profit(admin, budget)
        assert answer["other_costs"] == [{"currency": "USD", "amount": "45.00"}]
        assert _numbers(answer["total"]) == ["200.00", "50.00", None, None, "100.00"]
        assert _numbers(answer["lines"][0])[:4] == ["100.00", "0.00", None, None]
        # Only the line it's about
        assert _numbers(answer["lines"][1])[:4] == ["100.00", "50.00", "50.00", "50.0"]

    def test_nothing_earned_has_no_margin(self, admin, web, bakery, marco, worked):
        budget = admin.make_budget([{"name": "Calls", "billing": "not_billed"}], project_id=str(web.id))
        worked(_ids(budget)[0], 2, marco)
        assert _numbers(_profit(admin, budget)["lines"][0])[:4] == ["0.00", "90.00", "-90.00", None]

    def test_who_has_no_cost(self, admin, website, web, worked, person):
        noor, ada = person(projects=[web], name="Noor"), person(projects=[web], name="Ada")
        design, building, _ = _ids(website)
        worked(design, 1, noor)
        worked(building, 1, noor)
        worked(design, 0.5, ada)
        rows = _profit(admin, website)["people_without_cost"]
        assert [(row["name"], row["minutes"]) for row in rows] == [("Ada Diaz", 30), ("Noor Diaz", 120)]

    def test_time_nobody_bills_costs_too(self, admin, web, bakery, marco, worked):
        budget = admin.make_budget([DESIGN], project_id=str(web.id))
        worked(_ids(budget)[0], 1, marco, billable_minutes=0)
        assert _numbers(_profit(admin, budget)["total"]) == ["0.00", "45.00", "-45.00", None, "0.00"]


class TestMonthsOfARetainer:
    @pytest.fixture
    def plan(self, admin, web, bakery, marco, worked, spent, clock):
        clock("2026-08-20")
        budget = admin.make_retainer([DESIGN, PHOTOS], project_id=str(web.id), starts_on="2026-07-01")
        design, photos = _ids(budget)
        worked(design, 35, marco, "2026-07-15")
        spent(budget, 500, photos, billed=600, date="2026-07-10")
        return budget

    def _period(self, budget, month):
        return str(Budget.objects.get(pk=budget["id"]).periods.get(starts_on=f"2026-{month:02}-01").id)

    def test_one_month(self, admin, plan):
        answer = _profit(admin, plan, f"?period={self._period(plan, 7)}")
        assert _numbers(answer["total"]) == ["4600.00", "2075.00", "2525.00", "54.9", "114.29"]
        assert answer["lines"][0]["hour_agreed"] == "100.00"
        assert (answer["period"]["previous_id"], answer["period"]["next_id"]) == (None, self._period(plan, 8))

    def test_the_shown_month_and_every_month(self, admin, plan, worked, marco):
        worked(_ids(plan)[0], 2, marco, "2026-08-03")
        shown = _profit(admin, plan)
        assert str(shown["period"]["starts_on"]) == "2026-08-01"
        fee = round(4000 * 20 / monthrange(2026, 8)[1], 2)
        assert (shown["total"]["earned"], shown["total"]["cost"]) == (f"{fee:.2f}", "90.00")
        every = _profit(admin, plan, "?period=all")
        assert every["period"] is None
        assert (every["total"]["earned"], every["total"]["cost"]) == (f"{4600 + fee:.2f}", "2165.00")
        assert [line["name"] for line in every["lines"]] == ["Design", "Photos"]

    def test_a_month_of_another_budget(self, admin, web, plan):
        other = admin.make_retainer(project_id=str(web.id), starts_on="2026-07-01")
        path = f"budgets/{plan['id']}/profit/?period={self._period(other, 7)}"
        assert admin.call("get", path).status_code == 404

    def test_every_month_of_a_one_off_is_all_of_it(self, admin, website):
        assert _profit(admin, website, "?period=all") == _profit(admin, website)


class TestWhoReadsIt:
    def test_only_people_who_see_all_money(self, website, person, web):
        for money in ("none", "own"):
            someone = person(money=money, projects=[web])
            # Even the owner of the budget
            Budget.objects.update(owner=someone.user)
            assert someone.call("get", f"budgets/{website['id']}/profit/").status_code == 403, money
            row = someone.ok("get", "budgets/?with_profit=true")["budgets"][0]
            assert not COLUMNS & set(row), money
        assert person(role=5).call("get", f"budgets/{website['id']}/profit/").status_code == 403
        assert person(money="all").call("get", f"budgets/{website['id']}/profit/").status_code == 200

    def test_the_list_has_it_when_asked(self, admin, website):
        assert not COLUMNS & set(admin.ok("get", "budgets/")["budgets"][0])
        row = admin.ok("get", "budgets/?with_profit=true")["budgets"][0]
        assert {name: row[name] for name in COLUMNS} == {
            **{"cost": "1800.00", "profit": "2200.00", "margin": "55.0", "other_costs": []},
            "people_without_cost": 0,
        }

    def test_the_list_counts_who_has_no_cost(self, admin, website, worked, person, web):
        omar = person(projects=[web])
        for hours in (1, 2):
            worked(website["lines"][0]["id"], hours, omar)
        assert admin.ok("get", "budgets/?with_profit=true")["budgets"][0]["people_without_cost"] == 1

    def test_the_budget_of_another_workspace(self, admin, website):
        stranger = UserFactory()
        other = WorkspaceFactory(name="Other", slug="other")
        WorkspaceMemberFactory(workspace=other, member=stranger, role=20)
        turn_on(other, "budgets")
        theirs = Person(stranger, "/api/workspaces/other")
        assert theirs.call("get", f"budgets/{website['id']}/profit/").status_code == 404
        assert Person(stranger).call("get", f"budgets/{website['id']}/profit/").status_code == 403


def test_queries_stay_flat(admin, web, bakery, marco, worked, spent):
    def count(path):
        with CaptureQueriesContext(connection) as queries:
            admin.ok("get", path)
        return len(queries)

    def make():
        for make_one in (admin.make_budget, admin.make_retainer):
            budget = make_one([DESIGN, PHOTOS], project_id=str(web.id))
            worked(_ids(budget)[0], 1, marco)
            spent(budget, 50, _ids(budget)[1], billed=60)

    make()
    without, with_profit = count("budgets/"), count("budgets/?with_profit=true")
    assert with_profit == without + 1
    for _ in range(5):
        make()
    assert (count("budgets/"), count("budgets/?with_profit=true")) == (without, with_profit)
    assert TimeEntry.objects.count() == 12


def test_the_detail_page_names_expenses_on_no_line(admin, website, spent, person, web):
    assert admin.budget(website)["off_lines"] is None
    spent(website, 100, billed=110)
    answer = admin.budget(website)
    assert (answer["off_lines"], answer["used"]) == ({"used": "110.00"}, "4110.00")
    assert "off_lines" not in person(projects=[web]).budget(website)
