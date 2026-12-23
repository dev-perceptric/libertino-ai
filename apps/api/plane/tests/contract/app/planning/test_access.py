# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Every endpoint of the plan, for everyone who shouldn't get in, and with ids from elsewhere."""

import json
from uuid import uuid4

import pytest
from django.utils import timezone
from rest_framework.test import APIClient

from plane.app import urls
from plane.app.urls import planning
from plane.bgtasks.event_task import publish_event
from plane.bgtasks.webhook_task import webhook_send_task
from plane.db.models import (
    Booking,
    ClientCompany,
    ClientCompanyProject,
    ClientContact,
    Issue,
    Placeholder,
    PlanChange,
    PlanSettings,
    PlanView,
    ProjectMember,
    RecordActivity,
    Webhook,
)
from plane.tests.contract.app.planning.helper import PLAN, SPAN, change, jan, new, patch, picked, post, remove
from plane.tests.factories import ProjectFactory, ProjectMemberFactory, UserFactory
from plane.tests.team import BASE, OTHER, client_for, member_of
from plane.utils.modules import turn_off, turn_on

pytestmark = [pytest.mark.contract, pytest.mark.django_db]

ID = "{id}"
# Method, path, and whether a member may use it at all
ENDPOINTS = [
    ("get", "plan/", True),
    ("post", "plan/undo/", True),
    ("get", "plan/settings/", True),
    ("patch", "plan/settings/", False),
    ("get", "plan/views/", True),
    ("post", "plan/views/", True),
    ("patch", f"plan/views/{ID}/", True),
    ("delete", f"plan/views/{ID}/", True),
    ("post", "bookings/", True),
    ("post", "bookings/change/", True),
    ("patch", f"bookings/{ID}/", True),
    ("delete", f"bookings/{ID}/", True),
    ("post", "placeholders/", False),
    ("patch", f"placeholders/{ID}/", False),
    ("delete", f"placeholders/{ID}/", False),
    ("get", "my-plan/", True),
]


def call(client, method, path, data=None, base=BASE):
    return getattr(client, method)(f"{base}/{path.replace(ID, str(uuid4()))}", data or {}, format="json")


def test_the_list_above_is_complete():
    """A new path has to be added here, with who may use it."""
    found = set()
    for pattern in planning.urlpatterns:
        path = str(pattern.pattern).replace("workspaces/<str:slug>/", "").replace("<uuid:pk>", ID)
        view = pattern.callback.view_class
        found |= {(name, path) for name in ("get", "post", "put", "patch", "delete") if name in vars(view)}
        assert pattern in urls.urlpatterns
    assert found == {(method, path) for method, path, _ in ENDPOINTS}


@pytest.mark.parametrize("method, path, for_members", ENDPOINTS)
def test_who_gets_in(ws, other_ws, person, leave, method, path, for_members):
    assert call(APIClient(), method, path).status_code == 401
    left = person("Lea Vance")
    leave(ws, left)
    contact = UserFactory(email="cleo@bakery.test")
    company = ClientCompany.objects.create(workspace=ws, name="Bakery")
    ClientContact.objects.create(company=company, email=contact.email, user=contact)
    for user in (person("Gina Park", role=5), other_ws.owner, left, contact):
        assert call(client_for(user), method, path).status_code == 403
    assert (call(client_for(person()), method, path).status_code != 403) == for_members


@pytest.mark.parametrize("method, path", [(method, path) for method, path, _ in ENDPOINTS])
def test_module_off(ws, admin, book, method, path):
    booking = book()
    turn_off(ws, "planning")
    assert call(admin, method, path).status_code == 404
    turn_on(ws, "planning")
    assert [row["id"] for row in admin.get(f"{PLAN}{SPAN}").data["bookings"]] == [str(booking.id)]


@pytest.fixture
def theirs(other_ws):
    """One of everything in the other workspace."""
    project = ProjectFactory(workspace=other_ws, name="Secret", identifier="SEC")
    ProjectMemberFactory(project=project, workspace=other_ws, member=other_ws.owner, role=20)
    shared = {"workspace": other_ws, "project": project, "first_day": jan(4), "last_day": jan(8)}
    return {
        "project": project,
        "issue": Issue.objects.create(name="Secret item", project=project, workspace=other_ws),
        "placeholder": Placeholder.objects.create(workspace=other_ws, name="Secret role"),
        "booking": Booking.objects.create(user=other_ws.owner, **shared),
        "view": PlanView.objects.create(workspace=other_ws, user=other_ws.owner, name="Secret view", settings={}),
        "change": PlanChange.objects.create(workspace=other_ws, user=other_ws.owner, action="book", count=0),
    }


def values(rows):
    return {name: type(row).all_objects.filter(pk=row.pk).values().get() for name, row in rows.items()}


def counts():
    models = (Booking, Placeholder, PlanChange, PlanSettings, PlanView, ProjectMember, RecordActivity)
    return [model.all_objects.count() if hasattr(model, "all_objects") else model.objects.count() for model in models]


@pytest.mark.parametrize("method, path", [(method, path) for method, path, _ in ENDPOINTS if ID in path])
def test_ids_of_another_workspace(admin, theirs, method, path):
    before, rows = values(theirs), counts()
    row = theirs[{"plan/views/{id}/": "view", "bookings/{id}/": "booking"}.get(path, "placeholder")]
    query = f"?version={theirs['booking'].stamp}&with_bookings=true"
    data = {"name": "Mine", "version": str(theirs["booking"].stamp), "note": "Mine"}
    response = getattr(admin, method)(f"{BASE}/{path.replace(ID, str(row.id))}{query}", data, format="json")
    assert response.status_code == 404
    assert "Secret" not in str(response.data)
    assert (values(theirs), counts()) == (before, rows)


def bodies(ana, project, mine, theirs, other_ws):
    """Each id a body can have, one at a time from the other workspace, with everything else right."""
    stranger, their = str(other_ws.owner.id), {name: str(row.id) for name, row in theirs.items()}
    good = new(project, ana)
    yield "post", "bookings/", {**good, "user_ids": [str(ana.id), stranger], "add_people": True}
    yield "post", "bookings/", {**good, "user_ids": [], "placeholder_ids": [their["placeholder"]]}
    yield "post", "bookings/", {**good, "project_id": their["project"], "add_people": True}
    yield "post", "bookings/", {**good, "issue_id": their["issue"]}
    for name, key in (
        ("user_id", stranger),
        ("placeholder_id", their["placeholder"]),
        ("project_id", their["project"]),
        ("issue_id", their["issue"]),
    ):
        yield "patch", f"bookings/{mine.id}/", {"version": str(mine.stamp), name: key, "add_people": True}
    both, only = picked(mine, theirs["booking"]), picked(mine)
    yield "post", "bookings/change/", {"action": "move", "bookings": both, "days": 7}
    yield "post", "bookings/change/", {"action": "delete", "bookings": both}
    yield "post", "bookings/change/", {"action": "hand_over", "bookings": both, "user_id": str(ana.id)}
    yield "post", "bookings/change/", {"action": "split", "bookings": both[1:], "on": "2027-01-05"}
    for who in ({"user_id": stranger}, {"placeholder_id": their["placeholder"]}):
        yield "post", "bookings/change/", {"action": "hand_over", "bookings": only, "add_people": True, **who}
        yield "post", "bookings/change/", {"action": "copy_week", "first_day": "2027-01-04", **who}
    yield (
        "post",
        "bookings/change/",
        {"action": "hand_over", "from_placeholder_id": their["placeholder"], "user_id": str(ana.id)},
    )
    yield "post", "plan/undo/", {"change_id": their["change"]}


def test_ids_of_another_workspace_in_the_body(admin, ana, project, book, theirs, other_ws):
    Booking.objects.create(
        workspace=other_ws,
        project=theirs["project"],
        placeholder=theirs["placeholder"],
        first_day=jan(4),
        last_day=jan(8),
    )
    mine = book(ana)
    everything = {**theirs, "mine": mine}
    before, rows = values(everything), counts()
    for method, path, data in bodies(ana, project, mine, theirs, other_ws):
        response = getattr(admin, method)(f"{BASE}/{path}", data, format="json")
        # For undo it's as if there was nothing yet
        assert response.status_code == (409 if path == "plan/undo/" else 404), (path, data, response.data)
        assert not response.data.get("bookings"), (path, data)
        assert "Secret" not in str(response.data) and "Olga" not in str(response.data), (path, data)
        assert (values(everything), counts()) == (before, rows), (path, data)


def test_lists_hold_nothing_of_another_workspace(admin, theirs):
    for path in (f"plan/{SPAN}", "plan/views/", "my-plan/?first=2027-01-04"):
        text = str(admin.get(f"{BASE}/{path}").data)
        for secret in ("Secret", "Olga", *(str(row.id) for row in theirs.values())):
            assert secret not in text, path


def test_someone_in_both_workspaces(ws, other_ws, person, theirs, book):
    """They run the project over there, and still can't reach it through here."""
    both = person("Bo Lund")
    member = member_of(ws, both)
    member.pk, member.workspace, member.role = uuid4(), other_ws, 20
    member._state.adding = True
    member.save()
    booking = theirs["booking"]
    assert patch(client_for(both), booking, note="x").status_code == 404
    assert remove(client_for(both), booking).status_code == 404
    url = f"{OTHER}/bookings/{booking.id}/"
    assert client_for(both).patch(url, {"version": str(booking.stamp), "note": "x"}, format="json").status_code == 200


def test_no_trace_of_a_private_project(ws, as_marco, marco, ana, admin, secret, book):
    """Marco tries every way to find out what keeps Ana busy."""
    item = Issue.objects.create(name="Term sheet", project=secret, workspace=ws)
    ProjectMemberFactory(project=secret, workspace=ws, member=ana, role=15)
    booking = book(ana, project=secret, issue=item, note="Talk to the bank")
    mine = book(marco, project=secret, issue=item, note="Talk to the bank")
    patch(admin, booking, last_day="2027-01-07")
    booking.refresh_from_db()
    made = PlanChange.objects.get()
    answers = [
        as_marco.get(f"{PLAN}{SPAN}"),
        as_marco.get(f"{BASE}/my-plan/?first=2027-01-04"),
        as_marco.get(f"{BASE}/activity/booking/{booking.id}/"),
        patch(as_marco, booking, note="x"),
        patch(as_marco, booking, version=uuid4(), note="x"),
        remove(as_marco, booking),
        change(as_marco, "move", booking, days=1),
        change(as_marco, "split", booking, on="2027-01-05"),
        change(as_marco, "copy_week", user_id=str(ana.id), first_day="2027-01-04"),
        post(as_marco, new(secret, ana)),
        post(as_marco, new(secret, ana, issue_id=str(item.id))),
        as_marco.post(f"{PLAN}undo/", {"change_id": str(made.id)}, format="json"),
    ]
    remove(admin, booking)
    answers.append(patch(as_marco, booking, note="x"))
    assert [answer.status_code for answer in answers] == [200, 200, *[404] * 6, 400, *[404] * 4]
    for number, answer in enumerate(answers):
        text = json.dumps(answer.data, default=str)
        for trace in ("Hush", "HUSH", "Term sheet", "bank", str(secret.id), str(item.id), str(booking.id)):
            assert trace not in text, (number, trace)
    # He's told about his own booking, without its name
    assert str(mine.id) in json.dumps(answers[1].data, default=str)


def test_no_amounts(admin, as_marco, ana, marco, book):
    """There's no money in the plan, not even for admins."""

    def keys(value):
        if isinstance(value, dict):
            yield from value
            for part in value.values():
                yield from keys(part)
        elif isinstance(value, list):
            for part in value:
                yield from keys(part)

    booking = book(ana)
    book(marco)
    answers = [client.get(f"{PLAN}{SPAN}").data for client in (admin, as_marco)]
    answers += [as_marco.get(f"{BASE}/my-plan/?first=2027-01-04").data, patch(admin, booking, note="x").data]
    for answer in answers:
        for key in keys(json.loads(json.dumps(answer, default=str))):
            assert not any(word in key for word in ("cost", "price", "rate", "amount", "worth", "money", "budget"))


def test_webhooks(ws, admin, ana, marco, project, book, events, monkeypatch):
    """Ids, days and hours. Never the note, the work item, or the name of a project."""
    sent = []
    monkeypatch.setattr(webhook_send_task, "delay", lambda **fields: sent.append(fields))
    Webhook.objects.create(workspace=ws, url="https://hooks.example/1", records=["booking"])
    item = Issue.objects.create(name="Term sheet", project=project, workspace=ws)
    booking = book(ana, issue=item, note="Talk to the bank")
    fields = {"user_id": str(marco.id), "first_day": "2027-01-05", "note": "Talk to the boss", "issue_id": None}
    happened = events(lambda: patch(admin, booking, **fields))
    for event in happened:
        publish_event(event)
    [message] = sent
    assert message["event_data"] == {
        "id": str(booking.id),
        "project_id": str(project.id),
        "user_id": str(marco.id),
        "placeholder_id": None,
        "first_day": "2027-01-05",
        "last_day": "2027-01-08",
        "divide": "full",
        "minutes": None,
        "is_firm": True,
    }
    assert [row["field"] for row in message["activity"]["changes"]] == ["person", "first_day"]
    text = json.dumps(sent)
    assert not any(word in text for word in ("bank", "boss", "Term sheet", "Website"))


def test_the_portal_has_no_plan(ws, project, ana, person, book):
    """Two clients on one project. Neither hears of the other, of bookings, or of who works on it."""
    turn_on(ws, "clients")
    book(ana, note="Talk to the bank")
    Placeholder.objects.create(workspace=ws, name="Designer")
    users = []
    for name in ("Bakery", "Florist"):
        company = ClientCompany.objects.create(workspace=ws, name=name)
        ClientCompanyProject.objects.create(company=company, project=project)
        user = UserFactory(email=f"someone@{name.lower()}.test", is_email_verified=True)
        ClientContact.objects.create(company=company, email=user.email, user=user, invited_at=timezone.now())
        users.append((name, user))
    for name, user in users:
        client = client_for(user)
        for method, path, _ in ENDPOINTS:
            assert call(client, method, path).status_code == 403
        for path in ("", "items/", "updates/", "files/"):
            response = client.get(f"/api/portal/{ws.slug}/{path}")
            assert response.status_code == 200, path
            text = json.dumps(response.data, default=str).lower()
            others = [other.lower() for other, _ in users if other != name]
            for word in ("booking", "planning", "placeholder", "bank", "designer", "ana berg", *others):
                assert word not in text, (path, word)
