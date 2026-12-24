"""Scratch: how many queries each address takes with few and with many rows. Not committed."""
import pytest
from datetime import date
from decimal import Decimal
from django.db import connection
from django.test.utils import CaptureQueriesContext
from plane.db.models import Budget, InvoiceReminder
from plane.tests.contract.app.billing.test_retainer_invoices import Care
from plane.bgtasks.planned_invoices_task import make_planned_invoices
from plane.bgtasks.reminders_task import send_reminders
from plane.utils.payments import record_payment

OUT = "/tmp/claude-0/s/539268541680/scratchpad/swarm/work-billing-b/queries.txt"


def count(job):
    with CaptureQueriesContext(connection, ) as found:
        job()
    return len(found)


@pytest.mark.django_db
def test_counts(admin, item, clock, commit, ready, sent_invoice, bakery, web):
    lines = []
    clock("2026-06-01T10:00")
    care = Care(admin, item, clock, commit).start()
    care.bills(bills_at="end", bills_from="2026-06-01")
    care.work(45, "06-10")
    care.morning("2026-07-01")
    paths = ["invoices/", "invoices/?state=open", "invoices/totals/", "invoices/ready/", "reminders/waiting/", "reminder-plans/", care.path]
    def all_of(tag):
        for path in paths:
            admin.call("get", path)
            lines.append(f"{tag} {path} {count(lambda: admin.ok('get', path))}")
        lines.append(f"{tag} make_planned_invoices again {count(make_planned_invoices)}")
        lines.append(f"{tag} send_reminders {count(send_reminders)}")
    def add(n):
        for k in range(n):
            invoice = sent_invoice(total="100.00", due_date="2027-01-15")
            record_payment(invoice, kind="payment", amount=Decimal(10), date=date(2026, 7, 1), how="cash", by=admin.user)
        InvoiceReminder.objects.filter(days=1).update(state="waiting")
    add(2)
    all_of("few ")
    add(12)
    for month in ("08", "09", "10", "11", "12"):
        care.work(41, f"{int(month)-1:02}-10")
        care.morning(f"2026-{month}-01")
    all_of("many")
    row = InvoiceReminder.objects.filter(state="planned", days=7).values_list("invoice_id", flat=True)
    path = f"invoices/{row[0]}/reminders/"
    lines.append(f"one reminders page {count(lambda: admin.ok('get', path))}")
    clock("2027-01-22T10:00")
    lines.append(f"14 reminders in one email {count(send_reminders)}")
    open(OUT, "w").write("\n".join(lines))
