import json
from decimal import Decimal
import pytest
from plane.db.models import TaxRate
from plane.tests.deals import AS_THEY_COME, FIXED, HOURS, offer
from plane.utils.proposal_page import standard_parts

OUT = "/tmp/claude-0/s/539268541680/scratchpad/swarm/scratch/sales-b/contents/"


@pytest.mark.django_db
def test_dump(mia, riverside, cleo, sent, ws):
    rate = TaxRate.objects.create(workspace=ws, name="VAT", percent="21")
    lines = [
        {**HOURS, "section": "Website"}, {**FIXED, "section": "Website"}, {**AS_THEY_COME, "section": "Extra"},
        {"name": "Build", "quantity": "10", "price": "99.99", "has_ceiling": True, "discount": "12.5"},
        {"name": "Pages", "billing": "fixed", "unit": "piece", "quantity": "3", "price": "2000"},
        {"name": "Fonts", "billing": "cost", "price": "250", "unit": "piece", "quantity": "1"},
        {"name": "Meetings", "billing": "not_billed", "quantity": "4"},
        {"name": "Days", "unit": "day", "quantity": "5", "price": "800"},
    ]
    care = [{"name": "Care", "quantity": "12.5", "price": "98.76", "extra": "billed"}]
    parts = [{**part, "html": f"<h2>{part['id']}</h2><p>Hi <a href='https://a.test'>x</a></p><ul><li><p>a</p></li></ul><table><tbody><tr><td><p>c</p></td></tr></tbody></table>"} for part in standard_parts()]
    number = 0
    for taxed in (True, False):
        type(riverside).objects.filter(pk=riverside.pk).update(tax_rate=rate if taxed else None)
        riverside.refresh_from_db()
        for deal_fields in ({"lines": lines}, {"lines": care, "kind": "retainer", "months": 12}, {"lines": [AS_THEY_COME]}):
            for shows in ("lines", "sections", "total"):
                for on in (True, False):
                    fields = dict(deal_fields)
                    deal = offer(*fields.pop("lines"), client=riverside, owner=mia.user, **fields)
                    extra = {"parts": parts, "starts_on": "2027-02-01"} if on else {}
                    from datetime import date
                    if on:
                        extra["starts_on"] = date(2027, 2, 1)
                    proposal = sent(deal, [cleo], price_shows=shows, shows_hours=on, shows_not_billed=on, **extra)
                    number += 1
                    with open(f"{OUT}{number}.json", "w") as file:
                        json.dump(proposal.content, file)
    assert number == 36
