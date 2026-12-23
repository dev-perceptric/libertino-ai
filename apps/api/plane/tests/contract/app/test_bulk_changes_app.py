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

from plane.db.models import (
    BulkChange,
    ClientCompanyProject,
    ClientWorkItem,
    Cycle,
    CycleIssue,
    Issue,
    IssueActivity,
    IssueAssignee,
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
    add_comment,
    add_item,
    add_project,
    admin,
    bakery,
    brand,
    cleo,
    client_for,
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
from plane.utils.bulk_changes import run_bulk_change

pytestmark = [pytest.mark.contract, pytest.mark.django_db]

URL = f"{BASE}/bulk-changes/"
TASK = "plane.bgtasks.bulk_change_task.run_bulk_change_task"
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
        with mock.patch("plane.utils.bulk_changes.tell_clients_later", create=True):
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
