# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Milestones: the dates of a project, the work behind them, and what a client sees of them."""

from datetime import date
from unittest import mock
from uuid import uuid4

import pytest
from django.db import IntegrityError, connection, transaction
from django.test.utils import CaptureQueriesContext
from rest_framework.test import APIClient

from plane.db.models import (
    ClientCompany,
    ClientCompanyProject,
    ClientContact,
    Issue,
    Milestone,
    MilestoneWorkItem,
    State,
)
from plane.tests.factories import (
    ProjectFactory,
    ProjectMemberFactory,
    UserFactory,
    WorkspaceFactory,
    WorkspaceMemberFactory,
)

pytestmark = [pytest.mark.contract, pytest.mark.django_db]


def _client(user):
    client = APIClient()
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
        ClientContact.objects.create(company=company, email=user.email, user=user)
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
        ClientContact.objects.create(company=acme, email="left@acme.test", user=UserFactory(is_active=False))
        ClientContact.objects.create(company=acme, email="second@acme.test", user=UserFactory())
        ClientContact.objects.create(company=acme, email="gone@acme.test", user=UserFactory()).delete()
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
