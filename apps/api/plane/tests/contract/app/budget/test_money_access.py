# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Who sees amounts. Every answer is searched for them, so a new field can't slip through."""

import pytest

from plane.db.models import WorkspaceMember
from plane.tests.contract.app.budget.conftest import HOUR

pytestmark = [pytest.mark.contract, pytest.mark.django_db]

# Numbers that appear nowhere else, so they're easy to find back
RATE, PRICE = "87.65", "123.45"
LINE = {"name": "Design", "quantity": "40", "price": PRICE, "discount": "7.89"}
NOTE, ORDER = "Agreed on the phone", "PO-5566"
MONTH = "start=2026-12-01&end=2026-12-31"
MONEY_FIELDS = {
    *("price", "discount", "total", "used", "earned", "left", "worth", "hourly_rate", "po_number", "note"),
    "money_access",
}


def _fields(data):
    """Every field name in an answer, however deep."""
    if isinstance(data, dict):
        return set(data) | {name for value in data.values() for name in _fields(value)}
    if isinstance(data, (list, tuple)):
        return {name for value in data for name in _fields(value)}
    return set()


def _member(person):
    return WorkspaceMember.objects.get(member=person.user)


@pytest.fixture
def budget(admin, web, item, bakery):
    bakery.hourly_rate = RATE
    bakery.save()
    budget = admin.make_budget([LINE], project_id=str(web.id), note=NOTE, po_number=ORDER)
    admin.logged(item, minutes=90)
    return admin.budget(budget)


def _pages(budget, item):
    base = f"budgets/{budget['id']}"
    return [
        *("budgets/", f"{base}/", f"{base}/time/", f"{base}/unplaced/", "kinds-of-work/", "clients/", "members/"),
        *(f"time/?{MONTH}", f"time/entries/?{MONTH}", f"projects/{item.project_id}/overview/"),
        *(f"projects/{item.project_id}/issues/{item.id}/{page}/" for page in ("time", "line")),
    ]


class TestSomeoneWithoutMoney:
    def test_no_answer_holds_an_amount(self, budget, item, web, person):
        omar = person(projects=[web])
        for page in _pages(budget, item):
            response = omar.call("get", page)
            assert response.status_code == 200, page
            # A list of time has a note on each entry, and says how many there are
            harmless = {"note", "total"} if "time" in page or "unplaced" in page else set()
            found = _fields(response.data) & (MONEY_FIELDS - harmless)
            assert not found, (page, found)
            text = response.content.decode()
            for secret in (RATE, PRICE, "7.89", NOTE, ORDER):
                assert secret not in text, (page, secret)

    def test_the_same_page_in_hours(self, budget, web, person):
        seen = person(projects=[web]).budget(budget)
        assert (seen["used_minutes"], seen["left_minutes"]) == (90, 40 * HOUR - 90)
        assert (seen["can_edit"], seen["lines"][0]["name"]) == (False, "Design")

    def test_nothing_can_be_changed(self, budget, item, web, bakery, person):
        omar = person(projects=[web])
        base, line = f"budgets/{budget['id']}/", budget["lines"][0]
        new = {"name": "Mine", "project_id": str(web.id)}
        for method, path, data in [
            ("post", "budgets/", new),
            ("patch", base, {"name": "Mine"}),
            ("delete", base, None),
            ("get", f"{base}suggestions/", None),
            ("post", f"{base}lines/", {"lines": [LINE]}),
            ("patch", f"{base}lines/{line['id']}/", {"version": line["version"], "price": "1"}),
            ("delete", f"{base}lines/{line['id']}/", None),
            ("post", f"{base}sections/", {"name": "Mine"}),
            ("post", f"{base}order/", {"sections": [], "lines": []}),
            ("post", f"{base}unplaced/", {"service_id": line["id"], "entry_ids": [line["id"]]}),
            ("get", "rate-cards/", None),
            ("patch", "rate-cards/", {"client_id": str(bakery.id), "hourly_rate": "1"}),
            ("post", "rate-lines/", {"name": "Mine", "price": "1"}),
            ("post", "kinds-of-work/", {"name": "Mine"}),
            ("get", "dashboards/chart/?measure=worth", None),
        ]:
            assert omar.call(method, path, data).status_code == 403, (method, path)

    def test_budgets_of_other_projects_stay_hidden(self, budget, person, make_project):
        elsewhere = person(projects=[make_project("OTH")])
        assert elsewhere.ok("get", "budgets/") == {"can_create": False, "budgets": []}
        assert elsewhere.call("get", f"budgets/{budget['id']}/").status_code == 404

    def test_a_warning_never_gives_an_amount_away(self, admin, web, item, person):
        # The money is gone after an hour, and most of the hours are still there
        lines = [
            {"name": "Lead", "quantity": "1", "price": "1000"},
            {"name": "Rest", "quantity": "9", "price": "1"},
        ]
        budget = admin.make_budget(lines, project_id=str(web.id))
        admin.logged(item, minutes=2 * HOUR, service_id=budget["lines"][0]["id"])
        assert admin.budget(budget)["attention"] == "over"
        assert person(projects=[web]).budget(budget)["attention"] == ""


class TestSomeoneWithTheirOwnBudgets:
    def test_amounts_of_their_own_and_hours_of_the_rest(self, budget, web, person):
        mia = person(money="own", projects=[web], name="Mia")
        mine = mia.make_budget([LINE], project_id=str(web.id))
        assert (mine["owner_name"], mine["can_edit"], mine["total"]) == ("Mia Diaz", True, "4548.39")
        rows = {row["id"]: row for row in mia.ok("get", "budgets/")["budgets"]}
        assert "total" in rows[mine["id"]] and "total" not in rows[budget["id"]]
        assert "price" not in mia.budget(budget)["lines"][0]
        assert mia.call("patch", f"budgets/{budget['id']}/", {"name": "Mine"}).status_code == 403
        assert mia.ok("get", f"budgets/{mine['id']}/suggestions/")

    def test_what_all_time_is_worth_stays_hidden(self, budget, web, person):
        mia = person(money="own", projects=[web])
        assert "worth" not in _fields(mia.ok("get", f"time/?{MONTH}"))
        assert "hourly_rate" not in _fields(mia.ok("get", "clients/"))
        assert mia.call("get", "rate-cards/").status_code == 403

    def test_they_keep_their_budget_and_stay_in_their_projects(self, web, bakery, person, make_project, make_client):
        mia, omar = person(money="own", projects=[web]), person(projects=[web])
        mine = mia.make_budget(project_id=str(web.id))
        assert mine["can_set_owner"] is False
        give = {"owner_id": str(omar.user.id)}
        assert mia.call("patch", f"budgets/{mine['id']}/", give).status_code == 403
        hidden = make_project("HID")
        make_client("Books", hidden)
        answer = mia.call("post", "budgets/", {"name": "Peek", "project_id": str(hidden.id)})
        assert (answer.status_code, answer.data["field"]) == (400, "project_id")


class TestSomeoneWithEverything:
    def test_sees_what_admins_see(self, admin, budget, item, person):
        lena = person(money="all")
        assert lena.budget(budget) == admin.budget(budget)
        assert lena.ok("get", "rate-cards/") == admin.ok("get", "rate-cards/")
        assert lena.ok("get", "clients/")[0]["hourly_rate"] == float(RATE)
        assert "worth" in _fields(lena.ok("get", f"budgets/{budget['id']}/time/"))
        assert "money_access" not in _fields(lena.ok("get", "members/"))

    def test_can_hand_a_budget_to_someone(self, budget, web, person):
        lena, mia = person(money="all"), person(money="own", projects=[web], name="Mia")
        assert "total" not in mia.budget(budget)
        assert lena.budget(budget)["can_set_owner"] is True
        lena.ok("patch", f"budgets/{budget['id']}/", {"owner_id": str(mia.user.id)})
        assert mia.budget(budget)["total"] == budget["total"]


class TestTheSetting:
    def _set(self, admin, person, value):
        return admin.call("patch", f"members/{_member(person).id}/", {"money_access": value})

    def test_only_an_admin_changes_it_and_it_counts_right_away(self, admin, budget, web, person):
        omar, peer = person(projects=[web]), person(money="all", projects=[web])
        assert self._set(peer, omar, "all").status_code == 403
        assert "total" not in omar.budget(budget)
        assert self._set(admin, omar, "all").status_code == 200
        assert "total" in omar.budget(budget)
        assert self._set(admin, omar, "none").status_code == 200
        assert "total" not in omar.budget(budget)
        assert self._set(admin, omar, "some").status_code == 400
        both = {"money_access": "all", "role": 20}
        assert admin.call("patch", f"members/{_member(omar).id}/", both).status_code == 400

    def test_admins_see_who_has_it(self, admin, person):
        omar = person(money="own")
        rows = {str(row["member"]["id"]): row["money_access"] for row in admin.ok("get", "members/")}
        assert rows[str(omar.user.id)] == "own"

    def test_guests_never_have_it(self, admin, budget, web, person):
        guest = person(money="all", projects=[web], role=5)
        assert guest.call("get", "budgets/").status_code == 403
        assert guest.call("get", f"budgets/{budget['id']}/").status_code == 403
        assert self._set(admin, guest, "all").status_code == 400

        # It doesn't come back with another role
        omar = person(money="all", projects=[web])
        for role in (5, 15):
            assert admin.call("patch", f"members/{_member(omar).id}/", {"role": role}).status_code == 200
        assert _member(omar).money_access == "none"

    def test_it_is_gone_when_someone_leaves(self, admin, budget, web, person):
        omar, mia = person(money="all", projects=[web]), person(money="own", projects=[web])
        assert admin.call("delete", f"members/{_member(omar).id}/").status_code == 204
        assert omar.call("get", "budgets/").status_code == 403
        assert mia.call("post", "members/leave/").status_code == 204
        assert {_member(who).money_access for who in (omar, mia)} == {"none"}
