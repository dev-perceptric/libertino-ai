# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Every new endpoint of the shared parts, for everyone who shouldn't get in, and with ids from elsewhere."""

from datetime import date
from uuid import uuid4

import pytest
from django.db import transaction
from django.utils import timezone
from rest_framework.test import APIClient

from plane.app import urls
from plane.db.models import (
    Approval,
    ApprovalSetting,
    ClientCompany,
    ClientCompanyProject,
    ClientContact,
    Holiday,
    HolidayCalendar,
    NumberSeries,
    ProjectUpdate,
    RecordActivity,
    WorkingHours,
)
from plane.tests.approval_kinds import PATH, make_sticky
from plane.tests.factories import ProjectFactory, UserFactory
from plane.tests.team import BASE, client_for, member_of
from plane.utils import registry
from plane.utils.activity import record_activity
from plane.utils.approvals import ask

pytestmark = [pytest.mark.contract, pytest.mark.django_db]

ID = "{id}"
# Method, path, and whether a member may use it at all
ENDPOINTS = [
    ("get", "module-switches/", True),
    ("patch", "module-switches/", False),
    ("get", f"activity/project_update/{ID}/", True),
    ("get", "notification-switches/", True),
    ("patch", "notification-switches/", True),
    ("get", "number-series/", False),
    ("patch", "number-series/", False),
    ("get", "approvals/", True),
    ("get", "approvals/count/", True),
    ("post", "approvals/decide/", True),
    ("get", "approval-settings/", False),
    ("patch", "approval-settings/", False),
    ("get", "approval-stand-in/", True),
    ("put", "approval-stand-in/", True),
    ("delete", "approval-stand-in/", True),
    ("patch", f"members/{ID}/manager/", False),
    ("get", "holiday-calendars/", True),
    ("post", "holiday-calendars/", False),
    ("get", "holiday-calendars/countries/", False),
    ("patch", f"holiday-calendars/{ID}/", False),
    ("delete", f"holiday-calendars/{ID}/", False),
    ("post", f"holiday-calendars/{ID}/days/", False),
    ("patch", f"holiday-calendars/{ID}/days/{ID}/", False),
    ("delete", f"holiday-calendars/{ID}/days/{ID}/", False),
    ("get", "working-hours/", True),
    ("post", "working-hours/", True),
    ("delete", f"working-hours/{ID}/", True),
    ("post", f"working-hours/{ID}/confirm/", False),
]
MODULES = "module_switches record_activity notification_switches number_series approvals working_hours".split()


def call(client, method, path, data=None, id=None):
    url = f"{BASE}/{path.replace(ID, str(id or uuid4()))}"
    return getattr(client, method)(url, data or {}, format="json")


def test_the_list_above_is_complete():
    """A new path has to be added here, with who may use it."""
    listed = {(method, path) for method, path, _ in ENDPOINTS}
    found = set()
    for module in MODULES:
        for pattern in __import__(f"plane.app.urls.{module}", fromlist=["urlpatterns"]).urlpatterns:
            path = (
                str(pattern.pattern)
                .replace("workspaces/<str:slug>/", "")
                .replace("<str:record_type>", "project_update")
            )
            for part in ("<uuid:pk>", "<uuid:record_id>", "<uuid:day_id>"):
                path = path.replace(part, ID)
            view = pattern.callback.view_class
            found |= {(name, path) for name in ("get", "post", "put", "patch", "delete") if name in vars(view)}
            assert pattern in urls.urlpatterns
    assert found == listed


@pytest.mark.parametrize("method, path, for_members", ENDPOINTS)
def test_who_gets_in(ws, other_ws, person, method, path, for_members):
    assert call(APIClient(), method, path).status_code == 401
    left = person("Lea Vance")
    member = member_of(ws, left)
    member.is_active = False
    member.save()
    contact = UserFactory(email="cleo@bakery.test")
    company = ClientCompany.objects.create(workspace=ws, name="Bakery")
    ClientContact.objects.create(company=company, email=contact.email, user=contact, invited_at=timezone.now())
    for user in (person(role=5), other_ws.owner, left, contact):
        assert call(client_for(user), method, path).status_code == 403
    assert (call(client_for(person()), method, path).status_code != 403) == for_members


@pytest.fixture
def theirs(other_ws, monkeypatch):
    """One of everything in the other workspace."""
    monkeypatch.setattr(registry, "APPROVAL_KINDS", [PATH])
    ApprovalSetting.objects.create(workspace=other_ws, kind="sticky", is_on=True)
    calendar = HolidayCalendar.objects.create(workspace=other_ws, name="Poland", country="PL", is_default=True)
    project = ProjectFactory(workspace=other_ws, name="Secret", identifier="SEC")
    update = ProjectUpdate.objects.create(project=project, author=other_ws.owner, health="on_track", text="Secret")
    with transaction.atomic():
        record_activity(update, "created", actor=other_ws.owner)
        approval = ask("sticky", make_sticky(other_ws.owner, other_ws), person=other_ws.owner, workspace=other_ws)
    return {
        "activity": update,
        "approvals": approval,
        "members": member_of(other_ws, other_ws.owner),
        "holiday-calendars": calendar,
        "days": Holiday.objects.create(
            calendar=calendar, workspace=other_ws, date=date(2027, 1, 6), name="Epiphany", is_from_country=True
        ),
        "working-hours": WorkingHours.objects.create(
            workspace=other_ws, user=other_ws.owner, starts_on=date(2099, 1, 1), minutes=[60] * 7, state="suggested"
        ),
    }


def _values(rows):
    return {name: type(row).all_objects.filter(pk=row.pk).values().get() for name, row in rows.items()}


@pytest.mark.parametrize("method, path", [(method, path) for method, path, _ in ENDPOINTS if ID in path])
def test_ids_of_another_workspace_are_404_and_nothing_changes(ws, admin, theirs, method, path):
    before = _values(theirs)
    kind = path.split("/")[0]
    data = {"name": "Mine", "manager_id": None, "date": "2027-02-03", "region": ""} if method != "get" else {}
    url = path.replace(ID, str(theirs[kind].id), 1).replace(ID, str(theirs["days"].id))
    response = getattr(admin, method)(f"{BASE}/{url}", data, format="json")
    assert response.status_code == 404
    assert "Secret" not in str(response.data)
    assert _values(theirs) == before


@pytest.mark.parametrize(
    "method, path, data",
    [
        ("post", "approvals/decide/", {"ids": ["{approvals}"], "state": "approved"}),
        ("put", "approval-stand-in/", {"stand_in_id": "{user}", "first_day": "2027-01-01", "last_day": "2027-01-02"}),
        (
            "put",
            "approval-stand-in/",
            {"stand_in_id": "{me}", "person_id": "{user}", "first_day": "2027-01-01", "last_day": "2027-01-02"},
        ),
        ("post", "working-hours/", {"user_id": "{user}", "starts_on": "2027-01-04", "minutes": [480] * 7}),
        (
            "post",
            "working-hours/",
            {"calendar_id": "{holiday-calendars}", "starts_on": "2027-01-04", "minutes": [1] * 7},
        ),
        ("patch", "members/{my_member}/manager/", {"manager_id": "{user}"}),
    ],
)
def test_ids_of_another_workspace_in_the_body(ws, other_ws, admin, person, theirs, method, path, data):
    marco = person()
    known = {name: str(row.id) for name, row in theirs.items()}
    known.update(user=str(other_ws.owner.id), me=str(marco.id), my_member=str(member_of(ws, marco).id))

    def filled(value):
        if isinstance(value, list):
            return [filled(row) for row in value]
        return value.format_map(known) if isinstance(value, str) else value

    before = _values(theirs)
    response = getattr(admin, method)(
        f"{BASE}/{filled(path)}", {key: filled(value) for key, value in data.items()}, format="json"
    )
    assert response.status_code in (400, 404)
    assert _values(theirs) == before
    assert not WorkingHours.objects.filter(workspace=ws).exists()
    assert member_of(ws, marco).manager is None


def test_lists_hold_nothing_of_another_workspace(ws, admin, theirs):
    NumberSeries.objects.create(workspace=theirs["members"].workspace, series="invoice", prefix="SECRET")
    for path in (
        "approvals/?scope=all",
        "approval-settings/",
        "holiday-calendars/",
        "working-hours/",
        "number-series/",
    ):
        text = str(admin.get(f"{BASE}/{path}").data)
        for secret in ("Olga", "Poland", "SECRET", str(theirs["approvals"].id)):
            assert secret not in text, path
    assert admin.get(f"{BASE}/approvals/count/").data["count"] == 0


def test_a_client_never_hears_of_another_client(ws, project, person):
    """Two clients on one project: neither their history nor their contacts are open to either, or to a guest."""
    clients = []
    for name in ("Bakery", "Florist"):
        company = ClientCompany.objects.create(workspace=ws, name=name)
        ClientCompanyProject.objects.create(company=company, project=project)
        user = UserFactory(email=f"someone@{name.lower()}.test")
        ClientContact.objects.create(company=company, email=user.email, user=user, invited_at=timezone.now())
        record_activity(company, "created", actor=ws.owner)
        clients.append((company, user))
    assert RecordActivity.objects.count() == 2
    for company, _ in clients:
        for user in (*(user for _, user in clients), person(role=5, projects=[project])):
            response = client_for(user).get(f"{BASE}/activity/client/{company.id}/")
            assert response.status_code == 403
            assert not Approval.objects.exists()
