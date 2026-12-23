# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Making a retainer, changing its terms, and everything that's refused."""

import pytest

from plane.bgtasks.budget_task import run_retainers
from plane.db.models import Budget, BudgetPeriod, ClientCompany, Service
from plane.tests.contract.app.budget.conftest import HOUR, Person
from plane.tests.factories import UserFactory, WorkspaceFactory, WorkspaceMemberFactory
from plane.utils.modules import turn_on

pytestmark = [pytest.mark.contract, pytest.mark.django_db]

DESIGN = {"name": "Design", "quantity": "40", "price": "100"}
HOSTING = {"name": "Hosting", "billing": "fixed", "price": "200"}


def _url(budget, *path):
    return "/".join(["budgets", budget["id"], *path, ""])


def _change(person, budget, line=0, **fields):
    line = budget["lines"][line]
    return person.call("patch", _url(budget, "lines", line["id"]), {"version": line["version"], **fields})


def _month(person, budget, first_day):
    period = BudgetPeriod.objects.get(budget_id=budget["id"], starts_on=first_day)
    return person.budget(budget, period.id)


@pytest.fixture
def june(clock):
    clock("2026-06-10")


@pytest.fixture
def plan(admin, web, bakery, june):
    return admin.make_retainer(project_id=str(web.id))


class TestMakingOne:
    def test_a_working_retainer_from_two_numbers(self, admin, web, bakery, june):
        plan = admin.make_retainer([{"name": "Design", "quantity": "30"}], project_id=str(web.id))
        assert (plan["kind"], plan["every"], plan["weeks"], plan["pace_minutes"]) == ("retainer", "month", [], None)
        period = plan["period"]
        assert (str(period["starts_on"]), str(period["ends_on"])) == ("2026-06-01", "2026-06-30")
        assert (period["state"], period["is_current"], period["previous_id"], period["next_id"]) == (
            *("open", True),
            *(None, None),
        )
        assert (period["own_minutes"], period["fee"], period["extra"]) == (1800, "2700.00", "0.00")
        # The hours and amounts of part one are those of this month
        assert (plan["planned_minutes"], plan["left_minutes"], plan["total"]) == (1800, 1800, "2700.00")
        assert (plan["used"], plan["earned"], plan["left"]) == ("900.00", "900.00", "1800.00")
        line = plan["lines"][0]
        assert (line["unused"], line["unused_lasts"], line["extra"], line["when_used_up"]) == (
            *("end", None),
            *("given_away", "tell"),
        )
        assert line["month"] == {
            **{"own_minutes": 1800, "rolled_minutes": 0, "extra_minutes": 0, "sources": [], "correction": None},
            **{"worked_out_minutes": 0, "fee": "2700.00", "extra": "0.00"},
        }
        assert line["upcoming"] is None
        assert plan["can_open_next"] is True
        assert [(str(row["starts_on"]), row["available_minutes"]) for row in plan["periods"]] == [("2026-06-01", 1800)]

    def test_a_one_off_budget_says_so(self, admin, web, bakery):
        budget = admin.make_budget([DESIGN], project_id=str(web.id))
        assert (budget["kind"], budget["every"], budget["period"], budget["periods"]) == ("one_off", "", None, [])
        assert budget["lines"][0]["when_used_up"] == "tell"
        assert "month" not in budget["lines"][0]

    def test_a_start_in_the_past_shows_this_month_and_the_last_twelve(self, admin, web, bakery, clock):
        clock("2026-07-14")
        plan = admin.make_retainer(project_id=str(web.id), starts_on="2025-01-01")
        assert str(plan["period"]["starts_on"]) == "2026-07-01"
        assert [str(row["starts_on"])[:7] for row in plan["periods"]] == [
            *(f"2025-{month:02}" for month in range(8, 13)),
            *(f"2026-{month:02}" for month in range(1, 8)),
        ]
        january = _month(admin, plan, "2025-01-01")
        assert (str(january["period"]["starts_on"]), january["period"]["is_current"]) == ("2025-01-01", False)
        assert [str(row["starts_on"]) for row in january["periods"]] == ["2025-01-01"]
        assert (january["used"], january["left"]) == ("4000.00", "0.00")

    def test_one_that_starts_later_or_has_no_first_day(self, admin, web, bakery, june):
        later = admin.make_retainer(project_id=str(web.id), starts_on="2026-08-01")
        nobody_knows = admin.make_retainer(project_id=str(web.id), starts_on=None)
        for plan in (later, nobody_knows):
            assert (plan["period"], plan["periods"], plan["total"], plan["left_minutes"]) == (None, [], None, None)
            line = plan["lines"][0]
            assert (line["month"], line["quantity"], line["price"]) == (None, "40.00", "100.00")
            assert (line["planned_minutes"], line["used"]) == (None, "0.00")
        assert (later["can_open_next"], nobody_knows["can_open_next"]) == (True, False)
        opened = admin.ok("post", _url(later, "periods"))
        assert (str(opened["period"]["starts_on"]), opened["period"]["is_current"]) == ("2026-08-01", False)

    def test_the_offer_from_monthly_hours(self, admin, web, bakery, person, june):
        ClientCompany.objects.update(monthly_hours=30)
        offer = {"project_id": str(web.id), "from_monthly_hours": True}
        mia = person(money="own", projects=[web])
        data = {"name": "Care plan", "kind": "retainer", "starts_on": "2026-06-01", **offer}
        assert mia.call("post", "budgets/", data).status_code == 403
        assert admin.call("post", "budgets/", {**data, "ends_on": "2026-05-02"}).status_code == 400
        assert ClientCompany.objects.get().monthly_hours == 30
        admin.make_budget([DESIGN], **offer)
        assert ClientCompany.objects.get().monthly_hours is None

    def test_someone_who_does_not_work_for_a_client_cannot_empty_their_hours(self, admin, web, bakery, person, june):
        other = ClientCompany.objects.create(workspace=bakery.workspace, name="Books", monthly_hours=20)
        admin.make_retainer(project_id=str(web.id), from_monthly_hours=True)
        other.refresh_from_db()
        assert other.monthly_hours == 20


class TestTheFirstMonth:
    PATH = "budgets/first-month/?every=month&starts_on=2026-06-15&quantity=40&unit=hour&price=100&currency=USD"

    def test_both_amounts(self, admin, ws):
        answer = admin.ok("get", self.PATH)
        assert {**answer, "starts_on": str(answer["starts_on"]), "ends_on": str(answer["ends_on"])} == {
            **{"starts_on": "2026-06-15", "ends_on": "2026-06-30", "is_partial": True, "days": 16, "of_days": 30},
            "full": {"quantity": "40.00", "amount": "4000.00"},
            "by_day": {"quantity": "21.33", "amount": "2133.00"},
        }
        whole = admin.ok("get", self.PATH.replace("06-15", "06-01"))
        assert (whole["is_partial"], whole["by_day"]["quantity"]) == (False, "40.00")
        # A fee is one piece, and only the amount is rounded
        fee = self.PATH.replace("unit=hour", "unit=piece").replace("quantity=40", "quantity=1")
        assert admin.ok("get", fee)["by_day"] == {"quantity": "1.00", "amount": "53.33"}
        fee = "budgets/first-month/?every=year&starts_on=2026-12-31&quantity=1&unit=piece&price=50000&currency=USD"
        assert admin.ok("get", fee)["by_day"]["amount"] == "136.99"
        yen = admin.ok("get", self.PATH.replace("USD", "JPY").replace("price=100", "price=10000"))
        assert yen["full"]["amount"] == "400000"
        assert admin.call("get", "budgets/first-month/?every=day").status_code == 400

    def test_only_with_money(self, person, ws):
        assert person().call("get", self.PATH).status_code == 403
        assert person(money="own").call("get", self.PATH).status_code == 200

    def test_the_first_month_by_the_day(self, admin, web, bakery, clock):
        clock("2026-06-20")
        lines = [DESIGN, HOSTING]
        plan = admin.make_retainer(lines, project_id=str(web.id), starts_on="2026-06-15", is_first_by_day=True)
        assert [line["month"]["fee"] for line in plan["lines"]] == ["2133.00", "106.67"]
        assert plan["lines"][1]["quantity"] == "1.00"
        assert plan["lines"][0]["upcoming"]["quantity"] == "40.00"
        in_full = admin.ok("patch", _url(plan), {"is_first_by_day": False})
        assert [line["month"]["fee"] for line in in_full["lines"]] == ["4000.00", "200.00"]

    def test_a_fee_of_two_days(self, admin, web, bakery, clock):
        clock("2026-07-31")
        line = {**HOSTING, "price": "10000"}
        plan = admin.make_retainer([line], project_id=str(web.id), starts_on="2026-07-30", is_first_by_day=True)
        month = plan["lines"][0]["month"]
        assert (month["fee"], plan["earned"], plan["lines"][0]["quantity"]) == ("645.16", "645.16", "1.00")
        # New terms for this month are by the day too
        answer = _change(admin, plan, price="20000", applies_from="current", is_confirmed=True)
        assert answer.data["lines"][0]["month"]["fee"] == "1290.32"
        clock("2026-08-01")
        run_retainers()
        assert admin.budget(plan)["total"] == "20000.00"


class TestChangingTheTerms:
    def test_from_next_month_when_it_was_opened_early(self, admin, plan):
        plan = admin.ok("post", _url(plan, "periods"))
        answer = _change(admin, plan, quantity="50")
        assert answer.status_code == 200, answer.data
        line = answer.data["lines"][0]
        assert (line["quantity"], line["planned_minutes"]) == ("40.00", 40 * HOUR)
        assert {**line["upcoming"], "starts_on": str(line["upcoming"]["starts_on"])} == {
            **{"starts_on": "2026-07-01", "quantity": "50.00", "price": "100.00", "discount": "0.00"},
            **{"unused": "end", "unused_lasts": None, "extra": "given_away"},
        }
        july = _month(admin, plan, "2026-07-01")
        assert (july["planned_minutes"], july["period"]["fee"]) == (50 * HOUR, "5000.00")

    def test_from_next_month_when_it_is_not_there_yet(self, admin, plan, clock):
        line = _change(admin, plan, quantity="50").data["lines"][0]
        assert (line["planned_minutes"], str(line["upcoming"]["starts_on"])) == (40 * HOUR, "2026-07-01")
        clock("2026-07-02")
        admin.ok("post", _url(plan, "periods"))
        july = _month(admin, plan, "2026-07-01")
        assert (july["planned_minutes"], july["lines"][0]["upcoming"]) == (50 * HOUR, None)

    def test_from_this_month_asks_first(self, admin, plan):
        plan = admin.ok("post", _url(plan, "periods"))
        answer = _change(admin, plan, quantity="50", applies_from="current")
        assert (answer.status_code, answer.data["code"]) == (409, "price_change")
        assert (answer.data["before"], answer.data["after"]) == ("4000.00", "5000.00")
        assert Service.objects.get().quantity == 40
        answer = _change(admin, plan, quantity="50", applies_from="current", is_confirmed=True)
        assert answer.data["period"]["fee"] == "5000.00"
        assert _month(admin, plan, "2026-07-01")["period"]["fee"] == "5000.00"

    def test_only_the_rules_of_this_month(self, admin, plan):
        answer = _change(admin, plan, unused="roll_over", applies_from="current")
        assert (answer.status_code, answer.data["lines"][0]["unused"]) == (200, "roll_over")

    def test_may_stays_as_it_was(self, admin, web, bakery, clock, item):
        clock("2026-05-10")
        plan = admin.make_retainer(project_id=str(web.id), starts_on="2026-05-01")
        admin.logged(item, minutes=50 * HOUR // 5, date="2026-05-08")
        clock("2026-06-10")
        admin.ok("post", _url(plan, "periods"))
        before = _month(admin, plan, "2026-05-01")
        terms = {"price": "120", "quantity": "60", "discount": "5", "unused": "roll_over", "extra": "billed"}
        plan = admin.budget(plan)
        assert _change(admin, plan, **terms, applies_from="current", is_confirmed=True).status_code == 200
        after = _month(admin, plan, "2026-05-01")
        for answer in (before, after):
            # What's drawn next to it is about other months
            answer["periods"] = answer["periods"][:1]
            answer["lines"][0].pop("version")
        assert before == after
        june = _month(admin, plan, "2026-06-01")
        assert june["period"]["fee"] == "6840.00"

    def test_a_new_name_never_touches_a_month(self, admin, plan, bakery):
        """The client's rate went up, and the months that are open keep theirs."""
        plan = admin.make_retainer([{"name": "Copy", "quantity": "10", "price": None}], client_id=str(bakery.id))
        plan = admin.ok("post", _url(plan, "periods"))
        bakery.hourly_rate = 95
        bakery.save()
        line = _change(admin, plan, name="Writing").data["lines"][0]
        assert (line["name"], line["price"], line["client_price"]) == ("Writing", "90.00", "95.00")
        assert str(line["upcoming"]["starts_on"]) == "2026-08-01"
        assert _month(admin, plan, "2026-07-01")["period"]["fee"] == "900.00"

    def test_two_people_at_the_same_moment(self, admin, plan):
        assert _change(admin, plan, quantity="50").status_code == 200
        answer = _change(admin, plan, quantity="60")
        assert (answer.status_code, answer.data["code"]) == (409, "changed")

    def test_a_new_line(self, admin, plan):
        plan = admin.ok("post", _url(plan, "periods"))
        later = admin.ok("post", _url(plan, "lines"), {"lines": [{**DESIGN, "name": "Later"}]})
        assert (later["total"], later["lines"][1]["month"]) == ("4000.00", None)
        assert str(later["lines"][1]["upcoming"]["starts_on"]) == "2026-07-01"
        now = admin.ok("post", _url(plan, "lines"), {"lines": [HOSTING], "applies_from": "current"})
        assert (now["total"], now["lines"][2]["month"]["fee"]) == ("4200.00", "200.00")
        assert _month(admin, plan, "2026-07-01")["total"] == "8200.00"

    def test_closing_a_line_stops_its_fee_after_this_month(self, admin, plan):
        plan = admin.ok("post", _url(plan, "periods"))
        closed = _change(admin, plan, is_closed=True).data
        assert (closed["lines"][0]["is_closed"], closed["lines"][0]["upcoming"], closed["total"]) == (
            *(True, None),
            "4000.00",
        )
        assert _month(admin, plan, "2026-07-01")["total"] is None
        opened = _change(admin, closed, is_closed=False).data
        assert opened["lines"][0]["is_closed"] is False
        assert _month(admin, plan, "2026-07-01")["total"] == "4000.00"

    def test_a_line_that_was_in_an_earlier_month_stays(self, admin, plan, clock):
        hosting = admin.ok("post", _url(plan, "lines"), {"lines": [HOSTING], "applies_from": "current"})["lines"][1]
        admin.ok("delete", _url(plan, "lines", hosting["id"]))
        clock("2026-07-02")
        admin.ok("post", _url(plan, "periods"))
        error, _ = admin.refused("delete", _url(plan, "lines", plan["lines"][0]["id"]))
        assert error == (
            "This line is part of earlier months. Close it instead: it takes no more time, "
            "and its fee stops after this month."
        )

    def test_how_a_line_bills_stays_once_a_month_is_over(self, admin, web, bakery, clock):
        """Those two aren't kept per month, so a change would rewrite every one of them."""
        clock("2026-05-10")
        lines = [DESIGN, HOSTING, {"name": "Calls", "quantity": "5", "price": "10"}]
        plan = admin.make_retainer(lines, project_id=str(web.id), starts_on="2026-05-01")
        assert _change(admin, plan, line=1, billing="cost", applies_from="current").status_code == 200
        plan = _change(admin, admin.budget(plan), line=1, billing="fixed", applies_from="current").data
        clock("2026-06-20")
        before = _month(admin, plan, "2026-05-01")
        error = "This line is part of earlier months. Close it, and add a new line instead."
        not_billed = {"billing": "not_billed", "unit": "hour"}
        for line, change in ((1, {"billing": "cost"}), (1, not_billed), (2, {"unit": "day"})):
            answer = _change(admin, plan, line=line, **change, applies_from="current", is_confirmed=True)
            assert (answer.status_code, answer.data.get("error")) == (400, error)
        assert _month(admin, plan, "2026-05-01") == before
        # Sending what it is already changes nothing
        assert _change(admin, plan, line=1, billing="fixed", unit="piece", name="Servers").status_code == 200

    def test_bringing_next_months_terms_forward(self, admin, plan):
        plan = _change(admin, plan, price="120", applies_from="next").data
        assert plan["lines"][0]["upcoming"]["price"] == "120.00"
        answer = _change(admin, plan, price="120", applies_from="current")
        assert (answer.status_code, answer.data["before"], answer.data["after"]) == (409, "4000.00", "4800.00")
        line = _change(admin, plan, price="120", applies_from="current", is_confirmed=True).data["lines"][0]
        assert (line["price"], line["month"]["fee"], line["upcoming"]) == ("120.00", "4800.00", None)

    def test_bringing_one_term_forward_leaves_the_others(self, admin, plan):
        plan = _change(admin, plan, price="120", quantity="50", unused="roll_over", applies_from="next").data
        line = _change(admin, plan, unused="roll_over", applies_from="current").data["lines"][0]
        assert (line["unused"], line["price"], line["quantity"]) == ("roll_over", "100.00", "40.00")
        assert (line["upcoming"]["price"], line["upcoming"]["quantity"]) == ("120.00", "50.00")

    def test_a_change_for_next_month_can_be_taken_back(self, admin, plan):
        plan = _change(admin, plan, price="120", applies_from="next").data
        line = _change(admin, plan, price="100", applies_from="next").data["lines"][0]
        assert (line["price"], line["upcoming"]) == ("100.00", None)

    def test_reopening_a_line_in_this_month_or_the_next(self, admin, plan, item, clock):
        plan = _change(admin, plan, is_closed=True).data
        clock("2026-08-10")
        plan = admin.budget(admin.ok("post", _url(plan, "periods")))
        later = _change(admin, plan, is_closed=False).data
        assert (later["lines"][0]["month"], str(later["lines"][0]["upcoming"]["starts_on"])) == (None, "2026-09-01")
        plan = _change(admin, later, is_closed=True).data
        now = _change(admin, plan, is_closed=False, applies_from="current", is_confirmed=True).data
        assert (now["lines"][0]["month"]["fee"], now["total"]) == ("4000.00", "4000.00")
        assert admin.log(item, date="2026-08-10", service_id=plan["lines"][0]["id"]).status_code == 201


class TestPauseStopAndOpenEarly:
    def test_three_months_ahead(self, admin, plan):
        for _ in range(3):
            plan = admin.ok("post", _url(plan, "periods"))
        assert plan["can_open_next"] is False
        assert [str(row["starts_on"])[5:7] for row in plan["periods"]] == ["06", "07", "08", "09"]
        assert admin.refused("post", _url(plan, "periods"))[0] == "You can open three months ahead."

    def test_a_pause_and_resuming(self, admin, plan, clock):
        plan = admin.ok("patch", _url(plan), {"paused_from": "2026-07-01", "paused_until": "2026-08-31"})
        assert (str(plan["paused_from"]), str(plan["paused_until"])) == ("2026-07-01", "2026-08-31")
        # The next one is after the pause
        plan = admin.ok("post", _url(plan, "periods"))
        assert [str(row["starts_on"])[5:7] for row in plan["periods"]] == ["06", "09"]
        clock("2026-08-10")
        plan = admin.ok("patch", _url(plan), {"paused_until": "2026-07-31"})
        assert (str(plan["period"]["starts_on"]), plan["period"]["is_current"]) == ("2026-08-01", True)

    def test_a_pause_without_an_end(self, admin, plan):
        plan = admin.ok("patch", _url(plan), {"paused_from": "2026-07-01"})
        assert plan["can_open_next"] is False
        error, _ = admin.refused("post", _url(plan, "periods"))
        assert error == "This retainer is paused. Resume it first, and the next month opens."
        plan = admin.ok("patch", _url(plan), {"paused_from": None})
        assert (plan["paused_from"], plan["paused_until"], plan["can_open_next"]) == (None, None, True)

    def test_stopping(self, admin, plan):
        plan = admin.ok("post", _url(plan, "periods"))
        plan = admin.ok("patch", _url(plan), {"ends_on": "2026-06-30"})
        assert (plan["period"]["next_id"], plan["can_open_next"]) == (None, False)
        assert admin.refused("post", _url(plan, "periods"))[0] == "This retainer stops after June."

    def test_finishing_and_reopening(self, admin, plan, clock):
        admin.ok("post", _url(plan, "periods"))
        finished = admin.ok("patch", _url(plan), {"state": "finished"})
        assert (finished["period"]["next_id"], finished["earned"]) == (None, "4000.00")
        clock("2026-08-10")
        opened = admin.ok("patch", _url(plan), {"state": "active"})
        # Nothing ran in July, so nobody owes a fee for it
        assert [str(row["starts_on"])[5:7] for row in opened["periods"]] == ["06", "08"]

    def test_what_the_client_sees_can_change_on_a_finished_budget(self, admin, plan):
        admin.ok("patch", _url(plan), {"state": "finished"})
        fields = {"client_sees": "hours", "client_sees_names": True, "client_sees_notes": True}
        seen = admin.ok("patch", _url(plan), fields)
        assert {name: seen[name] for name in fields} == fields
        assert "finished" in admin.refused("patch", _url(plan), {"warn_first": 50})[0]


class TestSettings:
    def test_who_can_edit_reads_them(self, admin, plan, web, person):
        fields = {
            **{"closes_after_days": 5, "warn_first": 60, "warn_second": 90, "client_sees": "money"},
            **{"client_sees_names": False, "client_sees_notes": True, "tells_client": True},
        }
        changed = admin.ok("patch", _url(plan), fields)
        assert {name: changed[name] for name in fields} == fields
        omar = person(projects=[web]).budget(plan)
        assert not set(fields) & set(omar)

    def test_switching_notes_on_again_starts_from_now(self, admin, plan, clock):
        admin.ok("patch", _url(plan), {"client_sees_notes": True})
        first = Budget.objects.get().notes_shared_since
        clock("2026-06-11")
        admin.ok("patch", _url(plan), {"client_sees_notes": True})
        assert Budget.objects.get().notes_shared_since == first
        admin.ok("patch", _url(plan), {"client_sees_notes": False})
        assert Budget.objects.get().notes_shared_since is None


class TestRefusals:
    @pytest.mark.parametrize(
        ("data", "error", "field"),
        [
            (
                {"lines": [{"name": "Design", "price": "100"}]},
                "Say how many hours a month this is.",
                "quantity",
            ),
            (
                {"lines": [{"name": "Design", "price": "100"}], "every": "week", "starts_on": "2026-06-01"},
                "Say how many hours a week this is.",
                "quantity",
            ),
            (
                {"ends_on": "2026-07-10"},
                "A retainer stops at the end of a month. Pick June 30 or July 31.",
                "ends_on",
            ),
            ({"ends_on": "2026-06-10"}, "A retainer stops at the end of a month. Pick June 30.", "ends_on"),
            ({"starts_on": "2023-06-09"}, "Pick a first day within the last three years.", "starts_on"),
            (
                {"lines": [{**DESIGN, "unused": "roll_over_for"}]},
                "Say how many months unused hours last: 1, 2 or 3.",
                "unused_lasts",
            ),
            ({"warn_first": 90, "warn_second": 90}, "Pick a second percentage above the first.", "warn_second"),
            (
                {"kind": "one_off", "paused_from": "2026-07-01"},
                "Only a retainer has months. Leave this out for a one-off budget.",
                "paused_from",
            ),
        ],
    )
    def test_when_making_one(self, admin, web, bakery, june, data, error, field):
        fields = {"name": "Care plan", "kind": "retainer", "starts_on": "2026-06-01", "project_id": str(web.id)}
        assert admin.refused("post", "budgets/", {**fields, **data}) == (error, field)
        assert not Budget.objects.exists()

    @pytest.mark.parametrize(
        ("data", "error", "field"),
        [
            ({"kind": "one_off"}, "A budget stays what it was made as. Make a new one instead.", "kind"),
            ({"every": "week"}, "A budget stays what it was made as. Make a new one instead.", "every"),
            (
                {"paused_from": "2026-07-10"},
                "A pause starts on the first day of a month. Pick July 1 or August 1.",
                "paused_from",
            ),
            (
                {"paused_from": "2026-07-01", "paused_until": "2026-08-10"},
                "A pause ends on the last day of a month. Pick July 31 or August 31.",
                "paused_until",
            ),
            ({"paused_until": "2026-08-31"}, "Say when the pause starts.", "paused_from"),
            (
                {"paused_from": "2026-06-01"},
                "June has 5h on it. Move that time first, or pick a later month.",
                "paused_from",
            ),
            ({"ends_on": "2026-05-31"}, "The last day is before the first one.", "ends_on"),
            (
                {"starts_on": "2026-05-01"},
                "This retainer has already started, so its first day stays as it is.",
                "starts_on",
            ),
        ],
    )
    def test_when_changing_one(self, admin, plan, item, data, error, field):
        admin.logged(item, minutes=5 * HOUR, date="2026-06-05")
        assert admin.refused("patch", _url(plan), data) == (error, field)

    def test_stopping_over_a_month_with_time(self, admin, web, bakery, item, clock):
        clock("2026-07-10")
        plan = admin.make_retainer(project_id=str(web.id))
        admin.logged(item, minutes=5 * HOUR, date="2026-07-05")
        error = "July has 5h on it. Move that time first, or pick a later month."
        assert admin.refused("patch", _url(plan), {"ends_on": "2026-06-30"}) == (error, "ends_on")
        admin.ok("patch", _url(plan), {"ends_on": "2026-07-31"})

    def test_a_line_with_time_keeps_how_it_bills(self, admin, plan, item):
        admin.logged(item, date="2026-06-05")
        error = "This line has time on it. Close it, and add a new line instead."
        for change in ({"billing": "not_billed"}, {"unit": "day"}):
            answer = _change(admin, plan, **change)
            assert (answer.status_code, answer.data["error"]) == (400, error)
        assert _change(admin, plan, billing="hours", unit="hour", quantity="45").status_code == 200

    def test_a_line_needs_its_hours(self, admin, plan):
        answer = _change(admin, plan, quantity=None)
        assert (answer.status_code, answer.data["field"]) == (400, "quantity")

    def test_a_ceiling_is_for_one_off_budgets(self, admin, plan):
        assert _change(admin, plan, has_ceiling=True).data["lines"][0]["has_ceiling"] is False


class TestWhoCanDoWhat:
    @pytest.fixture
    def elsewhere(self, june):
        """The same person runs another workspace, with a retainer of its own."""
        owner = UserFactory(first_name="Eve")
        other = WorkspaceFactory(name="Southside", slug="southside", owner=owner)
        WorkspaceMemberFactory(workspace=other, member=owner, role=20)
        turn_on(other, "budgets")
        client = ClientCompany.objects.create(workspace=other, name="Cafe")
        eve = Person(owner, base="/api/workspaces/southside")
        return eve, eve.make_retainer(client_id=str(client.id))

    def test_another_workspace_or_budget(self, admin, plan, bakery, elsewhere):
        eve, theirs = elsewhere
        mine = admin.make_retainer(client_id=str(bakery.id))
        for other in (theirs, mine):
            period, line = other["period"]["id"], other["lines"][0]["id"]
            for page in ("", "time/", "unplaced/"):
                assert admin.call("get", f"{_url(plan)}{page}?period={period}").status_code == 404, page
            own_period, own_line = plan["period"]["id"], plan["lines"][0]["id"]
            for ids in ((period, own_line), (own_period, line), (period, line)):
                path = _url(plan, "periods", ids[0], "lines", ids[1], "correction")
                for method, data in (("put", {"minutes": 60, "note": "x"}), ("delete", None)):
                    assert admin.call(method, path, data).status_code == 404
        for method, path in (("get", ""), ("post", "periods/"), ("patch", "")):
            assert admin.call(method, f"{_url(theirs)}{path}", {}).status_code == 404
        assert BudgetPeriod.objects.filter(budget_id=theirs["id"]).count() == 1

    def test_an_owner_changes_their_own(self, admin, plan, web, person):
        mia = person(money="own", projects=[web])
        for method, path, data in (
            ("post", "periods/", None),
            ("patch", "", {"paused_from": "2026-07-01"}),
            ("patch", "", {"client_sees": "money"}),
        ):
            assert mia.call(method, f"{_url(plan)}{path}", data).status_code == 403
        mine = mia.make_retainer(project_id=str(web.id))
        assert mine["period"]["fee"] == "4000.00"
        assert mia.ok("post", _url(mine, "periods"))["period"]["next_id"]
        assert mia.ok("patch", _url(mine), {"client_sees": "hours", "warn_first": 70})["warn_first"] == 70

    def test_months_in_hours_for_someone_without_money(self, plan, web, person):
        seen = person(projects=[web]).budget(plan)
        assert (seen["period"]["own_minutes"], seen["lines"][0]["month"]["own_minutes"]) == (2400, 2400)
        assert not {"fee", "extra"} & (set(seen["period"]) | set(seen["lines"][0]["month"]))

    def test_a_guest(self, plan, web, person):
        guest = person(projects=[web], role=5)
        for method, path in (("get", ""), ("post", "periods/"), ("get", "time/")):
            assert guest.call(method, f"{_url(plan)}{path}").status_code == 403


def test_ten_retainers_take_as_many_queries_as_one(admin, web, bakery, june, django_assert_max_num_queries):
    from django.db import connection
    from django.test.utils import CaptureQueriesContext

    def count(path):
        with CaptureQueriesContext(connection) as queries:
            admin.ok("get", path)
        return len(queries)

    paths = ("budgets/", f"projects/{web.id}/overview/")
    admin.make_retainer(project_id=str(web.id))
    few = [count(path) for path in paths]
    for _ in range(4):
        admin.make_retainer([DESIGN, HOSTING], project_id=str(web.id))
    assert [count(path) for path in paths] == few
