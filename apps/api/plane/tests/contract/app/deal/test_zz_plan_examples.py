"""Prints real answers for the report. Not committed."""
import json
import pytest
from plane.db.models import RecordActivity
from plane.tests.contract.app.deal.test_proposal_plans import *  # noqa

def show(name, data):
    print(f"\n### {name}\n" + json.dumps(data, default=str, indent=1))

def test_zz(mia, shop, cleo, sent, link, signed_in, design):
    plan(mia, shop, when="milestone", milestone_id=str(design.id))
    p = sent(shop, [cleo])
    show("price", price_of(mia.ok("get", url(p))))
    reprice("9000")
    page = mia.ok("get", url(p)); show("has_changed", {k: page[k] for k in ("has_changed", "total", "deal_total")})
    draft = mia.ok("post", of_deal(shop)); show("missing", draft["missing"])
    show("send", mia.call("post", url(draft, "send"), {"revision": 1, "contact_ids": [str(cleo.id)], "message": "", "valid_until": str(p.valid_until)}).data)
    print(signed_in(p).data["state"])
    show("answer", mia.ok("get", url(p))["answer"])
    row = RecordActivity.objects.filter(field="line_payment_plan").latest("created_at")
    show("history", {"field": row.field, "old": row.old_value, "new": row.new_value})
