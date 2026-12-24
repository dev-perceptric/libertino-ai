"""Throwaway: how long a round takes with many budgets."""

import time
import uuid
from datetime import date, timedelta

import pytest
from django.db import connection
from django.test.utils import CaptureQueriesContext

from plane.db.models import Budget, Service, TimeEntry
from plane.tests.contract.app.automations.helpers import add_rule, tell
from plane.utils.automations.clock import tick
from plane.utils.modules import turn_on

pytestmark = [pytest.mark.contract, pytest.mark.django_db]


def test_speed(admin, ws, web, bakery):
    turn_on(ws, "automations")
    made = admin.make_budget([{"name": "Design", "quantity": "40", "price": "100"}], project_id=str(web.id))
    budget, service = Budget.objects.get(pk=made["id"]), Service.objects.get(pk=made["lines"][0]["id"])
    budgets, services, entries = [], [], []
    for number in range(500):
        b = Budget.objects.get(pk=budget.pk)
        b.pk, b.name, b.number, b._state.adding = uuid.uuid4(), f"B{number}", number + 100, True
        budgets.append(b)
        s = Service.objects.get(pk=service.pk)
        s.pk, s.budget, s._state.adding = uuid.uuid4(), b, True
        services.append(s)
        for day in range(100):
            entries.append(
                TimeEntry(
                    workspace=ws, project=web, work_item="x", user=admin.user, service=s, minutes=10,
                    billable_minutes=10, date=date(2026, 7, 20) - timedelta(days=day % 90),
                )
            )
    Budget.objects.bulk_create(budgets)
    Service.objects.bulk_create(services)
    TimeEntry.objects.bulk_create(entries, batch_size=5000)
    with connection.cursor() as cursor:
        cursor.execute("analyze")
    for trigger in ({"key": "budget.percent", "percent": 80}, {"key": "budget.margin", "margin": 20}, "budget.past_end"):
        rule = add_rule(admin.user, ws, trigger, [tell("budget_owner")])
        tick()
        start = time.perf_counter()
        with CaptureQueriesContext(connection) as queries:
            tick()
        took = time.perf_counter() - start
        slow = sorted(queries, key=lambda q: -float(q["time"]))[:3]
        print("ROUND", trigger, len(queries), "queries", round(took, 3), "s", [(q["time"], q["sql"][:90]) for q in slow])
        rule.state = "off"
        rule.save()
