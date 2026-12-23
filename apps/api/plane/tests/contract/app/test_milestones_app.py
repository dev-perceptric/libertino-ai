# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Milestones: the dates of a project, the work behind them, and what a client sees of them."""

import json
from concurrent.futures import ThreadPoolExecutor
from datetime import date
from unittest import mock
from uuid import uuid4

import pytest
from django.core import mail
from django.db import IntegrityError, connection, transaction
from django.test import TestCase
from django.test.utils import CaptureQueriesContext
from django.utils import timezone
from freezegun import freeze_time
from rest_framework.test import APIClient

from plane.bgtasks.milestones_task import day_text, milestone_moved
from plane.celery import app as celery_app
from plane.db.models import (
    ClientCompany,
    ClientCompanyProject,
    ClientContact,
    Issue,
    Milestone,
    MilestoneWorkItem,
    Project,
    State,
)
from plane.tests.factories import (
    ProjectFactory,
    ProjectMemberFactory,
    UserFactory,
    WorkspaceFactory,
    WorkspaceMemberFactory,
)
from plane.utils.milestones import move_milestone
from plane.utils.registry import TEMPLATE_PARTS, load

pytestmark = [pytest.mark.contract, pytest.mark.django_db]


@pytest.fixture
def eager():
    """Run the background tasks right away, so the emails can be checked."""
    celery_app.conf.task_always_eager = True
    config = ("localhost", "", "", "25", "0", "0", "Libertino <hello@libertino.test>")
    with (
        mock.patch("plane.bgtasks.client_portal_task.get_email_configuration", return_value=config),
        mock.patch(
            "plane.bgtasks.client_portal_task.get_connection",
            side_effect=lambda **_: mail.get_connection("django.core.mail.backends.locmem.EmailBackend"),
        ),
    ):
        yield
    celery_app.conf.task_always_eager = False


class Browser(APIClient):
    """Runs what waits for the commit after each request, as it goes outside of tests."""

    def request(self, **kwargs):
        with TestCase.captureOnCommitCallbacks(execute=True):
            return super().request(**kwargs)


def _client(user):
    client = Browser()
    client.force_authenticate(user=user)
    client.user = user
    return client


def _workspace(slug, first_name="Tess", last_name="Hill"):
    owner = UserFactory(first_name=first_name, last_name=last_name)
    workspace = WorkspaceFactory(name=slug.title(), slug=slug, owner=owner)
    WorkspaceMemberFactory(workspace=workspace, member=owner, role=20)
    return workspace


def _project(workspace, key, name=None):
    project = ProjectFactory(workspace=workspace, name=name or f"Project {key}", identifier=key)
    ProjectMemberFactory(project=project, workspace=workspace, member=workspace.owner, role=20)
    for group in ("unstarted", "started", "completed", "cancelled"):
        State.objects.create(
            name=group, group=group, project=project, workspace=workspace, default=group == "unstarted"
        )
    return project


@pytest.fixture
def ws(db):
    return _workspace("northside")


@pytest.fixture
def make_project(ws):
    return lambda key, name=None: _project(ws, key, name)


@pytest.fixture
def web(make_project):
    return make_project("WEB", "Website")


@pytest.fixture
def other_ws_project(db):
    """A project of another agency, with its own admin."""
    return _project(_workspace("southbank", "Sam", "Bell"), "SOUTH")


@pytest.fixture
def base(web):
    return f"/api/workspaces/northside/projects/{web.id}"


@pytest.fixture
def admin(ws):
    return _client(ws.owner)


@pytest.fixture
def member(ws, web):
    def add(project_role=15):
        user = UserFactory(first_name="Omar", last_name="Reyes")
        WorkspaceMemberFactory(workspace=ws, member=user, role=15)
        ProjectMemberFactory(project=web, workspace=ws, member=user, role=project_role)
        return _client(user)

    return add


@pytest.fixture
def make_client(ws):
    def make(name, *projects, workspace=None, **kwargs):
        company = ClientCompany.objects.create(workspace=workspace or ws, name=name, **kwargs)
        for project in projects:
            ClientCompanyProject.objects.create(company=company, project=project)
        user = UserFactory(first_name="Cleo", last_name="Park")
        ClientContact.objects.create(company=company, email=user.email, user=user, invited_at=timezone.now())
        client = _client(user)
        client.company = company
        return client

    return make


def _issue(project, group="unstarted", name="Homepage", **kwargs):
    state = State.objects.get(project=project, group=group)
    return Issue.objects.create(project=project, workspace=project.workspace, name=name, state=state, **kwargs)


def test_a_milestone_links_a_work_item_once(web):
    milestone = Milestone.objects.create(project=web, name="Launch", date=date(2027, 2, 1))
    issue = _issue(web)
    link = MilestoneWorkItem.objects.create(project=web, milestone=milestone, issue=issue)
    with pytest.raises(IntegrityError), transaction.atomic():
        MilestoneWorkItem.objects.create(project=web, milestone=milestone, issue=issue)
    link.delete()
    MilestoneWorkItem.objects.create(project=web, milestone=milestone, issue=issue)
    assert (milestone.state, milestone.color, milestone.company) == ("planned", "#1d4ed8", None)
    assert milestone.workspace_id == web.workspace_id


def test_who_may_read_the_history_of_a_milestone(ws, admin, web, member, make_client, other_ws_project):
    milestone = Milestone.objects.create(project=web, name="Launch", date=date(2027, 2, 1))
    for client, reads in (
        (admin, True),
        (member(15), True),
        (member(5), False),
        (make_client("Acme", web), False),
        (_client(other_ws_project.workspace.owner), False),
    ):
        assert Milestone.readable_by(client.user, "northside").filter(pk=milestone.id).exists() is reads
    assert not Milestone.readable_by(ws.owner, "southbank").exists()


def test_what_other_systems_get(web, make_client):
    acme = make_client("Acme", web).company
    milestone = Milestone.objects.create(project=web, name="Launch", date=date(2027, 2, 1), company=acme)
    assert milestone.webhook_data() == {
        "id": str(milestone.id),
        "project_id": str(web.id),
        "name": "Launch",
        "date": "2027-02-01",
        "state": "planned",
        "client_id": str(acme.id),
    }


FIRST_DESIGN = {"name": "First design", "date": "2027-01-12"}


def _post(client, base, **data):
    return client.post(f"{base}/milestones/", {**FIRST_DESIGN, **data}, format="json")


def _add(client, base, **data):
    """Add a milestone and return its address."""
    made = _post(client, base, **data)
    assert made.status_code == 201, made.data
    return f"{base}/milestones/{made.data['id']}/"


def _listed(client, base):
    response = client.get(f"{base}/milestones/")
    assert response.status_code == 200, response.data
    return response.json()["milestones"]


class TestMilestonesOfAProject:
    def test_exactly_these_fields(self, admin, base, web, make_client):
        acme = make_client("Acme", web).company
        done, open_ = _issue(web, "completed"), _issue(web, "started", name="Logo")
        made = _post(admin, base, work_item_ids=[str(done.id), str(open_.id)])
        assert made.status_code == 201
        assert made.json() == {
            "id": str(Milestone.objects.get().id),
            "name": "First design",
            "date": "2027-01-12",
            "color": "#1d4ed8",
            "state": "planned",
            "company_id": str(acme.id),
            "company_name": "Acme",
            "work": {"done": 1, "total": 2},
            "items": [
                {"id": str(done.id), "key": f"WEB-{done.sequence_id}", "name": "Homepage", "is_done": True},
                {"id": str(open_.id), "key": f"WEB-{open_.sequence_id}", "name": "Logo", "is_done": False},
            ],
            "asks_done": False,
        }
        assert admin.get(f"{base}/milestones/").json() == {
            "can_edit": True,
            "clients": [{"id": str(acme.id), "name": "Acme", "people": 1}],
            "milestones": [made.json()],
        }

    def test_people_are_those_who_joined(self, admin, base, web, make_client):
        acme = make_client("Acme", web).company
        ClientContact.objects.create(company=acme, email="invited@acme.test")
        ClientContact.objects.create(
            company=acme, email="left@acme.test", user=UserFactory(is_active=False), invited_at=timezone.now()
        )
        ClientContact.objects.create(
            company=acme, email="second@acme.test", user=UserFactory(), invited_at=timezone.now()
        )
        ClientContact.objects.create(
            company=acme, email="gone@acme.test", user=UserFactory(), invited_at=timezone.now()
        ).delete()
        assert admin.get(f"{base}/milestones/").json()["clients"] == [{"id": str(acme.id), "name": "Acme", "people": 2}]

    def test_shared_with_the_only_client_by_default(self, admin, base, web, make_client):
        acme = make_client("Acme", web)
        assert _post(admin, base).data["company_id"] == str(acme.company.id)
        assert _post(admin, base, company_id=None).data["company_id"] is None

    def test_with_two_clients_nobody_is_picked(self, admin, base, web, make_client):
        make_client("Acme", web)
        lumen = make_client("Lumen", web)
        assert _post(admin, base).data["company_id"] is None
        assert _post(admin, base, company_id=str(lumen.company.id)).data["company_name"] == "Lumen"

    def test_ordered_by_date_and_apart_from_the_deadline(self, admin, base, web):
        web.target_date = date(2027, 2, 1)
        web.save()
        _add(admin, base, name="Launch", date="2027-02-01")
        _add(admin, base)
        assert [row["name"] for row in _listed(admin, base)] == ["First design", "Launch"]
        web.refresh_from_db()
        assert web.target_date == date(2027, 2, 1)

    def test_changing_one_thing_leaves_the_rest(self, admin, base, web, make_client):
        make_client("Acme", web)
        issue = _issue(web)
        url = _add(admin, base, work_item_ids=[str(issue.id)])
        before = _listed(admin, base)[0]
        changed = admin.patch(url, {"name": "First draft", "color": "#b91c1c"}, format="json")
        assert changed.status_code == 200
        assert changed.json() == {**before, "name": "First draft", "color": "#b91c1c", "told": 0}
        assert admin.patch(url, {"company_id": None}, format="json").data["company_id"] is None

    def test_linked_work_is_replaced_as_a_whole(self, admin, base, web):
        first, second, third = _issue(web), _issue(web), _issue(web)
        url = _add(admin, base, work_item_ids=[str(first.id), str(second.id)])
        kept = MilestoneWorkItem.objects.get(issue=second)
        changed = admin.patch(url, {"work_item_ids": [str(second.id), str(third.id), str(third.id)]}, format="json")
        assert [item["id"] for item in changed.data["items"]] == [str(second.id), str(third.id)]
        assert MilestoneWorkItem.objects.get(issue=second).created_at == kept.created_at
        assert admin.patch(url, {"work_item_ids": []}, format="json").data["items"] == []

    def test_archived_work_keeps_its_link(self, admin, base, web):
        """The dialog doesn't show it, so saving the dialog can't be what removes it."""
        old, issue = _issue(web), _issue(web)
        url = _add(admin, base, work_item_ids=[str(old.id), str(issue.id)])
        Issue.objects.filter(pk=old.pk).update(archived_at=date(2026, 12, 1))
        assert [item["id"] for item in _listed(admin, base)[0]["items"]] == [str(issue.id)]
        # Someone had the dialog open since before it was archived
        both = {"work_item_ids": [str(old.id), str(issue.id)]}
        assert admin.patch(url, both, format="json").status_code == 200
        assert admin.patch(url, {"work_item_ids": [str(issue.id)]}, format="json").status_code == 200
        Issue.objects.filter(pk=old.pk).update(archived_at=None)
        assert {item["id"] for item in _listed(admin, base)[0]["items"]} == {str(old.id), str(issue.id)}

    @pytest.mark.parametrize(
        "change, error",
        [
            ({"name": " "}, "Give the milestone a name of up to 120 characters."),
            ({"name": "x" * 121}, "Give the milestone a name of up to 120 characters."),
            ({"date": "soon"}, "Pick a date for this milestone."),
            ({"date": None}, "Pick a date for this milestone."),
            ({"color": "red"}, "Pick one of the colors."),
            ({"color": "#1d4ed8;x"}, "Pick one of the colors."),
            ({"state": "late"}, "A milestone is planned or done."),
            ({"company_id": "acme"}, "This client isn't in this project."),
            ({"work_item_ids": ["one"]}, "One of these work items isn't in this project."),
            ({"work_item_ids": "one"}, "One of these work items isn't in this project."),
            ({"work_item_ids": [str(uuid4()) for _ in range(201)]}, "Link up to 200 work items."),
        ],
    )
    def test_what_is_refused(self, admin, base, change, error):
        refused = _post(admin, base, **change)
        assert (refused.status_code, refused.json()) == (400, {"error": error})
        url = _add(admin, base)
        refused = admin.patch(url, change, format="json")
        assert (refused.status_code, refused.json()) == (400, {"error": error})
        assert Milestone.objects.count() == 1

    def test_a_name_and_a_date_are_needed(self, admin, base):
        for payload in ({"name": "Launch"}, {"date": "2027-02-01"}, {}, []):
            assert admin.post(f"{base}/milestones/", payload, format="json").status_code == 400

    def test_deleting_keeps_the_work_items(self, admin, base, web):
        issue = _issue(web)
        url = _add(admin, base, work_item_ids=[str(issue.id)])
        assert admin.delete(url).status_code == 204
        assert _listed(admin, base) == []
        assert Issue.issue_objects.filter(pk=issue.pk).exists()
        assert admin.patch(url, {"name": "x"}, format="json").status_code == 404

    def test_one_query_count_for_one_and_ten_milestones(self, admin, base, web, make_client):
        make_client("Acme", web)

        def add():
            _add(admin, base, work_item_ids=[str(_issue(web).id), str(_issue(web, "completed").id)])

        def queries():
            with CaptureQueriesContext(connection) as captured:
                _listed(admin, base)
            # The texts of the linked work can be long
            assert not any('"issues"."description' in query["sql"] for query in captured.captured_queries)
            return len(captured)

        add()
        one = queries()
        for _ in range(9):
            add()
        assert queries() == one


class TestWhoMayChangeMilestones:
    def test_each_role(self, base, admin, member):
        url = _add(admin, base)
        person, guest, project_admin = member(15), member(5), member(20)
        assert person.get(f"{base}/milestones/").data["can_edit"] is False
        assert _post(person, base).status_code == 403
        assert person.patch(url, {"name": "x"}, format="json").status_code == 403
        assert person.patch(url, {"not_done_yet": True}, format="json").status_code == 403
        assert person.delete(url).status_code == 403
        assert guest.get(f"{base}/milestones/").status_code == 403
        assert _post(guest, base).status_code == 403
        assert guest.patch(url, {"name": "x"}, format="json").status_code == 403
        assert guest.delete(url).status_code == 403
        assert Milestone.objects.get().name == "First design"

        assert project_admin.get(f"{base}/milestones/").data["can_edit"] is True
        assert project_admin.patch(url, {"name": "Draft"}, format="json").status_code == 200
        assert _post(project_admin, base).status_code == 201
        assert project_admin.delete(url).status_code == 204

    def test_people_outside_the_project_and_clients(self, base, ws, admin, web, make_client, other_ws_project):
        url = _add(admin, base)
        colleague = UserFactory()
        WorkspaceMemberFactory(workspace=ws, member=colleague, role=20)
        for client in (
            _client(colleague),
            make_client("Acme", web),
            _client(other_ws_project.workspace.owner),
            _client(UserFactory()),
        ):
            assert client.get(f"{base}/milestones/").status_code == 403
            assert _post(client, base).status_code == 403
            assert client.patch(url, {"name": "x"}, format="json").status_code == 403
            assert client.delete(url).status_code == 403
        assert APIClient().get(f"{base}/milestones/").status_code == 401
        assert Milestone.objects.get().name == "First design"

    def test_a_milestone_of_another_project_or_workspace_stays_out_of_reach(
        self, admin, base, make_project, other_ws_project
    ):
        south = _client(other_ws_project.workspace.owner)
        elsewhere = [
            Milestone.objects.create(project=project, name="Theirs", date=date(2027, 2, 1))
            for project in (make_project("SHOP"), other_ws_project)
        ]
        for milestone in elsewhere:
            url = f"{base}/milestones/{milestone.id}/"
            assert admin.patch(url, {"name": "Ours"}, format="json").status_code == 404
            assert admin.delete(url).status_code == 404
        # The right project with the wrong workspace in front of it
        mixed = f"/api/workspaces/northside/projects/{other_ws_project.id}/milestones/"
        for client in (admin, south):
            assert client.get(mixed).status_code == 403
            assert client.delete(f"{mixed}{elsewhere[1].id}/").status_code == 403
        assert _listed(admin, base) == []
        assert set(Milestone.objects.values_list("name", flat=True)) == {"Theirs"}
        assert Milestone.objects.count() == 2

    def test_ids_of_somewhere_else_are_refused(self, admin, base, web, make_project, make_client, other_ws_project):
        shop = make_project("SHOP")
        for company in (
            make_client("Dental", shop).company,
            make_client("Unlinked").company,
            make_client("South client", other_ws_project, workspace=other_ws_project.workspace).company,
        ):
            refused = _post(admin, base, company_id=str(company.id))
            assert (refused.status_code, refused.data["error"]) == (400, "This client isn't in this project.")
        mine = _issue(web)
        triage = State.objects.create(name="Triage", group="triage", project=web, workspace=web.workspace)
        elsewhere = [
            _issue(shop),
            _issue(other_ws_project),
            Issue.objects.create(project=web, workspace=web.workspace, name="Request", state=triage),
            _issue(web, is_draft=True),
        ]
        for issue in elsewhere:
            refused = _post(admin, base, work_item_ids=[str(mine.id), str(issue.id)])
            assert refused.status_code == 400
            assert refused.data["error"] == "One of these work items isn't in this project."
        assert Milestone.objects.count() == 0

        url = _add(admin, base, work_item_ids=[str(mine.id)])
        for issue in elsewhere:
            change = {"name": "Changed", "work_item_ids": [str(issue.id)]}
            assert admin.patch(url, change, format="json").status_code == 400
        row = _listed(admin, base)[0]
        assert (row["name"], [item["id"] for item in row["items"]]) == ("First design", [str(mine.id)])

    def test_a_client_who_left_the_project_is_not_named(self, admin, base, web, make_client):
        acme = make_client("Acme", web)
        _add(admin, base)
        ClientCompanyProject.objects.filter(company=acme.company).delete()
        row = _listed(admin, base)[0]
        assert (row["company_id"], row["company_name"]) == (None, None)

    def test_a_change_after_the_client_left_is_for_the_team(self, admin, base, web, make_client):
        """The team was told only they see it. The client coming back can't show them what was written since."""
        acme = make_client("Acme", web)
        url = _add(admin, base)
        kept = _add(admin, base, name="Launch")
        ClientCompanyProject.objects.filter(company=acme.company).delete()
        assert admin.patch(url, {"name": "Stop work if they haven't paid"}, format="json").status_code == 200
        ClientCompanyProject.objects.create(company=acme.company, project=web)
        assert _names(acme) == ["Launch"]
        # A change while they're in the project leaves it shared
        assert admin.patch(kept, {"name": "Big launch"}, format="json").data["company_name"] == "Acme"


class TestHistoryOfMilestones:
    @pytest.fixture
    def recorded(self):
        with (
            mock.patch("plane.utils.milestones.record_activity") as record,
            mock.patch("plane.app.views.milestones.record_activity", record),
        ):
            yield record

    @staticmethod
    def _changes(call):
        return {change.field: (change.old, change.new) for change in call.kwargs["changes"]}

    def test_every_change_is_recorded_once(self, recorded, admin, base, web, make_client):
        make_client("Acme", web)
        issue = _issue(web)
        url = _add(admin, base)
        admin.patch(url, {"date": "2027-01-19", "company_id": None}, format="json")
        admin.patch(url, {"work_item_ids": [str(issue.id)]}, format="json")
        admin.patch(url, {"state": "done"}, format="json")
        # Nothing new in it
        admin.patch(url, {"state": "done", "name": "First design"}, format="json")
        admin.patch(url, {"name": " "}, format="json")
        admin.delete(url)

        calls = recorded.call_args_list
        assert [call.args[1] for call in calls] == ["created", "updated", "updated", "reached", "deleted"]
        assert all(call.kwargs["actor"] == admin.user for call in calls)
        assert self._changes(calls[1]) == {"date": ("2027-01-12", "2027-01-19"), "client": ("Acme", None)}
        assert self._changes(calls[2]) == {"work_items": ([], [f"WEB-{issue.sequence_id}"])}
        assert self._changes(calls[3]) == {"state": ("planned", "done")}


class TestIsItDone:
    """Once all linked work is finished, the app asks whether the milestone is done."""

    def _asks(self, admin, base):
        return _listed(admin, base)[0]["asks_done"]

    @pytest.mark.parametrize(
        "groups, asks, work",
        [
            ([], False, (0, 0)),
            (["completed", "started"], False, (1, 2)),
            (["completed", "unstarted"], False, (1, 2)),
            (["completed", "completed"], True, (2, 2)),
            # Nobody has to finish cancelled work, and it isn't a result either
            (["completed", "cancelled"], True, (1, 1)),
            (["cancelled"], False, (0, 0)),
        ],
    )
    def test_when_all_work_is_finished(self, admin, base, web, groups, asks, work):
        _add(admin, base, work_item_ids=[str(_issue(web, group).id) for group in groups])
        row = _listed(admin, base)[0]
        assert row["asks_done"] is asks
        assert (row["work"]["done"], row["work"]["total"]) == work
        assert len(row["items"]) == len(groups)

    def test_deleted_and_archived_work_does_not_count(self, admin, base, web):
        done, deleted, archived = _issue(web, "completed"), _issue(web), _issue(web, "started")
        _add(admin, base, work_item_ids=[str(issue.id) for issue in (done, deleted, archived)])
        assert _listed(admin, base)[0]["work"] == {"done": 1, "total": 3}
        Issue.objects.filter(pk=deleted.pk).update(deleted_at=timezone.now())
        Issue.objects.filter(pk=archived.pk).update(archived_at=date(2026, 12, 1))
        row = _listed(admin, base)[0]
        assert (row["work"], row["asks_done"]) == ({"done": 1, "total": 1}, True)
        Issue.objects.filter(pk=done.pk).update(deleted_at=timezone.now())
        row = _listed(admin, base)[0]
        assert (row["work"], row["asks_done"]) == ({"done": 0, "total": 0}, False)

    def test_not_yet_is_remembered_until_more_work_is_finished(self, admin, base, web):
        first = _issue(web, "completed")
        url = _add(admin, base, work_item_ids=[str(first.id)])
        assert self._asks(admin, base) is True
        assert admin.patch(url, {"not_done_yet": True}, format="json").data["asks_done"] is False
        assert self._asks(admin, base) is False

        # More work is linked, already finished
        second = _issue(web, "completed")
        linked = admin.patch(url, {"work_item_ids": [str(first.id), str(second.id)]}, format="json")
        assert linked.data["asks_done"] is True

        # Work is opened again and finished later
        admin.patch(url, {"not_done_yet": True}, format="json")
        for group, asks in (("started", False), ("completed", True)):
            second.state = State.objects.get(project=web, group=group)
            second.save()
            assert self._asks(admin, base) is asks

    def test_an_answer_ends_the_question(self, admin, base, web):
        url = _add(admin, base, work_item_ids=[str(_issue(web, "completed").id)])
        assert admin.patch(url, {"state": "done"}, format="json").data["asks_done"] is False
        # Someone who takes "done" back has just said it isn't
        assert admin.patch(url, {"state": "planned"}, format="json").data["asks_done"] is False
        assert self._asks(admin, base) is False


class TestTellingTheClientAboutANewDate:
    # Far enough away that the emails name the year
    OLD, NEW = {"date": "2041-01-19"}, {"date": "2041-01-26"}

    @pytest.fixture
    def acme(self, web, make_client):
        return make_client("Acme", web)

    def _move(self, client, url, **data):
        return client.patch(url, {**self.NEW, "tell_client": True, **data}, format="json")

    def test_only_after_a_yes(self, eager, admin, base, acme):
        url = _add(admin, base)
        assert admin.patch(url, self.OLD, format="json").data["told"] == 0
        assert mail.outbox == []
        moved = self._move(admin, url, reason="The photos are late.")
        assert moved.data["told"] == 1 and "reason" not in moved.data
        [email] = mail.outbox
        assert email.to == [acme.user.email]
        assert email.subject == "First design moved to 26 January 2041"
        assert "It was planned for 19 January 2041." in email.body
        assert "The photos are late." in email.body
        assert "/portal/northside/" in email.body
        # The words in the email are the only place the reason is
        assert "photos" not in json.dumps(admin.get(f"{base}/milestones/").json())

    def test_everyone_who_joined_gets_their_own_email(self, eager, admin, base, acme):
        for email, user in (("second@acme.test", UserFactory()), ("open@acme.test", None)):
            ClientContact.objects.create(company=acme.company, email=email, user=user, invited_at=timezone.now())
        url = _add(admin, base)
        assert self._move(admin, url).data["told"] == 2
        assert [len(email.to) for email in mail.outbox] == [1, 1]
        assert acme.user.email in {email.to[0] for email in mail.outbox}
        assert "open@acme.test" not in {email.to[0] for email in mail.outbox}

    @pytest.mark.parametrize(
        "change",
        [
            {"date": "2027-01-12"},
            {"state": "done"},
            {"company_id": None},
            {"tell_client": False},
        ],
        ids=["same date", "done", "team only", "no"],
    )
    def test_when_there_is_nothing_to_tell(self, eager, admin, base, acme, change):
        url = _add(admin, base)
        assert self._move(admin, url, **change).data["told"] == 0
        assert mail.outbox == []

    def test_a_client_who_never_saw_the_old_date_gets_nothing(self, eager, admin, base, web, acme, make_client):
        lumen = str(make_client("Lumen", web).company.id)
        url = _add(admin, base, company_id=str(acme.company.id))
        assert self._move(admin, url, company_id=lumen).data["told"] == 0
        private = _add(admin, base, company_id=None)
        assert self._move(admin, private, company_id=lumen).data["told"] == 0
        assert mail.outbox == []

    def test_nobody_joined_yet(self, eager, admin, base, acme):
        ClientContact.objects.filter(company=acme.company).update(user=None)
        url = _add(admin, base)
        assert admin.get(f"{base}/milestones/").data["clients"][0]["people"] == 0
        assert self._move(admin, url).data["told"] == 0
        assert mail.outbox == []

    def test_a_client_who_left_the_project_gets_nothing(self, eager, admin, base, web, acme):
        url = _add(admin, base)
        ClientCompanyProject.objects.filter(company=acme.company).delete()
        assert self._move(admin, url).data["told"] == 0
        assert mail.outbox == []

    def test_a_long_reason_is_refused(self, eager, admin, base, acme):
        url = _add(admin, base)
        refused = self._move(admin, url, reason="x" * 1001)
        assert (refused.status_code, refused.data["error"]) == (400, "Keep the reason under 1,000 characters.")
        assert _listed(admin, base)[0]["date"] == "2027-01-12"
        assert self._move(admin, url, reason="").status_code == 200

    def test_a_save_that_fails_sends_nothing(self, eager, admin, base, acme):
        url = _add(admin, base)
        assert self._move(admin, url, work_item_ids=[str(uuid4())]).status_code == 400
        assert mail.outbox == [] and _listed(admin, base)[0]["date"] == "2027-01-12"

    def test_the_client_is_checked_again_when_the_email_goes_out(self, eager, admin, base, web, acme, make_client):
        """The email waits in a queue. By then the milestone can be another client's, or nobody's."""
        lumen = make_client("Lumen", web).company
        _add(admin, base, company_id=str(acme.company.id))
        milestone = Milestone.objects.get()
        details = (str(milestone.id), str(acme.company.id), "2027-01-12", "2041-01-26", "")
        for company in (lumen, None):
            Milestone.objects.update(company=company)
            milestone_moved(*details)
        assert mail.outbox == []
        Milestone.objects.update(company=acme.company)
        milestone_moved(*details)
        assert [email.to for email in mail.outbox] == [[acme.user.email]]

    def test_other_features_move_it_the_same_way(self, eager, admin, base, acme, django_capture_on_commit_callbacks):
        _add(admin, base)
        milestone = Milestone.objects.get()
        with django_capture_on_commit_callbacks(execute=True):
            assert move_milestone(milestone, date(2041, 1, 19), actor=admin.user) == 0
            assert move_milestone(milestone, date(2041, 1, 26), actor=admin.user, tell_client=True, reason="Rain") == 1
        assert [email.subject for email in mail.outbox] == ["First design moved to 26 January 2041"]
        assert _listed(admin, base)[0]["date"] == "2041-01-26"

    def test_the_year_is_named_when_it_is_another_one(self):
        today = date(2026, 12, 23)
        assert day_text(date(2026, 12, 3), today) == "3 December"
        assert day_text(date(2027, 1, 26), today) == "26 January 2027"


@pytest.mark.django_db(transaction=True)
class TestAtTheSameMoment:
    def _together(self, *calls):
        def run(call):
            try:
                return call()
            finally:
                connection.close()

        with ThreadPoolExecutor(len(calls)) as pool:
            return list(pool.map(run, calls))

    def test_two_people_move_it_and_the_client_gets_one_email(self, admin, base, web, member, make_client):
        make_client("Acme", web)
        url = _add(admin, base)
        move = {"date": "2041-01-26", "tell_client": True}
        with mock.patch("plane.utils.milestones.milestone_moved.delay") as send:
            answers = self._together(
                *(lambda client=client: client.patch(url, move, format="json") for client in (admin, member(20)))
            )
        assert sorted(answer.data["told"] for answer in answers) == [0, 1]
        send.assert_called_once()

    def test_two_people_link_the_same_work(self, admin, base, web, member):
        url = _add(admin, base)
        change = {"work_item_ids": [str(_issue(web).id)]}
        answers = self._together(
            *(lambda client=client: client.patch(url, change, format="json") for client in (admin, member(20)))
        )
        assert [answer.status_code for answer in answers] == [200, 200]
        assert MilestoneWorkItem.objects.count() == 1


PORTAL = "/api/portal/northside/milestones/"


def _projects(client, **query):
    response = client.get(PORTAL, query)
    assert response.status_code == 200, response.data
    return response.json()["projects"]


def _names(client):
    return [row["name"] for project in _projects(client) for row in project["milestones"]]


class TestMilestonesInThePortal:
    def test_two_clients_see_only_their_own(self, admin, base, web, make_project, make_client):
        shop = make_project("SHOP", "Lumen shop")
        acme, lumen = make_client("Acme", web), make_client("Lumen", web, shop)
        for name, client in (("Acme draft", acme), ("Lumen draft", lumen), ("Team only", None)):
            _add(admin, base, name=name, company_id=client and str(client.company.id))
        _add(admin, f"/api/workspaces/northside/projects/{shop.id}", name="Shop opens")
        assert _names(acme) == ["Acme draft"]
        assert _names(lumen) == ["Shop opens", "Lumen draft"]
        for client, others in ((acme, "Lumen"), (lumen, "Acme")):
            seen = json.dumps(_projects(client))
            assert others not in seen and "Team only" not in seen

    @freeze_time("2026-12-23 12:00")
    def test_exactly_these_fields(self, admin, base, web, make_client):
        acme = make_client("Acme", web)
        done = _add(admin, base, name="Kick-off", date="2027-01-05", work_item_ids=[str(_issue(web).id)])
        admin.patch(done, {"state": "done"}, format="json")
        _add(admin, base, name="Launch", date="2027-02-01")
        _add(admin, base, work_item_ids=[str(_issue(web, "completed").id)])
        [project] = _projects(acme)
        assert (project["project_name"], project["company_name"]) == ("Website", "Acme")
        assert set(project) == {"project_name", "company_name", "milestones"}
        first, second, third = project["milestones"]
        assert first == {
            "id": str(Milestone.objects.get(name="Kick-off").id),
            "name": "Kick-off",
            "date": "2027-01-05",
            "color": "#1d4ed8",
            "is_done": True,
            "is_next": False,
        }
        assert [(row["name"], row["is_done"], row["is_next"]) for row in (second, third)] == [
            ("First design", False, True),
            ("Launch", False, False),
        ]

    @pytest.mark.parametrize("zone, upcoming", [("UTC", "Today"), ("Pacific/Auckland", "Tomorrow")])
    def test_a_date_that_has_passed_is_not_next(self, zone, upcoming, admin, base, web, make_client):
        acme = make_client("Acme", web)
        Project.objects.filter(pk=web.pk).update(timezone=zone)
        for name, day in (("Late", "2026-12-14"), ("Today", "2026-12-23"), ("Tomorrow", "2026-12-24")):
            _add(admin, base, name=name, date=day)
        # In Auckland it's the 24th already
        with freeze_time("2026-12-23 12:00"):
            [project] = _projects(acme)
        assert [row["name"] for row in project["milestones"] if row["is_next"]] == [upcoming]
        with freeze_time("2027-01-05 12:00"):
            [project] = _projects(acme)
        assert not any(row["is_next"] for row in project["milestones"])

    @freeze_time("2026-12-23 12:00")
    def test_someone_who_works_at_two_clients_sees_both_apart(self, admin, base, web, make_client):
        acme, lumen = make_client("Acme", web), make_client("Lumen", web)
        ClientContact.objects.create(
            company=lumen.company, email="cleo@lumen.test", user=acme.user, invited_at=timezone.now()
        )
        for client in (lumen, acme):
            _add(admin, base, name=f"{client.company.name} draft", company_id=str(client.company.id))
        assert [
            (project["company_name"], [(row["name"], row["is_next"]) for row in project["milestones"]])
            for project in _projects(acme)
        ] == [("Acme", [("Acme draft", True)]), ("Lumen", [("Lumen draft", True)])]

    @pytest.mark.parametrize("end", ["client_leaves", "archive_project", "delete_project", "delete", "team_only"])
    def test_what_ends_it(self, end, admin, base, web, make_client):
        acme = make_client("Acme", web)
        url = _add(admin, base)
        assert _names(acme) == ["First design"]
        if end == "client_leaves":
            ClientCompanyProject.objects.filter(company=acme.company).delete()
        elif end == "archive_project":
            Project.objects.filter(pk=web.pk).update(archived_at=timezone.now())
        elif end == "delete_project":
            Project.objects.filter(pk=web.pk).update(deleted_at=timezone.now())
        elif end == "delete":
            admin.delete(url)
        else:
            admin.patch(url, {"company_id": None}, format="json")
        assert _projects(acme) == []

    def test_a_new_date_shows_at_once_without_the_reason(self, admin, base, web, make_client):
        acme = make_client("Acme", web)
        url = _add(admin, base)
        change = {"date": "2027-01-19", "tell_client": True, "reason": "The photos are late."}
        admin.patch(url, change, format="json")
        [project] = _projects(acme)
        assert project["milestones"][0]["date"] == "2027-01-19"
        assert "photos" not in json.dumps(project) and "12" not in project["milestones"][0]["date"]

    def test_view_as_client_is_read_only(self, admin, base, web, make_client, member):
        acme, lumen = make_client("Acme", web), make_client("Lumen", web)
        _add(admin, base, company_id=str(acme.company.id))
        assert _projects(admin, preview=str(acme.company.id)) == _projects(acme)
        assert _projects(admin, preview=str(lumen.company.id)) == []
        assert admin.post(f"{PORTAL}?preview={acme.company.id}", {}, format="json").status_code == 403
        assert member(20).get(PORTAL, {"preview": str(acme.company.id)}).status_code == 404
        # A client can't look around with it either
        assert lumen.get(PORTAL, {"preview": str(acme.company.id)}).status_code == 404

    def test_the_client_of_another_agency_and_everyone_else(self, admin, base, web, make_client, other_ws_project):
        make_client("Acme", web)
        _add(admin, base)
        south = make_client("South client", other_ws_project, workspace=other_ws_project.workspace)
        for client in (south, admin, _client(UserFactory())):
            assert client.get(PORTAL).status_code == 404
        assert south.get("/api/portal/southbank/milestones/").json() == {"projects": []}
        assert APIClient().get(PORTAL).status_code == 401

    def test_the_same_number_of_queries_for_one_and_many(self, admin, base, web, make_client):
        acme = make_client("Acme", web)

        def queries():
            with CaptureQueriesContext(connection) as captured:
                _projects(acme)
            return len(captured)

        _add(admin, base)
        one = queries()
        for _ in range(5):
            _add(admin, base)
        assert queries() == one


class TestMilestonesInATemplate:
    START, NEW_START = date(2027, 1, 4), date(2027, 3, 1)

    @pytest.fixture
    def part(self):
        [part] = [part for part in load(TEMPLATE_PARTS) if part.key == "milestones"]
        return part()

    @pytest.fixture
    def collected(self, part, admin, base, web, make_client):
        """What a template keeps of a project with a milestone that's shared, done and linked to work."""
        make_client("Acme", web)
        self.old = _issue(web)
        url = _add(admin, base, work_item_ids=[str(self.old.id)])
        admin.patch(url, {"state": "done"}, format="json")
        return part.collect(web, self.START)

    def test_it_keeps_distances_and_no_client(self, collected):
        assert collected == [
            {
                "name": "First design",
                "days": 8,
                "color": "#1d4ed8",
                "is_shared": True,
                "work_item_ids": [str(self.old.id)],
            }
        ]
        assert "Acme" not in json.dumps(collected)

    def test_a_new_project_gets_its_own_dates_work_and_client(
        self, part, collected, admin, make_project, make_client, ws
    ):
        project = make_project("NEW")
        lumen = make_client("Lumen", project)
        new = _issue(project)
        part.create(project, collected, {str(self.old.id): str(new.id)}, self.NEW_START, admin.user)
        milestone = Milestone.objects.get(project=project)
        assert (milestone.date, milestone.state, milestone.company) == (date(2027, 3, 9), "planned", lumen.company)
        [row] = _listed(admin, f"/api/workspaces/northside/projects/{project.id}")
        assert [item["id"] for item in row["items"]] == [str(new.id)]
        assert _names(lumen) == ["First design"]

    def test_with_no_client_or_several_nobody_is_picked(self, part, collected, admin, make_project, make_client):
        alone, two = make_project("ALONE"), make_project("TWO")
        make_client("Lumen", two), make_client("Dental", two)
        for project in (alone, two):
            part.create(project, collected, {}, self.NEW_START, admin.user)
            assert Milestone.objects.get(project=project).company is None

    def test_what_was_for_the_team_stays_with_the_team(self, part, admin, base, web, make_project, make_client):
        make_client("Acme", web)
        _add(admin, base, company_id=None)
        [kept] = part.collect(web, self.START)
        assert kept["is_shared"] is False
        project = make_project("NEW")
        make_client("Lumen", project)
        part.create(project, [kept], {}, self.NEW_START, admin.user)
        assert Milestone.objects.get(project=project).company is None

    def test_work_that_did_not_come_along_is_left_out(self, part, collected, admin, make_project, other_ws_project):
        project = make_project("NEW")
        # Also when the list of new work names something that isn't in the new project
        for ids in ({}, {str(self.old.id): str(_issue(other_ws_project).id)}):
            part.create(project, collected, ids, self.NEW_START, admin.user)
        assert Milestone.objects.filter(project=project).count() == 2
        assert not MilestoneWorkItem.objects.filter(project=project).exists()

    def test_the_history_says_it_came_from_a_template(self, part, collected, admin, make_project):
        with mock.patch("plane.utils.milestones.record_activity") as record:
            part.create(make_project("NEW"), collected, {}, self.NEW_START, admin.user)
        [call] = record.call_args_list
        assert (call.args[1], call.kwargs["source"], call.kwargs["actor"]) == ("created", "template", admin.user)
