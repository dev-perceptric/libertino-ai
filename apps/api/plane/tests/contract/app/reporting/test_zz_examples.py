import json
from datetime import date
import pytest
from plane.db.models import ReviewRound
from plane.tests.contract.app.reporting.conftest import DAYS, publish
from plane.tests.contract.app.reporting.test_money_charts import DECEMBER
from urllib.parse import urlencode
pytestmark = [pytest.mark.contract, pytest.mark.django_db]
OUT = "/tmp/claude-0/s/539268541680/scratchpad/swarm/work-reports-money/out/examples_"

def short(value, depth=0):
    """Lists keep their first two."""
    if isinstance(value, dict): return {k: short(v) for k, v in value.items()}
    if isinstance(value, (list, tuple)): return [short(v) for v in value[:2]] + (["... %d more" % (len(value) - 2)] if len(value) > 2 else [])
    return value

def dump(name, calls):
    with open(OUT + name, "w") as f:
        for who, method, path, body in calls:
            a = who.call(method, path, body) if body is not None else who.call(method, path)
            f.write(f"### {method.upper()} {path} {json.dumps(body, default=str) if body is not None else ''}\n{a.status_code} ")
            try: f.write(json.dumps(short(json.loads(a.content)), ensure_ascii=False) + "\n\n")
            except Exception: f.write(f"{a['Content-Type']}\n\n")

def test_agency(admin, agency, make_invoice, live, person):
    make_invoice(agency.bakery, "INV-2026-0042", "2026-12-05", total="4840.00", subtotal="4000.00", due_date=date(2026, 12, 19))
    dec = urlencode(DECEMBER); day = {"today": "2026-12-31"}; web, care = agency.web, agency.care
    g = lambda p: (admin, "get", p, None)
    calls = [g("reports/questions/")]
    for key in ("budgets", "ready", "owes"): calls.append(g(f"reports/questions/{key}/"))
    for key in ("busy", "billed", "free", "missing", "late", "waiting", "longer"): calls.append(g(f"reports/questions/{key}/?{dec}"))
    calls += [g("reports/questions/owes/records/?column=amount&currency=USD"), g("reports/questions/owes/records/?column=total&currency=USD"), g("reports/questions/ready/records/?column=amount&currency=USD"), (admin, "post", "reports/questions/ready/csv/", {**day, "labels": {}})]
    calls += [g("left-to-plan/"), g(f"left-to-plan/projects/?ids={web.id}"), g(f"left-to-plan/lines/?project={web.id}&user={admin.user.id}&minutes=480")]
    calls += [g("dashboards/")]
    for m in ("earned", "invoiced", "to_invoice", "unpaid", "overdue", "hours_left", "attention", "busy"): calls.append(g(f"dashboards/chart/?measure={m}&split=client&{dec}"))
    calls += [(admin, "post", "dashboards/chart/records/", {**day, "measure": "earned", "split": "client", **DECEMBER, "key": str(agency.lumen.id)}), (admin, "post", "dashboards/chart/records/", {**day, "measure": "unpaid", "split": "client"})]
    d = {"source": "hours", "period": {"key": "this_month"}, "groups": ["client"], "columns": ["minutes", "worth"], "chart": {"kind": "bars", "column": "worth"}}
    c = {"source": "clients", "period": {"key": "this_month"}, "columns": ["client", "earned", "invoiced", "to_invoice", "unpaid"]}
    calls += [(admin, "post", "reports/run/", {**day, "definition": d}), (admin, "post", "reports/run/", {**day, "definition": c}),
              (admin, "post", "reports/records/", {**day, "definition": d, "keys": [str(agency.lumen.id)], "column": "worth"}),
              (admin, "post", "reports/records/", {**day, "definition": c, "keys": [str(agency.bakery.id)], "column": "earned"}), g("reports/sources/")]
    dump("agency", calls)

def test_client(admin, december, make_report, on_its_way, bakery, live):
    g = lambda p: (admin, "get", p, None)
    dump("new", [(admin, "post", "client-reports/", {"client_id": str(bakery.id), **DAYS}), (admin, "post", "client-reports/", {"client_id": str(bakery.id), **DAYS})])
    from plane.db.models import ClientReport
    r = ClientReport.objects.first(); i = r.id
    dump("client", [g("client-reports/"), g(f"client-reports/{i}/"), (admin, "patch", f"client-reports/{i}/", {"edit": 99, "text": "x"}), (admin, "patch", f"client-reports/{i}/", {"edit": 1, "text": "Hi"}), g(f"clients/{bakery.id}/report-settings/"), g(f"client-reports/{i}/pdf/")])
    print(publish(admin, admin.ok("get", f"client-reports/{i}/")).data)
    dump("published", [g(f"client-reports/{i}/"), g(f"activity/client_report/{i}/"), (admin, "post", f"client-reports/{i}/correct/", {}), g(f"client-reports/{i}/")])
    c = december.cleo
    dump("portal", [(c, "get", "reports/", None), (c, "get", f"reports/{i}/", None), (c, "get", f"reports/{i}/pdf/", None)])
