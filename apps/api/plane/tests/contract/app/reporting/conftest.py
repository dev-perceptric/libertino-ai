# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""The workspace of the money reports. ``agency`` is the one from the plan, worked out by hand."""

from datetime import date
from threading import Thread
from types import SimpleNamespace

import pytest
from django.db import connection
from django.utils.dateparse import parse_datetime

# Loaded before any test sets the clock, or throttles would keep the clock of that test
import rest_framework.throttling  # noqa: F401

from plane.db.models import (
    ClientWorkItem,
    Invoice,
    Issue,
    Milestone,
    ReviewRound,
    Service,
    State,
    TimeEntry,
    WorkspaceMember,
)
from plane.tests.contract.app.budget.conftest import (  # noqa: F401
    HOUR,
    Person,
    admin,
    bakery,
    clock,
    costs,
    item,
    make_client,
    make_item,
    make_project,
    person,
    spent,
    web,
    ws as budget_ws,
)
from plane.tests.contract.app.budget.test_portal_budget import contact  # noqa: F401
from plane.tests.contract.app.test_document_app import files, live  # noqa: F401
from plane.utils.modules import turn_on

MODULES = ("budgets", "billing", "sales", "planning", "reports")


@pytest.fixture
def ws(budget_ws):  # noqa: F811
    for module in MODULES:
        turn_on(budget_ws, module)
    return budget_ws


@pytest.fixture
def stranger(other_ws):
    """The admin of another workspace, who asks in this one with ids from here."""
    for module in MODULES:
        turn_on(other_ws, module)
    return Person(other_ws.owner, base="/api/workspaces/southside")


@pytest.fixture(autouse=True)
def _today(clock):  # noqa: F811
    clock("2026-12-31T12:00")


def together(*calls):
    """Do these at the same moment, each with its own connection. For a test with ``transaction=True``."""
    answers = []

    def run(call):
        try:
            answers.append(call())
        finally:
            connection.close()

    threads = [Thread(target=run, args=(call,)) for call in calls]
    for thread in threads:
        thread.start()
    for thread in threads:
        thread.join()
    return answers


def set_money(person, access):  # noqa: F811
    WorkspaceMember.objects.filter(member=person.user).update(money_access=access)


@pytest.fixture
def log(ws):
    """Straight into the database, because a day has at most 24 hours."""

    def add(who, line, hours, day, project=None, **fields):
        minutes = round(hours * HOUR)
        project = project or line.budget.project
        values = {"minutes": minutes, "billable_minutes": minutes, "service": line, **fields}
        return TimeEntry.objects.create(workspace=ws, user=who.user, project=project, date=day, **values)

    return add


@pytest.fixture
def share(ws):
    """Work a client sees, in a state such as "completed"."""

    def add(client, project, name, group, done_at=None, is_shared=True, **fields):
        state, _ = State.objects.get_or_create(
            workspace=ws, project=project, name=group, defaults={"group": group, "color": "#000000"}
        )
        issue = Issue.objects.create(workspace=ws, project=project, name=name, state=state, **fields)
        # Saving would set the time itself
        Issue.objects.filter(pk=issue.pk).update(completed_at=done_at and parse_datetime(done_at))
        return ClientWorkItem.objects.create(
            workspace=ws, issue=issue, project=project, company=client, is_shared=is_shared
        )

    return add


@pytest.fixture
def make_invoice(ws, admin):  # noqa: F811
    """An invoice that went out, without everything it takes to send one."""

    def add(client, number, day, total="4840.00", **fields):
        values = {"state": "sent", "currency": "USD", "owner": admin.user, "sent_at": f"{day}T10:00:00Z", **fields}
        amounts = {"subtotal": "4000.00", "tax": "840.00", "total": total}
        return Invoice.objects.create(workspace=ws, client=client, number=number, date=day, **{**amounts, **values})

    return add


BUILDING = {
    **{"name": "Building", "billing": "fixed", "quantity": "1", "price": "6000"},
    **{"unit": "piece", "planned_minutes": 60 * HOUR},
}


@pytest.fixture
def december(ws, admin, web, bakery, contact, log, share, make_invoice):  # noqa: F811
    """Table F: what the bakery's report about December is made of."""
    lines = [
        {"name": "Design", "quantity": "40", "price": "100"},
        BUILDING,
    ]
    fields = {"project_id": str(web.id), "starts_on": "2026-11-01", "client_sees": "money"}
    budget = admin.make_budget(lines, **fields)
    design, building = (Service.objects.get(name=name) for name in ("Design", "Building"))
    for line, hours, day in ((design, 4, 11), (building, 10, 11), (design, 6, 12), (building, 20, 12)):
        log(admin, line, hours, date(2026, day, 10))
    done = share(bakery, web, "Homepage", "completed", "2026-12-10T10:00:00Z")
    share(bakery, web, "Shop page", "started", target_date=date(2027, 1, 15))
    logo = share(bakery, web, "Logo", "started")
    review = ReviewRound.objects.create(client_item=logo, workspace=ws, project=web, version=1)
    ReviewRound.objects.filter(pk=review.pk).update(created_at="2026-12-18T10:00:00Z")
    Milestone.objects.create(workspace=ws, project=web, company=bakery, name="Launch", date=date(2027, 1, 20))
    invoice = make_invoice(bakery, "INV-2026-0042", "2026-12-22", due_date=date(2027, 1, 21))
    cleo = contact(bakery, handles_invoices=True)
    dana = contact(bakery, name="Dana")
    return SimpleNamespace(
        **{"budget": budget, "design": design, "building": building, "homepage": done, "logo": logo},
        **{"invoice": invoice, "cleo": cleo, "dana": dana},
    )


DESIGN = {"name": "Design", "quantity": "40", "price": "100"}


@pytest.fixture
def agency(ws, admin, web, bakery, make_client, make_project, log, clock):  # noqa: F811
    """Table A: three clients and work for nobody, in November and December 2026."""
    clock("2026-12-01T12:00")
    care, sea, own = (make_project(key) for key in ("CARE", "SEA", "OWN"))
    lumen, harbor = make_client("Lumen", care), make_client("Harbor", sea)
    website = admin.make_budget([DESIGN, BUILDING], project_id=str(web.id), client_id=str(bakery.id))
    plan = {"project_id": str(care.id), "client_id": str(lumen.id), "starts_on": "2026-12-01"}
    care_plan = admin.make_retainer([{**DESIGN, "extra": "billed"}], **plan)
    fixed = {"name": "Launch", "billing": "fixed", "unit": "piece", "quantity": "1", "price": "3100"}
    days = {"starts_on": "2026-12-01", "ends_on": "2026-12-31"}
    launch = admin.make_budget([fixed], name="Launch", project_id=str(sea.id), client_id=str(harbor.id), **days)
    lines = {str(line.budget_id) + line.name: line for line in Service.objects.select_related("budget__project")}
    line_of = {
        **{"design": lines[website["id"] + "Design"], "building": lines[website["id"] + "Building"]},
        **{"care": lines[care_plan["id"] + "Design"], "launch": lines[launch["id"] + "Launch"]},
    }
    for name, month, hours in (
        *(("design", 11, 4), ("building", 11, 10), ("design", 12, 6), ("building", 12, 20)),
        *(("care", 12, 44), ("launch", 12, 50)),
    ):
        log(admin, line_of[name], hours, date(2026, month, 10))
    log(admin, None, 20, date(2026, 12, 10), project=own)
    clock("2026-12-31T12:00")
    return SimpleNamespace(
        **{"web": web, "care": care, "sea": sea, "own": own, "bakery": bakery, "lumen": lumen, "harbor": harbor},
        **{"website": website, "care_plan": care_plan, "launch": launch, "lines": line_of},
    )


@pytest.fixture
def agency_with_costs(agency, admin, costs, spent):  # noqa: F811
    """Table A with $45 for each hour, and photos the bakery pays 20% more for than they cost."""
    costs(admin, 45)
    path = f"budgets/{agency.website['id']}/lines/"
    line = admin.ok("post", path, {"lines": [{"name": "Photos", "billing": "cost", "price": "800"}]})["lines"][-1]
    agency.photos = spent(agency.website, 500, line["id"], billed=600)
    return agency


@pytest.fixture
def on_its_way(monkeypatch, live):  # noqa: F811
    """The published reports that wait for a worker, in place of a queue. ``store_client_report`` does the work."""
    waiting = []
    monkeypatch.setattr("plane.utils.client_reports.store_client_report.delay", waiting.append)
    monkeypatch.setattr("plane.bgtasks.client_report_task.SECONDS_BETWEEN", 0)
    monkeypatch.setattr("plane.bgtasks.client_report_task.send_client_report.delay", lambda report_id: None)
    monkeypatch.setattr("plane.bgtasks.client_report_task.send_client_report.apply_async", lambda **later: None)
    return waiting


def publish(who, report, **data):
    seen = {"edit": report["edit"], "seen": report["seen"], **data}
    return who.call("post", f"client-reports/{report['id']}/publish/", seen)


DAYS = {"first_day": "2026-12-01", "last_day": "2026-12-31"}


@pytest.fixture
def make_report(admin, bakery):  # noqa: F811
    """A draft for the bakery about December, unless told otherwise."""

    def make(who=None, client=None, **days):
        return (who or admin).ok("post", "client-reports/", {"client_id": str((client or bakery).id), **DAYS, **days})

    return make
