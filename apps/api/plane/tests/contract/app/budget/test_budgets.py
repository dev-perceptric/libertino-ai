# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Making budgets, their lines, and two people working on the same one."""

from decimal import Decimal

import pytest

from plane.db.models import Budget, Service, TimeEntry
from plane.tests.contract.app.budget.conftest import BASE, HOUR, Person
from plane.tests.factories import UserFactory, WorkspaceFactory, WorkspaceMemberFactory

pytestmark = [pytest.mark.contract, pytest.mark.django_db]

DESIGN = {"name": "Design", "billing": "hours", "quantity": "40", "price": "100"}
BUILDING = {
    **{"name": "Building", "billing": "fixed", "unit": "piece", "quantity": "1", "price": "6000"},
    "planned_minutes": 60 * HOUR,
}


def _change(person, budget, line, **fields):
    data = {"version": line["version"], **fields}
    return person.call("patch", f"budgets/{budget['id']}/lines/{line['id']}/", data)


def _error(response):
    assert response.status_code == 400, response.data
    return response.data


class TestTheExampleInTheSpec:
    def test_from_a_new_budget_to_what_is_left(self, admin, web, item):
        budget = admin.make_budget([DESIGN, BUILDING], project_id=str(web.id))
        assert (budget["number"], budget["client_name"], budget["currency"]) == (1, "Bakery", "USD")
        assert (budget["total"], budget["left"]) == ("10000.00", "10000.00")
        design, building = budget["lines"]

        admin.logged(item, minutes=10 * HOUR, service_id=design["id"])
        for _ in range(2):
            admin.logged(item, minutes=15 * HOUR, service_id=building["id"])

        budget = admin.budget(budget)
        assert (budget["used"], budget["earned"], budget["left"]) == ("4000.00", "4000.00", "6000.00")
        assert (budget["worked_minutes"], budget["left_minutes"]) == (40 * HOUR, 60 * HOUR)
        assert [(line["used"], line["left_minutes"]) for line in budget["lines"]] == [
            ("1000.00", 30 * HOUR),
            ("3000.00", 30 * HOUR),
        ]

        for _ in range(5):
            admin.logged(item, minutes=10 * HOUR, service_id=building["id"])
        budget = admin.budget(budget)
        assert budget["lines"][1]["earned"] == "6000.00"
        assert budget["lines"][1]["left_minutes"] == -20 * HOUR
        # One line is over, and the whole budget has used 90 of its 100 hours
        assert budget["attention"] == "nearly"


class TestMakingOne:
    def test_numbers_count_up_and_never_come_back(self, admin, web, bakery):
        first, second = (admin.make_budget(project_id=str(web.id)) for _ in range(2))
        admin.ok("delete", f"budgets/{second['id']}/")
        third = admin.make_budget(project_id=str(web.id))
        assert (first["number"], second["number"], third["number"]) == (1, 2, 3)

    def test_a_project_with_two_clients_asks_which(self, admin, web, bakery, make_client):
        coffee = make_client("Coffee", web, currency="EUR")
        data = {"name": "Website", "project_id": str(web.id)}
        assert _error(admin.call("post", "budgets/", data))["field"] == "client_id"
        budget = admin.make_budget(project_id=str(web.id), client_id=str(coffee.id))
        assert (budget["client_name"], budget["currency"]) == ("Coffee", "EUR")

    def test_a_client_from_somewhere_else_is_refused(self, admin, web, bakery, make_project, make_client):
        books = make_client("Books", make_project("BOO"))
        data = {"name": "Website", "project_id": str(web.id), "client_id": str(books.id)}
        assert _error(admin.call("post", "budgets/", data))["field"] == "client_id"
        empty = make_project("EMP")
        data = {"name": "Website", "project_id": str(empty.id)}
        assert _error(admin.call("post", "budgets/", data))["field"] == "project_id"
        assert _error(admin.call("post", "budgets/", {"name": "Website"}))["field"] == "client_id"

    def test_work_without_a_project(self, admin, bakery):
        budget = admin.make_budget([DESIGN], client_id=str(bakery.id))
        assert (budget["project_id"], budget["total"]) == (None, "4000.00")

    def test_work_in_hours_starts_with_the_clients_rate(self, admin, bakery, web):
        lines = [
            {"name": "Design"},
            {"name": "Workshop", "unit": "day", "quantity": "2"},
            {"name": "Free", "price": "0"},
            {"name": "Later", "price": None},
        ]
        budget = admin.make_budget(lines, project_id=str(web.id))
        assert [line["price"] for line in budget["lines"]] == ["90.00", "720.00", "0.00", None]
        # The price was agreed, so a new rate doesn't touch it
        admin.ok("patch", "rate-cards/", {"client_id": str(bakery.id), "hourly_rate": "120"})
        assert admin.budget(budget)["lines"][0]["price"] == "90.00"

    def test_the_dates_have_an_order(self, admin, web, bakery):
        data = {"name": "Website", "project_id": str(web.id), "starts_on": "2026-12-10", "ends_on": "2026-12-09"}
        assert _error(admin.call("post", "budgets/", data))["field"] == "ends_on"

    def test_nothing_is_saved_when_a_line_is_wrong(self, admin, web, bakery):
        data = {"name": "Website", "project_id": str(web.id), "lines": [DESIGN, {"name": "Yen", "unit": "piece"}]}
        assert _error(admin.call("post", "budgets/", data))["field"] == "unit"
        assert not Budget.objects.exists()


class TestCurrency:
    def test_it_locks_with_the_first_line(self, admin, web, bakery, make_client):
        budget = admin.make_budget(project_id=str(web.id))
        url = f"budgets/{budget['id']}/"
        assert admin.ok("patch", url, {"currency": "EUR"})["currency"] == "EUR"
        admin.ok("post", f"{url}lines/", {"lines": [DESIGN]})
        assert _error(admin.call("patch", url, {"currency": "USD"}))["field"] == "currency"

        # Another client keeps what was agreed
        coffee = make_client("Coffee", web, currency="GBP")
        moved = admin.ok("patch", url, {"client_id": str(coffee.id)})
        assert (moved["client_name"], moved["currency"], moved["total"]) == ("Coffee", "EUR", "4000.00")

    def test_a_currency_without_cents(self, admin, make_client, web, make_item):
        make_client("Sakura", web, currency="JPY", hourly_rate="8500")
        budget = admin.make_budget([{"name": "Design", "quantity": "10"}], project_id=str(web.id))
        url, item = f"budgets/{budget['id']}/", make_item(web)
        cents = {"name": "Writing", "price": "99.50", "quantity": "1"}
        assert _error(admin.call("post", f"{url}lines/", {"lines": [cents]}))["field"] == "price"
        for _ in range(7):
            admin.logged(item, minutes=20)
        assert (admin.budget(budget)["total"], admin.budget(budget)["used"]) == ("85000", "19833")
        worths = [entry["worth"] for entry in admin.ok("get", f"{url}time/")["entries"]]
        assert {worth["currency"] for worth in worths} == {"JPY"}
        assert sum(Decimal(worth["amount"]) for worth in worths) == 19833


class TestLines:
    @pytest.fixture
    def budget(self, admin, web, bakery):
        return admin.make_budget([DESIGN, BUILDING], project_id=str(web.id))

    def test_days_with_a_discount(self, admin, budget, item):
        row = {"name": "Workshops", "unit": "day", "quantity": "5", "price": "800", "discount": "10"}
        line = admin.ok("post", f"budgets/{budget['id']}/lines/", {"lines": [row]})["lines"][-1]
        assert (line["total"], line["planned_minutes"]) == ("3600.00", 40 * HOUR)
        admin.logged(item, minutes=12 * HOUR, service_id=line["id"])
        assert admin.budget(budget)["lines"][-1]["used"] == "1080.00"

    def test_a_ceiling_says_how_much_is_given_away(self, admin, budget, item):
        line = _change(admin, budget, budget["lines"][0], has_ceiling=True).data["lines"][0]
        for _ in range(5):
            admin.logged(item, minutes=10 * HOUR, service_id=line["id"])
        line = admin.budget(budget)["lines"][0]
        assert (line["earned"], line["left"], line["given_away_minutes"]) == ("4000.00", "-1000.00", 10 * HOUR)

    def test_what_does_not_fit_the_way_of_billing_is_left_out(self, admin, budget):
        design = budget["lines"][0]
        line = _change(admin, budget, design, billing="not_billed", has_ceiling=True).data["lines"][0]
        assert (line["price"], line["has_ceiling"], line["total"]) == (None, False, "0.00")
        assert _error(_change(admin, budget, line, unit="piece"))["field"] == "unit"

    def test_the_second_person_is_told_that_the_line_changed(self, admin, budget, person, web):
        omar = person(money="all", projects=[web])
        line = budget["lines"][0]
        assert _change(omar, budget, line, price="110").status_code == 200

        answer = _change(admin, budget, line, price="120")
        assert answer.status_code == 409
        assert (answer.data["code"], answer.data["changed_by"]) == ("changed", "Omar Diaz")
        assert answer.data["budget"]["lines"][0]["price"] == "110.00"
        assert Service.objects.get(pk=line["id"]).price == 110

        # They looked, and still want theirs
        newer = answer.data["budget"]["lines"][0]
        assert _change(admin, budget, newer, price="120").data["lines"][0]["price"] == "120.00"
        # Another line was never in the way
        assert _change(admin, budget, budget["lines"][1], name="Build").status_code == 200

    def test_the_version_has_to_come_along(self, admin, budget):
        url = f"budgets/{budget['id']}/lines/{budget['lines'][0]['id']}/"
        assert _error(admin.call("patch", url, {"price": "1"}))["field"] == "version"

    def test_a_new_price_says_what_it_does_first(self, admin, budget, item):
        line = budget["lines"][0]
        admin.logged(item, minutes=90, service_id=line["id"])
        answer = _change(admin, budget, line, price="120")
        assert answer.status_code == 409
        assert {key: answer.data[key] for key in ("code", "minutes", "before", "after")} == {
            **{"code": "price_change", "minutes": 90},
            **{"before": "150.00", "after": "180.00"},
        }
        assert admin.budget(budget)["lines"][0]["used"] == "150.00"
        saved = _change(admin, budget, line, price="120", is_confirmed=True)
        assert (saved.status_code, saved.data["lines"][0]["used"]) == (200, "180.00")
        # A name changes nothing about the hours
        assert _change(admin, budget, saved.data["lines"][0], name="Look").status_code == 200

    def test_a_line_with_time_can_only_be_closed(self, admin, budget, item, bakery):
        design, building = budget["lines"]
        admin.logged(item, service_id=design["id"])
        url = f"budgets/{budget['id']}/lines"
        assert "Close it" in _error(admin.call("delete", f"{url}/{design['id']}/"))["error"]
        assert [line["name"] for line in admin.ok("delete", f"{url}/{building['id']}/")["lines"]] == ["Design"]
        assert _change(admin, budget, design, is_closed=True).data["lines"][0]["is_closed"] is True
        assert admin.logged(item)["service_id"] is None

    def test_sections_and_order(self, admin, budget):
        url = f"budgets/{budget['id']}"
        for name in ("First", "Second"):
            sections = admin.ok("post", f"{url}/sections/", {"name": name})["sections"]
        design, building = (line["id"] for line in budget["lines"])
        first, second = (section["id"] for section in sections)
        added = admin.ok("post", f"{url}/lines/", {"lines": [{"name": "New", "section_id": first}]})["lines"][-1]["id"]
        order = {
            "sections": [second, first],
            "lines": [{"id": building, "section_id": second}, {"id": design, "section_id": None}],
        }
        budget = admin.ok("post", f"{url}/order/", order)
        assert [section["id"] for section in budget["sections"]] == [second, first]
        assert [(line["id"], line["section_id"]) for line in budget["lines"]] == [
            (building, second),
            (design, None),
            (added, first),
        ]
        # Lines stay when their heading goes
        budget = admin.ok("delete", f"{url}/sections/{second}/")
        assert [line["section_id"] for line in budget["lines"]] == [None, None, first]


class TestTheList:
    def test_the_ones_that_need_a_look_come_first(self, admin, web, item):
        def make(name, minutes=0, **fields):
            line = {"name": "Design", "quantity": "10", "price": "100"}
            budget = admin.make_budget([line], project_id=str(web.id), name=name, **fields)
            if minutes:
                admin.logged(item, minutes=minutes, service_id=budget["lines"][0]["id"])
            return budget

        make("Fine")
        make("Late", ends_on="2026-12-14")
        make("Over", minutes=11 * HOUR)
        done = make("Done", minutes=11 * HOUR)
        make("Nearly", minutes=8 * HOUR)
        admin.ok("patch", f"budgets/{done['id']}/", {"state": "finished"})

        answer = admin.ok("get", "budgets/")
        assert answer["can_create"] is True
        assert [(row["name"], row["attention"]) for row in answer["budgets"]] == [
            *[("Over", "over"), ("Nearly", "nearly"), ("Late", "past_end")],
            *[("Fine", ""), ("Done", "")],
        ]
        assert [row["name"] for row in admin.ok("get", "budgets/?state=finished")["budgets"]] == ["Done"]

    def test_the_project_overview_says_the_same(self, admin, web, item):
        budget = admin.make_budget([DESIGN], project_id=str(web.id))
        admin.logged(item, minutes=90)
        row = admin.ok("get", f"projects/{web.id}/overview/")["budgets"][0]
        assert (row["id"], row["left"], row["left_minutes"]) == (budget["id"], "3850.00", 38.5 * HOUR)


class TestFinished:
    def test_everything_stays_as_it_is_until_it_is_reopened(self, admin, web, item):
        budget = admin.make_budget([DESIGN], project_id=str(web.id))
        entry = admin.logged(item)
        url = f"budgets/{budget['id']}/"
        assert admin.ok("patch", url, {"state": "finished"})["state"] == "finished"

        assert "Reopen" in _error(_change(admin, budget, budget["lines"][0], price="1"))["error"]
        assert "Reopen" in _error(admin.call("patch", url, {"name": "New"}))["error"]
        assert "Reopen" in _error(admin.call("patch", f"time/entries/{entry['id']}/", {"minutes": 5}))["error"]
        assert "Reopen" in _error(admin.call("delete", f"time/entries/{entry['id']}/"))["error"]
        assert admin.call("patch", f"time/entries/{entry['id']}/", {"note": "Icons"}).status_code == 204
        # Time can always be saved, just not on this budget
        assert admin.logged(item)["service_id"] is None

        admin.ok("patch", url, {"state": "active"})
        assert admin.call("patch", f"time/entries/{entry['id']}/", {"minutes": 5}).status_code == 204

    def test_hours_outlive_a_budget(self, admin, web, item):
        budget = admin.make_budget([DESIGN], project_id=str(web.id))
        admin.logged(item, minutes=60)
        admin.ok("delete", f"budgets/{budget['id']}/")
        entry = TimeEntry.objects.get()
        assert (entry.service_id, entry.minutes) == (None, 60)
        # Back to the client's hourly rate
        listed = admin.ok("get", "time/entries/?start=2026-12-01&end=2026-12-31")["entries"][0]
        assert listed["worth"] == {"currency": "USD", "amount": "90.00"}


class TestAnotherWorkspace:
    def test_nothing_crosses_over(self, admin, web, item, bakery):
        budget = admin.make_budget([DESIGN], project_id=str(web.id))
        line = budget["lines"][0]
        other = WorkspaceFactory(name="Southside", slug="southside", owner=UserFactory())
        WorkspaceMemberFactory(workspace=other, member=other.owner, role=20)
        stranger = Person(other.owner, "/api/workspaces/southside")

        assert stranger.ok("get", "budgets/")["budgets"] == []
        for path in (f"budgets/{budget['id']}/", f"budgets/{budget['id']}/time/"):
            assert stranger.call("get", path).status_code == 404
        assert _change(stranger, budget, line, price="1").status_code == 404
        data = {"name": "Mine", "client_id": str(bakery.id)}
        assert _error(stranger.call("post", "budgets/", data))["field"] == "client_id"
        assert stranger.make_budget(client_id=str(_own_client(other).id))["number"] == 1
        assert Person(other.owner, BASE).call("get", "budgets/").status_code == 403


def _own_client(workspace):
    from plane.db.models import ClientCompany

    return ClientCompany.objects.create(workspace=workspace, name="Bakery")
