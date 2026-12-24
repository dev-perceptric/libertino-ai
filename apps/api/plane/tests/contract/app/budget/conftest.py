# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

# Python imports
from decimal import Decimal

import pytest

# It keeps the clock it finds when it loads. In a test with ``clock`` that would be the stopped one, for good
import rest_framework.throttling  # noqa: F401
from django.utils import timezone
from freezegun import freeze_time
from rest_framework.test import APIClient

from plane.db.models import (
    ClientCompany,
    ClientCompanyProject,
    ClientWorkItem,
    Expense,
    Invoice,
    InvoiceLine,
    InvoiceTime,
    Issue,
    PersonCost,
    Service,
    TimeEntry,
)
from plane.tests.factories import (
    ProjectFactory,
    ProjectMemberFactory,
    UserFactory,
    WorkspaceFactory,
    WorkspaceMemberFactory,
)
from plane.utils.budget import price_of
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

    def refused_code(self, method, path, data=None):
        response = self.call(method, path, data)
        assert "error" in response.data, response.data
        return response.status_code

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
        item = Issue.objects.create(**{"name": "Homepage", "project": project, "workspace": ws, **fields})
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


@pytest.fixture
def worked(item):
    """Hours straight into the database, because a day has at most 24."""

    def add(line_id, hours, person, date="2026-12-10", **fields):
        minutes = round(hours * HOUR)
        fields = {"issue": item, "work_item": "WEB-1 Homepage", "minutes": minutes, **fields}
        return TimeEntry.objects.create(
            **{"workspace": item.workspace, "project": item.project},
            **{"user": person.user, "date": date, "service_id": line_id, **fields},
        )

    return add


@pytest.fixture
def costs(ws):
    """What an hour of someone costs."""

    def cost(person, amount, currency="USD", starts_on=None):
        fields = {"amount": amount, "currency": currency, "starts_on": starts_on}
        return PersonCost.objects.create(workspace=ws, person=person.user, **fields)

    return cost


@pytest.fixture
def spent(ws):
    """An expense straight into the database. ``billed`` is what the client pays for it."""

    def add(budget, amount, line_id=None, billed=None, date="2026-12-10", **fields):
        fields = {"payer": "us" if billed is None else "client", "text": "Photos", **fields}
        return Expense.objects.create(
            **{"workspace": ws, "number": f"EXP-T{Expense.all_objects.count()}"},
            **{"budget_id": budget["id"], "service_id": line_id, "date": date, "amount": amount, "currency": "USD"},
            **{"net_amount": amount, "billable_amount": billed or 0, **fields},
        )

    return add


class Invoices:
    """Puts budget lines and expenses on invoices that went out."""

    def line(self, line_id, amount, minutes=0, month=None, entry=None):
        """An hours line also says how many minutes that was, at today's price."""
        line = Service.objects.get(pk=line_id)
        price = price_of(line) if minutes else None
        return self._send(line.budget, amount, month, service=line, entry=entry, minutes=minutes, price=price)

    def expense(self, expense_id):
        expense = Expense.objects.get(pk=expense_id)
        amount = expense.billable_amount or 50
        return self._send(expense.budget, amount, None, service=expense.service, expense=expense)

    @staticmethod
    def _send(budget, amount, month, **row):
        amounts = {"usual": Decimal(amount), "amount": Decimal(amount)}
        invoice = Invoice.objects.create(workspace=budget.workspace, client=budget.client, currency=budget.currency)
        group_by = "line" if row.get("minutes") else ""
        line = InvoiceLine.objects.create(
            invoice=invoice, budget=budget, service=row["service"], month=month, group_by=group_by, **amounts
        )
        InvoiceTime.objects.create(line=line, **row, **amounts)
        invoice.sent_at, invoice.state = timezone.now(), "sent"
        invoice.save()
        return invoice


@pytest.fixture
def invoices(ws):
    turn_on(ws, "billing")
    return Invoices()


@pytest.fixture
def southside(db):
    """Another workspace, with a client, a budget with a cost line, an expense and someone who runs it."""
    owner = UserFactory(first_name="Sven")
    workspace = WorkspaceFactory(name="Southside", slug="southside", owner=owner)
    WorkspaceMemberFactory(workspace=workspace, member=owner, role=20)
    turn_on(workspace, "budgets")
    project = ProjectFactory(workspace=workspace, name="Project SOU", identifier="SOU")
    ProjectMemberFactory(project=project, workspace=workspace, member=owner, role=20)
    client = ClientCompany.objects.create(workspace=workspace, name="Lumen")
    ClientCompanyProject.objects.create(company=client, project=project)
    sven = Person(owner, "/api/workspaces/southside")
    sven.client, sven.project = client, project
    sven.plan = sven.make_budget([{"name": "Prints", "billing": "cost", "price": "100"}], project_id=str(project.id))
    return sven
