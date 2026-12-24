import time
from datetime import date, timedelta

import pytest
from django.db import connection
from django.test.utils import CaptureQueriesContext

from plane.db.models import Budget, Service, TimeEntry
from plane.tests.contract.app.reporting.test_money_rows import budgets
from plane.utils.reporting.money_rows import earned_rows, spent_rows

pytestmark = [pytest.mark.contract, pytest.mark.django_db]


@pytest.mark.parametrize("days, name", [(31, "one month")])
def test_speed(ws, admin, web, bakery, item, costs, person, days, name):
    people = [person(name=f"P{n}") for n in range(20)]
    for n, one in enumerate(people):
        costs(one, 40 + n)
    lines = []
    for n in range(100):
        made = admin.make_budget(
            [{"name": f"L{m}", "quantity": "400", "price": "33.33"} for m in range(3)], project_id=str(web.id), name=f"B{n}"
        )
        lines += [row["id"] for row in made["lines"]]
    TimeEntry.objects.bulk_create(
        [
            TimeEntry(
                workspace=ws, project=web, issue=item, user=people[n % 20].user, service_id=lines[n % 300],
                date=date(2026, 12, 31) - timedelta(days=(n // 300) % 182), minutes=20, billable_minutes=20,
            )
            for n in range(100_000)
        ],
        batch_size=5000,
    )
    with connection.cursor() as cursor:
        cursor.execute("ANALYZE")
    spans = [(date(2026, 12, 31) - timedelta(days=days - 1), date(2026, 12, 31))]
    for turn in range(2):
        with CaptureQueriesContext(connection) as queries:
            start = time.perf_counter()
            earned = earned_rows(budgets(), spans, date(2026, 12, 31))
            middle = time.perf_counter()
            spent = spent_rows("northside", spans, date(2026, 12, 31))
            end = time.perf_counter()
        print(f"SPEED {name}: earned {middle - start:.2f}s spent {end - middle:.2f}s rows {len(earned)} {len(spent.rows)} queries {len(queries)}")
        for q in sorted(queries, key=lambda q: -float(q["time"]))[:4]:
            print("   ", q["time"], q["sql"][:160].replace("\n", " "))
    import cProfile
    import pstats

    profile = cProfile.Profile()
    profile.enable()
    earned_rows(budgets(), spans, date(2026, 12, 31))
    spent_rows("northside", spans, date(2026, 12, 31))
    profile.disable()
    pstats.Stats(profile).sort_stats("tottime").print_stats(18)
