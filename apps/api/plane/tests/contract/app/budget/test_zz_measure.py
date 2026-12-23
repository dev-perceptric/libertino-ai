import time
from datetime import date, timedelta
import pytest
from django.db import connection
from django.test.utils import CaptureQueriesContext
from plane.db.models import TimeEntry, ClientContact
from plane.tests.contract.app.budget.conftest import Person
from plane.bgtasks.budget_task import run_retainers, check_budget
from plane.utils.budget_periods import running_retainers, arrange_periods
from plane.db.models import Budget
pytestmark=[pytest.mark.django_db]

def test_measure(admin, person, ws, make_project, make_client, make_item, clock):
    clock("2024-12-10")
    items, plans = [], []
    for n in range(30):
        project = make_project(f"P{n}")
        client = make_client(f"C{n}", project)
        lines=[{"name":f"L{i}","quantity":"40","price":"100","unused":"roll_over","when_used_up":"stop" if i==0 else "tell"} for i in range(3)]
        plans.append(admin.make_retainer(lines, client_id=str(client.id), project_id=str(project.id)))
        items.append((make_item(project), client))
    clock("2026-12-10")
    for b in Budget.objects.all(): arrange_periods(b)
    rows=[]
    for (item, _), plan in zip(items, plans):
        for d in range(700):
            for i in range(3):
                rows.append(TimeEntry(workspace=ws, project=item.project, issue=item, work_item="x", user=admin.user, date=date(2025,1,1)+timedelta(days=d), service_id=plan["lines"][i]["id"], minutes=60, billable_minutes=60))
    TimeEntry.objects.bulk_create(rows, batch_size=5000)
    with connection.cursor() as c: c.execute("ANALYZE")
    print("\nentries", len(rows))
    pid=plans[0]["id"]
    from plane.tests.factories import UserFactory
    from django.utils import timezone
    u=UserFactory(email="x@example.com")
    ClientContact.objects.create(company=items[0][1], email=u.email, user=u, invited_at=timezone.now())
    Budget.objects.filter(pk=pid).update(client_sees="hours")
    from rest_framework.test import APIClient
    portal=APIClient(); portal.force_authenticate(user=u)
    def m(name, f):
        f()
        with CaptureQueriesContext(connection) as q:
            t=time.perf_counter(); r=f(); t=time.perf_counter()-t
        slow=max(q.captured_queries, key=lambda x: float(x["time"]), default={"time":0,"sql":""})
        print(f"{name}: {len(q)} queries, {t*1000:.0f} ms, slowest {float(slow['time'])*1000:.0f} ms: {slow['sql'][:0]}", getattr(r,'status_code',''))
    m("list", lambda: admin.call("get","budgets/"))
    m("page", lambda: admin.call("get",f"budgets/{pid}/"))
    m("time", lambda: admin.call("get",f"budgets/{pid}/time/"))
    m("save on a stop line", lambda: admin.log(items[0][0], minutes=1, date="2026-12-05", service_id=plans[0]["lines"][0]["id"]))
    m("save on a tell line", lambda: admin.log(items[0][0], minutes=1, date="2026-12-05", service_id=plans[0]["lines"][1]["id"]))
    m("check", lambda: check_budget(pid))
    m("run", lambda: run_retainers())
    m("portal list", lambda: portal.get("/api/portal/northside/budgets/"))
    m("portal one", lambda: portal.get(f"/api/portal/northside/budgets/{pid}/"))
    m("portal time", lambda: portal.get(f"/api/portal/northside/budgets/{pid}/time/"))
    m("picker", lambda: admin.call("get", f"time/work-items/{items[0][0].id}/"))
