# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""The project overview: progress, what needs attention, updates, and what a client sees of it."""

from datetime import date, timedelta
from unittest import mock

import pytest
from django.utils import timezone
from rest_framework.test import APIClient

from plane.db.models import (
    ClientCompany,
    ClientCompanyProject,
    ClientContact,
    ClientWorkItem,
    Issue,
    ProjectUpdate,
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

TODAY = date(2026, 12, 22)
UPDATE = {"health": "on_track", "text": "The homepage is done."}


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
        return user

    return add


@pytest.fixture
def make_client(ws):
    def make(name, *projects, **kwargs):
        company = ClientCompany.objects.create(workspace=ws, name=name, **kwargs)
        for project in projects:
            ClientCompanyProject.objects.create(company=company, project=project)
        user = UserFactory()
        ClientContact.objects.create(company=company, email=user.email, user=user, invited_at=timezone.now())
        return company, user

    return make


def _issue(project, group="unstarted", due=None, **kwargs):
    state = State.objects.get(project=project, group=group)
    return Issue.objects.create(
        project=project, workspace=project.workspace, name="Homepage", state=state, target_date=due, **kwargs
    )


def _review(issue, company, days=0):
    item = ClientWorkItem.objects.create(project=issue.project, issue=issue, company=company)
    review = ReviewRound.objects.create(project=issue.project, client_item=item, note="Have a look")
    ReviewRound.objects.filter(pk=review.pk).update(created_at=timezone.now() - timedelta(days=days))
    return review


def _overview(client, base):
    response = client.get(f"{base}/overview/", {"today": TODAY.isoformat()})
    assert response.status_code == 200, response.data
    return response.json()


class TestOverview:
    def test_an_empty_project(self, admin, base):
        data = _overview(admin, base)
        assert data["counts"] == {"todo": 0, "started": 0, "waiting": 0, "done": 0}
        assert data["waiting"] == {"count": 0, "since": None}
        assert data["attention"] == [] and data["updates"] == [] and data["clients"] == []
        assert data["time"] == {"minutes": 0, "client": None}

    def test_progress_and_what_needs_attention(self, admin, base, web, make_client):
        bakery, _ = make_client("Bakery", web)
        _issue(web), _issue(web, "completed", due=date(2026, 12, 1)), _issue(web, "cancelled", due=date(2026, 12, 1))
        soon, late = _issue(web, "started", due=date(2026, 12, 28)), _issue(web, due=date(2026, 12, 19))
        _issue(web, due=date(2026, 12, 29))
        _issue(web, due=date(2026, 12, 1), archived_at=TODAY)
        # Also late, but it's the client's turn
        sent = _issue(web, "started", due=date(2026, 12, 20))
        _review(sent, bakery, days=4)

        data = _overview(admin, base)
        assert data["counts"] == {"todo": 3, "started": 1, "waiting": 1, "done": 1}
        assert [(row["issue_id"], row["kind"]) for row in data["attention"]] == [
            (str(sent.id), "waiting"), (str(late.id), "late"), (str(soon.id), "due"),
        ]  # fmt: skip
        assert data["attention_count"] == 3 and data["waiting"]["count"] == 1
        assert data["attention"][0]["can_remind"] is True

    def test_a_closed_project_keeps_its_progress(self, admin, base, web):
        _issue(web), _issue(web, "completed"), _issue(web, "completed", archived_at=TODAY)
        type(web).objects.filter(pk=web.id).update(archived_at=timezone.now())
        assert _overview(admin, base)["counts"] == {"todo": 1, "started": 0, "waiting": 0, "done": 1}

    def test_work_due_today_is_not_late(self, admin, base, web):
        _issue(web, due=TODAY)
        assert _overview(admin, base)["attention"][0]["kind"] == "due"

    def test_the_list_stays_short(self, admin, base, web):
        for _ in range(10):
            _issue(web, due=TODAY)
        data = _overview(admin, base)
        assert len(data["attention"]) == 8 and data["attention_count"] == 10

    def test_time_this_month(self, ws, admin, base, web, make_project, make_client, member):
        shop = make_project("SHOP")
        make_client("Bakery", web, shop, monthly_hours=30)
        for project, minutes, day in ((web, 60, 3), (shop, 90, 4)):
            TimeEntry.objects.create(
                project=project, user=ws.owner, work_item="x", minutes=minutes, date=TODAY.replace(day=day)
            )
        TimeEntry.objects.create(project=web, user=ws.owner, work_item="x", minutes=999, date=date(2026, 11, 30))
        assert _overview(admin, base)["time"] == {"minutes": 60, "client": {"minutes": 150, "monthly_hours": 30}}
        # Works in one of the client's two projects
        assert _overview(_client(member()), base)["time"] == {"minutes": 60, "client": None}

    def test_who_gets_in(self, base, member, web, make_client):
        _overview(_client(member()), base)
        _, contact = make_client("Bakery", web)
        for user in (member(project_role=5), contact, UserFactory()):
            assert _client(user).get(f"{base}/overview/", {"today": "2026-12-22"}).status_code == 403
            assert _client(user).post(f"{base}/updates/", UPDATE, format="json").status_code == 403
        assert not ProjectUpdate.objects.exists()


class TestUpdates:
    def test_post_change_and_delete(self, admin, base, member):
        omar = _client(member())
        assert omar.post(f"{base}/updates/", UPDATE, format="json").status_code == 201
        assert admin.post(f"{base}/updates/", {**UPDATE, "health": "at_risk"}, format="json").status_code == 201

        newest, first = _overview(omar, base)["updates"]
        assert (newest["health"], newest["can_edit"], newest["author"]) == ("at_risk", False, "Tess Hill")
        assert (first["health"], first["can_edit"], first["author"]) == ("on_track", True, "Omar Reyes")

        # Other people's updates are for project admins
        assert omar.patch(f"{base}/updates/{newest['id']}/", {"text": "x"}, format="json").status_code == 404
        assert omar.delete(f"{base}/updates/{newest['id']}/").status_code == 404
        assert admin.patch(f"{base}/updates/{first['id']}/", {"text": "Fixed"}, format="json").status_code == 204
        assert omar.delete(f"{base}/updates/{first['id']}/").status_code == 204
        assert [row["id"] for row in _overview(admin, base)["updates"]] == [newest["id"]]

    @pytest.mark.parametrize("change", [{"text": "  "}, {"health": "fine"}, {"text": "x" * 5001}])
    def test_what_is_refused(self, admin, base, change):
        assert admin.post(f"{base}/updates/", {**UPDATE, **change}, format="json").status_code == 400

    def test_only_a_client_of_the_project_can_be_picked(self, admin, base, make_project, make_client):
        other, _ = make_client("Dental", make_project("SHOP"))
        payload = {**UPDATE, "company_id": str(other.id)}
        assert admin.post(f"{base}/updates/", payload, format="json").status_code == 400

    def test_an_update_of_another_project_stays_out_of_reach(self, admin, base, make_project):
        other = make_project("SHOP")
        update = ProjectUpdate.objects.create(project=other, health="on_track", text="x")
        assert admin.delete(f"{base}/updates/{update.id}/").status_code == 404


class TestWhatTheClientSees:
    def test_only_what_was_shared_with_them(self, admin, base, web, make_client):
        bakery, cleo = make_client("Bakery", web)
        _, dana = make_client("Dental", web)
        shared = {**UPDATE, "company_id": str(bakery.id)}
        admin.post(f"{base}/updates/", {**shared, "text": "Older"}, format="json")
        admin.post(f"{base}/updates/", shared, format="json")
        admin.post(f"{base}/updates/", {**UPDATE, "text": "Team only"}, format="json")

        rows = _client(cleo).get("/api/portal/northside/updates/").json()
        assert [(row["text"], row["project_name"], row["author"]) for row in rows] == [
            (UPDATE["text"], "Project WEB", "Tess Hill")
        ]
        assert set(rows[0]) == {"id", "project_name", "health", "text", "author", "created_at", "is_closed"}
        assert _client(dana).get("/api/portal/northside/updates/").json() == []
        assert _client(UserFactory()).get("/api/portal/northside/updates/").status_code == 404

    def test_it_ends_when_the_client_leaves_the_project(self, admin, base, web, make_client):
        bakery, cleo = make_client("Bakery", web)
        admin.post(f"{base}/updates/", {**UPDATE, "company_id": str(bakery.id)}, format="json")
        ClientCompanyProject.objects.filter(company=bakery).delete()
        assert _client(cleo).get("/api/portal/northside/updates/").json() == []
        assert _overview(admin, base)["updates"][0]["company_id"] is None


class TestReminder:
    @pytest.fixture
    def send(self):
        with mock.patch("plane.app.views.portal.team.client_review_reminder_email.delay") as delay:
            yield delay

    def _url(self, base, review):
        return f"{base}/issues/{review.client_item.issue_id}/client/reviews/{review.id}/remind/"

    def test_once_a_day(self, admin, base, web, make_client, send):
        bakery, _ = make_client("Bakery", web)
        review = _review(_issue(web), bakery, days=2)
        assert admin.post(self._url(base, review)).status_code == 204
        assert admin.post(self._url(base, review)).status_code == 400
        send.assert_called_once_with(str(review.id))
        row = _overview(admin, base)["attention"][0]
        assert (row["can_remind"], row["is_reminded"]) == (False, True)

    def test_not_right_after_sending_or_after_an_answer(self, admin, base, web, make_client, send):
        bakery, _ = make_client("Bakery", web)
        fresh, answered = _review(_issue(web), bakery), _review(_issue(web), bakery, days=3)
        ReviewRound.objects.filter(pk=answered.pk).update(decision="approved")
        for review in (fresh, answered):
            assert admin.post(self._url(base, review)).status_code == 400
        send.assert_not_called()

    def test_nobody_to_remind(self, admin, base, web, make_client, send):
        bakery, _ = make_client("Bakery", web)
        ClientContact.objects.filter(company=bakery).update(user=None)
        review = _review(_issue(web), bakery, days=2)
        assert _overview(admin, base)["attention"][0]["can_remind"] is False
        assert admin.post(self._url(base, review)).status_code == 400
        send.assert_not_called()


def test_project_dates(admin, web, member):
    url = f"/api/workspaces/northside/projects/{web.id}/"
    dates = {"start_date": "2026-12-03", "target_date": "2027-01-15"}
    response = admin.patch(url, dates, format="json")
    assert response.status_code == 200
    assert {key: response.json()[key] for key in dates} == dates
    assert admin.patch(url, {"target_date": "2026-12-01"}, format="json").status_code == 400
    assert admin.patch(url, {"target_date": None}, format="json").status_code == 200
    assert _client(member()).patch(url, dates, format="json").status_code == 403
