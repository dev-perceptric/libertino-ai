import json
import pytest
from plane.db.models import ClientReport, Service
from plane.tests.contract.app.reporting.conftest import publish
pytestmark = [pytest.mark.contract, pytest.mark.django_db]

def test_dump(admin, december, make_report, on_its_way, web, bakery, make_invoice):
    make_invoice(bakery, "CN-0001", "2026-12-23", total="-121.00", kind="credit_note", credits=december.invoice)
    line = {"name": "Design", "quantity": "2", "price": "100", "extra": "billed"}
    report = make_report()
    report = admin.ok("patch", f"client-reports/{report['id']}/", {"edit": 1, "text": "The new homepage is live.\nNext up is the shop."})
    assert publish(admin, report).status_code == 200
    row = ClientReport.objects.get()
    json.dump([row.content, {**row.plain_content, "is_draft": True}], open("/tmp/claude-0/s/539268541680/scratchpad/swarm/work-reports-money/content.json", "w"))
