# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""A new rate for a client changes what worked hours come to, so somebody has to say yes first."""

import pytest

from plane.db.models import Budget
from plane.tests.contract.app.budget.conftest import HOUR

pytestmark = [pytest.mark.contract, pytest.mark.django_db]

QUESTION = "This changes what hours that were worked already come to."
# Follows what the client pays
FOLLOWS = {"name": "Design", "quantity": "40", "price": None}


@pytest.fixture
def website(admin, web, item, bakery):
    """Ten hours at the client's 90."""
    budget = admin.make_budget([FOLLOWS], project_id=str(web.id))
    admin.logged(item, minutes=10 * HOUR)
    return admin.budget(budget)


def _set_rate(admin, client, place, rate, **fields):
    if place == "clients":
        return admin.call("patch", f"clients/{client.id}/", {"hourly_rate": rate, **fields})
    return admin.call("patch", "rate-cards/", {"client_id": str(client.id), "hourly_rate": rate, **fields})


def _row(budget, before, after, minutes=600):
    return {
        **{"id": budget["id"], "name": budget["name"], "number": budget["number"], "minutes": minutes},
        **{"currency": "USD", "before": before, "after": after},
    }


@pytest.mark.parametrize("place", ["clients", "rate-cards"])
class TestANewRate:
    def test_it_asks_first(self, admin, bakery, website, place):
        answer = _set_rate(admin, bakery, place, "100")
        assert answer.status_code == 409
        assert answer.data == {
            **{"code": "price_change", "error": QUESTION},
            "budgets": [_row(website, "900.00", "1000.00")],
        }
        bakery.refresh_from_db()
        assert bakery.hourly_rate == 90
        assert _set_rate(admin, bakery, place, "100", is_confirmed=True).status_code == 200
        assert admin.budget(website)["earned"] == "1000.00"

    def test_two_budgets_are_both_named(self, admin, bakery, web, item, website, place):
        shop = admin.make_budget([FOLLOWS], name="Shop", client_id=str(bakery.id))
        line_id = shop["lines"][0]["id"]
        # Budgets without a project get time from any project of the client
        admin.logged(item, minutes=2 * HOUR, service_id=line_id)
        rows = _set_rate(admin, bakery, place, "50").data["budgets"]
        assert {row["name"]: (row["before"], row["after"]) for row in rows} == {
            "Website": ("900.00", "500.00"),
            "Shop": ("180.00", "100.00"),
        }

    def test_nobody_is_asked_for_nothing(self, admin, bakery, make_client, make_project, make_item, web, clock, place):
        for name, lines, fields in (
            ("No time", [FOLLOWS], {}),
            ("Own price", [{**FOLLOWS, "price": "90"}], {}),
            ("Finished", [FOLLOWS], {}),
            ("Not billed", [{**FOLLOWS, "billing": "not_billed"}], {}),
            ("Retainer", [FOLLOWS], {"kind": "retainer", "starts_on": "2026-12-01"}),
        ):
            budget = admin.make_budget(lines, name=name, project_id=str(web.id), **fields)
            if name != "No time":
                admin.logged(make_item(web), service_id=budget["lines"][0]["id"])
            if name == "Finished":
                admin.ok("patch", f"budgets/{budget['id']}/", {"state": "finished"})
        assert _set_rate(admin, bakery, place, "100").status_code == 200

    def test_the_same_rate_again(self, admin, bakery, website, place):
        assert _set_rate(admin, bakery, place, "90.00").status_code == 200

    def test_another_client_of_the_workspace_stays_out(self, admin, bakery, website, make_client, place):
        assert _set_rate(admin, make_client("Books", hourly_rate=10), place, "100").status_code == 200

    def test_the_budget_remembers_it(self, admin, bakery, website, place):
        _set_rate(admin, bakery, place, "100", is_confirmed=True)
        [row] = [
            row
            for row in admin.ok("get", f"activity/budget/{website['id']}/")["results"]
            if row["field"] == "line_price"
        ]
        assert (row["old"]["name"], row["old"]["value"], row["new"]["value"]) == ("Design", "90.00", "100.00")


class TestOtherWays:
    def test_another_currency_asks_too(self, admin, bakery, website):
        path = f"clients/{bakery.id}/"
        answer = admin.call("patch", path, {"currency": "EUR"})
        assert (answer.status_code, answer.data["budgets"]) == (409, [_row(website, "900.00", "0.00")])
        assert admin.call("patch", path, {"currency": "EUR", "is_confirmed": True}).status_code == 200
        assert admin.budget(website)["earned"] == "0.00"

    def test_another_client_asks_too(self, admin, web, website, make_client, make_project):
        books = make_client("Books", web, hourly_rate=60)
        path = f"budgets/{website['id']}/"
        answer = admin.call("patch", path, {"client_id": str(books.id), "name": "New"})
        assert (answer.status_code, answer.data["budgets"]) == (409, [_row(website, "900.00", "600.00")])
        assert Budget.objects.get().name == "Website"
        elsewhere = make_project("ELS")
        make_client("Garage", elsewhere, hourly_rate=30)
        answer = admin.call("patch", path, {"project_id": str(elsewhere.id)})
        assert (answer.status_code, answer.data["budgets"]) == (409, [_row(website, "900.00", "300.00")])
        moved = admin.ok("patch", path, {"project_id": str(elsewhere.id), "is_confirmed": True})
        assert (moved["client_name"], moved["earned"]) == ("Garage", "300.00")

    def test_a_refusal_comes_before_the_question(self, admin, website, make_client):
        elsewhere = make_client("Books", hourly_rate=60)
        answer = admin.call("patch", f"budgets/{website['id']}/", {"client_id": str(elsewhere.id)})
        assert (answer.status_code, answer.data["field"]) == (400, "client_id")

    def test_the_rest_of_the_change_waits(self, admin, bakery, website):
        path = f"clients/{bakery.id}/"
        assert admin.call("patch", path, {"hourly_rate": 100, "name": "Bakers"}).status_code == 409
        bakery.refresh_from_db()
        assert (bakery.name, bakery.hourly_rate) == ("Bakery", 90)

    def test_a_name_never_asks(self, admin, bakery, website):
        """The form for a client sends the rate along, also when nobody changed it."""
        data = {"name": "Bakers", "hourly_rate": 90, "currency": "USD", "monthly_hours": None}
        assert admin.call("patch", f"clients/{bakery.id}/", data).status_code == 200

    def test_who_may(self, admin, bakery, website, person, web):
        for money in ("own", "none"):
            someone = person(money=money, projects=[web])
            for place in ("clients", "rate-cards"):
                answer = _set_rate(someone, bakery, place, "100", is_confirmed=True)
                assert answer.status_code == 403 and "budgets" not in answer.data
