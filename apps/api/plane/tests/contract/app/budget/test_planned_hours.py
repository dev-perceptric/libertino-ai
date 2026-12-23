# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Hours people plan for a work item, and what's left of its line when that goes away."""

import pytest

from plane.db.models import Issue, Service, WorkItemService
from plane.tests.contract.app.budget.conftest import HOUR
from plane.utils.budget_lines import LinePicker
from plane.utils.modules import turn_off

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


TOO_MUCH = "Type hours between 0 and 10,000."


def _hours(someone, item, **data):
    return someone.ok("put" if data else "get", _path(item, "hours"), data or None)


class TestOnAWorkItem:
    @pytest.fixture
    def homepage(self, admin, web, item, make_item, worked):
        """4 hours of its own, and two sub-items of 3 and 5 hours. An hour and two hours were worked."""
        parts = [make_item(web, parent=item) for _ in range(2)]
        for one, hours in zip((item, *parts), (4, 3, 5)):
            _hours(admin, one, planned_minutes=hours * HOUR)
        worked(None, 1, admin)
        worked(None, 2, admin, issue=parts[0])
        item.parts = parts
        return item

    def test_it_counts_its_sub_items(self, admin, homepage):
        assert _hours(admin, homepage) == {
            **{"planned_minutes": 240, "planned_total": 720, "worked_minutes": 60, "worked_total": 180},
            "is_over": False,
        }

    @pytest.mark.parametrize(
        ("planned", "minutes", "is_over"), [(180, 180, False), (180, 181, True), (None, 300, False)]
    )
    def test_over(self, admin, item, worked, planned, minutes, is_over):
        worked(None, minutes / HOUR, admin)
        assert _hours(admin, item, planned_minutes=planned)["is_over"] is is_over

    @pytest.mark.parametrize("nothing", [0, None])
    def test_taking_it_away(self, admin, item, make_item, web, budget, nothing):
        _plan(item, 240, budget["lines"][0]["id"])
        bare = make_item(web)
        _plan(bare, 240)
        for one in (item, bare):
            assert _hours(admin, one, planned_minutes=nothing)["planned_minutes"] is None
        [row] = WorkItemService.objects.all()
        assert (row.issue_id, str(row.service_id)) == (item.id, budget["lines"][0]["id"])

    @pytest.mark.parametrize("minutes", [-1, 600_001, "x", 1.5, [], {}])
    def test_limits(self, admin, item, minutes):
        assert admin.refused("put", _path(item, "hours"), {"planned_minutes": minutes}) == (TOO_MUCH, "planned_minutes")
        assert not WorkItemService.objects.exists()
        assert _hours(admin, item, planned_minutes=600_000)["planned_minutes"] == 600_000

    def test_parents_in_a_circle(self, admin, homepage):
        """Nothing in the database prevents it."""
        Issue.objects.filter(pk=homepage.pk).update(parent=homepage.parts[0])
        assert _hours(admin, homepage)["planned_total"] == 720

    def test_which_sub_items_count(self, admin, homepage, make_project, make_item):
        first, second = homepage.parts
        Issue.objects.filter(pk=first.pk).update(archived_at="2026-12-01")
        assert _hours(admin, homepage)["planned_total"] == 720
        Issue.objects.filter(pk=second.pk).update(deleted_at="2026-12-01T10:00Z")
        elsewhere = make_item(make_project("OPS"), parent=homepage)
        _hours(admin, elsewhere, planned_minutes=60)
        assert _hours(admin, homepage)["planned_total"] == 420
        Issue.objects.filter(pk=first.pk).update(is_draft=True)
        assert _hours(admin, homepage)["planned_total"] == 240

    def test_who_may(self, person, web, make_project, item, southside):
        shop = make_project("SHP")
        member = person(projects=[web])
        assert _hours(member, item, planned_minutes=60)["planned_minutes"] == 60
        for someone in (
            person(role=5, projects=[web]),
            person(projects=[web], project_role=5),
            person(projects=[shop]),
        ):
            assert someone.call("get", _path(item, "hours")).status_code == 403
            assert someone.call("put", _path(item, "hours"), {"planned_minutes": 5}).status_code == 403
        path = f"projects/{shop.id}/issues/{item.id}/hours/"
        assert person(projects=[shop, web]).call("get", path).status_code == 404
        path = f"projects/{southside.project.id}/issues/{item.id}/hours/"
        assert southside.call("put", path, {"planned_minutes": 5}).status_code == 404
        assert WorkItemService.objects.get().planned_minutes == 60

    def test_without_budgets(self, admin, ws, item):
        turn_off(ws, "budgets")
        assert admin.call("get", _path(item, "hours")).status_code == 404

    def test_the_history_of_the_work_item_says_nothing(self, admin, item):
        """Guests of the project read that."""
        _hours(admin, item, planned_minutes=60)
        assert not item.issue_activity.exists()


class TestMoreThanWasSold:
    def _over(self, someone, budget):
        return [line["over_sold_minutes"] for line in someone.budget(budget)["lines"]]

    def test_more_than_the_line_has(self, admin, person, web, item, make_item, budget):
        part = make_item(web, parent=item)
        _plan(item, 30 * HOUR, budget["lines"][0]["id"])
        _plan(part, 10 * HOUR)
        assert self._over(admin, budget) == [0]
        _hours(admin, part, planned_minutes=22 * HOUR)
        assert self._over(admin, budget) == [12 * HOUR]
        # Hours aren't money
        assert self._over(person(projects=[web]), budget) == [12 * HOUR]

    def test_the_only_line_gets_what_has_none(self, admin, web, item, make_item, make_client, budget):
        _plan(item, 50 * HOUR)
        other = make_item(web, client=make_client("Books"))
        _plan(other, 50 * HOUR)
        assert self._over(admin, budget) == [10 * HOUR]
        # With two nobody knows which one it is
        line = {"name": "Text", "quantity": "1", "price": "10"}
        admin.ok("post", f"budgets/{budget['id']}/lines/", {"lines": [line]})
        assert self._over(admin, budget) == [0, 0]

    def test_as_many_hours_as_needed(self, admin, item, web, bakery):
        budget = admin.make_budget([{"name": "Support", "price": "100"}], project_id=str(web.id))
        _plan(item, 500 * HOUR)
        assert self._over(admin, budget) == [0]

    def test_a_month_of_a_retainer(self, admin, item, web, bakery):
        """The work item can take three months."""
        budget = admin.make_retainer(project_id=str(web.id), starts_on="2026-12-01")
        _plan(item, 500 * HOUR)
        assert self._over(admin, budget) == [0]
