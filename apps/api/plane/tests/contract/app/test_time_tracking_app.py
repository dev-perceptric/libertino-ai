# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Time tracking: the timer, whose client the hours count for, and who may see hours and money."""

from datetime import date, timedelta

import pytest
from django.utils import timezone
from rest_framework.test import APIClient

from plane.bgtasks.deletion_task import soft_delete_related_objects
from plane.db.models import ClientCompany, ClientCompanyProject, ClientContact, ClientWorkItem, Issue, TimeEntry, Timer
from plane.tests.factories import (
    ProjectFactory,
    ProjectMemberFactory,
    UserFactory,
    WorkspaceFactory,
    WorkspaceMemberFactory,
)

pytestmark = [pytest.mark.contract, pytest.mark.django_db]

BASE = "/api/workspaces/northside"
MONTH = {"start": "2026-12-01", "end": "2026-12-31"}
ENTRY = {"minutes": 90, "date": "2026-12-10"}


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
def admin(ws):
    return _client(ws.owner)


@pytest.fixture
def person(ws):
    """Add someone to the workspace and to projects."""

    def add(role=15, projects=(), project_role=None):
        user = UserFactory()
        WorkspaceMemberFactory(workspace=ws, member=user, role=role)
        for project in projects:
            ProjectMemberFactory(project=project, workspace=ws, member=user, role=project_role or role)
        return user

    return add


@pytest.fixture
def make_project(ws):
    def make(key):
        project = ProjectFactory(workspace=ws, name=f"Project {key}", identifier=key)
        ProjectMemberFactory(project=project, workspace=ws, member=ws.owner, role=20)
        return project

    return make


@pytest.fixture
def web(make_project):
    return make_project("WEB")


@pytest.fixture
def item(web, ws):
    return Issue.objects.create(name="Homepage", project=web, workspace=ws)


@pytest.fixture
def make_company(ws):
    def make(name, *projects, **fields):
        company = ClientCompany.objects.create(workspace=ws, name=name, **fields)
        for project in projects:
            ClientCompanyProject.objects.create(company=company, project=project)
        return company

    return make


@pytest.fixture
def bakery(make_company, web):
    return make_company("Bakery", web, hourly_rate=90, monthly_hours=30)


def _time_url(item):
    return f"{BASE}/projects/{item.project_id}/issues/{item.id}/time/"


def _log(client, item, **data):
    response = client.post(_time_url(item), {**ENTRY, **data}, format="json")
    assert response.status_code == 201, response.data
    return response.data


def _start(client, item, **data):
    return client.post(
        f"{BASE}/timer/", {"issue_id": str(item.id), "project_id": str(item.project_id), **data}, format="json"
    )


class TestTimer:
    def test_start_pause_resume_and_save(self, admin, item, ws):
        assert admin.get(f"{BASE}/timer/").data == {"timer": None}
        assert _start(admin, item).data["timer"]["is_running"] is True
        Timer.objects.update(running_since=timezone.now() - timedelta(minutes=10))

        paused = admin.patch(f"{BASE}/timer/", {"is_running": False}, format="json").data["timer"]
        assert (paused["is_running"], paused["seconds"]) == (False, 600)
        assert admin.get(f"{BASE}/timer/").data["timer"]["seconds"] == 600

        admin.patch(f"{BASE}/timer/", {"is_running": True}, format="json")
        Timer.objects.update(running_since=timezone.now() - timedelta(minutes=5))
        assert admin.get(f"{BASE}/timer/").data["timer"]["seconds"] == 900

        saved = admin.post(f"{BASE}/timer/stop/", {**ENTRY, "minutes": 15, "note": "Hero"}, format="json")
        assert saved.status_code == 204
        entry = TimeEntry.objects.get()
        assert (entry.minutes, entry.note, entry.user_id) == (15, "Hero", ws.owner_id)
        assert entry.work_item == "WEB-1 Homepage"
        assert admin.get(f"{BASE}/timer/").data == {"timer": None}

    def test_one_timer_per_person(self, admin, item, web, ws, person):
        other = Issue.objects.create(name="Menu", project=web, workspace=ws)
        _start(admin, item)
        assert _start(admin, item).status_code == 200
        blocked = _start(admin, other)
        assert (blocked.status_code, blocked.data["timer"]["name"]) == (409, "Homepage")

        Timer.objects.update(running_since=timezone.now() - timedelta(minutes=20))
        switched = _start(admin, other, save_current=True, date="2026-12-10")
        assert (switched.status_code, switched.data["timer"]["name"]) == (201, "Menu")
        entry = TimeEntry.objects.get()
        assert (entry.issue_id, entry.minutes, entry.date) == (item.id, 20, date(2026, 12, 10))

        assert _start(_client(person(projects=[web])), item).status_code == 201

    def test_a_forgotten_timer_is_not_saved_blindly(self, admin, item, web, ws):
        _start(admin, item)
        Timer.objects.update(running_since=timezone.now() - timedelta(days=3))
        other = Issue.objects.create(name="Menu", project=web, workspace=ws)
        assert _start(admin, other, save_current=True).status_code == 400
        assert Timer.objects.get().issue_id == item.id
        assert not TimeEntry.objects.exists()

    def test_throw_away(self, admin, item):
        _start(admin, item)
        assert admin.delete(f"{BASE}/timer/").status_code == 204
        assert not Timer.objects.exists() and not TimeEntry.objects.exists()

    def test_deleted_work_item_frees_the_timer(self, admin, item, web, ws):
        _start(admin, item)
        Issue.objects.filter(pk=item.pk).delete()
        assert admin.get(f"{BASE}/timer/").data == {"timer": None}
        assert _start(admin, Issue.objects.create(name="Menu", project=web, workspace=ws)).status_code == 201

    def test_needs_a_project_the_person_works_in(self, item, person, web, make_project):
        assert _start(_client(person()), item).status_code == 404
        assert _start(_client(person(projects=[web], project_role=5)), item).status_code == 404
        assert _start(_client(person(role=5, projects=[web])), item).status_code == 403


class TestLogging:
    def test_log_change_and_delete(self, admin, item, bakery):
        data = _log(admin, item, note="Design", is_billable=False)
        assert (data["minutes"], data["client_name"]) == (90, "Bakery")
        entry = data["entries"][0]
        assert (entry["note"], entry["is_billable"], entry["can_edit"]) == ("Design", False, True)

        url = f"{BASE}/time/entries/{entry['id']}/"
        assert admin.patch(url, {"minutes": 30, "is_billable": True}, format="json").status_code == 204
        changed = admin.get(_time_url(item)).data
        assert (changed["minutes"], changed["entries"][0]["note"]) == (30, "Design")
        assert admin.delete(url).status_code == 204
        assert admin.get(_time_url(item)).data["entries"] == []

    @pytest.mark.parametrize(
        "data", [{"minutes": 0}, {"minutes": 1441}, {"date": "2999-01-01"}, {"note": "x" * 501}, {"minutes": "a"}]
    )
    def test_refuses_impossible_time(self, admin, item, data):
        assert admin.post(_time_url(item), {**ENTRY, **data}, format="json").status_code == 400

    def test_people_change_their_own_and_admins_change_any(self, admin, item, web, person):
        mine, peer = (_client(person(projects=[web])) for _ in range(2))
        lead = _client(person(projects=[web], project_role=20))
        entry = _log(mine, item)["entries"][0]
        url = f"{BASE}/time/entries/{entry['id']}/"
        assert peer.get(_time_url(item)).data["entries"][0]["can_edit"] is False
        assert peer.patch(url, {"minutes": 1}, format="json").status_code == 404
        assert peer.delete(url).status_code == 404
        for client in (mine, lead, admin):
            assert client.get(_time_url(item)).data["entries"][0]["can_edit"] is True
            assert client.patch(url, {"minutes": 45}, format="json").status_code == 204

    def test_hours_outlive_the_work_item(self, admin, item, bakery):
        _log(admin, item)
        for _ in range(2):  # right after deleting, and after the clean-up ran
            Issue.objects.filter(pk=item.pk).delete()
            entries = admin.get(f"{BASE}/time/entries/", {**MONTH, "client": str(bakery.id)}).data
            assert entries["total"] == 1
            assert (entries["entries"][0]["work_item"], entries["entries"][0]["issue_id"]) == ("WEB-1 Homepage", None)
            soft_delete_related_objects("db", "issue", item.pk)


def _dollars(worth):
    """Nothing in these tests is paid in another currency."""
    assert {part["currency"] for part in worth} <= {"USD"}
    return sum(float(part["amount"]) for part in worth)


class TestReport:
    def _by_client(self, client, **params):
        report = client.get(f"{BASE}/time/", {**MONTH, **params}).data
        names = {row["id"]: row["name"] for row in report["clients"]}
        totals = {}
        for row in report["rows"]:
            name = names.get(row["client_id"])
            totals[name] = tuple(
                a + b for a, b in zip(
                    totals.get(name, (0, 0, 0)), (row["minutes"], row["billable_minutes"], _dollars(row["worth"]))
                )
            )  # fmt: skip
        return totals

    def test_hours_and_worth_per_client(self, admin, item, bakery, ws, make_project, make_company):
        shared, internal = make_project("SHR"), make_project("INT")
        coffee = make_company("Coffee", shared, hourly_rate="85.50")
        make_company("Books", shared)
        for_coffee, unclear, own = (
            Issue.objects.create(name="Work", project=project, workspace=ws) for project in (shared, shared, internal)
        )
        ClientWorkItem.objects.create(issue=for_coffee, project=shared, company=coffee, is_shared=False)

        _log(admin, item)
        _log(admin, item, minutes=30, is_billable=False)
        _log(admin, item, date="2026-11-30")
        _log(admin, for_coffee, minutes=60)
        _log(admin, unclear, minutes=10)
        _log(admin, own, minutes=20)

        assert self._by_client(admin) == {"Bakery": (120, 90, 135.0), "Coffee": (60, 60, 85.5), None: (30, 0, 0)}

        def count(client):
            return admin.get(f"{BASE}/time/entries/", {**MONTH, "client": client}).data["total"]

        assert (count(str(bakery.id)), count(str(coffee.id)), count("none")) == (2, 1, 2)
        worth = [entry["worth"] for entry in admin.get(f"{BASE}/time/entries/", MONTH).data["entries"]]
        assert [part and _dollars([part]) for part in worth] == [None, None, 85.5, 0, 135.0]
        page = admin.get(f"{BASE}/time/entries/", {**MONTH, "limit": 2, "offset": 4}).data
        assert (page["total"], len(page["entries"])) == (5, 1)

        # Their hours stay when a client leaves
        bakery.delete()
        assert self._by_client(admin)[None] == (150, 0, 0)

    def test_members_see_their_projects_and_no_money(self, admin, item, web, bakery, person, ws, make_project):
        hidden = make_project("HID")
        _log(admin, item)
        _log(admin, Issue.objects.create(name="Secret", project=hidden, workspace=ws))
        member = _client(person(projects=[web]))

        report = member.get(f"{BASE}/time/", MONTH).data
        assert [row["project_id"] for row in report["rows"]] == [str(web.id)]
        assert "worth" not in report["rows"][0]
        assert report["clients"][0]["monthly_hours"] == 30
        seen = member.get(f"{BASE}/time/entries/", MONTH).data
        assert seen["total"] == 1 and "worth" not in seen["entries"][0]
        assert "worth" not in member.get(_time_url(item)).data["entries"][0]
        clients = member.get(f"{BASE}/clients/").data
        assert "hourly_rate" not in clients[0]

        # With work they can't see, "hours left" would be wrong
        ClientCompanyProject.objects.create(company=bakery, project=hidden)
        assert member.get(f"{BASE}/time/", MONTH).data["clients"][0]["monthly_hours"] is None
        assert member.get(f"{BASE}/time/", {**MONTH, "client": str(bakery.id)}).data["rows"][0]["minutes"] == 90

    def test_guests_clients_and_strangers_see_nothing(self, admin, item, web, bakery, person):
        _log(admin, item)
        contact, stranger = UserFactory(), UserFactory()
        ClientContact.objects.create(company=bakery, email=contact.email, user=contact, invited_at=timezone.now())
        guest = person(role=5, projects=[web])
        project_guest = person(projects=[web], project_role=5)
        for user in (guest, contact, stranger):
            for path in ("time/", "time/entries/", "timer/"):
                assert _client(user).get(f"{BASE}/{path}", MONTH).status_code == 403
        for user in (guest, contact, stranger, project_guest):
            assert _client(user).get(_time_url(item)).status_code == 403
            assert _client(user).post(_time_url(item), ENTRY, format="json").status_code == 403
        assert _client(project_guest).get(f"{BASE}/time/", MONTH).data["rows"] == []

    def test_other_workspaces_stay_apart(self, admin, item, ws):
        _log(admin, item)
        other = WorkspaceFactory(name="Other", slug="other", owner=ws.owner)
        WorkspaceMemberFactory(workspace=other, member=ws.owner, role=20)
        assert admin.get("/api/workspaces/other/time/", MONTH).data["rows"] == []
        entry = TimeEntry.objects.get()
        assert admin.delete(f"/api/workspaces/other/time/entries/{entry.id}/").status_code == 404

    @pytest.mark.parametrize("params", [{}, {**MONTH, "client": "x"}, {**MONTH, "limit": 5000}])
    def test_refuses_bad_filters(self, admin, params):
        assert admin.get(f"{BASE}/time/entries/", params).status_code == 400


class TestRates:
    def test_admin_sets_rate_and_hours(self, admin, bakery):
        url = f"{BASE}/clients/{bakery.id}/"
        saved = admin.patch(url, {"hourly_rate": "95.50", "monthly_hours": 20}, format="json").data
        assert (saved["hourly_rate"], saved["monthly_hours"]) == (95.5, 20)
        # Other changes leave them alone, and empty means none
        assert admin.patch(url, {"name": "Baker"}, format="json").data["hourly_rate"] == 95.5
        cleared = admin.patch(url, {"hourly_rate": None, "monthly_hours": None}, format="json").data
        assert (cleared["hourly_rate"], cleared["monthly_hours"]) == (None, None)
        assert admin.patch(url, {"hourly_rate": -1}, format="json").status_code == 400

    def test_currency(self, admin, ws):
        url = f"{BASE}/"
        assert admin.get(url).data["currency"] == "USD"
        assert admin.patch(url, {"currency": "EUR"}, format="json").data["currency"] == "EUR"
        assert admin.patch(url, {"currency": "euro"}, format="json").status_code == 400
