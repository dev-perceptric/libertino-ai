# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Budgets while a workspace approves hours: all of them are used, and only approved ones are earned."""

from datetime import date
from decimal import Decimal

import pytest
from django.db import connection
from django.test.utils import CaptureQueriesContext

from plane.db.models import ApprovalSetting, Budget, BudgetPeriod, TimeEntry
from plane.tests.contract.app.budget.conftest import HOUR, Person
from plane.tests.factories import ProjectFactory, UserFactory, WorkspaceFactory, WorkspaceMemberFactory
from plane.utils.budget import approved_time, budget_sums, live_time
from plane.utils.time_approval import month_is_approved

pytestmark = [pytest.mark.contract, pytest.mark.django_db]

HOURS = {"name": "Design", "quantity": "40", "price": "100"}
FIXED = {"name": "Building", "billing": "fixed", "price": "6000", "unit": "piece", "planned_minutes": 60 * HOUR}
MONTH = "start=2026-12-01&end=2026-12-31"


def switch(workspace, is_on=True):
    ApprovalSetting.objects.update_or_create(workspace=workspace, kind="time", defaults={"is_on": is_on})


def add(item, line, hours, approval="approved", day="2026-12-10", **fields):
    """Time on a line, straight in the database."""
    line_id = line["id"] if line else None
    return TimeEntry.objects.create(
        **{"project": item.project, "issue": item, "work_item": "WEB-1 Homepage", "user": item.workspace.owner},
        **{"date": day, "minutes": round(hours * HOUR), "service_id": line_id, "approval": approval, **fields},
    )


def money(row):
    return row["used"], row["left"], row["earned"]


@pytest.mark.parametrize(
    ("line", "worked", "approved", "used", "left", "earned", "waiting"),
    [
        (HOURS, 10, 6, "1000.00", "3000.00", "600.00", 240),
        ({**HOURS, "has_ceiling": True}, 42, 39, "4200.00", "-200.00", "3900.00", 180),
        ({**HOURS, "has_ceiling": True}, 42, 42, "4200.00", "-200.00", "4000.00", 0),
        (FIXED, 30, 24, "3000.00", "3000.00", "2400.00", 360),
    ],
)
def test_a_line_with_hours_that_wait(admin, ws, web, item, line, worked, approved, used, left, earned, waiting):
    switch(ws)
    budget = admin.make_budget([line], project_id=str(web.id))
    add(item, budget["lines"][0], approved)
    if worked > approved:
        add(item, budget["lines"][0], worked - approved, "waiting")
    budget = admin.budget(budget)
    for row in (budget, budget["lines"][0]):
        assert money(row) == (used, left, earned)
        assert (row["used_minutes"], row["waiting_minutes"]) == (worked * HOUR, waiting)


def test_a_fixed_price_by_the_day_does_not_look_at_hours(admin, ws, web, item):
    switch(ws)
    line = {"name": "Logo", "billing": "fixed", "price": "300", "unit": "piece"}
    budget = admin.make_budget([line], project_id=str(web.id), starts_on="2026-12-01", ends_on="2026-12-30")
    add(item, budget["lines"][0], 5, "open")
    # Half of its days
    [row] = admin.budget(budget)["lines"]
    assert (money(row), row["waiting_minutes"]) == (("150.00", "150.00", "150.00"), 300)


@pytest.mark.parametrize(("approved", "extra", "waiting"), [(52, "200.00", 180), (55, "500.00", 0)])
def test_a_retainer_with_extra_hours_that_wait(admin, ws, web, item, clock, approved, extra, waiting):
    clock("2026-12-02T10:00:00Z")
    switch(ws)
    line = {**HOURS, "unused": "roll_over", "extra": "billed"}
    plan = admin.make_retainer([line], project_id=str(web.id), starts_on="2026-10-01", closes_after_days=60)
    # Ten hours of October are left over
    line_id = plan["lines"][0]
    add(item, line_id, 30, day="2026-10-05")
    add(item, line_id, approved, day="2026-11-05")
    if waiting:
        add(item, line_id, waiting / HOUR, "waiting", day="2026-11-06")
    november = BudgetPeriod.objects.get(budget=plan["id"], starts_on="2026-11-01")
    row = admin.budget(plan, november.id)["lines"][0]
    assert (row["month"]["fee"], row["month"]["extra"]) == ("4000.00", extra)
    assert row["earned"] == row["used"] == str(Decimal("4000.00") + Decimal(extra))
    assert (row["planned_minutes"], row["used_minutes"], row["waiting_minutes"]) == (50 * HOUR, 55 * HOUR, waiting)


def test_a_fixed_line_in_a_retainer_counts_worked_hours(admin, ws, web, item, clock):
    clock("2026-06-10T10:00:00Z")
    switch(ws)
    line = {"name": "Care", "billing": "fixed", "price": "500", "unit": "piece", "planned_minutes": 600}
    plan = admin.make_retainer([line], project_id=str(web.id))
    add(item, plan["lines"][0], 2, day="2026-06-03", billable_minutes=0)
    add(item, plan["lines"][0], 1, "open", day="2026-06-04", billable_minutes=0)
    [row] = admin.budget(plan)["lines"]
    assert (row["used_minutes"], row["waiting_minutes"]) == (180, 60)


class TestWhatEachEntryIsWorth:
    def worths(self, admin):
        rows = admin.ok("get", f"time/entries/?{MONTH}")["entries"]
        return [row["worth"] and row["worth"]["amount"] for row in reversed(rows)]

    @pytest.mark.parametrize(
        ("hours", "states", "expected"),
        [
            ((1 / 3, 1 / 3, 1 / 3), ("approved",) * 3, ["33.33", "33.33", "33.34"]),
            ((1 / 3, 1 / 3, 1 / 3), ("approved", "waiting", "approved"), ["33.33", None, "33.34"]),
            ((30, 8, 4), ("approved",) * 3, ["3000.00", "800.00", "200.00"]),
            ((30, 8, 4), ("approved", "waiting", "approved"), ["3000.00", None, "400.00"]),
        ],
    )
    def test_while_one_waits(self, admin, ws, web, item, hours, states, expected):
        switch(ws)
        budget = admin.make_budget([{**HOURS, "has_ceiling": True}], project_id=str(web.id))
        for day, (part, state) in enumerate(zip(hours, states), start=1):
            add(item, budget["lines"][0], part, state, day=f"2026-12-0{day}")
        assert self.worths(admin) == expected

    def test_time_without_a_line_has_none_either(self, admin, ws, item):
        for day, state in enumerate(("approved", "waiting", "open", "sent_back"), start=1):
            add(item, None, 1, state, day=f"2026-12-0{day}")
        assert self.worths(admin) == ["90.00"] * 4
        switch(ws)
        assert self.worths(admin) == ["90.00", None, None, None]


def test_with_approval_off_nothing_changes(admin, web, item):
    budget = admin.make_budget([HOURS], project_id=str(web.id))
    for state in ("open", "waiting", "sent_back", "approved"):
        add(item, budget["lines"][0], 1, state)
    budget = admin.budget(budget)
    assert (budget["earned"], budget["waiting_minutes"]) == ("400.00", 0)


def test_page_dashboard_and_overview_agree(admin, ws, web, item):
    switch(ws)
    budget = admin.make_budget([HOURS], project_id=str(web.id))
    add(item, budget["lines"][0], 6)
    add(item, budget["lines"][0], 4, "waiting")
    assert admin.budget(budget)["earned"] == "600.00"
    [row] = admin.ok("get", f"time/?{MONTH}")["rows"]
    assert (row["minutes"], row["worth"]) == (600, [{"currency": "USD", "amount": "600.00"}])
    assert admin.ok("get", "dashboards/chart/?measure=worth&split=client")["total"] == 600
    [card] = admin.ok("get", f"projects/{web.id}/overview/")["budgets"]
    assert (card["earned"], card["waiting_minutes"]) == ("600.00", 240)


def test_two_workspaces(admin, ws, web, item):
    budget = admin.make_budget([HOURS], project_id=str(web.id))
    add(item, budget["lines"][0], 2, "open")
    other = WorkspaceFactory(name="Southside", slug="southside", owner=UserFactory())
    switch(other)
    assert admin.budget(budget)["earned"] == "200.00"
    project = ProjectFactory(workspace=other, name="South", identifier="SOU")
    WorkspaceMemberFactory(workspace=other, member=other.owner, role=20)
    TimeEntry.objects.create(project=project, user=other.owner, date="2026-12-10", minutes=60)
    assert list(live_time().filter(approved_time()).values_list("workspace__slug", flat=True)) == ["northside"]
    assert Person(other.owner).call("get", f"budgets/{budget['id']}/").status_code == 403


def test_a_retainers_month_counts_each_entry_once(admin, ws, web, item, clock):
    """The question whether hours are approved sits inside a filtered sum over a join."""
    clock("2026-07-20T10:00:00Z")
    switch(ws)
    lines = [{**HOURS, "extra": "billed"}, {**HOURS, "name": "Copy", "extra": "billed"}]
    plan = admin.make_retainer(lines, project_id=str(web.id), closes_after_days=60)
    for line, first in zip(plan["lines"], (1, 2)):
        for month in ("06", "07"):
            for day in range(first):
                add(item, line, 1, day=f"2026-{month}-1{day}")
            add(item, line, 5, "waiting", day=f"2026-{month}-15")
    for period in BudgetPeriod.objects.filter(budget=plan["id"]):
        rows = admin.budget(plan, period.id)["lines"]
        assert [(row["used_minutes"], row["waiting_minutes"]) for row in rows] == [(360, 300), (420, 300)]


def test_ten_budgets_take_as_many_queries_as_one(admin, ws, web, item):
    switch(ws)
    for _ in range(10):
        budget = admin.make_budget([HOURS], project_id=str(web.id))
        add(item, budget["lines"][0], 1, "waiting")
    counts = []
    for budgets in (Budget.objects.all()[:1], Budget.objects.all()):
        budgets = list(budgets.select_related("workspace", "client__workspace"))
        with CaptureQueriesContext(connection) as queries:
            assert all(sums.waiting_minutes == 60 for sums in budget_sums(budgets, date(2026, 12, 15)).values())
        counts.append(len(queries))
    assert counts == [3, 3]


def test_a_month_with_a_waiting_entry_stays_open(admin, ws, web, item, clock):
    clock("2026-07-20T10:00:00Z")
    switch(ws)
    plan = admin.make_retainer(project_id=str(web.id), closes_after_days=60)
    june, july = BudgetPeriod.objects.filter(budget=plan["id"]).order_by("starts_on")
    add(item, plan["lines"][0], 1, day="2026-06-30")
    assert month_is_approved(june)
    late = add(item, plan["lines"][0], 1, "waiting", day="2026-06-30")
    assert (month_is_approved(june), month_is_approved(july)) == (False, True)
    switch(ws, False)
    assert month_is_approved(june)
    switch(ws)
    late.delete()
    assert month_is_approved(june)


def test_a_month_closes_once_everything_is_approved(admin, ws, web, item, clock):
    from plane.bgtasks.budget_task import run_retainers

    clock("2026-06-05T10:00:00Z")
    switch(ws)
    plan = admin.make_retainer(project_id=str(web.id), closes_after_days=5)
    entry = add(item, plan["lines"][0], 1, "waiting", day="2026-06-03")
    clock("2026-07-20T10:00:00Z")
    run_retainers()
    june = BudgetPeriod.objects.get(budget=plan["id"], starts_on="2026-06-01")
    assert june.state == "open"
    TimeEntry.objects.filter(pk=entry.pk).update(approval="approved")
    run_retainers()
    june.refresh_from_db()
    assert june.state == "closed"
