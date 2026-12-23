import json
import pytest
from django.db import connection
from django.test.utils import CaptureQueriesContext
from plane.tests.team import BASE, client_for
from plane.tests.time_off import URL, january
from plane.db.models import Approval

pytestmark = [pytest.mark.django_db]


def test_measure(ws, admin, off, person, holiday, time_off, kind):
    out = []

    def run(label, client, method, address, data=None):
        with CaptureQueriesContext(connection) as found:
            response = getattr(client, method)(address, data, format="json") if method != "get" else client.get(address, data)
        seen = {}
        for q in found.captured_queries:
            key = q["sql"][:60]
            seen[key] = seen.get(key, 0) + 1
        out.append(f"{label}: {len(found)} queries, {response.status_code}, repeated {[v for v in seen.items() if v[1] > 2]}")
        return response

    holiday()
    lena = person("Lena Berg")
    marco = person("Marco Ruiz", manager=lena)
    for _ in range(20):
        time_off(person(), january(4), january(8), state="waiting")
    m, l = client_for(marco), client_for(lena)
    data = {"kind_id": str(kind("holiday").id), "first_day": "2027-01-04", "last_day": "2027-01-08"}
    m.get(f"{URL}allowances/")
    run("sums", m, "get", f"{URL}allowances/")
    run("kinds", m, "get", f"{URL}kinds/")
    run("preview", m, "get", f"{URL}requests/preview/", data)
    row = run("send", m, "post", f"{URL}requests/", data).data
    out.append(json.dumps(row, default=str))
    one = f"{URL}requests/{row['id']}/"
    out.append(json.dumps(run("detail", l, "get", one).data, default=str))
    run("change", m, "patch", one, {"last_day": "2027-01-07"})
    run("list", admin, "get", f"{URL}requests/?scope=team")
    run("inbox", l, "get", f"{BASE}/approvals/")
    ids = [str(Approval.objects.get(record_id=row["id"], state="waiting").id)]
    run("yes", l, "post", f"{BASE}/approvals/decide/", {"ids": ids, "state": "approved"})
    run("cancel", m, "post", one + "cancel/")
    out.append(json.dumps(run("away", m, "get", f"{URL}away/?first=2027-01-01&last=2027-01-31").data, default=str)[:600])
    run("sick", m, "post", f"{URL}sick/")
    run("sick get", m, "get", f"{URL}sick/")
    run("sick end", m, "patch", f"{URL}sick/", {"last_day": "2026-12-24"})
    print("\n".join(out))
