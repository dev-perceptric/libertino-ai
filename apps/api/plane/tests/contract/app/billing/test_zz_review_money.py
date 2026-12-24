# Throwaway, for a review
from datetime import date
from decimal import Decimal as D

import pytest

from plane.db.models import Payment, PaymentAccount
from plane.tests.contract.app.billing.test_stripe_messages import (  # noqa: F401
    DONE, REFUND, cleo, credit, invoice, paid, rows, tell, where, answer, southside,
)
from plane.tests.contract.app.billing.test_pay_online import look, opened, press
from plane.utils.payments import open_question, record_payment
from plane.utils.reminders import why_not

pytestmark = [pytest.mark.contract, pytest.mark.django_db]


def show(label, invoice):
    print(label, where(invoice), rows(invoice), "question:", bool(open_question(invoice)), "why_not:", repr(why_not(invoice)))


def test_two_card_payments_one_credit_note(admin, cleo, invoice, stripe, tell, account):
    PaymentAccount.objects.filter(pk=account.pk).update(allows_part=True)
    ids = []
    for _ in range(2):
        page = press(cleo, invoice, amount="500.00")
        page = page.data["url"].rsplit("/", 1)[1]
        ids.append(stripe.pay(page))
        tell(DONE, page)
    show("paid", invoice)
    credit(admin, invoice, 700, "refund")
    show("credited", invoice)
    tell(REFUND, stripe.give_back(ids[0], D(500)))
    show("refund 500", invoice)
    tell(REFUND, stripe.give_back(ids[1], D(200)))
    show("refund 200", invoice)
    data = admin.ok("get", f"invoices/{invoice.id}/payments/")
    print(data["question"], [(p["kind"], p["amount"], p["can_change"], p["is_promised"]) for p in data["payments"]])
    for _ in range(2):
        if admin.ok("get", f"invoices/{invoice.id}/payments/")["question"]:
            answer(admin, invoice, "credit")
    show("answered credit", invoice)
    print(look(cleo, invoice))
    assert where(invoice)[0] == "0.00"


def test_transfer_and_card(admin, cleo, invoice, stripe, tell, account):
    record_payment(invoice, kind="payment", amount=D(500), date=date(2026, 12, 22), how="transfer", by=admin.user)
    page = opened(cleo, invoice)
    payment = stripe.pay(page)
    tell(DONE, page)
    credit(admin, invoice, 700, "refund")
    tell(REFUND, stripe.give_back(payment, D(500)))
    show("card back", invoice)
    r = admin.call("post", f"invoices/{invoice.id}/payments/", {"kind": "refund", "amount": "200", "date": "2026-12-22", "how": "transfer"})
    print(r.status_code, getattr(r, "data", None) if r.status_code != 201 else "")
    show("rest by transfer", invoice)
    assert where(invoice)[0] == "0.00"


def test_refund_waits_then_credit_note(admin, invoice, stripe, tell, paid):
    refund = stripe.give_back(paid, D(200), state="waiting")
    tell(REFUND, refund)
    credit(admin, invoice, 200, "refund")
    show("credit note", invoice)
    stripe.give_back(paid, D(200), refund=refund)
    tell("refund.updated", refund)
    show("refund done", invoice)
    assert where(invoice)[0] == "0.00"


def test_two_equal_bank_lines(admin, sent_invoice):
    a, b = sent_invoice(total="500"), sent_invoice(total="500")
    line = {"date": "2026-12-21", "amount": "500.00", "text": "Bakery BV"}
    print(admin.ok("post", "payments/match/", {"currency": "USD", "lines": [line, line]}))
    r = admin.ok("post", "payments/bulk/", {"payments": [
        {"invoice_id": str(i.id), "amount": "500.00", "date": "2026-12-21", "note": "", "line": line} for i in (a, b)]})
    print(r)
    assert r["recorded"] == 2
