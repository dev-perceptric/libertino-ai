# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.
# ruff: noqa: F811

"""What the tests of weeks, approval and reminders share. People, clients and projects are those of the budget tests."""

import pytest

from plane.tests.contract.app.budget.conftest import (  # noqa: F401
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

from plane.tests.factories import ProjectFactory, ProjectMemberFactory, WorkspaceFactory, WorkspaceMemberFactory

HOUR = 60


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
