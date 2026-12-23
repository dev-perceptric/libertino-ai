# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Clients and Time turned off: their API is gone, the client's portal keeps working, nothing is lost."""

import json
from uuid import uuid4

import pytest
from django.core import mail
from django.utils import timezone

from plane.bgtasks.client_portal_task import client_request_received
from plane.db.models import (
    ClientCompany,
    ClientCompanyProject,
    ClientContact,
    ClientWorkItem,
    Issue,
    ReviewRound,
    State,
    TimeEntry,
    UserNotificationPreference,
)
from plane.tests.factories import UserFactory
from plane.tests.team import BASE, client_for
from plane.utils.modules import turn_off, turn_on

pytestmark = [pytest.mark.contract, pytest.mark.django_db]

OFF = {"error": "This part is turned off in this workspace."}
ITEM = "projects/{project}/issues/{issue}"
TIME_PATHS = [
    ("get", "timer/"),
    ("post", "timer/"),
    ("patch", "timer/"),
    ("delete", "timer/"),
    ("post", "timer/stop/"),
    ("get", "time/?start=2026-12-01&end=2026-12-31"),
    ("get", "time/entries/?start=2026-12-01&end=2026-12-31"),
    ("patch", "time/entries/{entry}/"),
    ("delete", "time/entries/{entry}/"),
    ("get", f"{ITEM}/time/"),
    ("post", f"{ITEM}/time/"),
]
CLIENT_PATHS = [
    ("get", "clients/"),
    ("post", "clients/"),
    ("patch", "clients/{company}/"),
    ("delete", "clients/{company}/"),
    ("get", "clients/{company}/items/"),
    ("get", "clients/{company}/files/"),
    ("post", "clients/{company}/contacts/"),
    ("post", "clients/{company}/contacts/{contact}/"),
    ("delete", "clients/{company}/contacts/{contact}/"),
    ("get", "request-types/"),
    ("post", "request-types/"),
    ("patch", "request-types/{other}/"),
    ("delete", "request-types/{other}/"),
    ("get", "portal-settings/"),
    ("patch", "portal-settings/"),
    ("get", "projects/{project}/client-items/"),
    ("get", "activity/client/{company}/"),
    ("get", "activity/client_contact/{contact}/"),
    ("get", "activity/request/{item}/"),
    ("get", "activity/review/{round}/"),
    ("post", f"{ITEM}/client/reviews/"),
    ("post", f"{ITEM}/client/reviews/{{round}}/remind/"),
]


@pytest.fixture
def bakery(ws, project):
    company = ClientCompany.objects.create(
        workspace=ws, name="Bakery", shares_new_work=True, request_project=project, monthly_hours=30
    )
    ClientCompanyProject.objects.create(company=company, project=project)
    return company


@pytest.fixture
def cleo(bakery):
    user = UserFactory(first_name="Cleo", last_name="Park", email="cleo@bakery.test")
    ClientContact.objects.create(company=bakery, email=user.email, user=user, invited_at=timezone.now())
    return user


@pytest.fixture
def issue(ws, project, bakery):
    """A work item the client sees, with a version to review."""
    State.objects.create(name="Todo", group="unstarted", project=project, workspace=ws, default=True)
    row = Issue.objects.create(name="Homepage", project=project, workspace=ws)
    item, _ = ClientWorkItem.objects.get_or_create(issue=row, defaults={"project": project, "company": bakery})
    ReviewRound.objects.create(client_item=item, project=project, sent_by=ws.owner, note="Have a look")
    return row


@pytest.fixture
def ids(ws, project, bakery, cleo, issue):
    entry = TimeEntry.objects.create(
        issue=issue, project=project, work_item="WEB-1", user=ws.owner, date="2026-12-10", minutes=60
    )
    return {
        "project": project.id,
        "issue": issue.id,
        "company": bakery.id,
        "contact": ClientContact.objects.get().id,
        "entry": entry.id,
        "round": ReviewRound.objects.get().id,
        "item": ClientWorkItem.objects.get().id,
        "other": uuid4(),
    }


def _ask(client, method, path, ids, data=None):
    return getattr(client, method)(f"{BASE}/{path.format(**ids)}", data or {}, format="json")


@pytest.mark.parametrize("method, path", TIME_PATHS)
def test_time_answers_404_when_off(admin, ws, ids, method, path):
    turn_off(ws, "time")
    response = _ask(admin, method, path, ids)
    assert (response.status_code, response.data) == (404, OFF)
    assert TimeEntry.objects.count() == 1
    turn_on(ws, "time")
    assert _ask(admin, method, path, ids).data != OFF


@pytest.mark.parametrize("method, path", CLIENT_PATHS)
def test_clients_answer_404_when_off(admin, ws, ids, method, path):
    turn_off(ws, "clients")
    response = _ask(admin, method, path, ids)
    assert (response.status_code, response.data) == (404, OFF)
    assert ClientCompany.objects.count() == ClientContact.objects.count() == 1
    turn_on(ws, "clients")
    assert _ask(admin, method, path, ids).data != OFF


def test_portal_keeps_working_with_clients_off(ws, ids, cleo, bakery):
    turn_off(ws, "clients")
    client = client_for(cleo)
    assert client.get(f"/api/portal/{ws.slug}/").status_code == 200
    form = client.get(f"/api/portal/{ws.slug}/").data["companies"][0]["request_types"][0]
    answers = {
        question["id"]: question["options"][0] if question.get("options") else "Soon"
        for question in form["questions"]
        if question["required"]
    }
    sent = client.post(
        f"/api/portal/{ws.slug}/items/",
        {"request_type_id": form["id"], "name": "New menu", "answers": answers},
        format="json",
    )
    assert sent.status_code == 201, sent.data
    item = ClientWorkItem.objects.get(issue_id=ids["issue"])
    review = client.post(
        f"/api/portal/{ws.slug}/items/{item.id}/reviews/{ids['round']}/", {"decision": "approved"}, format="json"
    )
    assert review.status_code == 200, review.data
    assert ReviewRound.objects.get().decision == "approved"


def test_new_work_is_not_shared_with_clients_off(admin, ws, project, bakery):
    def add(name):
        State.objects.get_or_create(name="Todo", project=project, defaults={"group": "unstarted", "default": True})
        made = admin.post(f"{BASE}/projects/{project.id}/issues/", {"name": name}, format="json")
        assert made.status_code == 201, made.data
        return ClientWorkItem.objects.filter(issue_id=made.data["id"]).exists()

    assert add("Before") is True
    turn_off(ws, "clients")
    assert add("While it's off") is False
    turn_on(ws, "clients")
    assert add("After") is True


def test_team_sees_and_stops_what_is_shared(admin, ws, ids):
    turn_off(ws, "clients")
    path = f"{ITEM}/client/"
    assert _ask(admin, "get", path, ids).data["is_shared"] is True
    assert _ask(admin, "patch", path, ids, {"is_shared": True}).status_code == 404
    stopped = _ask(admin, "patch", path, ids, {"is_shared": False})
    assert (stopped.status_code, stopped.data["is_shared"]) == (200, False)
    assert _ask(admin, "get", path, ids).data == OFF
    shared = _ask(admin, "patch", path, ids, {"is_shared": True, "company_id": str(ids["company"])})
    assert (shared.status_code, shared.data) == (404, OFF)
    assert ClientWorkItem.objects.get().is_shared is False


def test_a_version_can_be_taken_back_with_clients_off(admin, ws, ids):
    turn_off(ws, "clients")
    assert _ask(admin, "delete", f"{ITEM}/client/reviews/{{round}}/", ids).status_code == 200
    assert not ReviewRound.objects.exists()


def test_everything_is_back_when_turned_on(admin, ws, ids):
    paths = ["clients/", "clients/{company}/items/", "portal-settings/", f"{ITEM}/time/"]

    def look():
        return json.dumps([_ask(admin, "get", path, ids).data for path in paths], default=str)

    before = look()
    turn_off(ws, "clients")
    turn_off(ws, "time")
    turn_on(ws, "clients", "time")
    assert look() == before


def test_overview_leaves_out_time_and_clients(admin, ws, ids):
    path = "projects/{project}/overview/?today=2026-12-22"
    full = _ask(admin, "get", path, ids).data
    assert full["time"]["minutes"] == 60 and full["clients"]
    turn_off(ws, "time")
    turn_off(ws, "clients")
    data = _ask(admin, "get", path, ids).data
    assert (data["time"], data["clients"]) == (None, [])
    # What the client still has to look at stays, since the portal still asks them
    assert data["waiting"]["count"] == 1


@pytest.mark.parametrize("is_on", [True, False])
def test_request_email_links_to_a_page_that_exists(ws, ids, cleo, is_on):
    if not is_on:
        turn_off(ws, "clients")
    UserNotificationPreference.objects.get_or_create(user=ws.owner)
    ClientWorkItem.objects.update(is_request=True, requested_by=cleo)
    client_request_received(str(ClientWorkItem.objects.get().id), [str(ws.owner_id)])
    path = f"/northside/clients/{ids['company']}/" if is_on else f"/northside/projects/{ids['project']}/intake/"
    assert path in mail.outbox[0].body
