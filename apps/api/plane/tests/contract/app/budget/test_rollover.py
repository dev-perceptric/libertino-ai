# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Which month time lands in, and the hours that are carried into the next one."""

import pytest

from plane.bgtasks.budget_task import run_retainers
from plane.db.models import BudgetPeriod, TimeEntry
from plane.tests.contract.app.budget.conftest import HOUR
from plane.utils.modules import turn_off

pytestmark = [pytest.mark.contract, pytest.mark.django_db]

DESIGN = {"name": "Design", "quantity": "40", "price": "100"}


def _url(budget, *path):
    return "/".join(["budgets", budget["id"], *path, ""])


def _month(person, budget, first_day):
    period = BudgetPeriod.objects.get(budget_id=budget["id"], starts_on=first_day)
    return person.budget(budget, period.id)


def _log_hours(person, item, hours, date, **fields):
    """In days of at most 24 hours. Answers the last entry."""
    entry = None
    while hours > 0:
        entry = person.logged(item, minutes=min(hours, 24) * HOUR, date=date, **fields)
        hours -= 24
    return entry


def _entry(entry):
    return TimeEntry.objects.get(pk=entry["id"])


@pytest.fixture
def april(clock):
    clock("2026-04-03")


class TestTheMonthTimeLandsIn:
    @pytest.fixture
    def plan(self, admin, web, bakery, clock):
        clock("2026-03-20")
        plan = admin.make_retainer(project_id=str(web.id), starts_on="2026-03-01")
        clock("2026-04-03")
        run_retainers()
        return plan

    def test_late_hours_land_in_march(self, admin, plan, item):
        entry = admin.logged(item, minutes=2 * HOUR, date="2026-03-31")
        assert entry["service_id"] == plan["lines"][0]["id"]
        march, april = _month(admin, plan, "2026-03-01"), admin.budget(plan)
        assert (march["used_minutes"], april["used_minutes"]) == (2 * HOUR, 0)
        assert str(april["period"]["starts_on"]) == "2026-04-01"
        ids = {row["period"]["id"]: row for row in (march, april)}
        assert [admin.ok("get", f"{_url(plan, 'time')}?period={period}")["total"] for period in ids] == [1, 0]
        assert admin.ok("get", _url(plan, "time"))["total"] == 1

    def test_a_closed_month(self, admin, plan, item, web, person, clock):
        omar = person(projects=[web])
        clock("2026-04-12")
        run_retainers()
        entry = omar.logged(item, date="2026-03-31")
        assert entry["service_id"] is None
        line_id = plan["lines"][0]["id"]
        answer = omar.call("patch", f"time/entries/{entry['id']}/", {"service_id": line_id})
        assert (answer.status_code, answer.data["field"]) == (400, "service_id")

        # Hours that wait for a closed month are only offered to someone who can place them
        assert admin.budget(plan)["unplaced_minutes"] == 60
        mia = person(money="all", projects=[web])
        assert mia.budget(plan)["unplaced_minutes"] == 0
        place = {"service_id": line_id, "entry_ids": [entry["id"]]}
        mia.ok("post", _url(plan, "unplaced"), place)
        assert _entry(entry).service_id is None
        admin.ok("post", _url(plan, "unplaced"), place)
        assert str(_entry(entry).service_id) == line_id

        for change in ({"minutes": 30}, {"date": "2026-04-02"}, {"service_id": None}):
            answer = omar.call("patch", f"time/entries/{entry['id']}/", change)
            assert (answer.status_code, answer.data["error"]) == (
                400,
                "March is closed, so its hours stay as they are. Ask an admin to change them.",
            )
        assert omar.call("delete", f"time/entries/{entry['id']}/").status_code == 400
        admin.ok("patch", f"time/entries/{entry['id']}/", {"minutes": 30})
        assert (_entry(entry).minutes, str(_entry(entry).service_id)) == (30, line_id)
        admin.ok("delete", f"time/entries/{entry['id']}/")

    def test_a_note_in_a_closed_month(self, admin, plan, item, web, person, clock):
        omar = person(projects=[web])
        entry = omar.logged(item, date="2026-03-31")
        clock("2026-04-12")
        run_retainers()
        for change in ({"note": "Icons"}, {"note": "Fonts", "service_id": entry["service_id"]}):
            omar.ok("patch", f"time/entries/{entry['id']}/", change)
        assert (_entry(entry).note, str(_entry(entry).service_id)) == ("Fonts", entry["service_id"])

    def test_another_day_in_the_same_month_keeps_the_line(self, admin, web, bakery, item, clock):
        clock("2026-06-10")
        plan = admin.make_retainer([DESIGN, {**DESIGN, "name": "Copy"}], project_id=str(web.id))
        design, copy = (line["id"] for line in plan["lines"])
        entry = admin.logged(item, date="2026-06-05", service_id=copy)
        admin.logged(item, date="2026-06-05", service_id=design)
        admin.ok("patch", f"time/entries/{entry['id']}/", {"date": "2026-06-08"})
        assert str(_entry(entry).service_id) == copy

    def test_sydney_is_a_day_ahead(self, ws, admin, web, bakery, item, clock):
        ws.timezone = "America/New_York"
        ws.save()
        clock("2026-06-30T14:30:00Z")
        plan = admin.make_retainer(project_id=str(web.id))
        assert len(plan["periods"]) == 1
        # The form shows the line the time will land on, before anything is saved
        form = admin.ok("get", f"projects/{web.id}/issues/{item.id}/line/?date=2026-07-01")
        assert form["picked_id"] == plan["lines"][0]["id"]
        assert str(form["lines"][0]["period"]["starts_on"]) == "2026-07-01"
        entry = admin.logged(item, date="2026-07-01")
        assert entry["service_id"] == plan["lines"][0]["id"]
        assert _month(admin, plan, "2026-07-01")["used_minutes"] == 60

    def test_the_first_hours_never_wait_for_the_midnight_job(self, admin, plan, item, clock):
        clock("2026-05-04")
        assert admin.logged(item, date="2026-05-04")["service_id"] == plan["lines"][0]["id"]

    def test_a_line_added_in_july_takes_no_time_from_june(self, admin, web, bakery, item, clock):
        clock("2026-06-10")
        plan = admin.make_retainer(project_id=str(web.id))
        clock("2026-07-10")
        run_retainers()
        plan = admin.ok("post", _url(plan, "lines"), {"lines": [{**DESIGN, "name": "Copy"}], "applies_from": "current"})
        copy = plan["lines"][1]["id"]
        assert admin.log(item, date="2026-06-30", service_id=copy).status_code == 400
        assert admin.logged(item, date="2026-07-01", service_id=copy)["service_id"] == copy
        entry = admin.logged(item, date="2026-06-30", service_id=None)
        admin.ok("post", _url(plan, "unplaced"), {"service_id": copy, "entry_ids": [entry["id"]]})
        assert _entry(entry).service_id is None

    def test_a_paused_month_takes_no_time(self, admin, web, bakery, item, clock):
        clock("2026-06-10")
        plan = admin.make_retainer(project_id=str(web.id), paused_from="2026-07-01")
        clock("2026-07-10")
        assert admin.logged(item, date="2026-07-05")["service_id"] is None
        assert admin.budget(plan)["unplaced_minutes"] == 0

    def test_a_closed_line_stops_right_away(self, admin, web, bakery, item, clock):
        clock("2026-06-10")
        plan = admin.make_retainer(project_id=str(web.id))
        line = plan["lines"][0]
        admin.ok("patch", _url(plan, "lines", line["id"]), {"version": line["version"], "is_closed": True})
        assert admin.logged(item, date="2026-06-05")["service_id"] is None

    def test_moving_the_date_moves_the_month(self, admin, plan, item):
        entry = admin.logged(item, date="2026-03-31")
        admin.ok("patch", f"time/entries/{entry['id']}/", {"date": "2026-04-01"})
        assert [_month(admin, plan, day)["used_minutes"] for day in ("2026-03-01", "2026-04-01")] == [0, 60]


class TestTheExampleInTheSpec:
    @pytest.fixture
    def plan(self, admin, web, bakery, clock):
        clock("2026-06-10")
        line = {**DESIGN, "unused": "roll_over", "extra": "from_next"}
        plan = admin.make_retainer([line], project_id=str(web.id), closes_after_days=60)
        return plan

    def test_june_changed_in_august(self, admin, plan, item, clock):
        _log_hours(admin, item, 24, "2026-06-03")
        last = _log_hours(admin, item, 6, "2026-06-04")
        clock("2026-08-05")
        run_retainers()
        _log_hours(admin, item, 55, "2026-07-10")

        def available():
            days = ("2026-06-01", "2026-07-01", "2026-08-01")
            months = [_month(admin, plan, day) for day in days]
            assert [month["period"]["fee"] for month in months] == ["4000.00"] * 3
            return [month["planned_minutes"] // HOUR for month in months]

        assert available() == [40, 50, 35]
        august = admin.budget(plan)
        month = august["lines"][0]["month"]
        assert (month["own_minutes"], month["rolled_minutes"]) == (40 * HOUR, -5 * HOUR)
        assert [(str(row["starts_on"]), row["minutes"]) for row in month["sources"]] == [("2026-07-01", -5 * HOUR)]
        assert (august["period"]["rolled_minutes"], august["left_minutes"]) == (-5 * HOUR, 35 * HOUR)

        for hours, expected in ((11, [40, 45, 30]), (21, [40, 35, 20])):
            admin.ok("patch", f"time/entries/{last['id']}/", {"minutes": hours * HOUR})
            assert available() == expected

    def test_a_correction_stays_until_it_is_removed(self, admin, plan, item, clock):
        entry = _log_hours(admin, item, 24, "2026-06-03")
        _log_hours(admin, item, 6, "2026-06-04")
        clock("2026-07-03")
        run_retainers()
        plan = admin.budget(plan)
        line_id = plan["lines"][0]["id"]
        path = _url(plan, "periods", plan["period"]["id"], "lines", line_id, "correction")
        corrected = admin.ok("put", path, {"minutes": 240, "note": "Agreed on the phone"})
        month = corrected["lines"][0]["month"]
        assert (corrected["planned_minutes"], month["rolled_minutes"], month["worked_out_minutes"]) == (2640, 240, 600)
        assert {**month["correction"], "at": ""} == {
            **{"minutes": 240, "note": "Agreed on the phone", "by": "Tess Hill", "at": ""},
        }
        admin.ok("patch", f"time/entries/{entry['id']}/", {"minutes": 20 * HOUR})
        month = admin.budget(plan)["lines"][0]["month"]
        assert (month["rolled_minutes"], month["worked_out_minutes"]) == (240, 840)
        admin.ok("patch", f"time/entries/{entry['id']}/", {"minutes": 24 * HOUR})
        month = admin.ok("delete", path)["lines"][0]["month"]
        assert (month["rolled_minutes"], month["correction"]) == (600, None)

    def test_only_people_who_see_everything_correct(self, admin, plan, web, person):
        mia, lena = person(money="own", projects=[web]), person(money="all")
        mine = mia.make_retainer(project_id=str(web.id))
        path = _url(mine, "periods", mine["period"]["id"], "lines", mine["lines"][0]["id"], "correction")
        data = {"minutes": 60, "note": "Agreed"}
        assert mia.call("put", path, data).status_code == 403
        assert mia.call("delete", path).status_code == 403
        assert lena.ok("put", path, data)["lines"][0]["month"]["rolled_minutes"] == 60
        # The owner reads why, and someone without money reads only the hours
        assert mia.budget(mine)["lines"][0]["month"]["correction"]["note"] == "Agreed"
        assert "note" not in person(projects=[web]).budget(mine)["lines"][0]["month"]["correction"]

    def test_a_correction_needs_a_reason_and_hours(self, admin, plan, web):
        plan = admin.ok(
            "post",
            _url(plan, "lines"),
            {"lines": [{"name": "Hosting", "billing": "fixed", "price": "200"}], "applies_from": "current"},
        )

        def path(line):
            return _url(plan, "periods", plan["period"]["id"], "lines", plan["lines"][line]["id"], "correction")

        for data in ({"minutes": 60}, {"minutes": 60, "note": ""}, {"minutes": 60, "note": "  "}, {"note": "x"}):
            assert admin.call("put", path(0), data).status_code == 400, data
        assert admin.refused("put", path(1), {"minutes": 60, "note": "x"})[0] == "Only hours can be carried on."


class TestWorth:
    def test_worth_on_the_time_page_and_the_dashboard(self, admin, web, bakery, item, clock):
        clock("2026-06-10")
        line = {**DESIGN, "unused": "roll_over", "extra": "billed"}
        plan = admin.make_retainer([line], project_id=str(web.id), closes_after_days=60)
        _log_hours(admin, item, 24, "2026-06-03")
        _log_hours(admin, item, 6, "2026-06-04")
        clock("2026-08-01")
        run_retainers()
        TimeEntry.objects.bulk_create(
            TimeEntry(
                **{"workspace": web.workspace, "project": web, "issue": item, "user": admin.user, "date": day},
                **{"service_id": plan["lines"][0]["id"], "minutes": hours * HOUR, "billable_minutes": hours * HOUR},
            )
            for day, hours in (("2026-07-01", 30), ("2026-07-02", 15), ("2026-07-03", 10))
        )
        july = "start=2026-07-01&end=2026-07-31"
        entries = admin.ok("get", f"time/entries/?{july}")["entries"]
        assert [entry["worth"]["amount"] for entry in entries] == ["900.00", "1200.00", "2400.00"]
        assert admin.ok("get", f"time/?{july}")["rows"][0]["worth"][0]["amount"] == "4500.00"
        chart = admin.ok("get", f"dashboards/chart/?measure=worth&split=client&period=custom&{july}")
        assert (chart["total"], [row["value"] for row in chart["rows"]]) == (4500.0, [4500.0])
        assert _month(admin, plan, "2026-07-01")["earned"] == "4500.00"


def test_budgets_off(ws, admin, web, bakery, item, clock):
    """Time works as if there were no retainer, and nothing opens a month."""
    clock("2026-06-10")
    admin.make_retainer(project_id=str(web.id))
    turn_off(ws, "budgets")
    clock("2026-07-02")
    assert admin.logged(item, date="2026-07-02", minutes=24 * HOUR)["service_id"] is None
    assert BudgetPeriod.objects.count() == 1


@pytest.mark.usefixtures("april")
def test_the_form_reads_the_month_of_the_day(admin, web, bakery, item):
    line = {**DESIGN, "when_used_up": "ask"}
    plan = admin.make_retainer([line], project_id=str(web.id), starts_on="2026-03-01", closes_after_days=30)
    admin.logged(item, date="2026-03-05", minutes=5 * HOUR)
    one_off = admin.make_budget([DESIGN], client_id=str(bakery.id))
    path = f"projects/{web.id}/issues/{item.id}/line/"
    lines = {row["budget_id"]: row for row in admin.ok("get", f"{path}?date=2026-03-09")["lines"]}
    march = lines[plan["id"]]
    assert (march["left_minutes"], march["when_used_up"], march["shares_notes"]) == (35 * HOUR, "ask", False)
    assert (str(march["period"]["starts_on"]), str(march["period"]["ends_on"]), march["period"]["every"]) == (
        *("2026-03-01", "2026-03-31"),
        "month",
    )
    assert (lines[one_off["id"]]["period"], lines[one_off["id"]]["left_minutes"]) == (None, 40 * HOUR)
    today = {row["budget_id"]: row for row in admin.ok("get", path)["lines"]}
    assert today[plan["id"]]["left_minutes"] == 40 * HOUR
    admin.ok("patch", _url(plan), {"client_sees": "hours", "client_sees_notes": True})
    rows = {row["budget_id"]: row for row in admin.ok("get", path)["lines"]}
    assert (rows[plan["id"]]["shares_notes"], rows[one_off["id"]]["shares_notes"]) == (True, False)
