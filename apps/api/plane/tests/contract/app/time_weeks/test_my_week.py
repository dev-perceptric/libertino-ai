# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""The week as a grid: rows of work, days, and what's worth a look before sending it."""

from datetime import date
from unittest import mock

import pytest
from django.db import connection
from django.test.utils import CaptureQueriesContext
from django.utils import timezone

from plane.db.models import Holiday, HolidayCalendar, Issue, ProjectMember, TimeWeek, WorkingHours, WorkspaceMember
from plane.tests.contract.app.budget.conftest import Person
from plane.tests.contract.app.time_weeks.conftest import HOUR, added, decide, send
from plane.utils.modules import turn_off

pytestmark = [pytest.mark.contract, pytest.mark.django_db]

DAY = "2026-12-21"


@pytest.fixture(autouse=True)
def today(clock):
    clock("2026-12-22T10:00:00Z")


@pytest.fixture
def hours(ws):
    """Eight hours from Monday to Friday, for everyone."""
    return WorkingHours.objects.create(workspace=ws, minutes=[480] * 5 + [0] * 2, starts_on=date(2026, 1, 1))


def week(who, day=DAY, **query):
    return who.ok("get", f"time/week/?day={day}" + "".join(f"&{key}={value}" for key, value in query.items()))


def on(answer, day):
    return next(row for row in answer["days"] if row["date"] == date.fromisoformat(day))


class TestTheGrid:
    def test_rows_cells_and_totals(self, admin, web, bakery, item):
        lines = admin.make_budget([{"name": "Design"}, {"name": "Copy"}], project_id=str(web.id))["lines"]
        design, copy = lines[0]["id"], lines[1]["id"]
        work = {"issue_id": str(item.id)}
        first = added(admin, web, 120, DAY, service_id=design, **work)
        second = added(admin, web, 30, DAY, service_id=design, is_billable=False, **work)
        added(admin, web, 60, "2026-12-23", service_id=copy, **work)
        added(admin, web, 45, DAY, service_id=None, note="Call")
        # Not this week
        added(admin, web, 500, "2026-12-20", service_id=None)
        answer = week(admin)
        assert (answer["first_day"], answer["last_day"]) == (date(2026, 12, 21), date(2026, 12, 27))
        assert (answer["today"], answer["state"], answer["asks_approval"]) == (date(2026, 12, 22), "open", False)
        assert (answer["week_id"], answer["can_edit"], answer["total_minutes"]) == (None, True, 255)
        rows = [(row["work_item"], row["line_name"], row["minutes"]) for row in answer["rows"]]
        assert rows == [("", None, 45), ("WEB-1 Homepage", "Copy", 60), ("WEB-1 Homepage", "Design", 150)]
        assert {row["project_name"] for row in answer["rows"]} == {"Project WEB"}
        assert len({row["key"] for row in answer["rows"]}) == 3
        cell = answer["rows"][2]["cells"][DAY]
        assert (cell["minutes"], cell["approval"]) == (150, "open")
        assert [entry["id"] for entry in cell["entries"]] == [first["id"], second["id"]]
        assert cell["entries"][1] == {
            "id": second["id"],
            "minutes": 30,
            "billable_minutes": 0,
            "is_billable": False,
            "note": "Call",
            "approval": "open",
            "sent_back_note": "",
            "locked": None,
            "can_edit": True,
        }
        assert (on(answer, DAY)["minutes"], on(answer, "2026-12-23")["minutes"]) == (195, 60)
        assert sum(day["minutes"] for day in answer["days"]) == answer["total_minutes"]

    def test_a_finished_budget_says_why(self, admin, person, web, bakery):
        budget = admin.make_budget([{"name": "Design"}], project_id=str(web.id))
        entry = added(admin, web, date=DAY)
        admin.ok("patch", f"budgets/{budget['id']}/", {"state": "finished"})
        [row] = week(admin)["rows"]
        locked = {
            "reason": "finished",
            "text": "This budget is finished, so its hours stay as they are.",
            "opens": "Reopen the budget to change them.",
            "text_key": "time_weeks.lock.finished",
            "opens_key": "time_weeks.lock.reopen_budget",
            "params": {},
        }
        assert row["cells"][DAY]["entries"][0]["locked"] == locked
        rows = admin.ok("get", "time/entries/?start=2026-12-01&end=2026-12-31")["entries"]
        assert [one["locked"] for one in rows if one["id"] == entry["id"]] == [locked]
        # Someone who can't reopen it hears who can
        rows = person(projects=[web]).ok("get", "time/entries/?start=2026-12-01&end=2026-12-31")["entries"]
        assert rows[0]["locked"]["opens_key"] == "time_weeks.lock.ask_to_reopen_budget"

    def test_no_lines_while_budgets_are_off(self, ws, admin, web, bakery):
        admin.make_budget([{"name": "Design"}], project_id=str(web.id))
        added(admin, web, date=DAY)
        turn_off(ws, "budgets")
        [row] = week(admin)["rows"]
        assert (row["service_id"], row["line_name"]) == (None, None)

    def test_an_empty_week_offers_last_weeks_rows(self, admin, web, item, make_project, make_item):
        closed, ops = make_project("CLO"), make_project("OPS")
        gone = make_item(web)
        added(admin, web, date="2026-12-14", issue_id=str(item.id))
        added(admin, web, date="2026-12-15", issue_id=str(item.id))
        added(admin, ops, date="2026-12-18", note="Planning")
        added(admin, web, date="2026-12-16", issue_id=str(gone.id))
        added(admin, closed, date="2026-12-16")
        gone.delete()
        closed.archived_at = timezone.now()
        closed.save()
        answer = week(admin)
        names = [(row["project_name"], row["work_item"]) for row in answer["suggested_rows"]]
        assert names == [("Project OPS", ""), ("Project WEB", "WEB-1 Homepage")]
        assert set(answer["suggested_rows"][0]) == {
            *("key", "project_id", "project_name", "issue_id", "work_item", "service_id", "line_name")
        }
        added(admin, web, date=DAY)
        assert week(admin)["suggested_rows"] == []

    def test_across_a_year(self, admin):
        answer = week(admin, "2027-01-01")
        assert (answer["first_day"], answer["last_day"]) == (date(2026, 12, 28), date(2027, 1, 3))

    def test_without_a_day_its_this_week(self, admin):
        assert admin.ok("get", "time/week/")["first_day"] == date(2026, 12, 21)

    def test_today_is_the_persons_own_day(self, admin, person, clock):
        clock("2026-12-22T23:30:00Z")
        omar = person()
        omar.user.user_timezone = "Asia/Tokyo"
        omar.user.save()
        assert week(omar)["today"] == date(2026, 12, 23)
        assert week(admin, user_id=omar.user.id)["today"] == date(2026, 12, 23)

    def test_as_many_queries_for_thirty_entries_as_for_three(self, admin, web, bakery, item, hours):
        def count():
            with CaptureQueriesContext(connection) as queries:
                week(admin)
            return len(queries)

        admin.make_budget([{"name": "Design"}], project_id=str(web.id))
        for note in "abc":
            added(admin, web, date=DAY, note=note)
        few = count()
        for number in range(27):
            added(admin, web, date="2026-12-22", issue_id=str(item.id), note=str(number))
        assert count() <= few


class TestTheDays:
    def test_holidays_and_time_off(self, ws, admin, hours):
        calendar = HolidayCalendar.objects.create(workspace=ws, name="Germany", is_default=True)
        Holiday.objects.create(workspace=ws, calendar=calendar, date=date(2026, 12, 25), name="Christmas Day")

        def absences(workspace_id, user_ids, first, last):
            return {(admin.user.id, date(2026, 12, 23)): 240}

        with (
            mock.patch("plane.utils.registry.ABSENCES", ["x"]),
            mock.patch("plane.utils.registry.import_string") as load,
        ):
            load.return_value = absences
            days = {str(day["date"]): day for day in week(admin)["days"]}
        assert days["2026-12-25"] == {
            "date": date(2026, 12, 25),
            "minutes": 0,
            "room_minutes": 0,
            "holiday": "Christmas Day",
            "away_minutes": 0,
        }
        assert (days["2026-12-23"]["room_minutes"], days["2026-12-23"]["away_minutes"]) == (240, 240)
        assert days[DAY]["room_minutes"] == 480

    def test_room_of_a_week(self, admin, hours):
        assert week(admin)["room_minutes"] == 40 * HOUR

    def test_without_working_hours_there_is_no_target(self, admin):
        answer = week(admin)
        assert answer["room_minutes"] is None
        assert {day["room_minutes"] for day in answer["days"]} == {None}

    def test_a_free_day_without_working_hours_isnt_short(self, ws, admin, clock):
        clock("2026-12-26T12:00:00Z")
        calendar = HolidayCalendar.objects.create(workspace=ws, name="Germany", is_default=True)
        Holiday.objects.create(workspace=ws, calendar=calendar, date=date(2026, 12, 25), name="Christmas Day")
        absences = lambda workspace_id, user_ids, first, last: {(admin.user.id, date(2026, 12, 23)): 240}  # noqa: E731
        with (
            mock.patch("plane.utils.registry.ABSENCES", ["x"]),
            mock.patch("plane.utils.registry.import_string", return_value=absences),
        ):
            assert week(admin)["check"]["short_days"] == [date(2026, 12, day) for day in (21, 22, 24)]

    def test_what_to_check(self, admin, web, hours):
        added(admin, web, 4 * HOUR - 1, "2026-12-14")
        added(admin, web, 4 * HOUR, "2026-12-15")
        admin.ok("post", "timer/", {"project_id": str(web.id)})
        admin.ok("post", "timer/stop/", {"minutes": 30, "date": "2026-12-16", "later": True})
        admin.ok("post", "timer/", {"project_id": str(web.id)})
        check = week(admin, "2026-12-14")["check"]
        assert check["short_days"] == [date(2026, 12, day) for day in (14, 16, 17, 18)]
        assert (check["timer_is_running"], check["unfinished"]) == (True, 1)
        # Nothing to finish in this week, and tomorrow isn't short yet
        check = week(admin)["check"]
        assert (check["short_days"], check["unfinished"]) == ([date(2026, 12, 21), date(2026, 12, 22)], 0)


class TestWhoReadsIt:
    def test_own_admin_and_manager(self, ws, admin, web, person, other_ws):
        omar, lena, mia = person(projects=[web]), person(name="Lena"), person(projects=[web], name="Mia")
        boss = person(projects=[web], project_role=20, name="Boss")
        WorkspaceMember.objects.filter(member=omar.user).update(manager=lena.user)
        entry = added(omar, web, date=DAY)
        path = f"time/week/?day={DAY}&user_id={omar.user.id}"
        codes = [who.call("get", path).status_code for who in (omar, admin, lena, mia, boss)]
        assert codes == [200, 200, 200, 403, 403]
        assert [week(who, user_id=omar.user.id)["can_edit"] for who in (omar, admin, lena)] == [True, True, False]
        [row] = week(lena, user_id=omar.user.id)["rows"]
        assert (row["can_open"], row["cells"][DAY]["entries"][0]["can_edit"]) == (False, False)
        assert row["cells"][DAY]["entries"][0]["id"] == entry["id"]
        assert person(role=5, projects=[web]).call("get", "time/week/").status_code == 403
        south = Person(admin.user, "/api/workspaces/southside")
        assert south.call("get", path).status_code == 404
        assert south.ok("get", f"time/week/?day={DAY}")["rows"] == []
        assert omar.call("get", f"time/week/?day={DAY}").status_code == 200

    def test_others_dont_see_what_isnt_saved(self, admin, web, person):
        omar = person(projects=[web])
        omar.ok("post", "timer/", {})
        omar.ok("post", "timer/stop/", {"minutes": 30, "date": DAY, "later": True})
        omar.ok("post", "timer/", {})
        check = week(admin, user_id=omar.user.id)["check"]
        assert (check["timer_is_running"], check["unfinished"]) == (False, 0)

    def test_hours_in_a_project_they_left(self, web, person):
        omar = person(projects=[web])
        added(omar, web, date=DAY)
        ProjectMember.objects.filter(member=omar.user).update(is_active=False)
        [row] = week(omar)["rows"]
        assert (row["minutes"], row["cells"][DAY]["entries"][0]["can_edit"]) == (60, False)

    def test_a_new_name_in_a_project_they_left(self, admin, web, item, marco, approval):
        """They keep the name they knew. Who approves reads the one of today."""
        added(marco, web, date=DAY, issue_id=str(item.id))
        week_id = send(marco, DAY)
        ProjectMember.objects.filter(member=marco.user).update(is_active=False)
        Issue.objects.filter(pk=item.pk).update(name="New secret title")

        def names(who):
            [row] = week(who, user_id=marco.user.id)["rows"]
            [entry] = [entry for day in who.ok("get", f"time/weeks/{week_id}/")["days"] for entry in day["entries"]]
            return row["work_item"], entry["work_item"]

        assert names(marco) == ("WEB-1 Homepage", "WEB-1 Homepage")
        assert names(admin) == ("WEB-1 New secret title", "WEB-1 New secret title")

    def test_no_amount_in_a_week(self, admin, web, bakery):
        bakery.hourly_rate = "87.65"
        bakery.save()
        admin.make_budget([{"name": "Design", "quantity": "7", "price": "123.45"}], project_id=str(web.id))
        added(admin, web, date=DAY)
        text = admin.call("get", f"time/week/?day={DAY}").content.decode()
        assert not [word for word in ("worth", "price", "87.65", "123.45", "currency") if word in text]

    def test_the_module_can_be_off(self, ws, admin):
        turn_off(ws, "time")
        assert admin.call("get", "time/week/").status_code == 404


class TestWhoLooksAtIt:
    """The line above the grid says who has the week, and when it was sent and approved."""

    def test_names_and_moments(self, admin, web, marco, nora, approval):
        added(marco, web, HOUR, DAY)
        before = week(marco)
        assert (before["waits_for"], before["sent_at"], before["decided_at"]) == (["Nora Diaz"], None, None)
        week_id = send(marco, DAY)
        assert week(marco)["sent_at"] == TimeWeek.objects.get(pk=week_id).sent_at
        assert decide(nora, week_id).status_code == 200
        after = week(marco)
        assert (after["decided_by"], after["decided_at"].date()) == ("Nora Diaz", date(2026, 12, 22))
        # A manager who reads it knows who decides
        assert week(nora, user_id=marco.user.id)["waits_for"] == []

    def test_nobody_when_hours_need_no_yes(self, admin):
        assert week(admin)["waits_for"] == []

    def test_whose_weeks_someone_can_open(self, admin, person, marco, nora):
        def names(who):
            return [row["name"] for row in who.ok("get", "time/week/people/")["results"]]

        assert names(admin) == ["Marco Diaz", "Nora Diaz"]
        assert names(nora) == ["Marco Diaz"]
        assert names(marco) == []
