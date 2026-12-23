# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""What an hour of each person costs: who may see and set it, and what their time comes to."""

from datetime import date
from decimal import Decimal

import pytest

from plane.db.models import CostSettings, PersonCost, ProjectMember, TimeEntry, WorkspaceMember
from plane.tests.contract.app.budget.conftest import HOUR, Person
from plane.tests.factories import UserFactory, WorkspaceFactory, WorkspaceMemberFactory
from plane.utils.modules import turn_off, turn_on
from plane.utils.person_costs import cost_rows, entry_costs, people_cost
from plane.utils.record_types import event_record_types

pytestmark = [pytest.mark.contract, pytest.mark.django_db]

URL = "person-costs/"


def _set(admin, person, amount="45.00", starts_on=None):
    return admin.ok("post", URL, {"user_id": str(person.user.id), "amount": amount, "starts_on": starts_on})


def _person(answer, person):
    return next(row for row in answer["people"] if row["user_id"] == str(person.user.id))


@pytest.fixture
def marco(person, web):
    return person(projects=[web], name="Marco")


@pytest.fixture
def budget(admin, web, bakery):
    return admin.make_budget([{"name": "Design", "quantity": "40", "price": "100"}], project_id=str(web.id))


def _cost(budget):
    return people_cost(cost_rows([line["id"] for line in budget["lines"]]))


class TestWhatTimeCosts:
    def test_worked_hours_and_never_the_billed_ones(self, admin, budget, item, marco):
        _set(admin, marco)
        marco.logged(item, minutes=60)
        TimeEntry.objects.update(billable_minutes=30)
        assert _cost(budget).amounts == {"USD": Decimal("45.00")}

    def test_a_raise_keeps_earlier_work(self, admin, budget, item, marco):
        _set(admin, marco)
        _set(admin, marco, "50.00", "2026-07-01")
        for day in ("2026-06-30", "2026-07-01"):
            marco.logged(item, minutes=10 * HOUR, date=day)
        assert _cost(budget).amounts == {"USD": Decimal("950.00")}

    def test_the_first_cost_counts_for_earlier_work(self, admin, budget, item, marco):
        marco.logged(item, date="2024-12-10")
        assert _cost(budget).people_without == {marco.user.id: 60}
        _set(admin, marco)
        assert (_cost(budget).amounts, _cost(budget).people_without) == ({"USD": Decimal(45)}, {})

    def test_time_of_another_workspace_has_its_own_cost(self, admin, budget, item, marco):
        other = WorkspaceFactory()
        PersonCost.objects.create(workspace=other, person=marco.user, amount=99, currency="USD")
        marco.logged(item)
        assert _cost(budget).amounts == {}

    def test_one_query_however_many_lines(self, admin, budget, item, marco, django_assert_num_queries):
        _set(admin, marco)
        marco.logged(item)
        with django_assert_num_queries(1):
            _cost(budget)


class TestEachEntry:
    def test_any_part_adds_up_to_the_page(self, admin, budget, item, marco):
        _set(admin, marco, "50.00")
        ids = [marco.logged(item, minutes=20)["id"] for _ in range(3)]
        assert _cost(budget).amounts == {"USD": 50}
        costs = entry_costs(TimeEntry.objects.filter(id__in=ids[:2]))
        assert [
            str(costs[entry.id][1]) for entry in TimeEntry.objects.filter(id__in=ids[:2]).order_by("created_at")
        ] == [
            "16.66",
            "16.67",
        ]
        assert [cost for _, cost in entry_costs(TimeEntry.objects.filter(id=ids[2])).values()] == [Decimal("16.67")]

    def test_nothing_for_who_has_no_cost(self, admin, budget, item, marco):
        marco.logged(item)
        assert entry_costs(TimeEntry.objects.all()) == {}

    def test_a_retainer_adds_up_per_month(self, admin, web, item, marco, clock):
        clock("2026-07-20")
        plan = admin.make_retainer(project_id=str(web.id))
        _set(admin, marco, "50.00")
        for day in ("2026-06-10", "2026-06-11", "2026-07-10"):
            marco.logged(item, minutes=20, date=day)
        costs = entry_costs(TimeEntry.objects.all())
        by_day = {entry.date: costs[entry.id][1] for entry in TimeEntry.objects.all()}
        assert by_day[date(2026, 6, 10)] + by_day[date(2026, 6, 11)] == Decimal("33.33")
        assert by_day[date(2026, 7, 10)] == Decimal("16.67")
        rows = cost_rows([plan["lines"][0]["id"]])
        assert people_cost(rows, date(2026, 6, 1), date(2026, 6, 30)).amounts == {"USD": Decimal("33.33")}

    def test_time_on_no_line_adds_up_per_person_and_month(self, admin, item, marco):
        _set(admin, marco, "50.00")
        for day in ("2026-11-30", "2026-12-01", "2026-12-02", "2026-12-03"):
            marco.logged(item, minutes=20, date=day)
        costs = entry_costs(TimeEntry.objects.filter(date="2026-12-01"))
        assert [str(cost) for _, cost in costs.values()] == ["16.66"]
        assert sum(cost for _, cost in entry_costs(TimeEntry.objects.all()).values()) == Decimal("66.67")


class TestWhoOpensIt:
    def test_only_everything(self, admin, person, web):
        for money in ("none", "own"):
            someone = person(money=money, projects=[web])
            for method, path in (("get", URL), ("post", URL), ("patch", f"{URL}settings/")):
                answer = someone.call(method, path, {"people_see_own": True})
                assert answer.status_code == 403, (money, method, path)
            assert "error" in someone.call("get", URL).data
        assert person(role=5).call("get", URL).status_code == 403
        assert person(money="all").ok("get", URL)["can_edit"] is True
        assert admin.ok("get", URL)["can_change_settings"] is True

    def test_the_answer(self, admin, marco):
        _set(admin, marco)
        _set(admin, marco, "50", "2026-07-01")
        _set(admin, marco, "60", "2027-01-01")
        answer = admin.ok("get", URL)
        assert (answer["people_see_own"], answer["currency"]) == (False, "USD")
        row = _person(answer, marco)
        assert (row["name"], row["has_left"], row["weekly_hours"]) == ("Marco Diaz", False, 40)
        assert row["current"] == {"amount": "50.00", "currency": "USD"}
        assert [(cost["amount"], cost["starts_on"]) for cost in row["costs"]] == [
            ("60.00", date(2027, 1, 1)),
            ("50.00", date(2026, 7, 1)),
            ("45.00", None),
        ]

    def test_their_own_after_an_admin_allows_it(self, admin, person, marco):
        noor = person(name="Noor")
        _set(admin, marco)
        _set(admin, noor, "71.23")
        assert marco.call("get", URL).status_code == 403
        admin.ok("patch", f"{URL}settings/", {"people_see_own": True})
        response = marco.call("get", URL)
        assert (response.data["can_edit"], response.data["can_change_settings"]) == (False, False)
        assert "people_see_own" not in response.data
        assert [row["user_id"] for row in response.data["people"]] == [str(marco.user.id)]
        assert response.data["people"][0]["current"]["amount"] == "45.00"
        text = response.content.decode()
        assert str(noor.user.id) not in text and "71.23" not in text
        # Reading isn't changing
        cost = PersonCost.objects.get(person=marco.user)
        assert marco.call("post", URL, {"user_id": str(marco.user.id), "amount": "1"}).status_code == 403
        assert marco.call("patch", f"{URL}{cost.id}/", {"amount": "1"}).status_code == 403
        assert marco.call("delete", f"{URL}{cost.id}/").status_code == 403
        assert person(role=5).call("get", URL).status_code == 403

    def test_a_member_with_everything_cannot_change_the_switch(self, admin, person):
        lena = person(money="all")
        assert lena.ok("get", URL)["can_change_settings"] is False
        assert lena.call("patch", f"{URL}settings/", {"people_see_own": True}).status_code == 403
        assert not CostSettings.objects.exists()

    def test_with_budgets_off(self, ws, admin):
        turn_off(ws, "budgets")
        assert admin.call("get", URL).status_code == 404


class TestSettingIt:
    def test_change_and_delete(self, admin, marco):
        _set(admin, marco)
        cost = PersonCost.objects.get()
        admin.ok("patch", f"{URL}{cost.id}/", {"amount": "47.5"})
        assert _person(admin.ok("get", URL), marco)["current"]["amount"] == "47.50"
        admin.ok("delete", f"{URL}{cost.id}/")
        assert _person(admin.ok("get", URL), marco) | {"costs": [], "current": None} == _person(
            admin.ok("get", URL), marco
        )

    def test_the_same_day_twice(self, admin, marco):
        _set(admin, marco)
        text = "There's already a cost from that day. Change that one instead."
        data = {"user_id": str(marco.user.id), "amount": "50"}
        assert admin.refused("post", URL, data) == (text, "starts_on")
        _set(admin, marco, "50", "2026-07-01")
        first, second = PersonCost.objects.order_by("amount")
        assert admin.refused("patch", f"{URL}{first.id}/", {"starts_on": "2026-07-01"}) == (text, "starts_on")
        admin.ok("patch", f"{URL}{second.id}/", {"starts_on": "2026-07-01", "amount": "51"})

    @pytest.mark.parametrize("amount", ["-1", "x", None, "NaN", "1.234", "9999999999999"])
    def test_an_amount_that_is_none(self, admin, marco, amount):
        data = {"user_id": str(marco.user.id), "amount": amount}
        assert admin.refused("post", URL, data) == ("Type an amount of zero or more.", "amount")

    def test_cents_a_currency_does_not_have(self, ws, admin, marco):
        ws.currency = "JPY"
        ws.save()
        data = {"user_id": str(marco.user.id), "amount": "5000.50"}
        assert admin.refused("post", URL, data) == ("JPY has no cents. Use a whole number.", "amount")
        _set(admin, marco, "5000")
        assert _person(admin.ok("get", URL), marco)["current"] == {"amount": "5000", "currency": "JPY"}

    def test_it_keeps_the_currency_it_was_typed_in(self, ws, admin, marco):
        _set(admin, marco)
        ws.currency = "EUR"
        ws.save()
        cost = PersonCost.objects.get()
        admin.ok("patch", f"{URL}{cost.id}/", {"amount": "46"})
        assert _person(admin.ok("get", URL), marco)["current"] == {"amount": "46.00", "currency": "USD"}

    def test_someone_who_left_can_get_a_cost(self, admin, item, marco, person):
        gone = person(name="Nobody")
        marco.logged(item)
        for who in (marco, gone):
            WorkspaceMember.objects.filter(member=who.user).update(is_active=False)
            ProjectMember.objects.filter(member=who.user).update(is_active=False)
        answer = admin.ok("get", URL)
        assert _person(answer, marco)["has_left"] is True
        assert str(gone.user.id) not in [row["user_id"] for row in answer["people"]]
        _set(admin, marco)
        assert _person(admin.ok("get", URL), marco)["current"]["amount"] == "45.00"

    def test_a_person_and_a_cost_of_another_workspace(self, admin, marco, ws):
        other = WorkspaceFactory(name="Other", slug="other")
        turn_on(other, "budgets")
        stranger = UserFactory()
        WorkspaceMemberFactory(workspace=other, member=stranger, role=20)
        data = {"user_id": str(stranger.id), "amount": "1"}
        assert admin.refused("post", URL, data) == ("Pick someone from your team.", "user_id")
        theirs = PersonCost.objects.create(workspace=other, person=stranger, amount=45, currency="USD")
        assert admin.call("patch", f"{URL}{theirs.id}/", {"amount": "1"}).status_code == 404
        assert admin.call("delete", f"{URL}{theirs.id}/").status_code == 404
        assert str(stranger.id) not in str(admin.ok("get", URL))
        # Nor through the address of a workspace that isn't theirs
        assert Person(ws.owner, "/api/workspaces/other").call("get", URL).status_code == 403

    def test_a_guest_has_no_cost(self, admin, person):
        guest = person(role=5)
        data = {"user_id": str(guest.user.id), "amount": "1"}
        assert admin.refused("post", URL, data)[1] == "user_id"


class TestHistory:
    def test_only_for_everything(self, admin, person, marco):
        _set(admin, marco)
        cost = PersonCost.objects.get()
        admin.ok("patch", f"{URL}{cost.id}/", {"amount": "50"})
        path = f"activity/person_cost/{cost.id}/"
        rows = admin.ok("get", path)["results"]
        assert [(row["verb"], row["field"], row["old"], row["new"]) for row in rows if row["field"] == "amount"] == [
            ("updated", "amount", "45.00", "50.00"),
            ("created", "amount", None, "45.00"),
        ]
        for someone in (marco, person(money="own")):
            assert someone.call("get", path).status_code == 404

    def test_it_never_reaches_a_webhook(self):
        assert "person_cost" not in event_record_types()
