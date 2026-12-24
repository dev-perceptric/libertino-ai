# Throwaway, for a review
from datetime import date
from decimal import Decimal as D

import pytest
from django.core import mail

from plane.db.models import ClientCompany, Invoice, Payment
from plane.tests.contract.app.billing.conftest import send_draft
from plane.tests.contract.app.billing.test_credit_notes import fix
from plane.tests.contract.app.billing.test_payments import at_once
from plane.tests.contract.app.billing.test_reminders import run  # noqa: F401
from plane.tests.contract.app.billing.test_stripe_messages import (  # noqa: F401
    REFUND, answer, cleo, credit, invoice, paid, tell, where,
)
from plane.utils.bank_lines import BankLine, fingerprint
from plane.utils.payments import record_payment

pytestmark = [pytest.mark.contract, pytest.mark.django_db]


def test_reminded_for_money_they_do_not_owe(admin, invoice, stripe, tell, paid, run):  # noqa: F811
    """Paid $1,000, credited $200, and the refund made as two of $100."""
    credit(admin, invoice, 200, "refund")
    for _ in range(2):
        tell(REFUND, stripe.give_back(paid, D(100)))
        if admin.ok("get", f"invoices/{invoice.id}/payments/")["question"]:
            answer(admin, invoice, "credit")
    print("LEFT", where(invoice))
    mails = []
    for day in range(18, 31):
        mails += [(day, m.subject, m.body[:260]) for m in run(f"2027-01-{day}T09:00")]
    print("MAILS", mails)
    assert not mails


def test_fix_a_paid_invoice(admin, sent_invoice, commit):
    first = sent_invoice()
    record_payment(first, kind="payment", amount=D(1000), date=date(2026, 12, 22), how="transfer", by=admin.user)
    draft = fix(admin, {"id": str(first.id)})
    mail.outbox[:] = []
    new = commit(lambda: send_draft(Invoice.objects.get(pk=draft["id"]), by=admin.user))
    new = Invoice.objects.get(pk=draft["id"])
    print("FIXED", where(new), new.content.get("to_pay"), [(m.subject, m.body[:300]) for m in mail.outbox])


@pytest.mark.django_db(transaction=True)
def test_one_bank_line_for_two_clients_at_once(admin, sent_invoice, make_client, ready):
    from plane.tests.contract.app.billing.conftest import with_details
    other = make_client(name="Florist")
    try:
        with_details(other)
    except Exception as e:
        print("details", e)
    a, b = sent_invoice(total="500"), sent_invoice(client=other, total="500")
    print_ = fingerprint(BankLine(day=date(2026, 12, 21), amount=D(500), text="Deposit"))
    jobs = [
        lambda i=i: record_payment(i, kind="payment", amount=D(500), date=date(2026, 12, 21), how="transfer",
                                   by=admin.user, bank_line=print_, bank_amount=D(500))
        for i in (a, b)
    ]
    print("ANSWERS", at_once(*jobs))
    print("RECORDED", Payment.objects.filter(bank_line=print_).count())
