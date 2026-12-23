# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""A timer that can start with nothing chosen, and the time that waits under To finish."""

from datetime import date

import pytest
from django.db import IntegrityError, transaction
from django.utils import timezone

from plane.db.models import TimeEntry, Timer
from plane.tests.contract.app.budget.conftest import Person
from plane.utils.closing import blocked_by

pytestmark = [pytest.mark.contract, pytest.mark.django_db]


def test_one_running_timer_and_any_number_of_stopped_ones(ws, web, item):
    now = timezone.now()
    for _ in range(2):
        Timer.objects.create(workspace=ws, user=ws.owner, seconds=600, stopped_at=now, day=date(2026, 12, 21))
    running = Timer.objects.create(user=ws.owner, issue=item, project=web, running_since=now)
    # It still takes its workspace from the project
    assert running.workspace_id == ws.id
    with pytest.raises(IntegrityError), transaction.atomic():
        Timer.objects.create(workspace=ws, user=ws.owner, running_since=now)


STOP = {"minutes": 90, "date": "2026-12-21"}


@pytest.fixture
def today(clock):
    clock("2026-12-22T10:00:00Z")


def unfinished(who):
    return who.ok("get", "time/unfinished/")["results"]


def leave_for_later(who, **fields):
    """A timer that was stopped without saying what it was for."""
    who.ok("post", "timer/", fields)
    who.ok("post", "timer/stop/", {**STOP, "later": True})
    return unfinished(who)[0]


@pytest.mark.usefixtures("today")
class TestStarting:
    def test_with_nothing_then_say_what_it_was(self, admin, web, bakery):
        timer = admin.ok("post", "timer/", {})["timer"]
        nothing = {name: None for name in ("issue_id", "project_id", "key", "name", "project_name", "client_name")}
        assert nothing.items() <= timer.items()
        assert (timer["note"], timer["is_running"], timer["seconds_before"]) == ("", True, 0)
        timer = admin.ok("patch", "timer/", {"note": "Kick-off", "project_id": str(web.id)})["timer"]
        assert (timer["note"], timer["project_name"], timer["client_name"]) == ("Kick-off", "Project WEB", "Bakery")
        # Saying what it's for doesn't pause it
        assert timer["is_running"] is True
        admin.ok("post", "timer/stop/", STOP)
        entry = TimeEntry.objects.get()
        assert (entry.source, entry.note, entry.project, entry.issue, entry.minutes) == (
            "timer",
            "Kick-off",
            web,
            None,
            90,
        )
        assert admin.ok("get", "timer/") == {"timer": None}

    def test_the_project_can_come_with_stopping(self, admin, web, item):
        admin.ok("post", "timer/", {"note": "Icons"})
        assert admin.refused("post", "timer/stop/", STOP) == (
            "Pick a project, so these hours count somewhere.",
            "project_id",
        )
        assert admin.ok("get", "timer/")["timer"]["is_running"] is True
        admin.ok("post", "timer/stop/", {**STOP, "issue_id": str(item.id)})
        entry = TimeEntry.objects.get()
        assert (entry.work_item, entry.note, entry.created_by) == ("WEB-1 Homepage", "Icons", admin.user)

    def test_taking_the_work_away_again(self, admin, item, web):
        admin.ok("post", "timer/", {"issue_id": str(item.id), "project_id": str(web.id)})
        timer = admin.ok("patch", "timer/", {"issue_id": None})["timer"]
        assert (timer["issue_id"], timer["key"], timer["project_id"]) == (None, None, str(web.id))
        assert admin.ok("patch", "timer/", {"project_id": None})["timer"]["project_id"] is None

    def test_only_for_work_they_can_reach(self, admin, person, web, item, make_project):
        omar = person(projects=[make_project("OPS")])
        for data in ({"project_id": str(web.id)}, {"issue_id": str(item.id)}):
            assert omar.call("post", "timer/", data).status_code == 404
        omar.ok("post", "timer/", {})
        for data in ({"project_id": str(web.id)}, {"issue_id": str(item.id)}):
            assert omar.call("patch", "timer/", data).status_code == 404
        web.archived_at = timezone.now()
        web.save()
        closed = ("This project is closed. Pick another one.", "project_id")
        assert admin.refused("post", "timer/", {"project_id": str(web.id)}) == closed

    def test_minutes_when_stopped_earlier(self, admin, web, clock):
        """Resumed at 11:00 with an hour on the clock. The page counts from there to when they really stopped."""
        clock("2026-12-21T09:00:00Z")
        admin.ok("post", "timer/", {"project_id": str(web.id)})
        clock("2026-12-21T10:00:00Z")
        admin.ok("patch", "timer/", {"is_running": False})
        clock("2026-12-21T11:00:00Z")
        admin.ok("patch", "timer/", {"is_running": True})
        clock("2026-12-22T08:00:00Z")
        timer = admin.ok("get", "timer/")["timer"]
        # The clock of a test runs on, so an hour can be a second short
        assert (round(timer["seconds_before"], -2), timer["running_since"].isoformat()[:16]) == (
            3600,
            "2026-12-21T11:00",
        )
        admin.ok("post", "timer/stop/", {"minutes": 450, "date": "2026-12-21"})
        assert TimeEntry.objects.get().minutes == 450


@pytest.mark.usefixtures("today")
class TestToFinish:
    def test_stop_without_a_project(self, admin, web):
        row = leave_for_later(admin, note="Call with the printer")
        assert (row["minutes"], row["day"], row["note"]) == (90, date(2026, 12, 21), "Call with the printer")
        assert (row["project_id"], row["issue_id"], row["work_item"]) == (None, None, None)
        assert admin.ok("get", "timer/") == {"timer": None}
        assert not TimeEntry.objects.exists()
        assert admin.ok("get", "time/?start=2026-12-01&end=2026-12-31")["rows"] == []

    def test_stopped_for_later_with_a_project(self, admin, web):
        """An old tab doesn't know that the timer has a project by now. The hour can still be found."""
        admin.ok("post", "timer/", {"project_id": str(web.id)})
        admin.ok("post", "timer/stop/", {**STOP, "later": True})
        [row] = unfinished(admin)
        assert (row["minutes"], row["project_id"]) == (90, str(web.id))
        admin.ok("post", f"time/unfinished/{row['id']}/", STOP)
        assert (TimeEntry.objects.get().project, unfinished(admin)) == (web, [])

    def test_only_its_owner_sees_it(self, admin, web, person):
        omar = person(projects=[web])
        path = f"time/unfinished/{leave_for_later(omar)['id']}/"
        assert admin.ok("get", "time/unfinished/") == {"results": [], "total": 0}
        assert admin.call("post", path, {**STOP, "project_id": str(web.id)}).status_code == 404
        assert admin.call("delete", path).status_code == 404
        assert person(role=5, projects=[web]).call("get", "time/unfinished/").status_code == 403
        assert len(unfinished(omar)) == 1

    def test_finishing_it(self, admin, web):
        row = leave_for_later(admin, note="Call")
        path, data = f"time/unfinished/{row['id']}/", {**STOP, "minutes": 75, "project_id": str(web.id)}
        assert admin.refused("post", path, STOP)[1] == "project_id"
        first, second = admin.call("post", path, data), admin.call("post", path, data)
        assert (first.status_code, second.status_code) == (201, 200)
        assert (first.data["id"], first.data["note"], first.data["minutes"]) == (second.data["id"], "Call", 75)
        assert (TimeEntry.objects.get().source, unfinished(admin)) == ("timer", [])

    def test_throwing_it_away(self, admin):
        row = leave_for_later(admin)
        admin.ok("delete", f"time/unfinished/{row['id']}/")
        assert (unfinished(admin), TimeEntry.objects.count()) == ([], 0)

    def test_other_timers_leave_it_alone(self, admin, web):
        row = leave_for_later(admin)
        admin.ok("post", "timer/", {"project_id": str(web.id)})
        admin.ok("delete", "timer/")
        admin.ok("post", "timer/", {})
        assert [one["id"] for one in unfinished(admin)] == [row["id"]]
        # Nor can the running one be finished this way
        running = Timer.objects.get(stopped_at__isnull=True)
        assert admin.call("post", f"time/unfinished/{running.id}/", STOP).status_code == 404
        assert admin.call("delete", f"time/unfinished/{running.id}/").status_code == 404

    def test_switching_from_a_timer_without_a_project(self, admin, web, clock):
        admin.ok("post", "timer/", {"note": "Phone"})
        clock("2026-12-22T10:30:00Z")
        blocked = admin.call("post", "timer/", {"project_id": str(web.id)})
        assert (blocked.status_code, blocked.data["timer"]["note"]) == (409, "Phone")
        data = {"project_id": str(web.id), "save_current": True, "date": "2026-12-22"}
        answer = admin.call("post", "timer/", data)
        assert (answer.status_code, answer.data["is_to_finish"]) == (201, True)
        [row] = unfinished(admin)
        assert (row["minutes"], row["day"], row["note"]) == (30, date(2026, 12, 22), "Phone")
        # The next one has a project, so it's saved
        assert admin.ok("post", "timer/", {"save_current": True, "date": "2026-12-22"})["is_to_finish"] is False
        assert TimeEntry.objects.get().project == web

    def test_switching_from_a_project_that_closed_meanwhile(self, admin, web):
        admin.ok("post", "timer/", {"project_id": str(web.id)})
        web.archived_at = timezone.now()
        web.save()
        assert admin.ok("post", "timer/", {"save_current": True})["is_to_finish"] is False
        assert TimeEntry.objects.get().project == web

    def test_a_deleted_work_item(self, admin, item, web):
        admin.ok("post", "timer/", {"issue_id": str(item.id), "project_id": str(web.id)})
        item.delete()
        assert admin.ok("get", "timer/") == {"timer": None}
        assert admin.ok("post", "timer/", {})["timer"]["issue_id"] is None

    def test_unfinished_time_keeps_its_project(self, admin, web, bakery):
        leave_for_later(admin, project_id=str(web.id))
        for record in (web, bakery):
            assert blocked_by(record) == ["timers"]

    def test_another_workspace(self, admin, web, other_ws):
        row = leave_for_later(admin)
        south = Person(admin.user, f"/api/workspaces/{other_ws.slug}")
        assert south.ok("get", "time/unfinished/")["results"] == []
        assert south.call("delete", f"time/unfinished/{row['id']}/").status_code == 404
        assert south.call("post", "timer/", {"project_id": str(web.id)}).status_code == 404
