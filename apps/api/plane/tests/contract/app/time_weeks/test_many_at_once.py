# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Changing and deleting many entries in one step."""

import time
from datetime import date, timedelta
from uuid import UUID

import pytest
from django.db import connection
from django.test.utils import CaptureQueriesContext

from plane.db.models import Budget, Notification, RecordActivity, Service, TimeChange, TimeEntry
from plane.tests.contract.app.time_weeks.conftest import HOUR, added, decide, send
from plane.utils.modules import turn_off

pytestmark = [pytest.mark.contract, pytest.mark.django_db]
NOT_THEIRS = "You can't change this one."


def change(who, entries, delete=False, **changes):
    ids = [entry["id"] for entry in entries]
    data = {"entry_ids": ids, "delete": True} if delete else {"entry_ids": ids, "changes": changes}
    return who.ok("post", "time/entries/change/", data)


def texts(answer):
    return {row["entry_id"]: row["text"] for row in answer["left_out"]}


def design(budget):
    return budget["lines"][0]["id"]


def build(budget):
    return budget["lines"][1]["id"]


@pytest.fixture(autouse=True)
def today(clock):
    clock("2026-12-22T10:00:00Z")


@pytest.fixture
def budget(admin, web, bakery):
    lines = [
        {"name": "Design", "quantity": "400", "price": "100"},
        {"name": "Build", "quantity": "400", "price": "100"},
    ]
    return admin.make_budget(lines, client_id=str(bakery.id), project_id=str(web.id))


def many(user, item, count):
    TimeEntry.objects.bulk_create(
        TimeEntry(
            issue=item,
            project=item.project,
            workspace=item.workspace,
            work_item="WEB-1 Homepage",
            user=user,
            minutes=10,
            billable_minutes=10,
            is_billable=True,
            date=date(2026, 12, 7) + timedelta(days=number % 14),
            created_by=user,
        )
        for number in range(count)
    )
    return [{"id": str(pk)} for pk in TimeEntry.objects.values_list("id", flat=True)]


class TestTheLineStays:
    """Another work item leaves hours on their line, as long as that one can take them."""

    def lines_of(self, *entries):
        found = TimeEntry.objects.select_related("service").in_bulk([entry["id"] for entry in entries])
        return [getattr(found[UUID(entry["id"])].service, "name", None) for entry in entries]

    def one_by_one(self, who, entries, **changes):
        for entry in entries:
            who.ok("patch", f"time/entries/{entry['id']}/", changes)

    @pytest.mark.parametrize("act", ["many", "one_by_one"])
    def test_hours_without_a_work_item_get_one(self, admin, web, item, budget, act):
        entry = added(admin, web, date="2026-12-15", service_id=design(budget))
        # The line that was used last there is another one
        added(admin, web, date="2026-12-15", service_id=build(budget))
        go = change if act == "many" else self.one_by_one
        go(admin, [entry], issue_id=str(item.id))
        assert self.lines_of(entry) == ["Design"]
        assert admin.budget(budget)["lines"][0]["worked_minutes"] == HOUR
        go(admin, [entry], issue_id=None)
        assert self.lines_of(entry) == ["Design"]

    @pytest.mark.parametrize("act", ["many", "one_by_one"])
    def test_another_work_item(self, admin, web, item, make_item, budget, act):
        entry = added(admin, web, date="2026-12-15", issue_id=str(item.id), service_id=design(budget))
        added(admin, web, date="2026-12-15", issue_id=str(item.id), service_id=build(budget))
        (change if act == "many" else self.one_by_one)(admin, [entry], issue_id=str(make_item(web).id))
        assert self.lines_of(entry) == ["Design"]

    @pytest.mark.parametrize("act", ["many", "one_by_one"])
    def test_a_work_item_with_its_own_line(self, admin, web, item, budget, act):
        entry = added(admin, web, date="2026-12-15", service_id=design(budget))
        admin.ok("put", f"projects/{web.id}/issues/{item.id}/line/", {"service_id": build(budget)})
        (change if act == "many" else self.one_by_one)(admin, [entry], issue_id=str(item.id))
        assert self.lines_of(entry) == ["Build"]

    @pytest.mark.parametrize("act", ["many", "one_by_one"])
    def test_a_line_that_cant_take_it_gives_way(self, admin, web, item, budget, act):
        """The last line they used there, with or without a work item, takes its place."""
        entry = added(admin, web, date="2026-12-15", service_id=design(budget))
        added(admin, web, date="2026-12-15", service_id=build(budget))
        Service.objects.filter(pk=design(budget)).update(closed_at="2026-12-20T10:00:00Z")
        (change if act == "many" else self.one_by_one)(admin, [entry], issue_id=str(item.id))
        assert self.lines_of(entry) == ["Build"]


class TestSpeed:
    def test_five_hundred_in_one_step(self, admin, person, web, item, budget):
        rows = many(person(projects=[web]).user, item, 500)
        started = time.monotonic()
        with CaptureQueriesContext(
            connection,
        ) as queries:
            answer = change(admin, rows, service_id=design(budget))
        assert (answer["changed"], answer["left_out"]) == (500, [])
        assert time.monotonic() - started < 5
        assert len(queries) <= 31, "\n".join(query["sql"][:150] for query in queries)
        assert TimeChange.objects.get().count == 500
        [event] = RecordActivity.objects.filter(record_type="time_change")
        assert (event.verb, event.source) == ("created", "bulk")
        assert not RecordActivity.objects.filter(record_type="time_entry").exists()
        # One message, however many there were
        assert Notification.objects.get().data["params"] == {"name": "Tess Hill", "count": 500}

    @pytest.mark.parametrize("needs_a_yes", [False, True])
    def test_the_same_number_of_queries_for_5_and_50(self, request, admin, item, budget, needs_a_yes):
        if needs_a_yes:
            request.getfixturevalue("approval")
        rows, counts = many(admin.user, item, 55), []
        for part in (rows[:5], rows[5:]):
            with CaptureQueriesContext(connection) as queries:
                assert change(admin, part, service_id=design(budget))["changed"] == len(part)
            counts.append(len(queries))
        # The first time also makes the weeks
        assert counts[1] <= counts[0]


class TestLeftOut:
    def test_each_one_says_why(self, invoiced, admin, person, web, item, budget, approval, make_client, make_project):
        books = make_project("BOO")
        make_client("Books", books)
        approved, billed, elsewhere = (
            added(admin, web, date="2026-12-15"),
            added(admin, web, date="2026-12-21"),
            added(admin, books, date="2026-12-21"),
        )
        finished = added(admin, web, date="2026-12-21")
        done = admin.make_budget([{"name": "Old", "quantity": "4", "price": "1"}], client_id=str(item_client(budget)))
        change(admin, [finished], service_id=design(done))
        Budget.objects.filter(pk=done["id"]).update(state="finished")
        week_id = send(admin)
        assert TimeEntry.objects.get(pk=approved["id"]).approval == "approved", week_id

        invoiced.add(billed["id"])
        everything = [approved, billed, elsewhere, finished]
        assert texts(change(admin, everything, service_id=design(budget))) == {
            billed["id"]: "This is on invoice 12. Take it off to change it.",
            elsewhere["id"]: "This line is for another client or project, or it's closed.",
            finished["id"]: "This budget is finished, so its hours stay as they are. Reopen the budget to change them.",
        }
        left = texts(change(admin, everything, delete=True))
        assert set(left) == {approved["id"], billed["id"], finished["id"]}
        assert left[approved["id"]].endswith("Reopen it to change the hours.")
        assert not TimeEntry.objects.filter(pk=elsewhere["id"]).exists()

    def test_not_theirs(self, admin, person, web, budget):
        omar, ada = person(projects=[web]), person(projects=[web], name="Ada")
        own, other = added(omar, web), added(ada, web)
        answer = change(omar, [own, other], is_billable=False)
        assert (answer["changed"], texts(answer)) == (1, {other["id"]: NOT_THEIRS})
        assert TimeEntry.objects.get(pk=other["id"]).is_billable

    def test_a_project_admin_changes_only_their_projects(self, admin, person, web, make_project):
        ops = make_project("OPS")
        lead = person(projects=[web], project_role=20)
        inside, outside = added(admin, web), added(admin, ops)
        assert texts(change(lead, [inside, outside], is_billable=False)) == {outside["id"]: NOT_THEIRS}

    def test_ids_of_another_workspace_are_left_alone(self, admin, web, other, other_ws):
        entry = TimeEntry.objects.create(
            project=other, user=admin.user, minutes=60, billable_minutes=60, date="2026-12-10"
        )
        own = added(admin, web)
        for delete in (False, True):
            changes = {} if delete else {"is_billable": False}
            answer = change(admin, [own, {"id": str(entry.id)}], delete=delete, **changes)
            assert (answer["changed"], texts(answer)) == (1, {str(entry.id): NOT_THEIRS})
        entry.refresh_from_db()
        assert (entry.billable_minutes, entry.deleted_at) == (60, None)

    def test_a_line_or_work_item_of_another_workspace(self, admin, web, other, other_ws):
        from plane.db.models import Issue

        item = Issue.objects.create(name="South", project=other, workspace=other_ws)
        entry = added(admin, web)
        for changes in ({"issue_id": str(item.id)}, {"service_id": str(item.id)}):
            data = {"entry_ids": [entry["id"]], "changes": changes}
            assert admin.call("post", "time/entries/change/", data).status_code == 404

    def test_a_guest_and_the_module_off(self, ws, admin, person, web):
        entry, guest = added(admin, web), person(role=5)
        data = {"entry_ids": [entry["id"]], "delete": True}
        assert guest.call("post", "time/entries/change/", data).status_code == 403
        turn_off(ws, "time")
        assert admin.call("post", "time/entries/change/", data).status_code == 404
        assert TimeEntry.objects.count() == 1

    def test_nothing_to_do(self, admin, web):
        entry = added(admin, web)
        text = ("Pick what to change, or delete these hours.", "changes")
        assert admin.refused("post", "time/entries/change/", {"entry_ids": [entry["id"]]}) == text
        both = {"entry_ids": [entry["id"]], "delete": True, "changes": {"is_billable": False}}
        assert admin.refused("post", "time/entries/change/", both) == text


def item_client(budget):
    return budget["client_id"] if "client_id" in budget else budget["client"]["id"]


class TestChanging:
    def test_two_clients_never_mix(self, admin, make_project, make_client, make_item, budget, bakery, web):
        """One project for two clients. A line of the one never takes work of the other."""
        books = make_client("Books", web)
        for_bakery, for_books = make_item(web, bakery), make_item(web, books)
        entries = [admin.logged(for_bakery), admin.logged(for_books)]
        answer = change(admin, entries, service_id=design(budget))
        assert list(texts(answer)) == [entries[1]["id"]]
        lines = [TimeEntry.objects.get(pk=entry["id"]).service_id for entry in entries]
        assert [str(line) if line else None for line in lines] == [design(budget), None]

    def test_a_new_work_item_brings_its_project_and_line(
        self, admin, make_project, make_client, make_item, web, budget
    ):
        shop = make_project("SHO")
        books, item = make_client("Books", shop), make_item(shop)
        line = admin.make_budget(
            [{"name": "Shop", "quantity": "10", "price": "50"}], client_id=str(books.id), project_id=str(shop.id)
        )
        entry = added(admin, web)
        change(admin, [entry], issue_id=str(item.id))
        saved = TimeEntry.objects.get()
        assert (saved.project, saved.issue, saved.work_item) == (shop, item, f"SHO-{item.sequence_id} Homepage")
        assert str(saved.service_id) == design(line)
        [row] = TimeChange.objects.get().entries
        assert (row["before"]["project"], row["user_name"]) == ("Project WEB", "Tess Hill")

    def test_only_to_projects_they_are_in(self, admin, person, web, make_project, make_item):
        omar, hidden = person(projects=[web]), make_item(make_project("OPS"))
        entry = added(omar, web)
        data = {"entry_ids": [entry["id"]], "changes": {"issue_id": str(hidden.id)}}
        assert omar.call("post", "time/entries/change/", data).status_code == 404

    def test_someone_who_is_not_on_the_new_project(self, admin, person, web, make_project, make_item):
        item, omar = make_item(make_project("OPS")), person(projects=[web])
        entry = added(omar, web)
        assert texts(change(admin, [entry], issue_id=str(item.id))) == {
            entry["id"]: "Pick someone from this project's team."
        }

    def test_billed_as_worked_and_a_number(self, admin, person, web, bakery):
        omar = person(projects=[web])
        entries = [added(omar, web, minutes=30), added(omar, web, minutes=60)]

        def billed():
            return [TimeEntry.objects.get(pk=entry["id"]).billable_minutes for entry in entries]

        change(admin, entries, billable_minutes=90)
        assert billed() == [90, 90]
        change(admin, entries, billable_minutes="worked")
        assert billed() == [30, 60]
        assert set(texts(change(omar, entries, billable_minutes=90)).values()) == {
            "Ask an admin to change the billed hours."
        }
        change(omar, entries, is_billable=False)
        assert billed() == [0, 0]

    def test_approved_hours_can_change_line_but_not_hours(self, admin, marco, web, budget, approval):
        entry = added(marco, web, date="2026-12-15")
        assert decide(admin, send(marco)).status_code == 200
        assert change(admin, [entry], service_id=design(budget))["changed"] == 1
        saved = TimeEntry.objects.get()
        assert (str(saved.service_id), saved.approval) == (design(budget), "approved")
        assert change(admin, [entry], is_billable=False)["changed"] == 0

    def test_deleting(self, admin, web, budget):
        entries = [added(admin, web, service_id=design(budget)) for _ in range(3)]
        change(admin, entries[:2], delete=True)
        assert TimeEntry.objects.count() == 1
        assert admin.budget(budget)["lines"][0]["worked_minutes"] == HOUR
        row = TimeChange.objects.get()
        assert (row.what, row.count, row.entries[0]["before"]["line"]["name"]) == ("deleted", 2, "Design")

    @pytest.mark.parametrize(
        "when, changed, over", [("stop", 2, []), ("ask", 3, [{"line_name": "Design", "minutes": 30}])]
    )
    def test_a_full_line_takes_what_fits(self, admin, web, bakery, when, changed, over):
        lines = [{"name": "Design", "quantity": "2.5", "price": "100", "when_used_up": when}]
        line = design(admin.make_budget(lines, client_id=str(bakery.id), project_id=str(web.id)))
        # The oldest goes first, whatever the order they were picked in
        entries = [added(admin, web, date=day, service_id=None) for day in ("2026-12-12", "2026-12-10", "2026-12-11")]
        answer = change(admin, entries, service_id=line)
        assert (answer["changed"], answer["over"]) == (changed, over)
        if when == "stop":
            assert list(texts(answer)) == [entries[0]["id"]]

    def test_moving_waiting_hours_tells_the_approver(self, admin, marco, web, approval):
        """What the approver saw isn't what's there anymore."""
        entry = added(marco, web, date="2026-12-15")
        week_id = send(marco)
        version = admin.ok("get", f"time/weeks/{week_id}/")["version"]
        change(marco, [entry], is_billable=False)
        assert TimeEntry.objects.get().approval == "waiting"
        assert decide(admin, week_id, version=version).status_code == 409


class TestReading:
    def test_only_ids(self, admin, person, web, item, bakery, make_project):
        many(admin.user, item, 60)
        outside = added(admin, make_project("OPS"))
        path = "time/entries/?only=ids&start=2026-12-01&end=2026-12-31"
        answer = admin.ok("get", path)
        assert (len(answer["ids"]), answer["total"], sorted(answer)) == (61, 61, ["ids", "total"])
        omar = person(projects=[web])
        own = added(omar, web)
        # Only what they can change
        assert [str(entry_id) for entry_id in omar.ok("get", path)["ids"]] == [own["id"]]
        assert str(admin.ok("get", f"{path}&client=none")["ids"][0]) == outside["id"]

    def test_who_reads_a_change(self, admin, person, web, other_ws):
        omar, ada = person(projects=[web]), person(projects=[web], name="Ada")
        change(omar, [added(omar, web)], is_billable=False)
        row = omar.ok("get", "time/changes/")
        assert (row["total"], row["results"][0]["by"]["name"], row["results"][0]["values"]) == (
            1,
            "Omar Diaz",
            {"is_billable": False},
        )
        assert "entries" not in row["results"][0]
        path = f"time/changes/{row['results'][0]['id']}/"
        assert admin.ok("get", path)["entries"][0]["before"] == {"is_billable": True, "billable_minutes": HOUR}
        assert ada.ok("get", "time/changes/")["total"] == 0
        assert ada.call("get", path).status_code == 404
        assert person(role=5).call("get", path).status_code == 403
        assert admin.get(f"/api/workspaces/southside/{path}").status_code == 404

    def test_saving_twice_adds_nothing(self, admin, web):
        entry = added(admin, web)
        assert change(admin, [entry], is_billable=False)["changed"] == 1
        assert change(admin, [entry], is_billable=False) == {"changed": 0, "left_out": [], "over": []}
        assert TimeChange.objects.count() == 1


class TestWhatWasLeftOut:
    def test_names_it_for_people_who_read_it(self, admin, web, item, person, make_project):
        omar, ada = person(projects=[web]), person(projects=[web], name="Ada")
        call = added(ada, web, note="Call about fonts")
        work = added(ada, web, issue_id=str(item.id))
        hidden = added(admin, make_project("OPS"), note="Salaries")
        rows = {row["entry_id"]: row for row in change(omar, [call, work, hidden], is_billable=False)["left_out"]}
        assert rows[call["id"]] == {
            "entry_id": call["id"],
            "text": NOT_THEIRS,
            "name": "Call about fonts",
            "date": date(2026, 12, 10),
        }
        assert rows[work["id"]]["name"] == "WEB-1 Homepage"
        assert (rows[hidden["id"]]["name"], rows[hidden["id"]]["date"]) == ("", None)

    def test_the_history_names_time_without_a_work_item(self, admin, web):
        change(admin, [added(admin, web, note="Call")], is_billable=False)
        row = admin.ok("get", "time/changes/")["results"][0]
        assert admin.ok("get", f"time/changes/{row['id']}/")["entries"][0]["work_item"] == "Call"


class TestOtherPlaces:
    def test_time_put_on_a_budget_says_it_changed(self, admin, web, budget):
        entry = added(admin, web, service_id=None)
        before = TimeEntry.objects.get().updated_at
        data = {"service_id": design(budget), "entry_ids": [entry["id"]]}
        admin.ok("post", f"budgets/{budget['id']}/unplaced/", data)
        placed = TimeEntry.objects.get()
        assert placed.updated_at > before
        assert admin.call("delete", f"budgets/{budget['id']}/").status_code == 204
        assert TimeEntry.objects.get().updated_at > placed.updated_at

    def test_invoiced_time_stays_off_a_budget(self, invoiced, admin, web, budget):
        entry = added(admin, web, service_id=None)
        invoiced.add(entry["id"])
        data = {"service_id": design(budget), "entry_ids": [entry["id"]]}
        text, _ = admin.refused("post", f"budgets/{budget['id']}/unplaced/", data)
        assert text == "This is on invoice 12. Take it off to change it."
        assert TimeEntry.objects.get().service_id is None
