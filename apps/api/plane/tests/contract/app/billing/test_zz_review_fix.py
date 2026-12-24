# Throwaway, for a review
from datetime import date
from decimal import Decimal as D

import pytest
from django.core import mail

from plane.bgtasks.invoice_task import _mail
from plane.db.models import Invoice, InvoiceEmail
from plane.tests.contract.app.billing.conftest import send_draft
from plane.tests.contract.app.billing.test_credit_notes import fix
from plane.utils.payments import record_payment

pytestmark = [pytest.mark.contract, pytest.mark.django_db]


def test_fix_a_paid_invoice(admin, sent_invoice):
    first = sent_invoice()
    record_payment(first, kind="payment", amount=D(1000), date=date(2026, 12, 22), how="transfer", by=admin.user)
    draft = fix(admin, {"id": str(first.id)})
    send_draft(Invoice.objects.get(pk=draft["id"]), by=admin.user)
    new = Invoice.objects.get(pk=draft["id"])
    _mail(new, InvoiceEmail(email="a@b.test", message=""), [])
    print("FIXED", new.state, " ".join(mail.outbox[-1].body.split()))
