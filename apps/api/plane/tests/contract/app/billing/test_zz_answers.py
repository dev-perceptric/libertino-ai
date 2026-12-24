"""Scratch: writes what each new address answers, for the report. Not committed."""
import json
from django.core.serializers.json import DjangoJSONEncoder
from django.db import transaction
import pytest
from plane.tests.contract.app.billing.test_billing_access import *  # noqa
from plane.tests.contract.app.billing.test_billing_access import calls, scene  # noqa
from plane.tests.contract.app.budget.test_portal_budget import Client
from plane.db.models import ClientCompany

OUT = "/tmp/claude-0/s/539268541680/scratchpad/swarm/work-billing-b/answers.txt"
for name in list(globals()):
    if name.startswith("test_"):
        del globals()[name]


@pytest.mark.django_db
def test_write(scene, admin, bakery, contact, live):
    found = []
    def keep(who, method, path, data=None):
        with transaction.atomic():
            a = who.call(method, path, data)
            body = getattr(a, "data", None)
            found.append(f"{method.upper()} {path}\n  body {json.dumps(data, cls=DjangoJSONEncoder)}\n  {a.status_code} {json.dumps(body, cls=DjangoJSONEncoder)}\n  {a.get('Location', '')}")
            transaction.set_rollback(True)
    words = ("payment", "credit", "totals", "export", "invoicing", "plan", "reminder", "ready", "choices")
    for method, path, data in calls(scene):
        if any(word in path for word in words):
            keep(admin, method, path, data)
    keep(admin, "get", "invoices/")
    cleo = contact(bakery, handles_invoices=True)
    out = scene["sent"]["id"]
    keep(cleo, "get", f"invoices/{out}/pay/")
    keep(cleo, "post", f"invoices/{out}/pay/", {})
    keep(cleo, "get", "payment-plans/")
    keep(cleo, "get", f"invoices/{out}/")
    plan = scene["plan"]
    keep(admin, "put", plan, {"parts": [{"text": "A", "share": "50"}], "is_check": True})
    keep(admin, "post", f"invoices/{out}/reminders/", {"action": "send_now", "subject": "Hi {number}", "text": "{left}"})
    open(OUT, "w").write("\n\n".join(found))
