# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.
# ruff: noqa: F811

"""What the tests of weeks, approval and reminders share. People, clients and projects are those of the budget tests."""

import pytest

from plane.tests.contract.app.budget.conftest import (  # noqa: F401
    Person,
    admin,
    bakery,
    clock,
    item,
    make_client,
    make_item,
    make_project,
    person,
    web,
    ws,
)

from plane.db.models import TimeWeek, WorkspaceMember
from plane.tests.factories import ProjectFactory, ProjectMemberFactory, WorkspaceFactory, WorkspaceMemberFactory

from plane.utils import registry
from plane.utils.time_locks import COUNTS, Lock

HOUR = 60


# The ids of entries on an invoice, for the fixture with this name
INVOICED = set()


def lock_invoiced(entries, user):
    lock = Lock("invoiced", "This is on invoice 12.", "Take it off to change it.", COUNTS)
    return {entry.id: lock for entry in entries if str(entry.id) in INVOICED}


@pytest.fixture
def invoiced(monkeypatch):
    """Put ids in here to say they're on an invoice."""
    monkeypatch.setattr(registry, "TIME_LOCKS", [f"{__name__}.lock_invoiced"])
    INVOICED.clear()
    yield INVOICED
    INVOICED.clear()


@pytest.fixture
def other_ws(admin):
    """Another workspace of the same admin."""
    workspace = WorkspaceFactory(name="Southside", slug="southside", owner=admin.user)
    WorkspaceMemberFactory(workspace=workspace, member=admin.user, role=20)
    return workspace


@pytest.fixture
def other(admin, other_ws):
    """A project over there."""
    project = ProjectFactory(workspace=other_ws, name="South", identifier="SOU")
    ProjectMemberFactory(project=project, workspace=other_ws, member=admin.user, role=20)
    return project


@pytest.fixture
def approval(admin, clock):
    """Hours need a yes, since a week before the tests. Today is Tuesday, December 22."""
    clock("2026-12-08T10:00:00Z")
    switch(admin, True)
    clock("2026-12-22T10:00:00Z")


@pytest.fixture
def marco(person, web, admin):
    """Works in WEB. Tess decides about his hours."""
    return person(projects=[web], name="Marco")


@pytest.fixture
def nora(person, marco):
    """Marco's manager, who isn't in any project."""
    boss = person(name="Nora")
    set_manager(marco, boss)
    return boss


def switch(admin, is_on):
    admin.ok("patch", "approval-settings/", {"kind": "time", "is_on": is_on})


def set_manager(who, boss):
    member = WorkspaceMember.objects.get(workspace__slug="northside", member=who.user)
    member.manager = boss.user
    member.save()


def send(who, first_day="2026-12-14"):
    """Send a week. Answers its id."""
    return who.ok("post", "time/weeks/send/", {"first_day": first_day})["week_id"]


def state(who, first_day="2026-12-14"):
    return TimeWeek.objects.get(user=who.user, first_day=first_day).state


def waiting(approver, week_id) -> dict:
    """A week as its approver reads it."""
    return approver.ok("get", f"time/weeks/{week_id}/")


def decide(approver, week_id, send_back=(), version=None):
    """Answer a week. ``send_back`` are entries with their notes. Answers the response."""
    version = version or waiting(approver, week_id)["version"]
    rows = [{"entry_id": entry["id"], "note": note} for entry, note in send_back]
    return approver.call("post", f"time/weeks/{week_id}/decide/", {"version": version, "send_back": rows})


def entries_in(week) -> list:
    return [entry for day in week["days"] for entry in day["entries"]]


def add(who, project, minutes=HOUR, date="2026-12-10", **fields):
    """Log time without a work item, or with one as ``issue_id``. Answers the response."""
    data = {"project_id": str(project.id), "minutes": minutes, "date": date, "note": "Call", **fields}
    return who.call("post", "time/entries/", data)


def added(who, project, *args, **fields):
    """The entry that was saved."""
    response = add(who, project, *args, **fields)
    assert response.status_code == 201, response.data
    return response.data


def shown(who, entry, month="2026-12"):
    """An entry as someone reads it on the Time page."""
    rows = who.ok("get", f"time/entries/?start={month}-01&end={month}-31&limit=1000")["entries"]
    return next(row for row in rows if row["id"] == entry["id"])
