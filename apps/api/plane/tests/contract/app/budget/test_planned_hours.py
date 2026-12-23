# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Hours people plan for a work item, and what's left of its line when that goes away."""

import pytest

from plane.db.models import Service, WorkItemService
from plane.tests.contract.app.budget.conftest import HOUR
from plane.utils.budget_lines import LinePicker

pytestmark = [pytest.mark.contract, pytest.mark.django_db]

DESIGN = {"name": "Design", "quantity": "40", "price": "100"}


def _path(item, page):
    return f"projects/{item.project_id}/issues/{item.id}/{page}/"


def _plan(item, minutes, line_id=None):
    return WorkItemService.objects.create(issue=item, project=item.project, service_id=line_id, planned_minutes=minutes)


@pytest.fixture
def budget(admin, web, bakery):
    return admin.make_budget([DESIGN], project_id=str(web.id))


class TestWhenTheLineGoes:
    def test_a_planned_item_keeps_its_hours_without_a_line(self, admin, item, budget):
        _plan(item, 240, budget["lines"][0]["id"])
        admin.ok("put", _path(item, "line"), {"service_id": None})
        row = WorkItemService.objects.get(issue=item)
        assert (row.service_id, row.planned_minutes) == (None, 240)

    def test_without_hours_there_is_nothing_to_keep(self, admin, item, budget):
        _plan(item, None, budget["lines"][0]["id"])
        admin.ok("put", _path(item, "line"), {"service_id": None})
        assert not WorkItemService.objects.filter(issue=item).exists()

    def test_choosing_a_line_keeps_the_hours(self, admin, item, budget):
        _plan(item, 240)
        admin.ok("put", _path(item, "line"), {"service_id": budget["lines"][0]["id"]})
        row = WorkItemService.objects.get(issue=item)
        assert (str(row.service_id), row.planned_minutes) == (budget["lines"][0]["id"], 240)

    @pytest.mark.parametrize("what", ["line", "budget"])
    def test_deleting_a_line_or_a_budget_keeps_planned_hours(self, admin, web, item, make_item, budget, what):
        line_id = budget["lines"][0]["id"]
        bare = make_item(web)
        _plan(item, 240, line_id)
        _plan(bare, None, line_id)
        path = f"budgets/{budget['id']}/" + (f"lines/{line_id}/" if what == "line" else "")
        admin.ok("delete", path)
        row = WorkItemService.objects.get(issue=item)
        assert (row.service_id, row.planned_minutes) == (None, 240)
        assert not WorkItemService.objects.filter(issue=bare).exists()

    def test_a_row_without_a_line_does_not_hide_the_parents_line(self, web, item, make_item, budget):
        line = Service.objects.get(pk=budget["lines"][0]["id"])
        _plan(item, None, line.id)
        child = make_item(web, parent=item)
        _plan(child, 2 * HOUR)
        assert LinePicker("northside").set_line(child) == (line, item)
