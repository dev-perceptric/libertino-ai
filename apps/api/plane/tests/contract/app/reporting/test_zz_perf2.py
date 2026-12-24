import cProfile, pstats, time
from datetime import date
import pytest
from django.db import connection
from django.test.utils import CaptureQueriesContext
from plane.tests.contract.app.reporting.test_zz_perf import big  # noqa
from plane.utils.reporting.definition import clean_definition
from plane.utils.reporting.query import Reader, run_report
from plane.utils.reporting.limits import limited_time
pytestmark = [pytest.mark.contract, pytest.mark.django_db]

def test_perf(big, ws, admin, clock):
    def once(period, groups, columns, sort=None, source="hours"):
        reader = Reader(admin.user, ws, date(2026, 12, 31), 1)
        d = clean_definition({"source": source, "period": {"key": period}, "groups": groups, "columns": columns, "sort": sort or {}}, reader)
        with limited_time(60):
            return run_report(d, reader)
    for args in (("this_year", ["client", "month"], ["minutes"]), ("this_year", ["client", "month"], ["minutes", "worth"]),                  ("this_year", [], ["client", "earned", "invoiced", "to_invoice", "unpaid"], None, "clients"), ("this_month", [], ["client", "earned", "to_invoice"], None, "clients")):
        best = []; cpu = time.process_time()
        for _ in range(3):
            t = time.perf_counter(); once(*args); best.append(round(time.perf_counter() - t, 2))
        print("CPU", round((time.process_time() - cpu) / 3, 2))
        with CaptureQueriesContext(connection, ) as q: once(*args)
        print("SECONDS", args, best, len(q), "queries")
    from plane.utils.reporting.money_now import ready_now
    from plane.utils.budget import entry_worths
    from plane.utils.time_tracking import entries_with_client
    for name, call in (("ready_now", lambda r: ready_now(r)), ("dashboard entry_worths", lambda r: entry_worths(entries_with_client(ws.slug), r.clients, r.today))):
        t = time.perf_counter(); call(Reader(admin.user, ws, date(2026, 12, 31), 1)); print("SECONDS", name, round(time.perf_counter() - t, 2))
    pr = cProfile.Profile(); pr.enable(); once("this_year", ["client", "month"], ["minutes", "worth"]); pr.disable()
    pstats.Stats(pr).sort_stats("cumtime").print_stats(30)
