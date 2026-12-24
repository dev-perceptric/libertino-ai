import cProfile, pstats, random, time
from datetime import date, timedelta
from decimal import Decimal as D
import pytest
from django.db import connection, reset_queries
from plane.db.models import Budget, Service, TimeEntry
from plane.bgtasks.budget_task import run_retainers
from plane.utils.reporting.money_rows import earned_rows, months
pytestmark = [pytest.mark.contract, pytest.mark.django_db]

@pytest.fixture
def big(admin, ws, make_project, make_client, clock):
    clock("2026-01-02T12:00")
    lines = []
    for n in range(100):
        p = make_project(f"P{n}"); c = make_client(f"C{n}", p)
        rows = [{"name": f"L{i}", "quantity": "400", "price": "93.37", **({"extra": "billed"} if n % 5 == 0 else {})} for i in range(3)]
        kw = dict(project_id=str(p.id), client_id=str(c.id), starts_on="2026-01-01")
        b = admin.make_retainer(rows, **kw) if n % 5 == 0 else admin.make_budget(rows, **kw)
        lines += list(Service.objects.filter(budget=b["id"]).select_related("budget__project"))
    clock("2026-12-31T12:00")
    run_retainers()
    rnd = random.Random(1)
    TimeEntry.objects.bulk_create([TimeEntry(workspace=ws, user=admin.user, project=l.budget.project, service=l, date=date(2026,1,1)+timedelta(days=rnd.randrange(365)), minutes=m, billable_minutes=m) for i in range(100_000) for l in [lines[i % 300]] for m in [rnd.randrange(5, 200)]], batch_size=5000)
    with connection.cursor() as c: c.execute("analyze time_entries")
    return lines

def test_perf(big):
    budgets = list(Budget.objects.select_related("client__workspace"))
    for spans in ([(date(2026,12,1), date(2026,12,31))], months(date(2026,12,31))):
        best = []
        for _ in range(3):
            t = time.perf_counter(); rows = earned_rows(budgets, spans, date(2026,12,31)); best.append(round(time.perf_counter()-t, 2))
        print("SECONDS", len(spans), "spans", best, len(rows), "rows")
    pr = cProfile.Profile(); pr.enable(); earned_rows(budgets, [(date(2026,12,1), date(2026,12,31))], date(2026,12,31)); pr.disable()
    pstats.Stats(pr).sort_stats("cumtime").print_stats(18)
