# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Giving many work items a budget line at once, taking it away, and undoing that."""

import pytest
from django.db import connection
from django.test.utils import CaptureQueriesContext

from plane.db.models import ClientWorkItem, Service, WorkItemService
from plane.tests.contract.app.budget.conftest import HOUR
from plane.utils.modules import turn_off

pytestmark = [pytest.mark.contract, pytest.mark.django_db]

LINES = [{"name": name, "quantity": "10", "price": "100"} for name in ("Design", "Building")]


@pytest.fixture
def items(web, make_item):
    return [make_item(web, name=name) for name in ("Header", "Footer", "Menu")]


@pytest.fixture
def lines(admin, web, bakery):
    budget = admin.make_budget(LINES, project_id=str(web.id))
    return [line["id"] for line in budget["lines"]]


def _change(someone, items, **values):
    ids = [str(item.id) for item in items]
    return someone.call("post", "bulk-changes/", {"kind": "set", "issue_ids": ids, "values": values})


def _changed(someone, items, **values):
    response = _change(someone, items, **values)
    assert response.status_code == 201, response.data
    return response.data["change"]


def _undo(someone, change):
    return someone.ok("post", f"bulk-changes/{change['id']}/undo/")["change"]


def _skipped(change):
    return {row["reason"]: row["count"] for row in change["skipped"]}


def _lines_on(items):
    """The line and the planned minutes of each."""
    rows = {row.issue_id: row for row in WorkItemService.objects.filter(issue__in=items)}
    return [
        (str(row.service_id) if row.service_id else None, row.planned_minutes) if row else None
        for row in (rows.get(item.id) for item in items)
    ]


def _plan(item, minutes, line_id=None):
    fields = {"project": item.project, "service_id": line_id, "planned_minutes": minutes}
    return WorkItemService.objects.create(issue=item, **fields)


class TestSetting:
    def test_many_at_once_and_the_planned_hours_stay(self, admin, items, lines):
        design, building = lines
        _plan(items[0], 8 * HOUR)
        _plan(items[1], 2 * HOUR, building)
        _plan(items[2], None, design)
        change = _changed(admin, items, service_id=design)
        assert (change["changed"], _skipped(change)) == (2, {"unchanged": 1})
        assert _lines_on(items) == [(design, 8 * HOUR), (design, 2 * HOUR), (design, None)]
        assert _undo(admin, change)["kept"] == 0
        assert _lines_on(items) == [(None, 8 * HOUR), (building, 2 * HOUR), (design, None)]

    def test_taking_it_away(self, admin, items, lines):
        _plan(items[0], 8 * HOUR, lines[0])
        _plan(items[1], None, lines[1])
        change = _changed(admin, items, service_id=None)
        assert (change["changed"], _skipped(change)) == (2, {"unchanged": 1})
        assert _lines_on(items) == [(None, 8 * HOUR), None, None]
        _undo(admin, change)
        assert _lines_on(items) == [(lines[0], 8 * HOUR), (lines[1], None), None]

    def test_lines_they_cant_take(self, admin, items, lines, make_client, web, make_project, make_item):
        """Work for another client in the same project, and work in another project."""
        shop = make_client("Shop", web)
        bakery_id = Service.objects.get(pk=lines[0]).budget.client_id
        for item, client_id in zip(items, (bakery_id, shop.id, bakery_id)):
            ClientWorkItem.objects.create(issue=item, company_id=client_id, project=web, workspace=web.workspace)
        elsewhere = make_item(make_project("OPS"), name="Server")
        change = _changed(admin, [*items, elsewhere], service_id=lines[0])
        assert (change["changed"], _skipped(change)) == (2, {"wrong_line": 2})
        assert _lines_on([items[1], elsewhere]) == [None, None]

    def test_with_a_client_in_the_same_change(self, admin, items, lines, make_client, web):
        """The line has to fit the client they get, and not the one they had."""
        shop = make_client("Shop", web)
        bakery_id = str(Service.objects.get(pk=lines[0]).budget.client_id)
        assert _skipped(_changed(admin, items[:1], service_id=None, priority="high")) == {}
        both = {"is_shared": True, "company_id": bakery_id}
        assert _changed(admin, items, service_id=lines[0], client=both)["changed"] == 3
        other = {"is_shared": True, "company_id": str(shop.id)}
        answer = _change(admin, items, service_id=lines[1], client=other)
        assert (answer.status_code, _skipped(answer.data)) == (400, {"wrong_line": 3})

    def test_a_closed_line_or_a_finished_budget(self, admin, items, lines):
        Service.objects.filter(pk=lines[0]).update(closed_at="2026-12-01T00:00:00Z")
        assert _change(admin, items, service_id=lines[0]).data["error"] == "Pick a budget line that's open."
        budget = Service.objects.get(pk=lines[1]).budget
        budget.state = "finished"
        budget.save()
        assert _change(admin, items, service_id=lines[1]).data["error"] == "Pick a budget line that's open."

    @pytest.mark.parametrize("line_id", ["nope", 4, "00000000-0000-4000-8000-000000000000", {}])
    def test_nonsense(self, admin, items, lines, line_id):
        answer = _change(admin, items, service_id=line_id)
        assert (answer.status_code, answer.data["error"]) == (400, "Pick a budget line that's open.")


class TestUndoing:
    def test_what_someone_changed_since_stays(self, admin, items, lines):
        design, building = lines
        change = _changed(admin, items, service_id=design)
        WorkItemService.objects.filter(issue=items[0]).update(service=building)
        WorkItemService.objects.filter(issue=items[1]).update(planned_minutes=HOUR)
        assert _undo(admin, change)["kept"] == 1
        assert _lines_on(items) == [(building, None), (None, HOUR), None]

    def test_a_line_that_was_deleted_since(self, admin, items, lines):
        _plan(items[0], HOUR, lines[0])
        change = _changed(admin, items[:1], service_id=lines[1])
        Service.objects.get(pk=lines[0]).delete()
        assert _undo(admin, change)["kept"] == 1
        assert _lines_on(items[:1]) == [(lines[1], HOUR)]


class TestWhoMay:
    def test_members_and_nobody_else(self, admin, person, web, items, lines, southside):
        member = person(projects=[web])
        assert _changed(member, items, service_id=lines[0])["changed"] == 3
        guest = person(role=5, projects=[web])
        assert _change(guest, items, service_id=lines[1]).status_code == 403
        assert _change(person(), items, service_id=lines[1]).status_code == 400
        theirs = southside.plan["lines"][0]["id"]
        assert _change(admin, items, service_id=theirs).data["error"] == "Pick a budget line that's open."
        assert {line for line, _ in _lines_on(items)} == {lines[0]}

    def test_a_guest_of_the_project(self, admin, person, web, items, lines):
        """Also not on work they made themselves."""
        guest = person(projects=[web], project_role=5)
        type(items[0]).objects.filter(pk=items[0].pk).update(created_by=guest.user)
        assert _change(guest, items[:1], service_id=lines[0]).status_code == 400
        assert _lines_on(items[:1]) == [None]

    def test_without_budgets(self, admin, ws, items, lines):
        turn_off(ws, "budgets")
        assert _change(admin, items, service_id=lines[0]).data["error"] == "Pick what you'd like to change."


def test_as_many_queries_for_more_items(admin, web, bakery, lines, make_item):
    def count(items):
        with CaptureQueriesContext(connection) as queries:
            assert _changed(admin, items, service_id=lines[0])["changed"] == len(items)
        return len([query for query in queries if '"work_item_services"' in query["sql"] or "client" in query["sql"]])

    few = count([make_item(web, name="One")])
    assert count([make_item(web, name=f"Item {number}") for number in range(20)]) == few
