# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Time without a work item: a meeting, a call, a day of planning."""

from threading import Barrier, Thread
from unittest import mock
from uuid import uuid4

import pytest
from django.db import connection, connections
from django.test.utils import CaptureQueriesContext
from django.utils import timezone

from plane.bgtasks.event_task import publish_event
from plane.db.models import ClientCompanyProject, ProjectMember, RecordActivity, TimeEntry
from plane.tests.contract.app.budget.conftest import Person
from plane.tests.contract.app.time_weeks.conftest import HOUR, add, added, shown
from plane.utils.modules import turn_off, turn_on

pytestmark = [pytest.mark.contract, pytest.mark.django_db]

DESIGN = {"name": "Design", "quantity": "40", "price": "100"}
WRITING = {"name": "Writing", "quantity": "8", "price": "50"}
MONTH = "start=2026-12-01&end=2026-12-31"


@pytest.fixture
def books(make_client, make_project):
    """Another client, in a project of its own."""
    return make_client("Books", make_project("BOO"))


def lines_of(budget):
    return [line["id"] for line in budget["lines"]]


class TestLogging:
    def test_a_meeting(self, admin, web, bakery):
        entry = added(admin, web, 45, note="Kick-off call")
        assert (entry["issue_id"], entry["work_item"], entry["note"]) == (None, "", "Kick-off call")
        assert (entry["project_id"], entry["client_id"], entry["minutes"]) == (str(web.id), str(bakery.id), 45)
        assert (entry["approval"], entry["added_by"], entry["sent_back_note"]) == ("open", None, "")
        assert shown(admin, entry) == entry
        [row] = admin.ok("get", f"time/?{MONTH}")["rows"]
        assert (row["project_id"], row["minutes"], row["billable_minutes"]) == (str(web.id), 45, 45)

    def test_with_a_work_item_too(self, admin, web, item):
        entry = added(admin, web, issue_id=str(item.id))
        assert (entry["issue_id"], entry["work_item"]) == (str(item.id), "WEB-1 Homepage")

    def test_the_work_item_says_the_project(self, admin, item, web):
        data = {"issue_id": str(item.id), "minutes": 5, "date": "2026-12-10"}
        assert admin.ok("post", "time/entries/", data)["project_id"] == str(web.id)

    def test_without_a_project(self, admin):
        data = {"minutes": 30, "date": "2026-12-10"}
        text = "Pick a project, so these hours count somewhere."
        assert admin.refused("post", "time/entries/", data) == (text, "project_id")
        assert not TimeEntry.objects.exists()

    def test_a_work_item_of_another_project(self, admin, item, make_project):
        assert add(admin, make_project("OPS"), issue_id=str(item.id)).status_code == 404

    def test_a_project_they_are_not_in(self, web, person):
        assert add(person(), web).status_code == 404
        guest = person(projects=[web], project_role=5)
        assert add(guest, web).status_code == 404
        assert add(person(projects=[web], role=5), web).status_code == 403
        assert not TimeEntry.objects.exists()

    def test_the_module_can_be_off(self, ws, admin, web):
        turn_off(ws, "time")
        assert add(admin, web).status_code == 404


class TestSentTwice:
    def test_the_same_id_again_makes_one_entry(self, admin, web):
        key = str(uuid4())
        first = add(admin, web, 30, id=key)
        second = add(admin, web, 90, id=key)
        assert (first.status_code, second.status_code) == (201, 200)
        assert (first.data["id"], second.data["minutes"]) == (key, 30)
        assert TimeEntry.objects.count() == 1

    @pytest.mark.django_db(transaction=True)
    def test_two_at_the_same_moment(self, admin, web):
        key, start, answers = str(uuid4()), Barrier(2), []

        def work():
            try:
                start.wait()
                answers.append(add(Person(admin.user), web, id=key).status_code)
            finally:
                connections.close_all()

        threads = [Thread(target=work) for _ in range(2)]
        for thread in threads:
            thread.start()
        for thread in threads:
            thread.join(30)
        assert (sorted(answers), TimeEntry.objects.count()) == ([200, 201], 1)

    def test_an_id_of_someone_else_or_deleted(self, admin, web, person, other):
        omar = person(projects=[web])
        entry = added(omar, web, 77, note="Salary talk")
        mine = added(admin, web)
        admin.ok("delete", f"time/entries/{mine['id']}/")
        south = Person(admin.user, "/api/workspaces/southside")
        for who, project, key in (
            (admin, web, entry["id"]),
            (admin, web, mine["id"]),
            (south, other, entry["id"]),
        ):
            answer = add(who, project, id=key)
            assert answer.status_code == 409
            assert "Salary" not in str(answer.data) and "77" not in str(answer.data)
        assert TimeEntry.objects.count() == 1


class TestTheLine:
    def test_the_line_it_lands_on(self, admin, web, bakery, item, make_client):
        design = lines_of(admin.make_budget([DESIGN], project_id=str(web.id)))[0]
        assert added(admin, web)["service_id"] == design
        writing = lines_of(admin.make_budget([WRITING], project_id=str(web.id)))[0]
        # Two to pick from, and work on a work item says nothing about a meeting
        admin.logged(item, service_id=writing)
        assert added(admin, web)["service_id"] == design
        assert added(admin, web, service_id=writing)["service_id"] == writing
        assert added(admin, web)["service_id"] == writing
        make_client("Coffee", web)
        assert added(admin, web)["service_id"] is None

    def test_nothing_on_a_finished_budget(self, admin, web, bakery):
        budget = admin.make_budget([DESIGN], project_id=str(web.id))
        admin.ok("patch", f"budgets/{budget['id']}/", {"state": "finished"})
        assert added(admin, web)["service_id"] is None

    def test_a_line_picked_by_hand_with_two_clients(self, admin, web, bakery, books, make_client):
        coffee = make_client("Coffee", web)
        line = lines_of(admin.make_budget([DESIGN], project_id=str(web.id), client_id=str(coffee.id)))[0]
        entry = added(admin, web, service_id=line)
        assert (entry["service_id"], entry["client_id"]) == (line, str(coffee.id))
        foreign = lines_of(admin.make_budget([DESIGN], client_id=str(books.id)))[0]
        answer = add(admin, web, service_id=foreign)
        assert (answer.status_code, answer.data["field"]) == (400, "service_id")

    def test_the_lines_to_pick_from(self, admin, web, bakery, make_client, person):
        design = lines_of(admin.make_budget([DESIGN], project_id=str(web.id)))[0]
        path = f"projects/{web.id}/time/lines/?date=2026-12-10"
        answer = admin.ok("get", path)
        assert (answer["picked_id"], answer["client_name"], answer["can_bill"]) == (design, "Bakery", True)
        [line] = answer["lines"]
        assert (line["name"], line["left_minutes"], line["client_name"]) == ("Design", 40 * HOUR, "Bakery")
        coffee = make_client("Coffee", web)
        admin.make_budget([DESIGN], project_id=str(web.id), client_id=str(coffee.id))
        answer = admin.ok("get", path)
        assert (answer["picked_id"], answer["client_name"]) == (None, None)
        assert [line["client_name"] for line in answer["lines"]] == ["Bakery", "Coffee"]
        omar = person(projects=[web])
        answer = omar.ok("get", path)
        assert answer["can_bill"] is False and "price" not in str(answer) and "100" not in str(answer)

    def test_whose_line_it_would_be(self, admin, web, bakery, person):
        design, writing = lines_of(admin.make_budget([DESIGN, WRITING], project_id=str(web.id)))
        omar = person(projects=[web])
        added(admin, web, service_id=design)
        added(omar, web, service_id=writing)
        path = f"projects/{web.id}/time/lines/?date=2026-12-10"
        assert admin.ok("get", path)["picked_id"] == design
        assert admin.ok("get", f"{path}&user_id={omar.user.id}")["picked_id"] == writing
        assert omar.call("get", f"{path}&user_id={admin.user.id}").status_code == 403

    def test_no_lines_while_budgets_are_off(self, ws, admin, web, bakery):
        admin.make_budget([DESIGN], project_id=str(web.id))
        turn_off(ws, "budgets")
        answer = admin.ok("get", f"projects/{web.id}/time/lines/?date=2026-12-10")
        assert (answer["lines"], answer["picked_id"], answer["client_name"]) == ([], None, "Bakery")
        assert added(admin, web)["service_id"] is None

    def test_lines_are_for_the_team(self, admin, web, person, other):
        path = f"projects/{web.id}/time/lines/?date=2026-12-10"
        assert person().call("get", path).status_code == 404
        assert person(role=5, projects=[web]).call("get", path).status_code == 403
        assert admin.call("get", f"projects/{other.id}/time/lines/?date=2026-12-10").status_code == 404


class TestMoving:
    @pytest.fixture
    def two(self, admin, web, bakery, books):
        """A line for each client."""
        project = books.company_projects.get().project
        mine = lines_of(admin.make_budget([DESIGN], project_id=str(web.id)))[0]
        return mine, lines_of(admin.make_budget([DESIGN], project_id=str(project.id)))[0], project

    def move(self, who, entry, **data):
        return who.call("patch", f"time/entries/{entry['id']}/", data)

    def test_moving_to_another_client_changes_the_line(self, admin, web, two, make_item):
        mine, theirs, project = two
        entry = added(admin, web)
        assert entry["service_id"] == mine
        assert self.move(admin, entry, project_id=str(project.id)).status_code == 204
        assert shown(admin, entry)["service_id"] == theirs
        item = make_item(web)
        assert self.move(admin, entry, issue_id=str(item.id)).status_code == 204
        now = shown(admin, entry)
        assert (now["service_id"], now["project_id"], now["work_item"]) == (mine, str(web.id), "WEB-1 Homepage")
        # Sending the old line along doesn't keep it
        answer = self.move(admin, entry, project_id=str(project.id), service_id=mine)
        assert (answer.status_code, answer.data["field"]) == (400, "service_id")
        assert shown(admin, entry)["project_id"] == str(web.id)

    def test_also_while_budgets_are_off(self, ws, admin, web, two):
        entry = added(admin, web)
        turn_off(ws, "budgets")
        assert self.move(admin, entry, project_id=str(two[2].id)).status_code == 204
        turn_on(ws, "budgets")
        assert shown(admin, entry)["service_id"] is None

    def test_taking_the_work_item_away(self, admin, item, web):
        entry = added(admin, web, issue_id=str(item.id))
        assert self.move(admin, entry, issue_id=None).status_code == 204
        now = shown(admin, entry)
        assert (now["issue_id"], now["work_item"], now["project_id"]) == (None, "", str(web.id))

    def test_another_note_moves_nothing(self, admin, web, two):
        entry = added(admin, web, service_id=None)
        assert self.move(admin, entry, note="Plan", project_id=str(web.id)).status_code == 204
        assert (shown(admin, entry)["service_id"], shown(admin, entry)["note"]) == (None, "Plan")

    def test_a_member_moves_only_into_their_projects(self, web, person, two):
        omar = person(projects=[web])
        entry = added(omar, web)
        assert self.move(omar, entry, project_id=str(two[2].id)).status_code == 404

    def test_off_a_finished_budget(self, admin, web, bakery, two):
        entry = added(admin, web)
        budget_id = shown(admin, entry)["budget_id"]
        admin.ok("patch", f"budgets/{budget_id}/", {"state": "finished"})
        answer = self.move(admin, entry, project_id=str(two[2].id))
        assert (answer.status_code, "finished" in answer.data["error"]) == (400, True)

    def test_other_workspace_ids(self, admin, web, other, make_item):
        entry = added(admin, web)
        south = Person(admin.user, "/api/workspaces/southside")
        turn_on(other.workspace, "budgets")
        theirs = added(south, other)
        item = TimeEntry.objects.get(pk=theirs["id"]).project
        foreign = make_item(web)
        for data in ({"project_id": str(other.id)}, {"issue_id": str(uuid4())}):
            assert self.move(admin, entry, **data).status_code == 404
        assert self.move(admin, entry, service_id=str(uuid4())).status_code == 400
        assert self.move(south, theirs, issue_id=str(foreign.id)).status_code == 404
        assert self.move(south, theirs, project_id=str(web.id)).status_code == 404
        assert self.move(admin, theirs, minutes=5).status_code == 404
        assert add(admin, other).status_code == 404
        assert item.id == other.id
        assert shown(admin, entry) == entry


def test_a_closed_project_takes_no_new_time(admin, web, item, make_project):
    entry, elsewhere = added(admin, web), added(admin, make_project("OPS"))
    web.archived_at = timezone.now()
    web.save()
    closed = ("This project is closed. Pick another one.", "project_id")
    data = {"project_id": str(web.id), "minutes": 5, "date": "2026-12-10"}
    assert admin.refused("post", "time/entries/", data) == closed
    answer = admin.log(item)
    assert (answer.status_code, answer.data["error"]) == (400, closed[0])
    assert admin.refused("patch", f"time/entries/{elsewhere['id']}/", {"project_id": str(web.id)}) == closed
    # What's there can still be put right
    admin.ok("patch", f"time/entries/{entry['id']}/", {"minutes": 45, "project_id": str(web.id)})
    assert shown(admin, entry)["minutes"] == 45


class TestWhatFollows:
    @pytest.fixture
    def events(self, django_capture_on_commit_callbacks):
        """The events of a change."""

        def run(change):
            with mock.patch.object(publish_event, "delay") as delay, django_capture_on_commit_callbacks(execute=True):
                change()
            return [call.args[0] for call in delay.call_args_list]

        return run

    def test_one_event_each(self, admin, web, item, events):
        made = {}
        [event] = events(lambda: made.update(added(admin, web, issue_id=str(item.id))))
        assert (event["record_type"], event["verb"], event["record_id"]) == ("time_entry", "created", made["id"])
        path = f"time/entries/{made['id']}/"
        [event] = events(lambda: admin.ok("patch", path, {"minutes": 30}))
        changed = {change["field"]: (change["old"], change["new"]) for change in event["changes"]}
        assert changed == {"minutes": (60, 30), "billable_minutes": (60, 30)}
        assert events(lambda: admin.ok("patch", path, {"minutes": 30})) == []
        [event] = events(lambda: admin.ok("delete", path))
        assert event["verb"] == "deleted"

    def test_history_has_no_note_text(self, admin, web):
        entry = added(admin, web, note="Between us")
        admin.ok("patch", f"time/entries/{entry['id']}/", {"note": "About their salary"})
        [change, made] = admin.ok("get", f"activity/time_entry/{entry['id']}/")["results"]
        assert (change["field"], change["old"], change["new"], made["verb"]) == ("note", "", "", "created")
        assert "salary" not in str(list(RecordActivity.objects.values()))

    def test_who_reads_the_history(self, admin, web, person):
        omar, mia = person(projects=[web]), person(projects=[web])
        entry = added(omar, web)
        path = f"activity/time_entry/{entry['id']}/"
        assert [who.call("get", path).status_code for who in (admin, omar, mia)] == [200, 200, 404]

    def test_the_history_hides_projects_someone_isnt_in(self, admin, web, person, make_project, make_item, bakery):
        secret = make_project("SEC")
        marco, lena = person(projects=[secret], name="Marco"), person(projects=[web], name="Lena")
        item = make_item(secret)
        entry = added(marco, secret, issue_id=str(item.id))
        path = f"activity/time_entry/{entry['id']}/"
        # On another work item over there first
        marco.ok("patch", f"time/entries/{entry['id']}/", {"issue_id": str(make_item(secret).id)})
        changes = {"project_id": str(web.id), "issue_id": None, "user_id": str(lena.user.id)}
        admin.ok("patch", f"time/entries/{entry['id']}/", changes)

        def fields(who):
            """The old and new values, the oldest first."""
            rows = [row for row in who.ok("get", path)["results"] if row["field"]]
            return [
                (row["field"], *(row[key] and row[key]["name"] for key in ("old", "new"))) for row in reversed(rows)
            ]

        shown = fields(lena)
        assert ("work_item", "", "") in shown and ("work_item", "", None) in shown
        assert ("project", "", "Project WEB") in shown
        text = str(lena.ok("get", path))
        assert not [word for word in ("SEC", str(secret.id), str(item.id)) if word in text]
        assert ("project", "Project SEC", "Project WEB") in fields(admin)
        # Someone who runs WEB reads as much
        boss = person(projects=[web], project_role=20, name="Boss")
        assert fields(boss) == shown

    def test_the_same_line_in_another_project_is_no_change(self, admin, web, make_project, bakery):
        ops = make_project("OPS")
        ClientCompanyProject.objects.create(company=bakery, project=ops)
        admin.make_budget([DESIGN], client_id=str(bakery.id))
        entry = added(admin, web)
        admin.ok("patch", f"time/entries/{entry['id']}/", {"project_id": str(ops.id)})
        rows = admin.ok("get", f"activity/time_entry/{entry['id']}/")["results"]
        assert [row["field"] for row in rows if row["field"]] == ["project"]

    def test_a_list_asks_as_much_for_ten_as_for_one(self, admin, web, person):
        omar = person(projects=[web])

        def count():
            with CaptureQueriesContext(connection) as queries:
                admin.ok("get", f"time/entries/?{MONTH}")
            return len(queries)

        added(omar, web)
        few = count()
        for _ in range(9):
            added(admin, web, user_id=str(omar.user.id))
        assert count() <= few

    def test_someone_who_left_the_project_keeps_their_history(self, admin, web, person):
        omar = person(projects=[web])
        entry = added(omar, web)
        ProjectMember.objects.filter(member=omar.user).update(is_active=False)
        assert omar.call("patch", f"time/entries/{entry['id']}/", {"minutes": 5}).status_code == 404
