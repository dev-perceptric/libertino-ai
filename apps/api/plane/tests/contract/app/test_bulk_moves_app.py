# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

# The imported fixtures are used by name
# ruff: noqa: F401, F811

"""Moving and copying work items to another project."""

import json
from datetime import timedelta
from unittest import mock

import pytest
from django.apps import apps
from django.core import mail
from django.db import connection
from django.test.utils import CaptureQueriesContext
from django.utils import timezone

from plane.db.models import (
    Budget,
    BulkChange,
    ClientCompany,
    ClientCompanyProject,
    ClientWorkItem,
    CommentReaction,
    Cycle,
    CycleIssue,
    FileAsset,
    Intake,
    IntakeIssue,
    Issue,
    IssueActivity,
    IssueAssignee,
    IssueComment,
    IssueLabel,
    IssueLink,
    IssueRelation,
    IssueSequence,
    IssueSubscriber,
    Label,
    Module,
    ModuleIssue,
    Notification,
    Project,
    ReviewRound,
    Service,
    TimeEntry,
    Timer,
    WorkItemService,
)
from plane.tests.factories import ProjectMemberFactory
from plane.tests.northside import (
    BASE,
    PORTAL,
    add_comment,
    add_contact,
    add_file,
    add_item,
    admin,
    at_once,
    bakery,
    brand,
    cleo,
    client_for,
    dana,
    eager,
    log_hours,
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
from plane.utils.bulk_changes import run_bulk_change, run_undo
from plane.utils.work_item_moves import MOVES_ALONG, STAYS

pytestmark = [pytest.mark.contract, pytest.mark.django_db]

URL = f"{BASE}/bulk-changes/"


@pytest.fixture
def send(django_capture_on_commit_callbacks):
    def post(user, kind, items, project, /, **more):
        ids = [str(item.id) for item in items]
        with django_capture_on_commit_callbacks(execute=True):
            data = {"kind": kind, "issue_ids": ids, "project_id": str(project.id), **more}
            return user.post(URL, data, format="json")

    return post


@pytest.fixture
def undo(django_capture_on_commit_callbacks):
    def post(user, response):
        with django_capture_on_commit_callbacks(execute=True):
            return user.post(f"{URL}{response.data['change']['id']}/undo/", {}, format="json")

    return post


def reasons(response):
    data = response.data.get("change") or response.data.get("preview") or response.data
    return {row["reason"]: row["count"] for row in data["skipped"]}


def key(issue):
    issue.refresh_from_db()
    issue.project.refresh_from_db()
    return f"{issue.project.identifier}-{issue.sequence_id}"


def label_names(issue):
    return set(IssueLabel.objects.filter(issue=issue).values_list("label__name", "label__project_id"))


def add_label(project, name):
    return Label.objects.create(name=name, project=project, workspace=project.workspace)


def hours_per_client(admin):
    """The time report, by client."""
    report = admin.get(f"{BASE}/time/", {"start": "2026-12-01", "end": "2026-12-31"}).json()
    return report


@pytest.fixture
def full(ws, web, person):
    """A work item with one of everything, in the website project."""
    issue = add_item(web, "Homepage", "started")
    issue.ana = person(projects=[web])
    IssueAssignee.objects.create(issue=issue, assignee=issue.ana, project=web)
    IssueAssignee.objects.create(issue=issue, assignee=ws.owner, project=web)
    IssueSubscriber.objects.create(issue=issue, subscriber=issue.ana, project=web)
    IssueSubscriber.objects.create(issue=issue, subscriber=ws.owner, project=web)
    IssueLabel.objects.create(issue=issue, label=add_label(web, "Urgent"), project=web)
    IssueLabel.objects.create(issue=issue, label=add_label(web, "Only here"), project=web)
    cycle = Cycle.objects.create(name="Sprint 1", project=web, owned_by=ws.owner)
    CycleIssue.objects.create(issue=issue, cycle=cycle, project=web)
    ModuleIssue.objects.create(issue=issue, module=Module.objects.create(name="Launch", project=web), project=web)
    IssueLink.objects.create(issue=issue, url="https://example.test", title="Brief", project=web)
    issue.comment = add_comment(issue, ws.owner, "Looks good")
    CommentReaction.objects.create(comment=issue.comment, actor=ws.owner, reaction="1", project=web)
    issue.file = add_file(issue, ws.owner)
    issue.entry = log_hours(issue)
    issue.timer = Timer.objects.create(issue=issue, project=web, user=ws.owner, seconds=60)
    IssueActivity.objects.create(issue=issue, project=web, actor=ws.owner, verb="created")
    Notification.objects.create(
        workspace=ws, project=web, entity_identifier=issue.id, entity_name="issue", title="x", sender="x",
        receiver=ws.owner,
    )  # fmt: skip
    return issue


class TestMoving:
    def test_move_brings_everything_along(self, admin, ws, send, web, brand, full):
        add_label(brand, "urgent")
        for number in range(6):
            add_item(brand, f"Logo {number}")
        old_url = f"{BASE}/projects/{web.id}/issues/{full.id}/"
        assert admin.get(old_url).status_code == 200
        response = send(admin, "move", [full], brand)
        assert response.status_code == 201, response.data
        assert response.data["change"]["changed"] == 1
        assert key(full) == "BRAND-7"
        assert admin.get(old_url).status_code == 404
        assert admin.get(f"{BASE}/projects/{brand.id}/issues/{full.id}/").status_code == 200
        for row in (full.comment, full.file, full.entry, full.timer, full.comment.description):
            row.refresh_from_db()
            assert row.project_id == brand.id, row
        for model in (CommentReaction, IssueLink, Notification):
            assert model.objects.get().project_id == brand.id
        assert not IssueActivity.objects.filter(issue=full).exclude(project=brand).exists()
        assert (full.state.project_id, full.state.name) == (brand.id, "Doing")
        # People and labels the other project doesn't have stay behind
        assert list(IssueAssignee.objects.filter(issue=full).values_list("assignee", flat=True)) == [ws.owner_id]
        assert list(IssueSubscriber.objects.filter(issue=full).values_list("subscriber", flat=True)) == [ws.owner_id]
        assert label_names(full) == {("urgent", brand.id)}
        assert not CycleIssue.objects.exists() and not ModuleIssue.objects.exists()

    def test_every_table_of_a_work_item_is_handled(self):
        """A new table that points at a work item needs a place in one of the two lists."""
        tables = {
            model.__name__
            for model in apps.get_models()
            for field in model._meta.get_fields()
            if field.many_to_one and field.concrete and field.related_model in (Issue, IssueComment)
        }
        assert tables - {"Issue"} == {*MOVES_ALONG, *STAYS} & tables
        assert not {*MOVES_ALONG} & {*STAYS}

    def test_the_old_number_is_never_used_again(self, admin, send, web, brand):
        issue = add_item(web)
        send(admin, "move", [issue], brand)
        assert add_item(web).sequence_id == 2
        assert set(IssueSequence.objects.filter(issue=issue).values_list("project_id", "sequence")) == {
            (web.id, 1), (brand.id, 1),
        }  # fmt: skip

    def test_a_state_without_a_match_needs_a_choice(self, admin, send, web, brand, other_ws):
        from plane.db.models import State

        state = State.objects.create(name="QA", group="started", project=web, color="#000")
        issue = add_item(web)
        Issue.objects.filter(pk=issue.pk).update(state=state)
        response = send(admin, "move", [issue, add_item(web)], brand)
        assert response.status_code == 400
        assert response.data["error"] == "Pick a state for the work items that don't have a match."
        for wrong in (state, state_of(other_ws.project, "started")):
            response = send(admin, "move", [issue], brand, state_id=str(wrong.id))
            assert (response.status_code, response.data["error"]) == (400, "Pick a state from this project.")
        done = state_of(brand, "completed")
        assert send(admin, "move", [issue], brand, state_id=str(done.id)).status_code == 201
        issue.refresh_from_db()
        assert issue.state_id == done.id and issue.completed_at is not None

    def test_finished_work_keeps_its_day(self, admin, send, web, brand):
        issue = add_item(web, group="completed")
        long_ago = timezone.now() - timedelta(days=30)
        Issue.objects.filter(pk=issue.pk).update(completed_at=long_ago)
        send(admin, "move", [issue], brand)
        issue.refresh_from_db()
        assert issue.completed_at == long_ago

    def test_parents_and_relations(self, admin, send, web, brand):
        parent, child, left, outside = [add_item(web, name) for name in ("Parent", "Child", "Left", "Outside")]
        Issue.objects.filter(pk__in=[child.pk, left.pk]).update(parent=parent)
        Issue.objects.filter(pk=parent.pk).update(parent=outside)
        both = IssueRelation.objects.create(issue=parent, related_issue=child, project=web)
        IssueRelation.objects.create(issue=left, related_issue=child, project=web)
        send(admin, "move", [child, parent], brand)
        for issue in (parent, child, left):
            issue.refresh_from_db()
        assert (parent.parent_id, child.parent_id, left.parent_id) == (None, parent.id, None)
        assert list(IssueRelation.objects.values_list("id", "project_id")) == [(both.id, brand.id)]

    def test_work_that_is_there_already(self, admin, send, web, brand):
        here, there = add_item(web), add_item(brand)
        response = send(admin, "move", [here], web)
        assert (response.status_code, response.data["error"]) == (400, "They're already in this project.")
        assert reasons(send(admin, "move", [here, there], brand)) == {"unchanged": 1}

    def test_history_says_where_it_came_from(self, admin, send, web, brand, full, eager):
        send(admin, "move", [full], brand)
        rows = list(
            IssueActivity.objects.filter(issue=full, verb="updated").values_list("field", "old_value", "new_value")
        )
        assert ("project", "WEB-1", "BRAND-1") in rows
        # Nothing about a state or label that has the same name here
        assert not {"state", "labels"} & {row[0] for row in rows}

    def test_requests_keep_their_answers(self, admin, send, web, brand, bakery, cleo):
        ClientCompanyProject.objects.create(company=bakery, project=brand)
        issue = add_item(web, "New menu")
        share(issue, bakery, is_request=True, requested_by=cleo, answers=[{"id": "a", "value": "Red"}])
        old = Intake.objects.create(project=web, name="Intake", is_default=True)
        IntakeIssue.objects.create(intake=old, project=web, issue=issue, status=1)
        response = send(admin, "move", [issue], brand)
        assert response.data["change"]["changed"] == 1
        row = IntakeIssue.objects.get()
        assert row.project_id == brand.id and row.intake.project_id == brand.id
        brand.refresh_from_db()
        assert brand.intake_view is False
        assert ClientWorkItem.objects.get().answers == [{"id": "a", "value": "Red"}]

    def test_sixty_items_and_flat_queries(self, admin, send, web, brand):
        counts = []
        for size in (60, 120):
            many = [add_item(web, f"Page {number}") for number in range(size)]
            for issue in many[1:]:
                Issue.objects.filter(pk=issue.pk).update(parent=many[0])
            with mock.patch("plane.bgtasks.bulk_change_task.run_bulk_change_task"):
                response = send(admin, "move", many, brand)
            assert response.status_code == 202
            with CaptureQueriesContext(connection) as queries:
                run_bulk_change(response.data["change"]["id"])
            counts.append(len(queries))
            assert Issue.objects.filter(project=brand, parent=many[0]).count() == size - 1
        assert Issue.objects.filter(project=brand).values("sequence_id").distinct().count() == 180
        # Per 50 work items, not per work item
        assert counts[0] < 60 * 3 and counts[1] < counts[0] * 1.8

    def test_ties_to_work_that_could_not_follow_are_cut(self, admin, send, web, brand):
        """The parent moved in the first step, and its sub-item was archived before its turn."""
        many = [add_item(web, f"Page {number}") for number in range(60)]
        child = many[-1]
        Issue.objects.filter(pk=child.pk).update(parent=many[0])
        with mock.patch("plane.bgtasks.bulk_change_task.run_bulk_change_task"):
            response = send(admin, "move", many, brand)
        Issue.objects.filter(pk=child.pk).update(archived_at=timezone.now())
        run_bulk_change(response.data["change"]["id"])
        child.refresh_from_db()
        assert (child.project_id, child.parent_id) == (web.id, None)
        with mock.patch("plane.bgtasks.bulk_change_task.undo_bulk_change_task"):
            admin.post(f"{URL}{response.data['change']['id']}/undo/")
        run_undo(response.data["change"]["id"])
        child.refresh_from_db()
        assert child.parent_id == many[0].id


class TestPreview:
    def test_says_what_stays_behind(self, admin, send, ws, web, brand, lumen, full):
        ClientCompany.objects.filter(pk=lumen.id).update(shares_new_work=True)
        TimeEntry.objects.all().delete()
        Timer.objects.all().delete()
        outside, child = add_item(web, "Outside"), add_item(web, "Child")
        Issue.objects.filter(pk=full.pk).update(parent=outside)
        Issue.objects.filter(pk=child.pk).update(parent=full)
        IssueRelation.objects.create(issue=full, related_issue=outside, project=web)
        response = send(admin, "move", [full], brand, preview=True)
        assert response.status_code == 200
        assert response.data["preview"] == {
            "total": 1,
            "will_change": 1,
            "skipped": [],
            "needs_state": False,
            "states_without_match": [],
            "left_behind": {
                "labels": [{"name": "Only here", "count": 1}, {"name": "Urgent", "count": 1}],
                "people": [{"name": mock.ANY, "count": 1}],
                "relations": 1,
                "parents": 1,
                "sub_items": 1,
                "cycles": 1,
                "modules": 1,
                "estimates": 0,
            },
            "shown_to": {"name": "Lumen", "count": 1},
        }
        full.refresh_from_db()
        assert full.project_id == web.id and not BulkChange.objects.exists()
        send(admin, "move", [full], brand)
        assert ClientWorkItem.objects.get().company_id == lumen.id
        assert not IssueRelation.objects.exists()

    def test_asks_for_a_state(self, admin, send, web, brand):
        from plane.db.models import State

        state = State.objects.create(name="QA", group="started", project=web, color="#000")
        items = [add_item(web), add_item(web), add_item(web)]
        Issue.objects.filter(pk__in=[items[0].pk, items[1].pk]).update(state=state)
        preview = send(admin, "copy", items, brand, preview=True).data["preview"]
        assert preview["needs_state"] is True
        assert preview["states_without_match"] == [{"name": "QA", "count": 2}]
        assert preview["shown_to"] is None


class TestClients:
    @pytest.mark.parametrize("how", ["shared", "unshared", "reviewed", "requested"])
    def test_work_of_another_client_stays(self, admin, send, web, brand, bakery, lumen, dana, cleo, how):
        ClientCompany.objects.filter(pk=lumen.id).update(shares_new_work=True)
        issue = add_item(web, "Secret recipe")
        row = share(issue, bakery, is_shared=how != "unshared", is_request=how == "requested")
        if how == "reviewed":
            send_review(row, decision="approved")
        response = send(admin, "move", [issue], brand)
        assert (response.status_code, reasons(response)) == (400, {"client_elsewhere": 1})
        assert client_for(dana).get(f"{PORTAL}/items/").data == []

    @pytest.mark.parametrize("what", ["hours", "timer"])
    def test_hours_never_change_client(self, admin, ws, send, web, brand, ops, bakery, lumen, make_project, what):
        """Between projects of Bakery, of Lumen, of nobody and of both."""
        shared = make_project("BOTH")
        for company in (bakery, lumen):
            ClientCompanyProject.objects.create(company=company, project=shared)
        more = make_project("MORE")
        ClientCompanyProject.objects.create(company=bakery, project=more)
        counted_for = {web: "Bakery", more: "Bakery", brand: "Lumen", ops: None, shared: None}
        for source, before in counted_for.items():
            for target, after in counted_for.items():
                if source == target:
                    continue
                issue = add_item(source)
                if what == "hours":
                    log_hours(issue)
                else:
                    Timer.objects.all().delete()
                    Timer.objects.create(issue=issue, project=source, user=ws.owner)
                response = send(admin, "move", [issue], target)
                if before == after:
                    assert response.data["change"]["changed"] == 1
                else:
                    assert reasons(response) == {"hours_elsewhere": 1}, (source, target)

    def test_hours_follow_the_client_of_the_item(self, admin, send, web, bakery, lumen, make_project):
        both = make_project("BOTH")
        for company in (bakery, lumen):
            ClientCompanyProject.objects.create(company=company, project=both)
        issue = add_item(web)
        share(issue, bakery)
        log_hours(issue)
        assert send(admin, "move", [issue], both).data["change"]["changed"] == 1
        assert ClientWorkItem.objects.get().company_id == bakery.id

    def test_public_comments_never_reach_a_new_client(self, admin, ws, send, ops, brand, lumen, dana):
        ClientCompany.objects.filter(pk=lumen.id).update(shares_new_work=True)
        talked, plain = add_item(ops, "Talked about"), add_item(ops, "Plain")
        add_comment(talked, ws.owner, "For someone else", access="EXTERNAL")
        assert send(admin, "move", [talked, plain], brand).data["change"]["changed"] == 2
        assert [row["name"] for row in client_for(dana).get(f"{PORTAL}/items/").data] == ["Plain"]

    def test_the_same_client_on_both_projects(self, admin, send, web, brand, bakery, cleo, lumen, dana):
        ClientCompanyProject.objects.create(company=bakery, project=brand)
        issue = add_item(web, "Menu")
        row = share(issue, bakery)
        file = add_file(issue, web.workspace.owner)
        send_review(row, files=[str(file.id)])
        send(admin, "move", [issue], brand)
        data = client_for(cleo).get(f"{PORTAL}/items/{row.id}/").data
        assert (data["key"], len(data["rounds"]), data["rounds"][0]["files"][0]["name"]) == ("BRAND-1", 1, "design.png")
        assert ReviewRound.objects.get().project_id == brand.id
        assert client_for(dana).get(f"{PORTAL}/items/{row.id}/").status_code == 404

    def test_sub_items_follow_their_parent(self, admin, send, ops, brand, lumen):
        """A sub-item is only shown to the client when its parent is."""
        ClientCompany.objects.filter(pk=lumen.id).update(shares_new_work=True)
        parent, child = add_item(ops, "Parent"), add_item(ops, "Child")
        Issue.objects.filter(pk=child.pk).update(parent=parent)
        send(admin, "move", [child, parent], brand)
        assert ClientWorkItem.objects.count() == 2


class TestUndoingAMove:
    def _all(self, issue):
        issue.refresh_from_db()
        return (
            key(issue), issue.state_id, issue.parent_id, issue.completed_at, label_names(issue),
            set(IssueAssignee.objects.filter(issue=issue).values_list("id", flat=True)),
            set(IssueSubscriber.objects.filter(issue=issue).values_list("subscriber_id", flat=True)),
            list(CycleIssue.objects.filter(issue=issue).values_list("cycle__name", flat=True)),
            list(ModuleIssue.objects.filter(issue=issue).values_list("module__name", flat=True)),
            set(IssueRelation.objects.values_list("issue_id", "related_issue_id", "project_id")),
            list(ClientWorkItem.objects.values_list("issue_id", "company_id")),
            set(TimeEntry.objects.values_list("id", "project_id")), set(Timer.objects.values_list("project_id")),
        )  # fmt: skip

    def test_everything_goes_back(self, admin, ws, send, undo, web, ops, full, brand):
        outside, child = add_item(web, "Outside"), add_item(web, "Child")
        Issue.objects.filter(pk=full.pk).update(parent=outside)
        Issue.objects.filter(pk=child.pk).update(parent=full)
        IssueRelation.objects.create(issue=outside, related_issue=full, project=web)
        intake = Intake.objects.create(project=web, name="Intake")
        request = IntakeIssue.objects.create(intake=intake, project=web, issue=full, status=1)
        add_label(ops, "Urgent")
        before = self._all(full)
        moved = send(admin, "move", [full], ops)
        assert self._all(full) != before
        comment = add_comment(full, ws.owner, "Written after the move")
        response = undo(admin, moved)
        assert (response.data["change"]["state"], response.data["change"]["kept"]) == ("undone", 0)
        assert self._all(full) == before
        child.refresh_from_db()
        comment.refresh_from_db()
        request.refresh_from_db()
        assert (child.parent_id, comment.project_id) == (full.id, web.id)
        assert (request.project_id, request.intake_id) == (web.id, intake.id)
        # The number it had there isn't given to something else
        assert add_item(ops).sequence_id == 2

    def test_what_was_done_there_does_not_follow(self, admin, send, undo, web, brand):
        """A state, label or cycle of the other project makes no sense back here."""
        issue = add_item(web)
        moved = send(admin, "move", [issue], brand)
        Issue.objects.filter(pk=issue.pk).update(state=state_of(brand, "completed"))
        IssueLabel.objects.create(issue=issue, label=add_label(brand, "Logo"), project=brand)
        Issue.objects.filter(pk=issue.pk).update(parent=add_item(brand, "Logo"))
        assert undo(admin, moved).data["change"]["kept"] == 1
        issue.refresh_from_db()
        assert issue.project_id == web.id and issue.state.project_id == web.id
        assert label_names(issue) == set() and issue.parent_id is None

    @pytest.mark.parametrize("since", ["hours", "shared", "answered", "moved on"])
    def test_what_has_to_stay_there(self, admin, ws, send, undo, web, ops, brand, bakery, lumen, since):
        """Going back would give Bakery what Lumen did in the meantime."""
        ClientCompany.objects.filter(pk=lumen.id).update(shares_new_work=True)
        issue, other = add_item(web), add_item(web, "Other")
        Issue.objects.filter(pk=other.pk).update(parent=issue)
        moved = send(admin, "move", [issue, other], brand)
        row = ClientWorkItem.objects.get(issue=issue)
        if since == "hours":
            log_hours(issue)
        elif since == "answered":
            add_comment(issue, ws.owner, access="EXTERNAL")
        elif since == "shared":
            ClientWorkItem.objects.filter(pk=row.pk).delete()
            share(issue, lumen)
        else:
            Issue.objects.filter(pk=issue.pk).update(project=ops)
        assert undo(admin, moved).data["change"]["kept"] == 1
        for item in (issue, other):
            item.refresh_from_db()
        assert issue.project_id == (ops.id if since == "moved on" else brand.id)
        assert (other.project_id, other.parent_id) == (web.id, None)
        assert not ClientWorkItem.objects.filter(issue=other).exists()

    def test_project_closed_since(self, admin, send, undo, web, brand):
        issue = add_item(web)
        moved = send(admin, "move", [issue], brand)
        admin.post(f"{BASE}/projects/{web.id}/close/", {}, format="json")
        assert undo(admin, moved).data["change"]["kept"] == 1
        issue.refresh_from_db()
        assert issue.project_id == brand.id


class TestCopying:
    def test_copy(self, admin, ws, send, web, brand, full):
        add_label(brand, "Urgent")
        Issue.objects.filter(pk=full.pk).update(
            description_html="<p>Make it round</p>", priority="high", target_date="2026-12-31"
        )
        response = send(admin, "copy", [full], brand)
        assert response.data["change"]["changed"] == 1
        copy = Issue.objects.get(project=brand)
        assert (copy.name, copy.priority, str(copy.target_date)) == ("Homepage", "high", "2026-12-31")
        assert copy.description_html == "<p>Make it round</p>" and copy.description_stripped == "Make it round"
        assert (copy.state.name, copy.state.project_id, copy.created_by_id) == ("Doing", brand.id, ws.owner_id)
        assert label_names(copy) == {("Urgent", brand.id)}
        assert list(IssueAssignee.objects.filter(issue=copy).values_list("assignee", flat=True)) == [ws.owner_id]
        assert IssueLink.objects.get(issue=copy).url == "https://example.test"
        for model in (IssueComment, FileAsset, TimeEntry, Timer, CycleIssue, ClientWorkItem):
            assert not model.objects.filter(issue=copy).exists(), model
        full.refresh_from_db()
        assert full.project_id == web.id and CycleIssue.objects.get().issue_id == full.id

    def test_copy_in_the_same_project(self, admin, send, web, full):
        send(admin, "copy", [full], web)
        copy = Issue.objects.get(name="Homepage", sequence_id=2)
        assert len(label_names(copy)) == 2 and copy.assignees.count() == 2

    def test_copy_for_another_client(self, admin, ws, send, web, brand, bakery, lumen, dana):
        ClientCompany.objects.filter(pk=lumen.id).update(shares_new_work=True)
        issue = add_item(web, "Launch plan")
        share(issue, bakery, is_request=True)
        add_comment(issue, ws.owner, "Only for Bakery", access="EXTERNAL")
        assert send(admin, "copy", [issue], brand).data["change"]["changed"] == 1
        rows = client_for(dana).get(f"{PORTAL}/items/").data
        assert [row["name"] for row in rows] == ["Launch plan"]
        detail = client_for(dana).get(f"{PORTAL}/items/{rows[0]['id']}/").data
        assert "Bakery" not in json.dumps(detail, default=str)

    def test_pictures_get_their_own_copy(self, admin, ws, send, web, brand, person, eager):
        issue = add_item(web)
        picture = add_file(issue, ws.owner, "photo.png", entity_type="ISSUE_DESCRIPTION")
        html = f'<image-component src="{picture.id}"></image-component>'
        Issue.objects.filter(pk=issue.pk).update(description_html=html, description_binary=b"old")
        with (
            mock.patch("plane.bgtasks.copy_s3_object.S3Storage") as storage,
            mock.patch("plane.bgtasks.copy_s3_object.sync_with_external_service", return_value={}),
        ):
            send(admin, "copy", [issue], brand)
        assert storage.return_value.copy_object.call_count == 1
        copy = Issue.objects.get(project=brand)
        new = FileAsset.objects.get(issue=copy)
        assert new.project_id == brand.id and str(new.id) in copy.description_html
        assert str(picture.id) not in copy.description_html and copy.description_binary is None
        assert copy.created_by_id == ws.owner_id

    def test_undo_copy(self, admin, ws, send, undo, web, brand):
        items = [add_item(web, "Free"), add_item(web, "Timed"), add_item(web, "Discussed")]
        copied = send(admin, "copy", items, brand)
        log_hours(Issue.objects.get(project=brand, name="Timed"))
        add_comment(Issue.objects.get(project=brand, name="Discussed"), ws.owner)
        assert undo(admin, copied).data["change"]["kept"] == 2
        assert set(Issue.objects.filter(project=brand).values_list("name", flat=True)) == {"Timed", "Discussed"}
        assert Issue.objects.filter(project=web).count() == 3

    @pytest.mark.parametrize(
        "since",
        [
            "name", "description", "state", "date", "priority", "person", "label", "file", "sub-item", "parent",
            "link", "module", "cycle", "relation", "client", "archived", "moved on",
        ],
    )  # fmt: skip
    def test_a_copy_someone_worked_on_stays(self, admin, ws, send, undo, web, brand, ops, lumen, eager, since):
        issue, untouched = add_item(web, "Homepage"), add_item(web, "Other")
        IssueLink.objects.create(issue=issue, url="https://example.test", title="Brief", project=web)
        copied = send(admin, "copy", [issue, untouched], brand)
        copy, spare = Issue.objects.get(project=brand, name="Homepage"), add_item(brand, "Spare")
        url = f"{BASE}/projects/{brand.id}/issues/{copy.id}/"
        fields = {
            "name": {"name": "Homepage, but better"},
            "description": {"description_html": "<p>Written since</p>"},
            "state": {"state_id": str(state_of(brand, "completed").id)},
            "date": {"target_date": "2027-02-01"},
            "priority": {"priority": "urgent"},
            "person": {"assignee_ids": [str(ws.owner_id)]},
            "label": {"label_ids": [str(add_label(brand, "Logo").id)]},
            "parent": {"parent_id": str(spare.id)},
        }
        if since in fields:
            response = admin.patch(url, fields[since], format="json")
            assert response.status_code == 204, response.data
        elif since == "file":
            add_file(copy, ws.owner)
        elif since == "sub-item":
            response = admin.post(
                f"{BASE}/projects/{brand.id}/issues/", {"name": "New one", "parent_id": str(copy.id)}, format="json"
            )
            assert response.status_code == 201, response.data
        elif since == "link":
            IssueLink.objects.create(issue=copy, url="https://example.test/2", title="More", project=brand)
        elif since == "module":
            module = Module.objects.create(name="Launch", project=brand)
            ModuleIssue.objects.create(issue=copy, module=module, project=brand)
        elif since == "cycle":
            cycle = Cycle.objects.create(name="Sprint 1", project=brand, owned_by=ws.owner)
            CycleIssue.objects.create(issue=copy, cycle=cycle, project=brand)
        elif since == "relation":
            IssueRelation.objects.create(issue=spare, related_issue=copy, project=brand)
        elif since == "client":
            share(copy, lumen)
        elif since == "archived":
            Issue.objects.filter(pk=copy.pk).update(archived_at=timezone.now())
        else:
            assert send(admin, "move", [copy], ops).status_code == 201
        assert undo(admin, copied).data["change"]["kept"] == 1
        assert Issue.objects.filter(pk=copy.pk).exists()
        assert not Issue.objects.filter(project=brand, name="Other").exists()
        assert Issue.objects.filter(name="New one").count() == (1 if since == "sub-item" else 0)

    def test_undo_copies_nobody_touched(self, admin, ws, send, undo, web, brand, lumen, full, eager):
        """With everything a copy can have: pictures that were made again, people, labels, links and a client."""
        ClientCompany.objects.filter(pk=lumen.id).update(shares_new_work=True)
        add_label(brand, "Urgent")
        picture = add_file(full, ws.owner, "photo.png", entity_type="ISSUE_DESCRIPTION")
        html = f'<p>Look &amp; feel</p><image-component src="{picture.id}" width="35%"></image-component><br>'
        Issue.objects.filter(pk=full.pk).update(description_html=html)
        with (
            mock.patch("plane.bgtasks.copy_s3_object.S3Storage"),
            mock.patch("plane.bgtasks.copy_s3_object.sync_with_external_service", return_value={}),
        ):
            copied = send(admin, "copy", [full], brand)
        assert str(picture.id) not in Issue.objects.get(project=brand).description_html
        # What happens to the old one doesn't matter
        Issue.objects.filter(pk=full.pk).update(name="Renamed")
        assert undo(admin, copied).data["change"]["kept"] == 0
        assert not Issue.objects.filter(project=brand).exists()

    def test_undo_a_copy_of_something_that_is_gone(self, admin, send, undo, web, brand):
        issue = add_item(web)
        copied = send(admin, "copy", [issue], brand)
        issue.delete()
        assert undo(admin, copied).data["change"]["kept"] == 0
        assert not Issue.objects.exists()

    @pytest.mark.parametrize("since", ["left", "closed"])
    def test_undo_leaves_copies_they_cannot_change(self, admin, send, undo, web, brand, person, since):
        user = person(projects=[web, brand])
        copied = send(client_for(user), "copy", [add_item(web)], brand)
        if since == "left":
            brand.project_projectmember.filter(member=user).update(is_active=False)
        else:
            admin.post(f"{BASE}/projects/{brand.id}/close/", {}, format="json")
        assert undo(client_for(user), copied).data["change"]["kept"] == 1
        assert Issue.objects.filter(project=brand).count() == 1

    def test_history_and_webhooks_of_copies(self, admin, ws, send, undo, web, brand):
        issue = add_item(web)
        with (
            mock.patch("plane.utils.bulk_changes.issue_activity.delay") as history,
            mock.patch("plane.utils.bulk_changes.model_activity.delay") as webhook,
        ):
            copied = send(admin, "copy", [issue], brand)
            copy = Issue.objects.get(project=brand)
            [call] = history.call_args_list
            assert (call.kwargs["type"], call.kwargs["issue_id"]) == ("issue.activity.created", str(copy.id))
            assert call.kwargs["project_id"] == str(brand.id)
            assert json.loads(call.kwargs["requested_data"])["_source"] == "bulk"
            [call] = webhook.call_args_list
            assert (call.kwargs["model_id"], call.kwargs["current_instance"]) == (str(copy.id), None)
            undo(admin, copied)
            assert history.call_args.kwargs["type"] == "issue.activity.deleted"
            assert webhook.call_count == 1

    def test_people_hear_about_copies(self, admin, send, web, brand, person):
        ana = person(projects=[web, brand])
        issue = add_item(web)
        IssueAssignee.objects.create(issue=issue, assignee=ana, project=web)
        with mock.patch("plane.utils.bulk_changes.notify") as notify:
            send(admin, "copy", [issue], brand)
        assert notify.call_args.args == ([ana],)


class TestPlannedHoursAndTheLine:
    """Hours planned for a work item go along. Its line only does when that's for the other project too."""

    @pytest.fixture
    def line_of(self, ws, bakery):
        def make(project):
            budget = Budget.objects.create(
                workspace=ws, client=bakery, project=project, name="Website", number=f"B-{project}", currency="USD"
            )
            return Service.objects.create(budget=budget, name="Design")

        return make

    @staticmethod
    def _plan(issue, line=None, minutes=240):
        return WorkItemService.objects.create(issue=issue, project=issue.project, service=line, planned_minutes=minutes)

    @staticmethod
    def _rows(project):
        rows = WorkItemService.objects.filter(issue__project=project).order_by("issue__name")
        return [(row.issue.name, row.service_id, row.planned_minutes) for row in rows]

    def test_moving_and_back(self, admin, send, undo, web, ops, bakery, line_of):
        ClientCompanyProject.objects.create(company=bakery, project=ops)
        there, anywhere = line_of(web), line_of(None)
        items = [add_item(web, name) for name in ("A", "B", "C", "D")]
        self._plan(items[0], there)
        self._plan(items[1], anywhere)
        self._plan(items[2], there, minutes=None)
        self._plan(items[3], None)
        before = self._rows(web)
        moved = send(admin, "move", items, ops)
        assert self._rows(ops) == [("A", None, 240), ("B", anywhere.id, 240), ("D", None, 240)]
        assert undo(admin, moved).data["change"]["kept"] == 0
        assert self._rows(web) == before

    @pytest.mark.parametrize("kind", ["move", "copy"])
    def test_a_line_for_a_client_who_isnt_there(self, admin, send, undo, web, brand, line_of, kind):
        """A budget without a project is still for one client, and the other project is Lumen's."""
        issue, anywhere = add_item(web), line_of(None)
        self._plan(issue, anywhere)
        before = self._rows(web)
        sent = send(admin, kind, [issue], brand)
        assert [row[1:] for row in self._rows(brand)] == [(None, 240)]
        undo(admin, sent)
        assert self._rows(web) == before

    def test_a_line_that_is_gone_stays_gone(self, admin, send, undo, web, ops, line_of):
        issue, line = add_item(web), line_of(web)
        self._plan(issue, line)
        moved = send(admin, "move", [issue], ops)
        line.delete()
        undo(admin, moved)
        assert [row[1:] for row in self._rows(web)] == [(None, 240)]

    def test_a_line_someone_picked_since_goes_off_when_it_goes_back(self, admin, send, undo, web, ops, line_of):
        issue = add_item(web)
        moved = send(admin, "move", [issue], ops)
        self._plan(issue, line_of(ops))
        undo(admin, moved)
        assert [row[1:] for row in self._rows(web)] == [(None, 240)]

    def test_copying_and_back(self, admin, send, undo, web, ops, bakery, line_of):
        ClientCompanyProject.objects.create(company=bakery, project=ops)
        there, anywhere = line_of(web), line_of(None)
        items = [add_item(web, name) for name in ("A", "B", "C")]
        self._plan(items[0], there)
        self._plan(items[1], anywhere)
        self._plan(items[2], there, minutes=None)
        copied = send(admin, "copy", items, ops)
        assert self._rows(ops) == [("A", None, 240), ("B", anywhere.id, 240)]
        assert len(self._rows(web)) == 3
        assert undo(admin, copied).data["change"]["kept"] == 0
        assert not Issue.objects.filter(project=ops).exists()

    def test_a_copy_someone_planned_since_stays(self, admin, send, undo, web, ops):
        copied = send(admin, "copy", [add_item(web)], ops)
        self._plan(Issue.objects.get(project=ops), minutes=60)
        assert undo(admin, copied).data["change"]["kept"] == 1
        assert Issue.objects.filter(project=ops).exists()


class TestAccess:
    @pytest.mark.parametrize("kind", ["copy", "move"])
    def test_the_other_project(self, send, web, brand, ops, person, other_ws, kind):
        user = person(projects=[web])
        ProjectMemberFactory(project=brand, workspace=web.workspace, member=user, role=5)
        client, issue = client_for(user), add_item(web)
        assert send(client, kind, [issue], brand).status_code == 403
        assert send(client, kind, [issue], ops).status_code == 404
        assert send(client, kind, [issue], other_ws.project).status_code == 404
        brand.project_projectmember.filter(member=user).update(role=15)
        Project.objects.filter(pk=brand.pk).update(archived_at=timezone.now())
        assert send(client, kind, [issue], brand).status_code == 404
        assert Issue.objects.filter(project=web).count() == 1

    @pytest.mark.parametrize("value", [None, "", "nonsense", 5, []])
    def test_project_ids_that_make_no_sense(self, admin, send, web, value):
        data = {"kind": "move", "issue_ids": [str(add_item(web).id)], "project_id": value}
        assert admin.post(URL, data, format="json").status_code == 404

    @pytest.mark.parametrize("kind", ["copy", "move"])
    def test_work_items_of_others(self, admin, send, web, brand, other_ws, person, kind):
        user = person(projects=[brand])
        ProjectMemberFactory(project=web, workspace=web.workspace, member=user, role=5)
        Project.objects.filter(pk=web.pk).update(guest_view_all_features=True)
        response = send(client_for(user), kind, [add_item(web), other_ws.item], brand)
        assert (response.status_code, reasons(response)) == (400, {"no_access": 1, "gone": 1})

    def test_guests_cannot_take_their_own_work_out(self, admin, ws, send, web, ops, person):
        """The team's internal comments and hours would come along to where they can read them."""
        user = person(projects=[ops])
        ProjectMemberFactory(project=web, workspace=ws, member=user, role=5)
        own = add_item(web, by=user)
        add_comment(own, ws.owner, "Between us")
        log_hours(own)
        client = client_for(user)
        for more in ({"preview": True}, {}):
            response = send(client, "move", [own], ops, **more)
            assert reasons(response) == {"no_access": 1}
        assert response.status_code == 400
        own.refresh_from_db()
        assert own.project_id == web.id
        # A copy has nothing of the team in it
        assert send(client, "copy", [own], ops).status_code == 201
        assert not IssueComment.objects.filter(project=ops).exists()

    @pytest.mark.parametrize("which", ["old", "new"])
    def test_undoing_a_move_takes_access_to_both(self, send, undo, web, brand, person, which):
        user = person(projects=[web, brand])
        issue = add_item(web)
        moved = send(client_for(user), "move", [issue], brand)
        project = web if which == "old" else brand
        project.project_projectmember.filter(member=user).update(role=5)
        assert undo(client_for(user), moved).data["change"]["kept"] == 1
        issue.refresh_from_db()
        assert issue.project_id == brand.id

    def test_someone_who_left_the_project_since(self, send, web, brand, person):
        user = person(projects=[web, brand])
        many = [add_item(web, f"Page {number}") for number in range(60)]
        with mock.patch("plane.bgtasks.bulk_change_task.run_bulk_change_task"):
            change = send(client_for(user), "move", many, brand).data["change"]
        brand.project_projectmember.filter(member=user).update(is_active=False)
        run_bulk_change(change["id"])
        assert not Issue.objects.filter(project=brand).exists()


@pytest.mark.django_db(transaction=True)
def test_two_moves_at_once_get_different_numbers(admin, ws, web, ops, brand):
    first, second = [add_item(web) for _ in range(5)], [add_item(ops) for _ in range(5)]

    def move(client, items):
        data = {"kind": "move", "issue_ids": [str(item.id) for item in items], "project_id": str(brand.id)}
        return client.post(URL, data, format="json").status_code

    assert at_once(lambda: move(admin, first), lambda: move(client_for(ws.owner), second)) == [201, 201]
    numbers = Issue.objects.filter(project=brand).values_list("sequence_id", flat=True)
    assert sorted(numbers) == list(range(1, 11))
