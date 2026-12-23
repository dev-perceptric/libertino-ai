# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""What the tests of weeks, approval and reminders share. People, clients and projects are those of the budget tests."""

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

HOUR = 60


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
