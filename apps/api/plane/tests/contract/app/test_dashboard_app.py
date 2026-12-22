# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Dashboards: who can change them, and what their charts count for whom."""

from datetime import date, datetime, timezone

import pytest
from rest_framework.test import APIClient

from plane.db.models import (
    ClientCompany,
    ClientCompanyProject,
    ClientWorkItem,
    Dashboard,
    Issue,
    IssueAssignee,
    ReviewRound,
    State,
    TimeEntry,
)
from plane.tests.factories import (
    ProjectFactory,
    ProjectMemberFactory,
    UserFactory,
    WorkspaceFactory,
    WorkspaceMemberFactory,
)

pytestmark = [pytest.mark.contract, pytest.mark.django_db]

# A Tuesday
TODAY = date(2026, 12, 22)
URL = "/api/workspaces/northside/dashboards/"
CHART = {"id": "a", "name": "", "measure": "late", "split": "client", "kind": "bars", "width": 2}


def _client(user):
    client = APIClient()
    client.force_authenticate(user=user)
    return client


@pytest.fixture
def ws(db):
    owner = UserFactory(first_name="Tess", last_name="Hill")
    workspace = WorkspaceFactory(name="Northside", slug="northside", owner=owner)
    WorkspaceMemberFactory(workspace=workspace, member=owner, role=20)
    return workspace


@pytest.fixture
def make_project(ws):
    def make(key):
        project = ProjectFactory(workspace=ws, name=f"Project {key}", identifier=key)
        ProjectMemberFactory(project=project, workspace=ws, member=ws.owner, role=20)
        for group in ("unstarted", "started", "completed", "cancelled"):
            State.objects.create(name=group, group=group, project=project, workspace=ws, default=group == "unstarted")
        return project

    return make


@pytest.fixture
def web(make_project):
    return make_project("WEB")


@pytest.fixture
def shop(make_project):
    return make_project("SHOP")


@pytest.fixture
def admin(ws):
    return _client(ws.owner)


@pytest.fixture
def omar(ws, web):
    """On the team of the website, and nothing else."""
    user = UserFactory(first_name="Omar", last_name="Reyes")
    WorkspaceMemberFactory(workspace=ws, member=user, role=15)
    ProjectMemberFactory(project=web, workspace=ws, member=user, role=15)
    return user


def _company(ws, name, *projects, **kwargs):
    company = ClientCompany.objects.create(workspace=ws, name=name, **kwargs)
    for project in projects:
        ClientCompanyProject.objects.create(company=company, project=project)
    return company


def _issue(project, group="unstarted", due=None, people=(), done=None, **kwargs):
    state = State.objects.get(project=project, group=group)
    issue = Issue.objects.create(
        project=project, workspace=project.workspace, name="Homepage", state=state, target_date=due, **kwargs
    )
    for person in people:
        IssueAssignee.objects.create(issue=issue, assignee=person, project=project, workspace=project.workspace)
    if done:
        Issue.objects.filter(pk=issue.pk).update(completed_at=done)
    return issue


def _review(issue, company):
    item = ClientWorkItem.objects.create(project=issue.project, issue=issue, company=company)
    return ReviewRound.objects.create(project=issue.project, client_item=item, note="Have a look")


def _time(issue, user, minutes, day=TODAY, billable=True):
    TimeEntry.objects.create(
        issue=issue, project=issue.project, user=user, minutes=minutes, date=day, is_billable=billable, work_item="x"
    )


def _chart(client, measure, split="", **params):
    query = {"measure": measure, "split": split, "today": TODAY.isoformat(), **params}
    response = client.get(f"{URL}chart/", query)
    assert response.status_code == 200, response.data
    return response.json()


def _rows(client, measure, split, **params):
    return [(row["name"] or row["key"], row["value"]) for row in _chart(client, measure, split, **params)["rows"]]


class TestDashboards:
    def test_everyone_starts_with_the_ready_made_one(self, admin, omar):
        [dashboard] = admin.get(URL).json()
        assert dashboard["name"] == "" and dashboard["can_edit"]
        assert len(dashboard["charts"]) == 8
        [same] = _client(omar).get(URL).json()
        assert same["id"] == dashboard["id"] and not same["can_edit"]

    def test_the_ready_made_charts_can_be_saved_again(self, admin):
        [dashboard] = admin.get(URL).json()
        response = admin.patch(f"{URL}{dashboard['id']}/", {"charts": dashboard["charts"]}, format="json")
        assert response.status_code == 200, response.data
        assert response.json() == dashboard

    def test_the_ready_made_one_comes_back_when_nothing_is_left(self, admin):
        [dashboard] = admin.get(URL).json()
        assert admin.delete(f"{URL}{dashboard['id']}/").status_code == 204
        [new] = admin.get(URL).json()
        assert new["id"] != dashboard["id"] and len(new["charts"]) == 8

    def test_members_change_their_own_only(self, admin, omar):
        member = _client(omar)
        [ready_made] = member.get(URL).json()
        mine = member.post(URL, {"name": "Mine", "charts": [CHART]}, format="json").json()
        assert mine["can_edit"] and mine["charts"] == [CHART]
        assert member.patch(f"{URL}{mine['id']}/", {"name": "My work"}, format="json").json()["name"] == "My work"
        for call in (
            member.patch(f"{URL}{ready_made['id']}/", {"charts": []}, format="json"),
            member.delete(f"{URL}{ready_made['id']}/"),
        ):
            assert call.status_code == 404
        assert Dashboard.objects.get(pk=ready_made["id"]).charts
        # Admins can change everyone's
        assert [row["can_edit"] for row in admin.get(URL).json()] == [True, True]
        assert admin.delete(f"{URL}{mine['id']}/").status_code == 204

    @pytest.mark.parametrize(
        "change",
        [
            {"measure": "money"},
            {"split": "status"},
            {"split": "week"},
            {"split": "", "kind": "bars"},
            {"kind": "number"},
            {"kind": "line"},
            {"width": 5},
            {"width": 0},
            {"name": "x" * 101},
        ],
    )
    def test_refuses_charts_that_cannot_work(self, admin, change):
        response = admin.post(URL, {"name": "New", "charts": [{**CHART, **change}]}, format="json")
        assert response.status_code == 400

    def test_refuses_no_name_and_double_ids(self, admin):
        assert admin.post(URL, {"name": " ", "charts": []}, format="json").status_code == 400
        assert admin.post(URL, {"name": "New", "charts": [CHART, CHART]}, format="json").status_code == 400

    def test_guests_and_strangers_stay_out(self, ws, web):
        guest = UserFactory()
        WorkspaceMemberFactory(workspace=ws, member=guest, role=5)
        ProjectMemberFactory(project=web, workspace=ws, member=guest, role=5)
        for user in (guest, UserFactory()):
            client = _client(user)
            assert client.get(URL).status_code == 403
            assert client.post(URL, {"name": "New", "charts": []}, format="json").status_code == 403
            query = {"measure": "open", "today": TODAY.isoformat()}
            assert client.get(f"{URL}chart/", query).status_code == 403

    def test_another_workspace_cannot_be_reached(self, admin):
        other = WorkspaceFactory(name="Other", slug="other", owner=UserFactory())
        dashboard = Dashboard.objects.create(workspace=other, name="Theirs")
        assert admin.patch(f"{URL}{dashboard.id}/", {"name": "Mine"}, format="json").status_code == 404
        assert admin.delete(f"{URL}{dashboard.id}/").status_code == 404


class TestWork:
    def test_open_and_late(self, admin, web):
        _issue(web, due=date(2026, 12, 21))
        _issue(web, "started", due=TODAY)
        _issue(web, "completed", due=date(2026, 12, 1))
        _issue(web, "cancelled", due=date(2026, 12, 1))
        assert _chart(admin, "open") == {"total": 2, "rows": []}
        assert _chart(admin, "late")["total"] == 1

    def test_waiting_and_status(self, admin, ws, web):
        company = _company(ws, "Riverside", web)
        _review(_issue(web, "started"), company)
        _issue(web, "started")
        _issue(web)
        assert _chart(admin, "waiting")["total"] == 1
        assert _rows(admin, "waiting", "client") == [("Riverside", 1)]
        data = _chart(admin, "open", "status")
        assert data["total"] == 3
        assert {row["key"]: row["value"] for row in data["rows"]} == {"todo": 1, "started": 1, "waiting": 1}

    def test_by_client_falls_back_to_the_projects_only_client(self, admin, ws, web, shop, make_project):
        _company(ws, "Riverside", web, shop)
        harbor = _company(ws, "Harbor", shop)
        _issue(web)
        _review(_issue(shop), harbor)
        # Two clients share this project, so nobody can tell whose work it is
        _issue(shop)
        _issue(make_project("OWN"))
        rows = {row["name"]: row["value"] for row in _chart(admin, "open", "client")["rows"]}
        assert rows == {"Riverside": 1, "Harbor": 1, None: 2}

    def test_by_person_counts_shared_work_for_both(self, admin, ws, web, omar):
        _issue(web, people=[ws.owner, omar])
        _issue(web, people=[omar])
        _issue(web)
        data = _chart(admin, "open", "person")
        assert data["total"] == 3
        assert [(row["name"], row["value"]) for row in data["rows"]] == [("Omar Reyes", 2), (None, 1), ("Tess Hill", 1)]

    def test_by_project_skips_empty_and_archived_ones(self, admin, web, shop, make_project):
        _issue(web)
        archived = make_project("OLD")
        _issue(archived)
        archived.archived_at = datetime(2026, 12, 1, tzinfo=timezone.utc)
        archived.save()
        assert _rows(admin, "open", "project") == [("Project WEB", 1)]

    def test_finished_this_month_and_by_week(self, admin, web):
        for day in (datetime(2026, 12, 22, 9), datetime(2026, 12, 21, 9), datetime(2026, 12, 20, 9)):
            _issue(web, "completed", done=day.replace(tzinfo=timezone.utc))
        _issue(web, "completed", done=datetime(2026, 11, 24, 9, tzinfo=timezone.utc))
        _issue(web, "completed", done=datetime(2026, 11, 1, 9, tzinfo=timezone.utc))
        assert _chart(admin, "done")["total"] == 3
        assert _rows(admin, "done", "week") == [
            ("2026-11-23", 1),
            ("2026-11-30", 0),
            ("2026-12-07", 0),
            ("2026-12-14", 1),
            ("2026-12-21", 2),
        ]
        # With weeks that start on Sunday, the 20th belongs to this week
        assert _rows(admin, "done", "week", week_start=0)[-1] == ("2026-12-20", 3)

    def test_finished_work_follows_the_readers_timezone(self, admin, ws, web):
        # Still November 30 in New York
        _issue(web, "completed", done=datetime(2026, 12, 1, 3, tzinfo=timezone.utc))
        assert _chart(admin, "done")["total"] == 1
        ws.owner.user_timezone = "America/New_York"
        ws.owner.save()
        assert _chart(_client(ws.owner), "done")["total"] == 0

    def test_members_count_their_own_projects_only(self, web, shop, omar):
        _issue(web)
        _issue(shop)
        assert _chart(_client(omar), "open")["total"] == 1
        assert _rows(_client(omar), "open", "project") == [("Project WEB", 1)]


class TestTime:
    def test_hours_this_month(self, admin, ws, web, omar):
        _company(ws, "Riverside", web)
        issue = _issue(web)
        _time(issue, ws.owner, 90)
        _time(issue, omar, 30, day=date(2026, 12, 1), billable=False)
        _time(issue, omar, 60, day=date(2026, 11, 30))
        assert _chart(admin, "hours")["total"] == 120
        assert _rows(admin, "hours", "client") == [("Riverside", 120)]
        assert _rows(admin, "hours", "person") == [("Tess Hill", 90), ("Omar Reyes", 30)]
        # Weeks go back further than the month
        assert [value for _, value in _rows(admin, "hours", "week")] == [0, 90, 0, 0, 90]

    def test_worth_uses_each_clients_rate(self, admin, ws, web, shop, make_project):
        _company(ws, "Riverside", web, hourly_rate=90)
        _company(ws, "Harbor", shop)
        _time(_issue(web), ws.owner, 90)
        _time(_issue(web), ws.owner, 60, billable=False)
        _time(_issue(shop), ws.owner, 60)
        _time(_issue(make_project("OWN")), ws.owner, 60)
        data = _chart(admin, "worth", "client")
        assert data["total"] == 135
        assert [(row["name"], row["value"]) for row in data["rows"]] == [("Riverside", 135)]

    def test_members_never_see_worth_or_other_projects(self, ws, web, shop, omar):
        _time(_issue(web), ws.owner, 60)
        _time(_issue(shop), ws.owner, 60)
        member = _client(omar)
        assert _chart(member, "hours")["total"] == 60
        response = member.get(f"{URL}chart/", {"measure": "worth", "today": TODAY.isoformat()})
        assert response.status_code == 403
