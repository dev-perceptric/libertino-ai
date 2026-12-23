# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

# The imported fixtures are used by name
# ruff: noqa: F401, F811

"""Changing many work items at once, and undoing it."""

import json
from datetime import date, timedelta
from unittest import mock

import pytest
from django.core import mail
from django.db import connection
from django.test.utils import CaptureQueriesContext
from django.utils import timezone

from plane.bgtasks.bulk_change_task import tell_clients_about_bulk_change
from plane.db.models import (
    BulkChange,
    ClientCompanyProject,
    ClientWorkItem,
    Cycle,
    CycleIssue,
    Issue,
    IssueActivity,
    IssueAssignee,
    IssueComment,
    IssueLabel,
    IssueSubscriber,
    Label,
    Module,
    ModuleIssue,
    Project,
    ReviewRound,
    State,
)
from plane.tests.northside import (
    BASE,
    PORTAL,
    add_comment,
    add_contact,
    add_item,
    add_project,
    admin,
    at_once,
    bakery,
    brand,
    cleo,
    client_for,
    dana,
    eager,
    lumen,
    make_company,
    make_project,
    ops,
    other_ws,
    person,
    send_review,
    share,
    state_of,
    web,
    ws,
)
from plane.utils.bulk_changes import SetFields, run_bulk_change, run_undo

pytestmark = [pytest.mark.contract, pytest.mark.django_db]

URL = f"{BASE}/bulk-changes/"
TASK = "plane.bgtasks.bulk_change_task.run_bulk_change_task"
UNDO_TASK = "plane.bgtasks.bulk_change_task.undo_bulk_change_task"
ACTIVITY = "plane.utils.bulk_changes.issue_activity"


@pytest.fixture
def run(django_capture_on_commit_callbacks):
    """Send a request and let what waits for the commit happen."""

    def send(client, data, url=URL):
        with django_capture_on_commit_callbacks(execute=True):
            return client.post(url, data, format="json")

    return send


@pytest.fixture
def set_values(run):
    def send(user, items, /, **values):
        ids = [str(getattr(item, "id", item)) for item in items]
        return run(user, {"kind": "set", "issue_ids": ids, "values": values})

    return send


@pytest.fixture
def items(web):
    return [add_item(web, f"Page {number}") for number in range(3)]


@pytest.fixture
def activity():
    with mock.patch(ACTIVITY) as task:
        yield task


def reasons(response):
    data = response.data.get("change") or response.data.get("preview") or response.data
    return {row["reason"]: row["count"] for row in data["skipped"]}


def people_on(issue):
    return set(IssueAssignee.objects.filter(issue=issue).values_list("assignee_id", flat=True))


def labels_on(issue):
    return set(IssueLabel.objects.filter(issue=issue).values_list("label__name", flat=True))


def modules_on(issue):
    return set(ModuleIssue.objects.filter(issue=issue).values_list("module__name", flat=True))


def cycle_of(issue):
    return CycleIssue.objects.filter(issue=issue).values_list("cycle__name", flat=True).first()


def add_cycle(project, name, days=7, **fields):
    now = timezone.now()
    return Cycle.objects.create(
        name=name,
        project=project,
        owned_by=project.workspace.owner,
        start_date=now - timedelta(days=14),
        end_date=now + timedelta(days=days),
        **fields,
    )


def label(project, name):
    return Label.objects.create(name=name, project=project, workspace=project.workspace)


class TestSetting:
    def test_sets_every_field(self, admin, set_values, web, items, bakery, person):
        ana = person(projects=[web])
        urgent, module = label(web, "Urgent"), Module.objects.create(name="Launch", project=web)
        IssueLabel.objects.create(issue=items[0], label=label(web, "Old"), project=web)
        cycle, done = add_cycle(web, "Sprint 1"), state_of(web, "completed")
        response = set_values(
            admin,
            items,
            state_id=str(done.id),
            priority="high",
            start_date="2026-12-20",
            target_date="2027-01-15",
            people={"ids": [str(ana.id)], "mode": "add"},
            labels={"ids": [str(urgent.id)], "mode": "replace"},
            modules={"ids": [str(module.id)], "mode": "add"},
            cycle_id=str(cycle.id),
            client={"is_shared": True, "company_id": str(bakery.id)},
        )
        assert response.status_code == 201, response.data
        change = response.data["change"]
        assert {key: change[key] for key in ("kind", "state", "total", "changed", "kept", "error", "skipped")} == {
            "kind": "set", "state": "done", "total": 3, "changed": 3, "kept": 0, "error": "", "skipped": [],
        }  # fmt: skip
        assert 28 <= change["undo_seconds_left"] <= 30
        for issue in items:
            issue.refresh_from_db()
            assert (issue.state_id, issue.priority) == (done.id, "high")
            assert (issue.start_date, issue.target_date) == (date(2026, 12, 20), date(2027, 1, 15))
            assert issue.updated_by_id == web.workspace.owner_id
            assert people_on(issue) == {ana.id} and labels_on(issue) == {"Urgent"}
            assert modules_on(issue) == {"Launch"} and cycle_of(issue) == "Sprint 1"
            assert ClientWorkItem.objects.get(issue=issue, is_shared=True).company_id == bakery.id

    def test_completed_at_follows_the_state(self, admin, set_values, web, items):
        set_values(admin, items, state_id=str(state_of(web, "completed").id))
        assert Issue.objects.filter(completed_at__isnull=False).count() == 3
        set_values(admin, items, state_id=str(state_of(web, "started").id))
        assert Issue.objects.filter(completed_at__isnull=False).count() == 0

    def test_adding_keeps_the_others_and_replacing_can_clear(self, admin, set_values, web, items, person):
        ana, ben = person(projects=[web]), person(projects=[web])
        IssueAssignee.objects.create(issue=items[0], assignee=ana, project=web)
        set_values(admin, items, people={"ids": [str(ben.id)], "mode": "add"})
        assert [people_on(issue) for issue in items] == [{ana.id, ben.id}, {ben.id}, {ben.id}]
        set_values(admin, items, people={"ids": [], "mode": "replace"})
        assert not IssueAssignee.objects.exists()

    def test_dates_and_cycle_can_be_cleared(self, admin, set_values, web, items):
        cycle = add_cycle(web, "Sprint 1")
        CycleIssue.objects.create(issue=items[0], cycle=cycle, project=web)
        Issue.objects.filter(pk=items[0].id).update(target_date="2026-12-31")
        response = set_values(admin, items, target_date=None, cycle_id=None)
        assert (response.data["change"]["changed"], reasons(response)) == (1, {"unchanged": 2})
        items[0].refresh_from_db()
        assert items[0].target_date is None and cycle_of(items[0]) is None

    def test_an_item_moves_from_one_cycle_to_another(self, admin, set_values, web, items):
        CycleIssue.objects.create(issue=items[0], cycle=add_cycle(web, "Sprint 1"), project=web)
        set_values(admin, items, cycle_id=str(add_cycle(web, "Sprint 2").id))
        assert [cycle_of(issue) for issue in items] == ["Sprint 2"] * 3
        assert CycleIssue.objects.count() == 3

    def test_mixed_projects(self, admin, set_values, web, brand, items):
        mixed = [items[0], add_item(brand)]
        assert set_values(admin, mixed, priority="low").data["change"]["changed"] == 2
        response = set_values(admin, mixed, state_id=str(state_of(web, "started").id))
        assert response.status_code == 400
        assert response.data["error"] == "Pick work items from one project to change this."

    def test_wrong_dates_are_skipped(self, admin, set_values, items):
        Issue.objects.filter(pk=items[0].id).update(start_date="2027-02-01")
        response = set_values(admin, items, target_date="2027-01-15")
        assert (response.data["change"]["changed"], reasons(response)) == (2, {"wrong_dates": 1})
        row = response.data["change"]["skipped"][0]["items"][0]
        assert row == {"id": str(items[0].id), "key": f"WEB-{items[0].sequence_id}", "name": "Page 0"}

    def test_duplicates_count_once(self, admin, set_values, items):
        assert set_values(admin, [items[0], items[0]], priority="low").data["change"]["total"] == 1

    def test_nothing_left(self, admin, set_values, items):
        response = set_values(admin, items, priority="none")
        assert response.status_code == 400
        assert response.data["error"] == "None of these work items can be changed."
        assert reasons(response) == {"unchanged": 3} and not BulkChange.objects.exists()


class TestSharing:
    def test_who_the_item_is_for_is_never_guessed(self, admin, set_values, web, items, bakery, lumen):
        ClientCompanyProject.objects.create(company=lumen, project=web)
        response = set_values(admin, items, client={"is_shared": True})
        assert (response.status_code, reasons(response)) == (400, {"pick_client": 3})

    def test_only_with_clients_on_the_project(self, admin, set_values, brand, items, bakery, lumen):
        mixed = [items[0], add_item(brand)]
        response = set_values(admin, mixed, client={"is_shared": True, "company_id": str(bakery.id)})
        assert (response.data["change"]["changed"], reasons(response)) == (1, {"client_not_on_project": 1})
        assert not ClientWorkItem.objects.filter(company=lumen).exists()

    def test_what_a_client_took_part_in_stays_theirs(self, admin, ws, set_values, web, bakery, lumen):
        ClientCompanyProject.objects.create(company=lumen, project=web)
        reviewed, asked, talked, free = [add_item(web, name) for name in ("Reviewed", "Asked", "Talked", "Free")]
        send_review(share(reviewed, bakery), decision="approved")
        share(asked, bakery, is_request=True)
        share(talked, bakery)
        add_comment(talked, ws.owner, access="EXTERNAL")
        share(free, bakery)
        data = {"is_shared": True, "company_id": str(lumen.id)}
        response = set_values(admin, [reviewed, asked, talked, free], client=data)
        assert reasons(response) == {"client_reviewed": 1, "client_request": 1, "client_commented": 1}
        assert [row.issue_id for row in ClientWorkItem.objects.filter(company=lumen)] == [free.id]

    def test_what_a_deleted_client_wrote_stays_away_from_the_next(
        self, admin, ws, set_values, web, bakery, lumen, cleo, dana
    ):
        """One at a time, in bulk, and as existing work of a new client."""
        ClientCompanyProject.objects.create(company=lumen, project=web)
        one, many = add_item(web, "One"), add_item(web, "Many")
        for issue in (one, many):
            share(issue, bakery)
            add_comment(issue, cleo, "Only for you", access="EXTERNAL")
            add_comment(issue, ws.owner, "Here is your price", access="EXTERNAL")
        other = add_item(web, "Of Lumen")
        share(other, lumen)
        add_comment(other, dana, "From Lumen", access="EXTERNAL")
        assert admin.delete(f"{BASE}/clients/{bakery.id}/").status_code == 204
        ClientWorkItem.objects.filter(company=bakery).delete()
        data = {"is_shared": True, "company_id": str(lumen.id)}
        assert set_values(admin, [many], client=data).status_code == 201
        url = f"{BASE}/projects/{web.id}/issues/{one.id}/client/"
        assert admin.patch(url, data, format="json").status_code == 200
        portal = client_for(dana)
        rows = {row["name"]: row["id"] for row in portal.get(f"{PORTAL}/items/").data}
        assert set(rows) == {"One", "Many", "Of Lumen"}
        texts = {name: portal.get(f"{PORTAL}/items/{row_id}/").data["comments"] for name, row_id in rows.items()}
        assert (texts["One"], texts["Many"], len(texts["Of Lumen"])) == ([], [], 1)
        # The team can still read them
        assert IssueComment.objects.filter(issue__in=[one, many], access="INTERNAL").count() == 4

    def test_unsharing(self, admin, set_values, web, items, bakery):
        send_review(share(items[0], bakery))
        share(items[1], bakery, is_request=True)
        response = set_values(admin, items, client={"is_shared": False})
        assert reasons(response) == {"client_request": 1, "unchanged": 1}
        assert ClientWorkItem.objects.get(issue=items[0]).is_shared is False
        assert not ReviewRound.objects.exists()

    def test_sharing_with_an_archived_client_is_refused(self, admin, set_values, items, bakery):
        admin.post(f"{BASE}/clients/{bakery.id}/archive/")
        response = set_values(admin, items, client={"is_shared": True, "company_id": str(bakery.id)})
        assert (response.status_code, response.data["error"]) == (400, "Pick a client of this project.")


class TestAccess:
    def test_member_changes_only_what_they_may(self, ws, set_values, web, brand, ops, person):
        user = person(projects=[web])
        for project, seen in ((brand, True), (ops, False)):
            Project.objects.filter(pk=project.id).update(guest_view_all_features=seen)
            project.project_projectmember.create(project=project, member=user, role=5)
        secret = add_item(add_project(ws, "SEC"))
        chosen = [
            add_item(web),
            add_item(brand, "Mine", by=user),
            add_item(brand, "Theirs"),
            add_item(ops, "Hidden from guests"),
            secret,
        ]
        response = set_values(client_for(user), chosen, priority="high")
        assert response.data["change"]["changed"] == 2
        assert reasons(response) == {"no_access": 1, "gone": 2}
        assert "Hidden" not in json.dumps(response.data, default=str)
        assert set(Issue.objects.filter(priority="high").values_list("name", flat=True)) == {"Homepage", "Mine"}

    def test_guests_of_a_project_cannot_share_even_their_own(self, set_values, web, bakery, person):
        user = person()
        web.project_projectmember.create(project=web, member=user, role=5)
        own = add_item(web, by=user)
        response = set_values(client_for(user), [own], client={"is_shared": True})
        assert (response.status_code, reasons(response)) == (400, {"no_access": 1})

    def test_guests_clients_and_strangers_are_refused(self, set_values, web, items, person, cleo, other_ws):
        for user in (person(role=5, projects=[web]), cleo, other_ws.owner):
            assert set_values(client_for(user), items, priority="low").status_code == 403
            assert client_for(user).get(URL).status_code == 403

    def test_foreign_ids_only_count(self, admin, set_values, items, other_ws):
        response = set_values(admin, [items[0], other_ws.item, "nonsense"], priority="low")
        row = response.data["change"]["skipped"][0]
        assert (row["reason"], row["count"], row["items"]) == ("gone", 2, [])
        other_ws.item.refresh_from_db()
        assert other_ws.item.priority == "none"

    @pytest.mark.parametrize("where", ["another project", "another workspace"])
    def test_ids_from_elsewhere_are_refused(self, admin, ws, set_values, items, brand, other_ws, person, where):
        project = brand if where == "another project" else other_ws.project
        user = person(projects=[brand]) if where == "another project" else other_ws.owner
        company = other_ws.company
        module = Module.objects.create(name="Elsewhere", project=project)
        for error, values in {
            "Pick a state from this project.": {"state_id": str(state_of(project, "started").id)},
            "Pick labels from this project.": {"labels": {"ids": [str(label(project, "X").id)], "mode": "add"}},
            "Pick modules from this project.": {"modules": {"ids": [str(module.id)], "mode": "add"}},
            "Pick a cycle from this project.": {"cycle_id": str(add_cycle(project, "X").id)},
            "Pick people who are on these projects.": {"people": {"ids": [str(user.id)], "mode": "add"}},
            "Pick a client of this project.": {"client": {"is_shared": True, "company_id": str(company.id)}},
        }.items():
            response = set_values(admin, items, priority="low", **values)
            assert (response.status_code, response.data["error"]) == (400, error)
        assert not BulkChange.objects.exists() and not Issue.objects.filter(priority="low").exists()

    def test_people_need_to_be_members(self, admin, set_values, web, items, person):
        guest = person(role=5, projects=[web])
        response = set_values(admin, items, people={"ids": [str(guest.id)], "mode": "add"})
        assert response.status_code == 400

    def test_what_cannot_change(self, admin, ws, set_values, web, brand, items):
        triage = State.all_state_objects.create(name="Triage", group="triage", project=web, workspace=ws)
        Issue.objects.filter(pk=items[0].id).update(state=triage)
        Issue.objects.filter(pk=items[1].id).update(archived_at=timezone.now())
        closed = add_item(brand)
        Project.objects.filter(pk=brand.id).update(archived_at=timezone.now())
        response = set_values(admin, [*items, closed], priority="low")
        assert (response.data["change"]["changed"], reasons(response)) == (1, {"in_intake": 1, "archived": 2})

    def test_progress_is_private(self, admin, set_values, items, person):
        change = set_values(admin, items, priority="low").data["change"]
        assert admin.get(f"{URL}{change['id']}/").data["change"]["id"] == change["id"]
        assert admin.get(URL).data["change"]["id"] == change["id"]
        other = client_for(person(role=20))
        assert other.get(f"{URL}{change['id']}/").status_code == 404
        assert other.get(URL).data == {"change": None}

    def test_workspaces_stay_apart(self, admin, ws, set_values, run, items, other_ws):
        """Someone in both workspaces changes one at a time."""
        from plane.tests.factories import ProjectMemberFactory, WorkspaceMemberFactory

        WorkspaceMemberFactory(workspace=other_ws, member=ws.owner, role=20)
        ProjectMemberFactory(project=other_ws.project, workspace=other_ws, member=ws.owner, role=20)
        response = set_values(admin, [items[0], other_ws.item], priority="low")
        assert (response.data["change"]["changed"], reasons(response)) == (1, {"gone": 1})
        change_id = response.data["change"]["id"]
        assert admin.get(f"/api/workspaces/southside/bulk-changes/{change_id}/").status_code == 404
        assert admin.get("/api/workspaces/southside/bulk-changes/").data == {"change": None}


class TestLimits:
    @pytest.mark.parametrize(
        "ids, error",
        [
            ([], "Select at least one work item."),
            (None, "Select at least one work item."),
            ("abc", "Select at least one work item."),
            ([str(number) for number in range(1001)], "You can change up to 1,000 work items at a time."),
        ],
    )
    def test_how_many(self, admin, run, ids, error):
        response = run(admin, {"kind": "set", "issue_ids": ids, "values": {"priority": "low"}})
        assert (response.status_code, response.data["error"]) == (400, error)

    @pytest.mark.parametrize(
        "values",
        [
            None, {}, [], {"name": "x"}, {"priority": "highest"}, {"priority": ["low"]}, {"state_id": None},
            {"start_date": "soon"}, {"start_date": 5}, {"people": []}, {"people": {"ids": "x", "mode": "add"}},
            {"people": {"ids": [], "mode": "add"}}, {"labels": {"ids": ["x"], "mode": "add"}}, {"cycle_id": "x"},
            {"modules": {"ids": [], "mode": "remove"}}, {"client": True}, {"client": {"is_shared": "yes"}},
            {"start_date": "2027-02-01", "target_date": "2027-01-01"},
        ],
    )  # fmt: skip
    def test_values_that_make_no_sense(self, admin, run, items, values):
        response = run(admin, {"kind": "set", "issue_ids": [str(items[0].id)], "values": values})
        assert response.status_code == 400 and response.data["error"]
        assert not BulkChange.objects.exists()

    def test_unknown_kind(self, admin, run, items):
        assert run(admin, {"kind": "delete", "issue_ids": [str(items[0].id)]}).status_code == 400

    @pytest.mark.parametrize("fields, error", [({"days": -1}, "has ended"), ({"archived_at": True}, "Pick a cycle")])
    def test_finished_cycles(self, admin, set_values, web, items, fields, error):
        if "archived_at" in fields:
            fields = {"archived_at": timezone.now()}
        response = set_values(admin, items, cycle_id=str(add_cycle(web, "Old", **fields).id))
        assert response.status_code == 400 and error in response.data["error"]


class TestTellingOthers:
    def test_history_is_marked_as_bulk(self, admin, set_values, web, items, activity, person):
        ana = person(projects=[web])
        set_values(admin, items, priority="high", people={"ids": [str(ana.id)], "mode": "add"})
        assert activity.delay.call_count == 3
        call = activity.delay.call_args_list[0].kwargs
        assert call["type"] == "issue.activity.updated" and call["notification"] is False
        assert json.loads(call["requested_data"]) == {
            "priority": "high", "assignee_ids": [str(ana.id)], "_source": "bulk",
        }  # fmt: skip
        assert json.loads(call["current_instance"]) == {"priority": "none", "assignee_ids": []}

    def test_history_reads_like_a_single_change(self, admin, set_values, web, items, eager):
        module = Module.objects.create(name="Launch", project=web)
        CycleIssue.objects.create(issue=items[0], cycle=add_cycle(web, "Sprint 1"), project=web)
        set_values(
            admin,
            items[:2],
            state_id=str(state_of(web, "started").id),
            target_date="2027-01-15",
            labels={"ids": [str(label(web, "Urgent").id)], "mode": "add"},
            modules={"ids": [str(module.id)], "mode": "add"},
            cycle_id=str(add_cycle(web, "Sprint 2").id),
        )
        rows = IssueActivity.objects.filter(issue=items[0]).values_list("field", "old_value", "new_value")
        assert set(rows) == {
            ("state", "Backlog", "Doing"),
            ("target_date", "", "2027-01-15"),
            ("labels", "", "Urgent"),
            ("modules", "", "Launch"),
            ("cycles", "Sprint 1", "Sprint 2"),
        }
        assert ("cycles", "", "Sprint 2") in set(
            IssueActivity.objects.filter(issue=items[1]).values_list("field", "old_value", "new_value")
        )

    def test_webhooks_go_on(self, admin, set_values, items):
        with mock.patch("plane.utils.bulk_changes.model_activity") as webhook:
            set_values(admin, items, priority="high")
        assert webhook.delay.call_count == 3
        assert webhook.delay.call_args.kwargs["requested_data"] == {"priority": "high"}

    def test_no_client_email_from_each_item(self, admin, set_values, web, bakery, cleo, items, eager):
        for issue in items:
            share(issue, bakery, is_request=True, requested_by=cleo)
        set_values(admin, items, state_id=str(state_of(web, "completed").id))
        assert mail.outbox == []

    def test_people_hear_how_much_they_got(self, admin, ws, set_values, web, items, person):
        ana = person(projects=[web])
        IssueAssignee.objects.create(issue=items[0], assignee=ana, project=web)
        with mock.patch("plane.utils.bulk_changes.notify") as notify:
            set_values(admin, items, people={"ids": [str(ana.id), str(ws.owner_id)], "mode": "add"})
        # Not about what they had already, and not to who did it
        assert notify.call_count == 1
        assert notify.call_args.args == ([ana],)
        assert notify.call_args.kwargs["params"] == {"count": 2}

    def test_whoever_shares_hears_the_client(self, admin, ws, set_values, items, bakery):
        set_values(admin, items, client={"is_shared": True})
        assert IssueSubscriber.objects.filter(subscriber=ws.owner).count() == 3


class TestBackground:
    def test_a_big_change_runs_later(self, admin, set_values, web):
        many = [add_item(web, f"Page {number}") for number in range(60)]
        with mock.patch(TASK) as task:
            response = set_values(admin, many, priority="high")
        assert response.status_code == 202
        change = response.data["change"]
        assert (change["state"], change["total"], change["changed"]) == ("waiting", 60, 0)
        task.delay.assert_called_once_with(change["id"])
        run_bulk_change(change["id"])
        run_bulk_change(change["id"])
        change = admin.get(f"{URL}{change['id']}/").data["change"]
        assert (change["state"], change["changed"]) == ("done", 60)
        assert Issue.objects.filter(priority="high").count() == 60

    def test_what_changed_while_it_waited(self, ws, set_values, web, person):
        """Access and work items are looked at again when it's their turn."""
        user = person(projects=[web])
        many = [add_item(web, f"Page {number}") for number in range(60)]
        with mock.patch(TASK):
            change = set_values(client_for(user), many, priority="high").data["change"]
        Issue.objects.filter(pk=many[0].id).update(archived_at=timezone.now())
        many[1].delete()
        run_bulk_change(change["id"])
        data = client_for(user).get(f"{URL}{change['id']}/").data
        assert (data["change"]["total"], data["change"]["changed"]) == (60, 58)
        assert reasons(mock.Mock(data=data)) == {"archived": 1, "gone": 1}

        with mock.patch(TASK):
            change = set_values(client_for(user), many, priority="low").data["change"]
        web.project_projectmember.filter(member=user).update(is_active=False)
        run_bulk_change(change["id"])
        assert not Issue.objects.filter(priority="low").exists()

    def test_queries_stay_flat(self, admin, set_values, web, bakery, person):
        """What it takes per work item doesn't grow with the number of work items."""
        ana = person(projects=[web])
        counts = []
        for size in (60, 120):
            many = [add_item(web, f"Page {number}") for number in range(size)]
            with mock.patch(TASK):
                change = set_values(
                    admin,
                    many,
                    priority="high",
                    people={"ids": [str(ana.id)], "mode": "add"},
                    client={"is_shared": True},
                ).data["change"]
            with CaptureQueriesContext(connection) as queries:
                run_bulk_change(change["id"])
            counts.append(len(queries))
        # One save for each work item, the rest is per 50
        assert counts[0] <= 60 + 2 * 40
        assert counts[1] <= counts[0] * 2


class TestMovingDates:
    @pytest.fixture
    def move(self, run):
        def send(user, items, /, days=7, part="both", **more):
            ids = [str(item.id) for item in items]
            return run(user, {"kind": "move_dates", "issue_ids": ids, "days": days, "part": part, **more})

        return send

    @pytest.fixture
    def dated(self, web):
        return add_item(web, "Homepage design", start_date=date(2026, 12, 20), target_date=date(2026, 12, 28))

    @pytest.mark.parametrize(
        "days, part, start, due",
        [
            (7, "both", "2026-12-27", "2027-01-04"),
            (-2, "both", "2026-12-18", "2026-12-26"),
            (14, "due", "2026-12-20", "2027-01-11"),
        ],
    )
    def test_moved_dates(self, admin, move, dated, days, part, start, due):
        assert move(admin, [dated], days, part).data["change"]["changed"] == 1
        dated.refresh_from_db()
        assert (str(dated.start_date), str(dated.target_date)) == (start, due)

    def test_what_has_no_date_to_move(self, admin, move, web, dated):
        only_due = add_item(web, target_date=date(2026, 12, 28))
        only_start = add_item(web, start_date=date(2026, 12, 20))
        assert reasons(move(admin, [only_due, only_start, add_item(web)], 7)) == {"no_dates": 1}
        only_due.refresh_from_db()
        assert (only_due.start_date, str(only_due.target_date)) == (None, "2027-01-04")
        assert reasons(move(admin, [dated, only_start], 7, "due")) == {"no_dates": 1}

    def test_the_end_stays_after_the_start(self, admin, move, dated):
        response = move(admin, [dated], -9, "due")
        assert (response.status_code, reasons(response)) == (400, {"wrong_dates": 1})

    def test_dates_that_do_not_exist(self, admin, move, web):
        issue = add_item(web, target_date=date(9999, 12, 30))
        assert reasons(move(admin, [issue], 7)) == {"wrong_dates": 1}

    def test_preview_changes_nothing(self, admin, move, web, dated, activity):
        response = move(admin, [dated, add_item(web)], preview=True)
        assert response.status_code == 200
        assert response.data["preview"] == {
            "total": 2,
            "will_change": 1,
            "skipped": [{"reason": "no_dates", "count": 1, "items": mock.ANY}],
            "items": [
                {
                    "id": str(dated.id),
                    "key": f"WEB-{dated.sequence_id}",
                    "name": "Homepage design",
                    "start_date": "2026-12-20",
                    "target_date": "2026-12-28",
                    "new_start_date": "2026-12-27",
                    "new_target_date": "2027-01-04",
                }
            ],
        }
        dated.refresh_from_db()
        assert str(dated.start_date) == "2026-12-20"
        assert not BulkChange.objects.exists() and not activity.delay.called

    def test_preview_shows_200_rows(self, admin, move, web):
        many = [add_item(web, f"Page {number}", target_date=date(2026, 12, 28)) for number in range(210)]
        preview = move(admin, many, preview=True).data["preview"]
        assert (len(preview["items"]), preview["will_change"]) == (200, 210)

    @pytest.mark.parametrize("days", [0, "7", None, 3651, -3651, 1.5, True])
    def test_days_that_make_no_sense(self, admin, move, dated, days):
        assert move(admin, [dated], days).status_code == 400

    def test_unknown_part(self, admin, move, dated):
        assert move(admin, [dated], 7, "start").status_code == 400

    def test_preview_of_new_values(self, admin, run, web, dated):
        response = run(
            admin,
            {"kind": "set", "issue_ids": [str(dated.id)], "values": {"priority": "low"}, "preview": True},
        )
        assert response.data["preview"] == {"total": 1, "will_change": 1, "skipped": []}
        assert not BulkChange.objects.exists()


def everything(items):
    """All a bulk change can touch, to compare before and after."""
    return [
        (
            Issue.objects.filter(pk=item.pk)
            .values("state_id", "priority", "start_date", "target_date", "completed_at")
            .get(),
            people_on(item),
            labels_on(item),
            modules_on(item),
            cycle_of(item),
            list(ClientWorkItem.objects.filter(issue=item).values("id", "company_id", "is_shared")),
            list(ReviewRound.objects.filter(client_item__issue=item).values("id", "decision")),
        )
        for item in items
    ]


class TestUndo:
    @pytest.fixture
    def undo(self, run):
        return lambda user, change: run(user, {}, f"{URL}{change['id']}/undo/")

    @pytest.fixture
    def rich(self, ws, web, items, bakery, person):
        """Work items that already have something of everything."""
        ana = person(projects=[web])
        Issue.objects.filter(pk=items[0].id).update(start_date="2026-12-01", target_date="2026-12-31")
        items[1].state = state_of(web, "completed")
        items[1].save()
        IssueAssignee.objects.create(issue=items[0], assignee=ana, project=web)
        IssueLabel.objects.create(issue=items[0], label=label(web, "Old"), project=web)
        old = Module.objects.create(name="Old module", project=web)
        ModuleIssue.objects.create(issue=items[0], module=old, project=web)
        CycleIssue.objects.create(issue=items[0], cycle=add_cycle(web, "Sprint 1"), project=web)
        send_review(share(items[0], bakery), sent_by=ws.owner)
        share(items[1], bakery, is_shared=False)
        return items

    def test_undo_puts_everything_back(self, admin, ws, set_values, undo, web, rich, bakery):
        module = Module.objects.create(name="Launch", project=web)
        before = everything(rich)
        values = {
            "state_id": str(state_of(web, "started").id),
            "priority": "high",
            "start_date": None,
            "target_date": "2027-01-15",
            "people": {"ids": [str(ws.owner_id)], "mode": "replace"},
            "labels": {"ids": [str(label(web, "Urgent").id)], "mode": "replace"},
            "modules": {"ids": [str(module.id)], "mode": "replace"},
            "cycle_id": str(add_cycle(web, "Sprint 2").id),
        }
        for client in ({"is_shared": False}, {"is_shared": True}):
            change = set_values(admin, rich, **values, client=client).data["change"]
            assert change["changed"] == 3 and everything(rich) != before
            response = undo(admin, change)
            assert response.status_code == 200
            data = response.data["change"]
            assert (data["state"], data["kept"], data["undo_seconds_left"]) == ("undone", 0, 0)
            assert everything(rich) == before

    def test_undo_of_moved_dates(self, admin, run, undo, rich):
        before = everything(rich)
        data = {"kind": "move_dates", "issue_ids": [str(rich[0].id)], "days": 7, "part": "both"}
        undo(admin, run(admin, data).data["change"])
        assert everything(rich) == before

    def test_later_edits_stay(self, admin, set_values, undo, web, items, person):
        ana = person(projects=[web])
        done = state_of(web, "completed")
        change = set_values(
            admin, items, state_id=str(done.id), priority="high", people={"ids": [str(ana.id)], "mode": "add"}
        ).data["change"]
        Issue.objects.filter(pk=items[0].id).update(priority="low")
        # Someone saved the people of the second one again, which makes new rows
        IssueAssignee.objects.filter(issue=items[1]).delete()
        IssueAssignee.objects.create(issue=items[1], assignee=ana, project=web)
        response = undo(admin, change)
        assert response.data["change"]["kept"] == 2
        for issue in items:
            issue.refresh_from_db()
        assert [issue.priority for issue in items] == ["low", "none", "none"]
        assert {issue.state.group for issue in items} == {"backlog"}
        assert [people_on(issue) for issue in items] == [set(), {ana.id}, set()]

    def test_what_the_client_did_since_stays(self, admin, ws, set_values, undo, items, bakery):
        change = set_values(admin, items, client={"is_shared": True}).data["change"]
        row = ClientWorkItem.objects.get(issue=items[0])
        send_review(row, decision="approved")
        assert undo(admin, change).data["change"]["kept"] == 1
        assert [item.issue_id for item in ClientWorkItem.objects.all()] == [items[0].id]

    def test_a_review_does_not_come_back_for_another_client(self, admin, set_values, undo, web, items, bakery, lumen):
        ClientCompanyProject.objects.create(company=lumen, project=web)
        row = share(items[0], bakery)
        send_review(row)
        change = set_values(admin, items[:1], client={"is_shared": False}).data["change"]
        ClientWorkItem.objects.filter(pk=row.pk).update(company=lumen)
        assert undo(admin, change).data["change"]["kept"] == 1
        assert ClientWorkItem.objects.get().is_shared is False and not ReviewRound.objects.exists()

    def test_dates_go_back_together_or_not_at_all(self, admin, run, set_values, undo, web):
        moved = [add_item(web, name, start_date="2027-03-01", target_date="2027-03-10") for name in ("Early", "Late")]
        ids = [str(issue.id) for issue in moved]
        change = run(admin, {"kind": "move_dates", "issue_ids": ids, "days": -28, "part": "both"}).data["change"]
        Issue.objects.filter(pk=moved[0].pk).update(target_date="2027-02-20")
        Issue.objects.filter(pk=moved[1].pk).update(target_date="2027-04-20")
        assert undo(admin, change).data["change"]["kept"] == 2
        dates = Issue.objects.filter(id__in=ids).order_by("name").values_list("start_date", "target_date")
        assert list(dates) == [
            (date(2027, 2, 1), date(2027, 2, 20)),
            # The start still fits here, so it does go back
            (date(2027, 3, 1), date(2027, 4, 20)),
        ]

    def test_only_what_they_may_still_change(self, set_values, undo, web, brand, person):
        user = person(projects=[web, brand])
        left, stayed = add_item(web), add_item(brand)
        change = set_values(client_for(user), [left, stayed], priority="high").data["change"]
        web.project_projectmember.filter(member=user).update(is_active=False)
        response = undo(client_for(user), change)
        assert (response.status_code, response.data["change"]["kept"]) == (200, 1)
        assert dict(Issue.objects.values_list("id", "priority")) == {left.id: "high", stayed.id: "none"}

    def test_a_guest_since_cannot_undo_sharing(self, set_values, undo, web, bakery, person):
        user = person(projects=[web])
        own = add_item(web, by=user)
        change = set_values(client_for(user), [own], client={"is_shared": True}).data["change"]
        web.project_projectmember.filter(member=user).update(role=5)
        assert undo(client_for(user), change).data["change"]["kept"] == 1
        assert ClientWorkItem.objects.get().is_shared is True

    def test_a_newer_version_and_cycle_stay(self, admin, set_values, undo, web, rich):
        change = set_values(admin, rich, cycle_id=None, client={"is_shared": False}).data["change"]
        row = ClientWorkItem.objects.get(issue=rich[0])
        ClientWorkItem.objects.filter(pk=row.pk).update(is_shared=True)
        newer = send_review(row, version=2)
        CycleIssue.objects.create(issue=rich[0], cycle=add_cycle(web, "Sprint 3"), project=web)
        assert undo(admin, change).data["change"]["kept"] == 1
        assert [review.id for review in ReviewRound.objects.all()] == [newer.id]
        assert cycle_of(rich[0]) == "Sprint 3" and CycleIssue.objects.count() == 1

    def test_what_is_gone_or_closed_since_is_left_alone(self, admin, set_values, undo, web, brand, items):
        other = add_item(brand)
        change = set_values(admin, [*items, other], priority="high").data["change"]
        items[0].delete()
        admin.post(f"{BASE}/projects/{brand.id}/close/", {}, format="json")
        assert undo(admin, change).data["change"]["kept"] == 2
        other.refresh_from_db()
        assert other.priority == "high"

    def test_only_for_30_seconds(self, admin, set_values, undo, items):
        for seconds, status in ((31, 409), (28, 200)):
            change = set_values(admin, items, priority="high").data["change"]
            finished_at = timezone.now() - timedelta(seconds=seconds)
            BulkChange.objects.filter(pk=change["id"]).update(finished_at=finished_at)
            response = undo(admin, change)
            assert response.status_code == status
            Issue.objects.update(priority="none")
        assert "30 seconds are over" in undo_error(admin, undo, set_values, items)

    def test_twice(self, admin, set_values, undo, items):
        change = set_values(admin, items, priority="high").data["change"]
        undo(admin, change)
        again = undo(admin, change)
        assert (again.status_code, again.data["error"]) == (409, "This change is already undone.")

    def test_not_while_it_runs(self, admin, set_values, undo, items):
        change = set_values(admin, items, priority="high").data["change"]
        BulkChange.objects.filter(pk=change["id"]).update(state="running", updated_at=timezone.now())
        response = undo(admin, change)
        assert response.status_code == 409 and "still running" in response.data["error"]

    def test_only_whoever_made_it(self, admin, set_values, undo, web, items, person, other_ws):
        change = set_values(admin, items, priority="high").data["change"]
        assert undo(client_for(person(role=20, projects=[web])), change).status_code == 404
        assert client_for(other_ws.owner).post(f"{URL}{change['id']}/undo/").status_code == 403
        assert Issue.objects.filter(priority="high").count() == 3

    def test_undo_tells_the_history(self, admin, set_values, undo, web, items, activity):
        change = set_values(admin, items, state_id=str(state_of(web, "started").id)).data["change"]
        activity.reset_mock()
        undo(admin, change)
        assert activity.delay.call_count == 3
        data = json.loads(activity.delay.call_args.kwargs["requested_data"])
        assert data == {"state_id": str(state_of(web, "backlog").id), "_source": "bulk"}


def undo_error(admin, undo, set_values, items):
    change = set_values(admin, items, priority="urgent").data["change"]
    BulkChange.objects.filter(pk=change["id"]).update(finished_at=timezone.now() - timedelta(seconds=40))
    return undo(admin, change).data["error"]


class TestUndoInTheBackground:
    @pytest.fixture
    def many(self, web):
        return [add_item(web, f"Page {number}") for number in range(130)]

    @pytest.fixture
    def change(self, admin, set_values, many):
        with mock.patch(TASK):
            return set_values(admin, many, priority="high").data["change"]

    def _get(self, admin, change):
        return admin.get(f"{URL}{change['id']}/").data["change"]

    def test_a_big_change(self, admin, run, change):
        run_bulk_change(change["id"])
        with mock.patch(UNDO_TASK) as task:
            response = run(admin, {}, f"{URL}{change['id']}/undo/")
        assert (response.status_code, response.data["change"]["state"]) == (202, "undoing")
        task.delay.assert_called_once_with(change["id"])
        run_undo(change["id"])
        assert self._get(admin, change)["state"] == "undone"
        assert not Issue.objects.filter(priority="high").exists()

    def test_a_stopped_change_can_be_undone(self, admin, run, change):
        apply, calls = SetFields.apply, []

        def fail_on_third(self, planned):
            calls.append(1)
            if len(calls) == 3:
                raise RuntimeError("The database went away")
            return apply(self, planned)

        with mock.patch.object(SetFields, "apply", fail_on_third):
            run_bulk_change(change["id"])
        data = self._get(admin, change)
        assert (data["state"], data["changed"], data["total"]) == ("failed", 100, 130)
        assert data["error"].startswith("We stopped after a problem.") and data["undo_seconds_left"] > 0
        assert Issue.objects.filter(priority="high").count() == 100
        with mock.patch(UNDO_TASK):
            run(admin, {}, f"{URL}{change['id']}/undo/")
        run_undo(change["id"])
        assert not Issue.objects.filter(priority="high").exists()

    def test_a_dead_worker(self, admin, change):
        long_ago = timezone.now() - timedelta(minutes=6)
        BulkChange.objects.filter(pk=change["id"]).update(state="running", updated_at=long_ago)
        assert admin.get(URL).data["change"] is None
        BulkChange.objects.filter(pk=change["id"]).update(state="waiting", updated_at=timezone.now())
        run_bulk_change(change["id"])
        BulkChange.objects.filter(pk=change["id"]).update(state="running", updated_at=long_ago, finished_at=None)
        data = self._get(admin, change)
        assert data["state"] == "failed" and data["undo_seconds_left"] == 30

    def test_an_undo_that_stopped_goes_on(self, admin, run, change):
        run_bulk_change(change["id"])
        with mock.patch(UNDO_TASK):
            run(admin, {}, f"{URL}{change['id']}/undo/")
            with mock.patch("plane.utils.bulk_changes.put_back", side_effect=[0, RuntimeError("Gone")]):
                run_undo(change["id"])
            assert self._get(admin, change)["state"] == "failed"
            assert run(admin, {}, f"{URL}{change['id']}/undo/").status_code == 202
        with mock.patch("plane.utils.bulk_changes.put_back", return_value=0) as put_back:
            run_undo(change["id"])
        # The first 50 were done already
        assert sum(len(call.args[1]) for call in put_back.call_args_list) == 80


class TestTellingClients:
    @pytest.fixture
    def finish(self, admin, set_values, eager):
        """Finish work items, and let the time to undo it pass."""

        def send(items, group="completed", seconds=36):
            change_id = None
            for project in {item.project for item in items}:
                mine = [item for item in items if item.project == project]
                response = set_values(admin, mine, state_id=str(state_of(project, group).id))
                change_id = response.data["change"]["id"]
                BulkChange.objects.filter(pk=change_id).update(finished_at=timezone.now() - timedelta(seconds=seconds))
            return change_id

        return send

    def _requests(self, project, company, asked_by, *names):
        items = [add_item(project, name) for name in names]
        for issue in items:
            share(issue, company, is_request=True, requested_by=asked_by, last_notified="accepted")
        return items

    def test_one_email_per_client(self, web, ws, bakery, cleo, lumen, finish):
        ClientCompanyProject.objects.create(company=lumen, project=web)
        dana = add_contact(lumen, "Dana Lee")
        names = [f"Bread {number:02}" for number in range(12)]
        items = [
            *self._requests(web, bakery, cleo, *names),
            *self._requests(web, lumen, dana, "Lamp", "Shade", "Bulb"),
        ]
        change_id = finish(items)
        assert mail.outbox == []
        tell_clients_about_bulk_change(change_id)
        sent = {message.to[0]: message for message in mail.outbox}
        assert len(mail.outbox) == 2 and set(sent) == {cleo.email, dana.email}
        assert sent[cleo.email].subject == "Finished: 12 of your requests"
        assert "12 of your requests are finished" in sent[cleo.email].body
        assert "Bread 09 and 2 more." in sent[cleo.email].body and "Bread 10" not in sent[cleo.email].body
        assert "Lamp" not in sent[cleo.email].body and "Bread" not in sent[dana.email].body
        assert "Bulb, Lamp and Shade." in sent[dana.email].body
        assert "/portal/northside/requests/" in sent[dana.email].body

    def test_one_request_reads_like_always(self, web, bakery, cleo, finish):
        tell_clients_about_bulk_change(finish(self._requests(web, bakery, cleo, "Menu")))
        assert [message.subject for message in mail.outbox] == ["Finished: Menu"]

    def test_the_same_person_at_two_clients(self, web, bakery, lumen, cleo, finish):
        add_contact(lumen, user=cleo)
        ClientCompanyProject.objects.create(company=lumen, project=web)
        items = [*self._requests(web, bakery, cleo, "Menu"), *self._requests(web, lumen, cleo, "Lamp")]
        tell_clients_about_bulk_change(finish(items))
        assert [message.subject for message in mail.outbox] == ["Finished: 2 of your requests"]

    def test_closed_and_mixed(self, web, bakery, cleo, finish):
        tell_clients_about_bulk_change(finish(self._requests(web, bakery, cleo, "Menu", "Sign"), "cancelled"))
        assert mail.outbox[0].subject == "Closed: 2 of your requests"
        assert "The team won't be working on these." in mail.outbox[0].body
        mail.outbox.clear()
        finished, closed = self._requests(web, bakery, cleo, "Door", "Bell")
        change_id = finish([finished, closed])
        # Someone closed one of them right after
        Issue.objects.filter(pk=closed.pk).update(state=state_of(web, "cancelled"))
        tell_clients_about_bulk_change(change_id)
        assert mail.outbox[0].subject == "News on 2 of your requests"
        assert "Finished: Door. Closed: Bell." in mail.outbox[0].body

    def test_undone_or_not_yet_final_sends_nothing(self, admin, run, web, bakery, cleo, finish):
        items = self._requests(web, bakery, cleo, "Menu", "Sign")
        change_id = finish(items, seconds=10)
        tell_clients_about_bulk_change(change_id)
        run(admin, {}, f"{URL}{change_id}/undo/")
        BulkChange.objects.filter(pk=change_id).update(finished_at=timezone.now() - timedelta(minutes=2))
        tell_clients_about_bulk_change(change_id)
        assert mail.outbox == []

    def test_running_twice_sends_once(self, web, bakery, cleo, finish):
        change_id = finish(self._requests(web, bakery, cleo, "Menu", "Sign"))
        tell_clients_about_bulk_change(change_id)
        tell_clients_about_bulk_change(change_id)
        assert len(mail.outbox) == 1
        assert set(ClientWorkItem.objects.values_list("last_notified", flat=True)) == {"done"}

    def test_only_what_they_asked_for(self, web, bakery, cleo, finish):
        items = [add_item(web, "Team work")]
        share(items[0], bakery)
        tell_clients_about_bulk_change(finish(items))
        assert mail.outbox == []

    @pytest.mark.parametrize("why", ["closed", "archived", "unshared"])
    def test_clients_without_access(self, admin, web, bakery, cleo, finish, why):
        change_id = finish(self._requests(web, bakery, cleo, "Menu", "Sign"))
        if why == "closed":
            admin.post(f"{BASE}/projects/{web.id}/close/", {"client_keeps_access": False}, format="json")
        elif why == "archived":
            admin.post(f"{BASE}/clients/{bakery.id}/archive/")
        else:
            ClientWorkItem.objects.update(is_shared=False)
        tell_clients_about_bulk_change(change_id)
        assert mail.outbox == []

    def test_names_are_safe(self, web, bakery, cleo, finish):
        tell_clients_about_bulk_change(finish(self._requests(web, bakery, cleo, "<b>Menu</b>\nBcc: x@y.test", "Sign")))
        html = mail.outbox[0].alternatives[0][0]
        assert "<b>Menu" not in html and "&lt;b&gt;Menu" in html
        assert "\n" not in mail.outbox[0].subject and mail.outbox[0].bcc == []

    def test_one_address_that_fails_does_not_stop_the_others(self, web, bakery, lumen, cleo, finish):
        ClientCompanyProject.objects.create(company=lumen, project=web)
        dana = add_contact(lumen, "Dana Lee")
        items = [*self._requests(web, bakery, cleo, "Menu"), *self._requests(web, lumen, dana, "Lamp")]
        change_id = finish(items)
        with mock.patch("plane.bgtasks.bulk_change_task._send", side_effect=[OSError("No mail"), None]) as send:
            tell_clients_about_bulk_change(change_id)
        assert send.call_count == 2

    def test_it_waits_until_the_undo_time_is_over(self, admin, set_values, web, items):
        with mock.patch("plane.bgtasks.bulk_change_task.tell_clients_about_bulk_change.apply_async") as later:
            set_values(admin, items, priority="high")
            assert not later.called
            change = set_values(admin, items, state_id=str(state_of(web, "completed").id)).data["change"]
        later.assert_called_once_with(args=[change["id"]], countdown=35)


@pytest.mark.django_db(transaction=True)
class TestAtTheSameMoment:
    def _post(self, user, data, url=URL):
        with mock.patch(ACTIVITY), mock.patch("plane.utils.bulk_changes.model_activity"):
            return client_for(user).post(url, data, format="json")

    def test_two_people_change_the_same_work(self, ws, web, items, person):
        """Both changes go through, in whatever order they picked the work items, and nobody is on it twice."""
        ana, ben = person(projects=[web]), person(projects=[web])
        ids = [str(item.id) for item in items]

        def change(user, issue_ids, **values):
            values = {"people": {"ids": [str(ben.id)], "mode": "add"}, **values}
            return self._post(user, {"kind": "set", "issue_ids": issue_ids, "values": values}).status_code

        done = at_once(
            lambda: change(ws.owner, ids, priority="high"),
            lambda: change(ana, ids[::-1], target_date="2027-01-15"),
        )
        assert done == [201, 201]
        for issue in Issue.objects.filter(id__in=ids):
            assert (issue.priority, issue.target_date) == ("high", date(2027, 1, 15))
        assert IssueAssignee.objects.filter(issue_id__in=ids, assignee=ben).count() == 3

    def test_undo_pressed_twice(self, ws, items):
        ids = [str(item.id) for item in items]
        data = {"kind": "set", "issue_ids": ids, "values": {"priority": "high"}}
        change = self._post(ws.owner, data).data["change"]

        def undo():
            return self._post(ws.owner, {}, f"{URL}{change['id']}/undo/").status_code

        assert sorted(at_once(undo, undo)) == [200, 409]
        assert set(Issue.objects.filter(id__in=ids).values_list("priority", flat=True)) == {"none"}
        assert BulkChange.objects.get().kept == 0
