# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.
import random
import time

import pytest
from django.db import connection
from django.test.utils import CaptureQueriesContext

from plane.db.models import Expense, Issue, State, TimeEntry, WorkItemService
from plane.utils.planned_hours import planned_on_lines

pytestmark = [pytest.mark.contract, pytest.mark.django_db]
N = 20_000


def _timed(name, call):
    with CaptureQueriesContext(connection) as queries:
        start = time.perf_counter()
        call()
        took = time.perf_counter() - start
    slow = sorted(queries, key=lambda row: -float(row["time"]))[:4]
    print(f"{name}: {took * 1000:.0f} ms, {len(queries)} queries", [(q["time"], q["sql"][:90]) for q in slow])


def test_speed(admin, web, bakery, ws, spent):
    random.seed(1)
    states = [State.objects.create(name=n, project=web, workspace=ws, group="started") for n in "AB"]
    budget = admin.make_budget([{"name": "Design", "quantity": "40", "price": "100"}], project_id=str(web.id))
    line = budget["lines"][0]["id"]
    common = {"project": web, "workspace": ws}
    items = [Issue(name=f"I{i}", state=states[i % 2], sequence_id=i + 10, **common) for i in range(N)]
    for i, item in enumerate(items):
        if i % 4:
            item.parent = items[i - i % 4]
    Issue.objects.bulk_create(items, batch_size=2000)
    WorkItemService.objects.bulk_create(
        [WorkItemService(issue=i, planned_minutes=60, service_id=line if n % 3 else None, **common) for n, i in enumerate(items)],
        batch_size=2000,
    )
    TimeEntry.objects.bulk_create(
        [
            TimeEntry(issue=random.choice(items), user=admin.user, date="2026-12-10", minutes=30, billable_minutes=30, service_id=line, **common)
            for _ in range(60_000)
        ],
        batch_size=5000,
    )
    Expense.objects.bulk_create(
        [
            Expense(
                workspace=ws, number=f"EXP-Z{i}", text="x", budget_id=budget["id"], date="2026-12-10", amount=5,
                net_amount=5, billable_amount=6, payer="client", currency="USD", created_by=admin.user,
            )
            for i in range(5000)
        ]
    )
    with connection.cursor() as cursor:
        cursor.execute("ANALYZE")
    url = f"projects/{web.id}/issues/?per_page=100"
    for name, more in (
        ("plain", ""),
        ("hours", "&with_hours=true"),
        ("hours by state", "&with_hours=true&group_by=state_id"),
        ("hours, planned order", "&with_hours=true&order_by=-planned_minutes"),
        ("hours, worked order by state", "&with_hours=true&order_by=-worked_minutes&group_by=state_id"),
        ("plain by state", "&group_by=state_id"),
        ("hours, line order", "&with_hours=true&order_by=budget_line"),
    ):
        for _ in range(2):
            _timed(name, lambda: admin.ok("get", url + more))
    _timed("workspace, plain", lambda: admin.ok("get", "issues/?per_page=100"))
    _timed("workspace", lambda: admin.ok("get", "issues/?per_page=100&with_hours=true"))
    base = f"budgets/{budget['id']}/"
    for path in ("budgets/?with_profit=true", base, f"{base}profit/", f"{base}finish/", "expenses/", "expenses/?state=to_bill"):
        _timed(path, lambda: admin.ok("get", path))
