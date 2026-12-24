# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Finishing a budget: what has to be done first, what it does to the numbers, and who may."""

from datetime import date
from decimal import Decimal
from unittest.mock import patch

import pytest
from django.utils import timezone

from plane.bgtasks.budget_task import run_retainers
from plane.db.models import ApprovalSetting, Budget, Issue, TimeEntry, Timer
from plane.tests.contract.app.budget.conftest import HOUR, TODAY, Person
from plane.tests.northside import at_once
from plane.utils import registry
from plane.utils.budget import budget_sums, line_worths
from plane.utils.budget_periods import retainer_periods
from plane.utils.finishing import FinishCheck
from plane.utils.modules import turn_off

pytestmark = [pytest.mark.contract, pytest.mark.django_db]

FIXED = {"name": "Building", "billing": "fixed", "price": "6000", "planned_minutes": 60 * HOUR}
DESIGN = {"name": "Design", "quantity": "40", "price": "100"}


@pytest.fixture(autouse=True)
def today(clock):
    clock(f"{TODAY} 12:00:00")


@pytest.fixture
def building(admin, web, bakery):
    return admin.make_budget([FIXED], project_id=str(web.id))


@pytest.fixture
def timer(item):
    def start(someone, on=None):
        on = on or item
        fields = {"workspace": on.workspace, "project": on.project, "issue": on}
        return Timer.objects.create(user=someone.user, running_since=timezone.now(), **fields)

    return start


def _url(budget, *path):
    return "/".join(["budgets", budget["id"], *path, ""])


def _line(budget, index=0):
    return budget["lines"][index]["id"]


def _finish(someone, budget, **data):
    return someone.ok("post", _url(budget, "finish"), data)


def _at_finish(budget):
    row = Budget.objects.get(pk=budget["id"])
    return budget_sums([row], date.fromisoformat(TODAY))[row.id].earned_at_finish


class TestTheNumbers:
    def test_the_rest_of_a_fixed_price(self, admin, building, worked):
        entry = worked(_line(building), 30, admin)
        asked = admin.ok("get", _url(building, "finish"))
        assert (asked["on"].isoformat(), asked["can_finish"], asked["rest"]) == (TODAY, True, "3000.00")
        assert admin.budget(building)["earned"] == "3000.00"
        done = _finish(admin, building)
        assert (done["state"], done["earned"], _at_finish(building)) == ("finished", "6000.00", 3000)
        row = Budget.objects.get(pk=building["id"])
        sums = budget_sums([row], date.fromisoformat(TODAY))[row.id].lines[0]
        assert (sums.share_out([30 * HOUR]), sums.share_out([30 * HOUR], with_rest=False)) == ([6000], [3000])
        assert line_worths([entry.service_id], row.finished_on)[entry.id] == ("USD", 6000)

    def test_a_price_that_goes_by_the_day(self, admin, web, bakery):
        line = {"name": "Building", "billing": "fixed", "price": "6000"}
        dates = {"starts_on": "2026-12-01", "ends_on": "2026-12-31"}
        budget = admin.make_budget([line], project_id=str(web.id), **dates)
        assert _finish(admin, budget, on="2026-12-10")["earned"] == "6000.00"
        assert _at_finish(budget) == Decimal("4064.52")

    @pytest.mark.parametrize("stops", [True, False])
    def test_a_deposit(self, admin, building, worked, invoices, stops):
        worked(_line(building), 30, admin)
        invoices.line(_line(building), 3000)
        assert admin.ok("get", _url(building, "finish"))["total_without_more"] == "3000.00"
        done = _finish(admin, building, **({"nothing_more": True, "note": "They stopped"} if stops else {}))
        assert (done["earned"], done["total"]) == (("3000.00", "3000.00") if stops else ("6000.00", "6000.00"))
        assert _at_finish(building) == (0 if stops else 3000)
        assert done["left"] == ("0.00" if stops else "3000.00")

    def test_hours_that_were_never_invoiced(self, admin, web, bakery, worked, invoices):
        budget = admin.make_budget([DESIGN], project_id=str(web.id))
        worked(_line(budget), 10, admin)
        invoices.line(_line(budget), 800, minutes=8 * HOUR)
        done = _finish(admin, budget, nothing_more=True, note="Agreed on the phone")
        assert (done["earned"], done["used"], done["total"], _at_finish(budget)) == ("800.00", "800.00", "800.00", -200)

    def test_nothing_more_with_unbilled_time(self, admin, web, bakery, worked, invoices):
        budget = admin.make_budget([DESIGN], project_id=str(web.id))
        entry = worked(_line(budget), 1, admin, billable_minutes=0)
        invoices.line(_line(budget), 800, minutes=8 * HOUR)
        assert _finish(admin, budget, nothing_more=True, note="Deposit")["earned"] == "800.00"
        assert line_worths([entry.service_id], date.fromisoformat(TODAY))[entry.id] == ("USD", 0)

    def test_expenses_on_no_line(self, admin, building, spent, invoices):
        spent(building, 60, billed=70)
        invoices.expense(spent(building, 40, billed=50).id)
        done = _finish(admin, building, nothing_more=True, note="Small leftover")
        assert (done["earned"], done["off_lines"]) == ("50.00", {"used": "50.00"})
        assert _at_finish(building) == -70

    def test_reopening_brings_the_numbers_back(self, admin, building, worked, invoices):
        worked(_line(building), 30, admin)
        _finish(admin, building, nothing_more=True, note="They stopped")
        again = admin.ok("patch", _url(building), {"state": "active"})
        assert (again["earned"], again["total"]) == ("3000.00", "6000.00")
        row = Budget.objects.get(pk=building["id"])
        assert (row.finished_on, row.nothing_more_on, row.nothing_more_note) == (None, None, "")

    def test_the_clients_rate_is_kept(self, admin, web, bakery, worked):
        budgets = [admin.make_budget([{"name": "Design"}], project_id=str(web.id)) for _ in range(2)]
        _finish(admin, budgets[0])
        assert len(admin.ok("post", "budgets/finish/", {"ids": [budgets[1]["id"]]})["finished"]) == 1
        bakery.hourly_rate = 200
        bakery.save()
        assert [admin.budget(budget)["lines"][0]["price"] for budget in budgets] == ["90.00", "90.00"]

    def test_finished_before_this_version(self, admin, building, worked):
        worked(_line(building), 30, admin)
        Budget.objects.filter(pk=building["id"]).update(state="finished")
        assert (admin.budget(building)["earned"], _at_finish(building)) == ("6000.00", 0)


class TestRetainers:
    @pytest.fixture
    def care(self, admin, web, bakery, clock):
        clock("2026-07-10 12:00:00")
        return admin.make_retainer(project_id=str(web.id), starts_on="2026-07-01")

    def _months(self, budget):
        row = Budget.objects.get(pk=budget["id"])
        return retainer_periods([row], date(2026, 8, 5))[row.id]

    def test_a_month_that_was_opened_early(self, admin, item, care, clock):
        """Someone wrote down an hour in August, and took it off again."""
        clock("2026-07-31 12:00:00")
        entry = admin.logged(item, date="2026-08-01")
        admin.call("delete", f"time/entries/{entry['id']}/")
        clock("2026-07-10 12:00:00")
        assert len(self._months(care)) == 2
        assert admin.ok("get", _url(care, "finish"))["rest"] == "2709.68"
        _finish(admin, care, on="2026-07-10")
        [july] = self._months(care)
        assert (july.earned, july.earned_at_finish) == (4000, Decimal("2709.68"))

    def test_nothing_more_leaves_what_was_invoiced_of_each_month(self, admin, care, invoices, clock):
        clock("2026-08-05 12:00:00")
        run_retainers()
        invoices.line(_line(care), 4000, month=date(2026, 7, 1))
        invoices.line(_line(care), 1000, month=date(2026, 8, 1))
        assert admin.ok("get", _url(care, "finish"))["total_without_more"] == "5000.00"
        _finish(admin, care, nothing_more=True, note="They stopped")
        assert [month.earned for month in self._months(care)] == [4000, 1000]

    def test_reopening_owes_nothing_for_the_time_between(self, admin, care, clock):
        _finish(admin, care)
        clock("2026-09-15 12:00:00")
        admin.ok("patch", _url(care), {"state": "active"})
        assert [month.period.starts_on.month for month in self._months(care)] == [7, 9]


class TestWhatIsOpen:
    def test_a_running_timer(self, admin, person, web, building, item, timer):
        marco = person(projects=[web], name="Marco")
        started = timer(marco)
        answer = admin.call("post", _url(building, "finish"), {})
        assert (answer.status_code, answer.data["error"]) == (400, "One thing is still open. Close it first.")
        [row] = answer.data["open"]
        url = f"/northside/projects/{web.id}/issues/{item.id}"
        items = [{"label": f"Marco Diaz, WEB-{item.sequence_id} Homepage", "url": url}]
        assert row == {
            **{"key": "timers", "text_key": "budget_actions.open.timers", "blocks": True, "can_resolve": False},
            **{"count": 1, "amount": None, "url": url, "items": items},
        }
        asked = admin.ok("get", _url(building, "finish"))
        assert (asked["can_finish"], asked["open"]) == (False, [row])
        started.delete()
        _finish(admin, building)

    def test_what_someone_works_on_stays_in_its_project(self, person, make_project, make_client, make_item, timer):
        """Someone can look after a budget without being in the project."""
        shop = make_project("SHP")
        make_client("Shop", shop)
        ada = person(money="own", projects=[shop], name="Ada")
        budget = ada.make_budget([DESIGN], project_id=str(shop.id))
        marco = person(projects=[shop], name="Marco")
        timer(marco, on=make_item(shop))
        shop.project_projectmember.filter(member=ada.user).update(is_active=False)
        [row] = ada.ok("get", _url(budget, "finish"))["open"]
        assert row["items"] == [{"label": "Marco Diaz", "url": None}]

    def test_a_timer_on_another_budget(self, admin, person, make_project, make_client, make_item, building, timer):
        shop = make_project("SHP")
        make_client("Shop", shop)
        timer(person(projects=[shop]), on=make_item(shop))
        _finish(admin, building)

    def test_expenses_the_client_still_pays(self, admin, building, spent, invoices):
        spent(building, 10, billed=12)
        spent(building, 10)
        [row, _] = admin.ok("get", _url(building, "finish"))["open"]
        assert (row["key"], row["blocks"], row["count"], row["amount"]) == ("expenses", False, 1, "12.00")
        assert row["url"] == f"/northside/expenses/?budget={building['id']}&state=to_bill"
        _finish(admin, building)

    def test_money_that_isnt_invoiced(self, admin, building, spent, invoices):
        """All of a fixed price is earned once it's finished, so all of it can go on an invoice."""
        invoices.expense(spent(building, 10, billed=12).id)
        invoices.line(_line(building), 2000)
        [row] = admin.ok("get", _url(building, "finish"))["open"]
        assert row == {
            **{"key": "money", "text_key": "budget_actions.open.money", "blocks": False, "can_resolve": False},
            **{"count": 1, "amount": "4000.00", "url": f"/northside/budgets/{building['id']}/?tab=invoices"},
            "items": [],
        }
        invoices.line(_line(building), 4000)
        assert admin.ok("get", _url(building, "finish"))["open"] == []

    def test_time_that_waits_for_a_yes(self, admin, web, bakery, worked):
        budget = admin.make_budget([DESIGN], project_id=str(web.id))
        entries = [worked(_line(budget), 1, admin, date=f"2026-12-0{day}") for day in (1, 2)]
        ApprovalSetting.objects.create(workspace=web.workspace, kind="time", is_on=True)
        answer = admin.call("post", _url(budget, "finish"), {})
        [row] = answer.data["open"]
        assert (answer.status_code, row["key"], row["count"], row["blocks"]) == (400, "hours_to_approve", 2, True)
        assert row["url"] == f"/northside/budgets/{budget['id']}/?tab=time"
        TimeEntry.objects.filter(id__in=[entry.id for entry in entries]).update(approval="approved")
        _finish(admin, budget)

    def test_without_invoices_nobody_knows(self, admin, building, spent):
        spent(building, 10, billed=12)
        asked = admin.ok("get", _url(building, "finish"))
        assert (asked["open"], asked["can_stop_invoicing"]) == ([], False)

    def test_changing_the_state_asks_the_same(self, admin, building, timer):
        started = timer(admin)
        answer = admin.call("patch", _url(building), {"state": "finished"})
        assert (answer.status_code, answer.data["open"][0]["count"]) == (400, 1)
        assert Budget.objects.get().state == "active"
        started.delete()
        assert admin.ok("patch", _url(building), {"state": "finished", "note": "Done"})["note"] == "Done"


class Bookings(FinishCheck):
    """Something from another feature that finishing takes care of."""

    key = "bookings"
    taken_off = []

    def count(self, budget, on):
        return 2

    def resolve(self, budget, on, actor):
        self.taken_off.append((budget.name, on, actor.first_name))


class Hours(FinishCheck):
    key = "hours"
    blocks = True
    text_key = "time_approval.open.hours"

    def count(self, budget, on):
        return 12


class TestAChecksFromElsewhere:
    def _use(self, monkeypatch, name):
        monkeypatch.setattr(registry, "FINISH_CHECKS", [f"plane.tests.contract.app.budget.test_finish.{name}"])

    def test_one_that_blocks(self, admin, building, monkeypatch):
        self._use(monkeypatch, "Hours")
        answer = admin.call("post", _url(building, "finish"), {}).data
        assert answer["error"] == "12 things are still open. Close them first."
        assert answer["open"][0]["text_key"] == "time_approval.open.hours"

    def test_one_that_can_be_taken_care_of(self, admin, web, bakery, building, monkeypatch):
        self._use(monkeypatch, "Bookings")
        monkeypatch.setattr(Bookings, "taken_off", [])
        text = "Say what happens to the bookings after that day."
        assert admin.refused("post", _url(building, "finish"), {}) == (text, "remove_bookings")
        _finish(admin, building, remove_bookings=False)
        assert Bookings.taken_off == []
        admin.ok("patch", _url(building), {"state": "active"})
        _finish(admin, building, remove_bookings=True)
        assert Bookings.taken_off == [(building["name"], date.fromisoformat(TODAY), "Tess")]


class TestWhatItAsks:
    def test_the_day(self, admin, building, worked):
        worked(_line(building), 1, admin, date="2026-12-12")
        path = _url(building, "finish")
        assert admin.refused("post", path, {"on": "2026-12-16"}) == ("Pick today or an earlier day.", "on")
        text = "There's time or an expense on December 12. Pick that day or a later one."
        assert admin.refused("post", path, {"on": "2026-12-11"}) == (text, "on")
        _finish(admin, building, on="2026-12-12")
        assert Budget.objects.get().finished_on == date(2026, 12, 12)

    def test_the_day_of_an_expense_counts_too(self, admin, building, spent):
        spent(building, 10, date="2026-12-14")
        assert "December 14" in admin.refused("post", _url(building, "finish"), {"on": "2026-12-13"})[0]

    def test_time_of_tomorrow_doesnt_keep_it_open(self, admin, building, worked):
        """Someone in Sydney."""
        worked(_line(building), 1, admin, date="2026-12-16")
        _finish(admin, building)

    def test_nothing_more_needs_a_note_and_invoices(self, admin, building, ws, invoices):
        path = _url(building, "finish")
        note = ("Add a note, so people know why.", "note")
        assert admin.refused("post", path, {"nothing_more": True, "note": " "}) == note
        assert admin.ok("get", path)["can_stop_invoicing"] is True
        turn_off(ws, "billing")
        assert "total_without_more" not in admin.ok("get", path)
        assert admin.refused("post", path, {"nothing_more": True, "note": "Done"})[1] == "nothing_more"
        assert Budget.objects.get().state == "active"

    def test_twice(self, admin, building):
        _finish(admin, building)
        answer = admin.call("post", _url(building, "finish"), {})
        assert (answer.status_code, answer.data) == (409, {"error": "This budget is already finished."})
        assert admin.call("get", _url(building, "finish")).status_code == 409


class TestManyAtOnce:
    def test_the_others_go_through(self, admin, web, bakery, make_project, make_client, make_item, southside, timer):
        shop = make_project("SHP")
        make_client("Shop", shop)
        one, two = [admin.make_budget([DESIGN], name=name, project_id=str(web.id)) for name in ("One", "Two")]
        busy = admin.make_budget([DESIGN], name="Busy", project_id=str(shop.id))
        timer(admin, on=make_item(shop))
        ids = [one["id"], busy["id"], southside.plan["id"], two["id"]]
        answer = admin.ok("post", "budgets/finish/", {"ids": ids})
        assert answer["finished"] == [{"id": one["id"], "name": "One"}, {"id": two["id"], "name": "Two"}]
        assert answer["refused"] == [
            {"id": busy["id"], "name": "Busy", "reasons": [{"text_key": "budget_actions.open.timers", "count": 1}]},
            {"id": southside.plan["id"], "reasons": [{"text_key": "budget_actions.refused.gone"}]},
        ]
        assert Budget.objects.get(pk=southside.plan["id"]).state == "active"
        again = admin.ok("post", "budgets/finish/", {"ids": [one["id"]]})
        assert again["refused"][0]["reasons"] == [{"text_key": "budget_actions.refused.finished"}]

    def test_only_what_they_look_after(self, admin, person, web, building):
        omar = person(money="own", projects=[web])
        own = omar.make_budget([DESIGN], project_id=str(web.id))
        answer = omar.ok("post", "budgets/finish/", {"ids": [building["id"], own["id"]]})
        assert [row["id"] for row in answer["finished"]] == [own["id"]]
        assert answer["refused"][0]["reasons"] == [{"text_key": "budget_actions.refused.denied"}]

    @pytest.mark.parametrize("ids", [[], None, "x", ["x"], [str(date.today())] * 101])
    def test_nonsense(self, admin, ws, ids):
        assert admin.call("post", "budgets/finish/", {"ids": ids}).status_code == 400


class TestWhoMay:
    def test_each_role(self, admin, person, web, building, southside):
        path = _url(building, "finish")
        for someone, code in [
            (person(money="own", projects=[web]), 403),
            (person(projects=[web]), 403),
            (person(money="own"), 404),
            (person(role=5, projects=[web]), 403),
            (southside, 404),
        ]:
            assert someone.call("get", path).status_code == code
            assert someone.call("post", path, {}).status_code == code
        assert Budget.objects.get(pk=building["id"]).state == "active"
        owner = person(money="own", projects=[web])
        Budget.objects.filter(pk=building["id"]).update(owner=owner.user)
        _finish(owner, building)


class TestClosingAProject:
    def test_it_names_the_budgets_that_go_on(self, admin, web, building):
        done = admin.make_budget([DESIGN], project_id=str(web.id))
        _finish(admin, done)
        rows = admin.ok("get", f"projects/{web.id}/close/")["open"]
        row = next(row for row in rows if row["key"] == "open_budgets")
        assert (row["count"], row["url"]) == (1, f"/northside/budgets/{building['id']}/")
        assert row["text_key"] == "project_closing.open.open_budgets"
        admin.call("post", f"projects/{web.id}/close/", {})
        assert Budget.objects.get(pk=building["id"]).state == "active"

    @pytest.mark.parametrize("is_archived", [False, True])
    def test_a_project_with_a_finished_budget_stays(self, admin, web, building, is_archived):
        _finish(admin, building)
        if is_archived:
            type(web).objects.filter(pk=web.id).update(archived_at=timezone.now())
        answer = admin.call("delete", f"projects/{web.id}/")
        assert (answer.status_code, answer.data["blocked_by"]) == (400, ["budgets"])
        end = "It stays with your archived projects." if is_archived else "and it leaves your list."
        assert answer.data["error"].endswith(end)
        assert Budget.objects.filter(pk=building["id"]).exists()


class TestTheHistory:
    def test_the_note_is_about_money(self, admin, person, web, building, invoices):
        _finish(admin, building, nothing_more=True, note="CANARY")
        admin.ok("patch", _url(building), {"state": "active"})
        path = f"activity/budget/{building['id']}/"
        rows = admin.ok("get", path)["results"]
        assert [verb for verb in dict.fromkeys(row["verb"] for row in rows)] == ["reopened", "closed", "created"]
        assert "CANARY" in str(rows)
        assert "CANARY" not in str(person(projects=[web]).ok("get", path))

    def test_the_budget_says_when_and_why(self, admin, person, web, building, invoices):
        done = _finish(admin, building, on="2026-12-10", nothing_more=True, note="CANARY")
        assert (done["finished_on"], done["nothing_more_on"]) == (date(2026, 12, 10),) * 2
        assert done["nothing_more_note"] == "CANARY"
        seen = person(projects=[web]).budget(building)
        assert (seen["finished_on"], "CANARY" in str(seen)) == (date(2026, 12, 10), False)
        again = admin.ok("patch", _url(building), {"state": "active"})
        assert (again["finished_on"], again["nothing_more_on"], again["nothing_more_note"]) == (None, None, "")


@pytest.mark.django_db(transaction=True)
class TestAtTheSameMoment:
    def test_two_finish_it(self, admin, building):
        path = f"{admin.base}/{_url(building, 'finish')}"
        answers = at_once(*[lambda: Person(admin.user).post(path, {}, format="json") for _ in range(2)])
        assert sorted(answer.status_code for answer in answers) == [200, 409]

    def test_time_is_saved(self, admin, building, item):
        """It lands on the budget before it's finished, or on none."""
        time = f"{admin.base}/projects/{item.project_id}/issues/{item.id}/time/"
        saved, done = at_once(
            lambda: Person(admin.user).post(time, {"minutes": 60, "date": TODAY}, format="json"),
            lambda: Person(admin.user).post(f"{admin.base}/{_url(building, 'finish')}", {}, format="json"),
        )
        assert (saved.status_code, done.status_code) == (201, 200)
        used = TimeEntry.objects.get().service_id is not None
        # The numbers it was finished with, or an hour that was there in time
        assert done.data["worked_minutes"] == (HOUR if used else 0)

    def test_time_that_was_picked_before_it_was_finished(self, admin, building, item):
        """The line is read, someone finishes the budget, and then the time is saved."""
        from plane.app.views import time_tracking

        real = time_tracking.still_takes_time

        def finished_first(budget_id):
            Budget.objects.filter(pk=budget_id).update(state="finished")
            return real(budget_id)

        with patch.object(time_tracking, "still_takes_time", finished_first):
            assert admin.logged(item, date=TODAY)["service_id"] is None
            Budget.objects.update(state="active")
            text = "This line can't take this time. Pick another line, or save the time without one."
            answer = admin.log(item, date=TODAY, service_id=_line(building))
            assert (answer.status_code, answer.data["error"]) == (400, text)
            Budget.objects.update(state="active")
            entry = TimeEntry.objects.get()
            TimeEntry.objects.update(service=_line(building))
            for method, data in (("patch", {"minutes": 30}), ("delete", None)):
                answer = admin.call(method, f"time/entries/{entry.id}/", data)
                assert (answer.status_code, "is finished" in answer.data["error"]) == (400, True)
        assert TimeEntry.objects.get().minutes == HOUR


def test_the_project_of_a_budget_is_the_one_of_its_timers(admin, building, make_project, make_client, timer):
    """A work item of someone else's client in the same workspace says nothing about this budget."""
    shop = make_project("SHP")
    make_client("Shop", shop)
    issue = Issue.objects.create(name="Other", project=shop, workspace=shop.workspace)
    timer(admin, on=issue)
    assert admin.ok("get", _url(building, "finish"))["open"] == []
