# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Rate cards and kinds of work: what a line starts from."""

import pytest

from plane.db.models import ClientCompany, KindOfWork
from plane.tests.contract.app.budget.conftest import BASE

pytestmark = [pytest.mark.contract, pytest.mark.django_db]


def _kinds(person):
    return {kind["name"]: kind for kind in person.ok("get", "kinds-of-work/")["kinds"]}


def _card(cards, client=None):
    return next(card for card in cards if card["client_id"] == (str(client.id) if client else None))


class TestKindsOfWork:
    def test_a_workspace_starts_with_four(self, admin):
        for _ in range(2):
            assert list(_kinds(admin)) == ["Design", "Development", "Writing", "Project management"]

    def test_names_are_used_once(self, admin):
        answer = admin.call("post", "kinds-of-work/", {"name": "design"})
        assert (answer.status_code, answer.data["field"]) == (400, "name")
        assert "Photography" in [
            kind["name"] for kind in admin.ok("post", "kinds-of-work/", {"name": "Photography", "price": "75"})["kinds"]
        ]

    def test_an_archived_kind_stays_where_it_is_used(self, admin, web, bakery):
        design = _kinds(admin)["Design"]["id"]
        budget = admin.make_budget([{"name": "Logo", "kind_id": design}], project_id=str(web.id))
        admin.ok("patch", f"kinds-of-work/{design}/", {"is_archived": True})
        assert admin.budget(budget)["lines"][0]["kind_id"] == design
        answer = admin.call("post", f"budgets/{budget['id']}/lines/", {"lines": [{"name": "Icons", "kind_id": design}]})
        assert (answer.status_code, answer.data["field"]) == (400, "kind_id")

    def test_merging_moves_everything_over(self, admin, web, bakery):
        kinds = _kinds(admin)
        design, writing = kinds["Design"]["id"], kinds["Writing"]["id"]
        budget = admin.make_budget([{"name": "Logo", "kind_id": design}], project_id=str(web.id))
        admin.ok("post", "rate-lines/", {"name": "Logo", "kind_id": design, "price": "100"})
        admin.ok("post", f"kinds-of-work/{design}/merge/", {"into": writing})
        assert "Design" not in _kinds(admin)
        assert admin.budget(budget)["lines"][0]["kind_id"] == writing
        assert _card(admin.ok("get", "rate-cards/"))["lines"][0]["kind_id"] == writing
        # The four to start with don't come back
        assert KindOfWork.objects.count() == 3
        answer = admin.call("post", f"kinds-of-work/{writing}/merge/", {"into": writing})
        assert (answer.status_code, answer.data["field"]) == (400, "into")


class TestRateCards:
    def test_the_hourly_rate_of_a_client_comes_first(self, admin, bakery):
        card = _card(admin.ok("get", "rate-cards/"), bakery)
        assert (card["hourly_rate"], card["lines"]) == ("90.00", [])
        card = _card(admin.ok("patch", "rate-cards/", {"client_id": str(bakery.id), "hourly_rate": "95.50"}), bakery)
        assert card["hourly_rate"] == "95.50"
        assert ClientCompany.objects.get().hourly_rate == 95.5

    def test_suggestions_start_with_the_clients_own_prices(self, admin, web, bakery):
        for line in [
            {"name": "Workshop", "unit": "day", "price": "900"},
            {"name": "Audit", "unit": "piece", "price": "500"},
            {"name": "Workshop", "unit": "day", "price": "750", "client_id": str(bakery.id)},
        ]:
            admin.ok("post", "rate-lines/", line)
        budget = admin.make_budget(project_id=str(web.id))
        suggestions = admin.ok("get", f"budgets/{budget['id']}/suggestions/")
        assert [(row["name"], row["price"]) for row in suggestions[:3]] == [
            ("Workshop", "750.00"),
            ("Audit", "500.00"),
            ("Design", None),
        ]

    def test_a_price_without_a_kind_gets_the_kind_with_its_name(self, admin, web, bakery):
        design, writing = (_kinds(admin)[name]["id"] for name in ("Design", "Writing"))
        for line in [
            {"name": "design", "price": "100"},
            {"name": "Blog", "price": "80", "kind_id": writing},
            {"name": "Audit", "price": "500"},
        ]:
            admin.ok("post", "rate-lines/", line)
        budget = admin.make_budget(project_id=str(web.id))
        suggestions = admin.ok("get", f"budgets/{budget['id']}/suggestions/")
        kinds = {row["name"]: row["kind_id"] for row in suggestions}
        assert (kinds["design"], kinds["Blog"], kinds["Audit"]) == (design, writing, None)

    def test_a_price_in_another_currency_is_left_open(self, admin, web, make_client):
        fleurs = make_client("Fleurs", web, currency="EUR")
        admin.ok("post", "rate-lines/", {"name": "Audit", "price": "500"})
        admin.ok("post", "rate-lines/", {"name": "Workshop", "price": "700", "client_id": str(fleurs.id)})
        budget = admin.make_budget(project_id=str(web.id))
        suggestions = admin.ok("get", f"budgets/{budget['id']}/suggestions/")
        assert {row["name"]: row["price"] for row in suggestions[:2]} == {"Workshop": "700.00", "Audit": None}

    def test_changing_and_removing_a_price(self, admin, web, bakery):
        card = _card(admin.ok("post", "rate-lines/", {"name": "Audit", "unit": "piece", "price": "500"}))
        url = f"rate-lines/{card['lines'][0]['id']}/"
        budget = admin.make_budget(
            [{"name": "Audit", "billing": "fixed", "unit": "piece", "price": "500"}], project_id=str(web.id)
        )
        assert _card(admin.ok("patch", url, {"price": "650"}))["lines"][0]["price"] == "650.00"
        # What was agreed stays
        assert admin.budget(budget)["total"] == "500.00"
        assert _card(admin.ok("delete", url))["lines"] == []


class TestAClientWithBudgets:
    def test_is_not_deleted_by_accident(self, admin, web, bakery):
        budget = admin.make_budget(project_id=str(web.id))
        answer = admin.call("delete", f"clients/{bakery.id}/")
        assert (answer.status_code, "budgets" in answer.data["error"]) == (400, True)
        admin.ok("delete", f"budgets/{budget['id']}/")
        assert admin.call("delete", f"clients/{bakery.id}/").status_code == 204

    def test_has_a_currency_of_their_own(self, admin, bakery):
        assert admin.ok("get", "clients/")[0]["currency"] == "USD"
        assert admin.ok("patch", f"clients/{bakery.id}/", {"currency": "EUR"})["currency"] == "EUR"
        assert admin.call("patch", f"clients/{bakery.id}/", {"currency": "euro"}).status_code == 400

    def test_a_new_budget_copies_how_long_a_day_is(self, admin, ws, web, bakery, item):
        line = {"name": "Workshop", "unit": "day", "quantity": "2", "price": "750"}
        budget = admin.make_budget([line], project_id=str(web.id))
        admin.logged(item, minutes=8 * 60)
        assert (budget["planned_minutes"], admin.budget(budget)["used"]) == (16 * 60, "750.00")
        admin.ok("patch", f"budgets/{budget['id']}/", {"state": "finished"})
        assert admin.patch(f"{BASE}/", {"hours_per_day": "7.5"}, format="json").status_code == 200
        # What was agreed stays, and the next budget has shorter days
        before = admin.budget(budget)
        assert (before["planned_minutes"], before["used"], before["earned"]) == (16 * 60, "750.00", "750.00")
        assert admin.make_budget([line], project_id=str(web.id))["planned_minutes"] == 15 * 60
        assert admin.patch(f"{BASE}/", {"hours_per_day": "0"}, format="json").status_code == 400
