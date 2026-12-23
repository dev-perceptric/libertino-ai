# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""A report counts the hours a client is billed the way the Time page does."""

import pytest

from plane.utils.modules import turn_on

pytestmark = [pytest.mark.contract, pytest.mark.django_db]


def test_hours_that_were_changed_and_hours_that_are_included(ws, admin, bakery, item):
    turn_on(ws, "reports")
    budget = admin.make_budget(
        [
            {"name": "Design"},
            {"name": "Meetings", "billing": "not_billed"},
        ],
        project_id=str(item.project_id),
    )
    design, meetings = [line["id"] for line in admin.budget(budget)["lines"]]
    admin.log(item, 60, billable_minutes=45, service_id=design)
    admin.log(item, 30, service_id=meetings)
    admin.log(item, 20, service_id=None)
    definition = {
        "source": "hours",
        "period": {"key": "this_month"},
        "columns": ["minutes", "billable_minutes", "is_billable"],
        "chart": {"kind": "table"},
    }
    report = admin.ok("post", "reports/run/", {"definition": definition, "today": "2026-12-20", "week_start": 1})
    billed = sorted((row["values"]["minutes"], row["values"]["billable_minutes"]) for row in report["rows"])
    assert billed == [(20, 20), (30, 0), (60, 45)]
    assert (report["totals"]["minutes"], report["totals"]["billable_minutes"]) == (110, 65)
