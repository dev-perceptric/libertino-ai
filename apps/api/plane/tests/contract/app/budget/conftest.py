# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

import pytest

# It keeps the clock it finds when it loads. In a test with ``clock`` that would be the stopped one, for good
import rest_framework.throttling  # noqa: F401
from freezegun import freeze_time
from rest_framework.test import APIClient

from plane.db.models import ClientCompany, ClientCompanyProject, ClientWorkItem, Issue, TimeEntry
from plane.tests.factories import (
    ProjectFactory,
    ProjectMemberFactory,
    UserFactory,
    WorkspaceFactory,
    WorkspaceMemberFactory,
)
from plane.utils.modules import turn_on

BASE = "/api/workspaces/northside"
TODAY = "2026-12-15"
HOUR = 60


class Person(APIClient):
    """Someone who is signed in, with short ways to do what people do on the budget pages."""

    # The day it is for whoever is reading. The ``clock`` moves it
    today = TODAY

    def __init__(self, user, base=BASE):
        super().__init__()
        self.user = user
        self.base = base
        self.force_authenticate(user=user)

    def call(self, method, path, data=None):
        mark = "&" if "?" in path else "?"
        return getattr(self, method)(f"{self.base}/{path}{mark}today={self.today}", data, format="json")

    def ok(self, method, path, data=None):
        response = self.call(method, path, data)
        assert response.status_code in (200, 201, 202, 204), response.data
        return response.data

    def make_budget(self, lines=(), **fields):
        return self.ok("post", "budgets/", {"name": "Website", "lines": list(lines), **fields})

    def budget(self, budget, period=None):
        return self.ok("get", f"budgets/{budget['id']}/" + (f"?period={period}" if period else ""))

    def make_retainer(self, lines=({"name": "Design", "quantity": "40", "price": "100"},), **fields):
        """A care plan by the month, since June 1 unless ``fields`` say otherwise."""
        fields = {"kind": "retainer", "every": "month", "starts_on": "2026-06-01", "name": "Care plan", **fields}
        return self.make_budget(lines, **fields)

    def refused(self, method, path, data=None):
        """The text of a 400, and the field it's about."""
        response = self.call(method, path, data)
        assert response.status_code == 400, (response.status_code, response.data)
        return response.data["error"], response.data.get("field")

    def log(self, item, minutes=60, date="2026-12-10", **fields):
        path = f"projects/{item.project_id}/issues/{item.id}/time/"
        return self.call("post", path, {"minutes": minutes, "date": date, **fields})

    def logged(self, item, **fields):
        """The entry that was saved."""
        response = self.log(item, **fields)
        assert response.status_code == 201, response.data
        newest = str(TimeEntry.objects.latest("created_at").id)
        return next(entry for entry in response.data["entries"] if entry["id"] == newest)


@pytest.fixture
def clock(monkeypatch):
    """Sets the time, for the server and for whoever is reading. It runs on from there."""
    running = []

    def set_to(moment):
        while running:
            running.pop().stop()
        running.append(freeze_time(moment, tick=True))
        running[0].start()
        monkeypatch.setattr(Person, "today", moment[:10])

    yield set_to
    while running:
        running.pop().stop()


@pytest.fixture
def ws(db):
    owner = UserFactory(first_name="Tess", last_name="Hill")
    workspace = WorkspaceFactory(name="Northside", slug="northside", owner=owner)
    WorkspaceMemberFactory(workspace=workspace, member=owner, role=20)
    turn_on(workspace, "budgets")
    return workspace


@pytest.fixture
def admin(ws):
    return Person(ws.owner)


@pytest.fixture
def person(ws):
    """Add someone to the workspace and to projects."""

    def add(money="none", projects=(), role=15, project_role=None, name="Omar"):
        user = UserFactory(first_name=name, last_name="Diaz")
        WorkspaceMemberFactory(workspace=ws, member=user, role=role, money_access=money)
        for project in projects:
            ProjectMemberFactory(project=project, workspace=ws, member=user, role=project_role or role)
        return Person(user)

    return add


@pytest.fixture
def make_project(ws):
    def make(key):
        project = ProjectFactory(workspace=ws, name=f"Project {key}", identifier=key)
        ProjectMemberFactory(project=project, workspace=ws, member=ws.owner, role=20)
        return project

    return make


@pytest.fixture
def make_client(ws):
    def make(name, *projects, **fields):
        client = ClientCompany.objects.create(workspace=ws, name=name, **fields)
        for project in projects:
            ClientCompanyProject.objects.create(company=client, project=project)
        return client

    return make


@pytest.fixture
def make_item(ws):
    def make(project, client=None, **fields):
        item = Issue.objects.create(name="Homepage", project=project, workspace=ws, **fields)
        if client:
            ClientWorkItem.objects.create(issue=item, project=project, company=client, is_shared=False)
        return item

    return make


@pytest.fixture
def web(make_project):
    return make_project("WEB")


@pytest.fixture
def bakery(make_client, web):
    return make_client("Bakery", web, hourly_rate=90)


@pytest.fixture
def item(make_item, web, bakery):
    return make_item(web)
