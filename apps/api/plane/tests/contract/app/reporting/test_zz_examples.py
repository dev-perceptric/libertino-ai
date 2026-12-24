import json
import os

import pytest

from plane.tests.contract.app.reporting.test_profit_columns import CLIENTS, post

pytestmark = [pytest.mark.contract, pytest.mark.django_db]


def test_examples(admin, agency_with_costs, person, log):
    out = {}
    d = "period=custom&start=2026-12-01&end=2026-12-31"
    for m, s in (("profit", "client"), ("cost", "project"), ("margin", "month"), ("earned_and_cost", "month")):
        out[f"chart {m}/{s}"] = admin.ok("get", f"dashboards/chart/?measure={m}&split={s}&{d}")
    for m in ("cost", "profit"):
        body = {"measure": m, "split": "client", "key": str(agency_with_costs.bakery.id), "period": "custom",
                "start": "2026-12-01", "end": "2026-12-31", "today": "2026-12-31"}
        out[f"records {m}"] = admin.ok("post", "dashboards/chart/records/", body)
    for k in ("profit", "client_profit"):
        out[f"question {k}"] = admin.ok("get", f"reports/questions/{k}/?{d}")
        out[f"question records {k}"] = admin.ok("get", f"reports/questions/{k}/records/?{d}&column=cost&currency=USD")
    out["sources"] = [c for one in admin.ok("get", "reports/sources/")["sources"] if one["key"] == "clients" for c in one["columns"]]
    out["run"] = post(admin, "run/", {**CLIENTS, "chart": {"kind": "bars", "column": "profit"}}).data
    out["records report"] = post(admin, "records/", CLIENTS, keys=[], column="profit").data
    with open(os.environ["ZZ_OUT"], "w") as file:
        json.dump(out, file, default=str, indent=1)
