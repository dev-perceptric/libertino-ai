# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""What Stripe tells us afterwards: late payments, refunds, disputes, and an account that stops. Stripe is in memory."""

import hashlib
import hmac
import json
import time
from itertools import count, permutations

import pytest
from django.core import mail
from rest_framework.test import APIClient

from plane.bgtasks import stripe_task
from plane.db.models import (
    Invoice,
    Notification,
    Payment,
    PaymentAccount,
    PaymentPage,
    RecordActivity,
    StripeMessage,
)
from plane.tests.contract.app.billing.conftest import Person, send_draft
from plane.tests.contract.app.billing.test_pay_online import look, opened, press
from plane.tests.contract.app.billing.test_payment_account import southside  # noqa: F401
from plane.tests.contract.app.billing.test_payments import at_once, typed
from plane.utils.invoice_credits import CreditPick, make_credit
from plane.utils.modules import turn_off
from plane.utils.payments import credit_of, left_to_pay, open_question
from plane.utils.stripe_gate import StripeGate

pytestmark = [pytest.mark.contract, pytest.mark.django_db]

MESSAGES = "/api/stripe/messages/"
DONE, SLOW_DONE = "checkout.session.completed", "checkout.session.async_payment_succeeded"
REFUND, DISPUTE = "refund.created", "charge.dispute.created"
EVENTS = count(1)


def post(body, signature="fine"):
    return APIClient().generic("POST", MESSAGES, body, "application/json", HTTP_STRIPE_SIGNATURE=signature)


@pytest.fixture
def tell(account, work, commit):
    """Stripe tells us something about our account, and a worker looks at it."""

    def say(kind, about, account=account.stripe_account, event=None):
        answer = commit(post, f"{event or f'evt_{next(EVENTS)}'}|{kind}|{account}|{about}")
        assert (answer.status_code, answer.data) == (200, {})
        work()

    return say


@pytest.fixture
def invoice(sent_invoice):
    return sent_invoice()


@pytest.fixture
def cleo(contact, bakery):
    return contact(bakery, handles_invoices=True)


@pytest.fixture
def paid(cleo, invoice, stripe, tell):
    """The invoice is paid by card. Answers Stripe's id of the payment."""
    page = opened(cleo, invoice)
    payment = stripe.pay(page)
    tell(DONE, page)
    assert where(invoice) == ("0.00", "paid", "0.00")
    mail.outbox.clear()
    return payment


def where(invoice):
    """What's left, its state, and what credit the client has."""
    invoice.refresh_from_db()
    return tuple(
        str(value) if value else "0.00"
        for value in (left_to_pay(invoice), invoice.state, credit_of(invoice.client_id, invoice.currency))
    )


def rows(invoice):
    found = Payment.objects.filter(invoice=invoice).order_by("created_at")
    return [(kind, str(amount), state) for kind, amount, state in found.values_list("kind", "amount", "state")]


def verbs(invoice):
    found = RecordActivity.objects.filter(record_id=invoice.id).order_by("created_at")
    return [verb for verb in found.values_list("verb", flat=True) if verb not in ("created", "sent")]


def answer(admin, invoice, what):
    question = admin.ok("get", f"invoices/{invoice.id}/payments/")["question"]
    return admin.ok("post", f"invoices/{invoice.id}/payments/{question['payment_id']}/answer/", {"answer": what})


def credit(admin, invoice, amount, money_over):
    note = make_credit(invoice.id, [CreditPick(invoice.lines.get().id, amount)], by=admin.user)
    return send_draft(note, by=admin.user, total=f"-{amount}", money_over=money_over)


class TestMessages:
    def test_five_times_the_same_message(self, cleo, invoice, stripe, tell):
        page = opened(cleo, invoice)
        stripe.pay(page)
        for _ in range(5):
            tell(DONE, page, event="evt_same")
        tell(SLOW_DONE, page)
        assert rows(invoice) == [("payment", "1000.00", "done")]
        assert StripeMessage.objects.count() == 2
        assert [message.subject for message in mail.outbox] == ["We received $1,000.00 for INV-0001"] * 2
        assert {message.to[0] for message in mail.outbox} == {"books@bakery.test", cleo.user.email}

    @pytest.mark.django_db(transaction=True)
    def test_five_messages_at_once(self, cleo, invoice, stripe, account, later):
        page = opened(cleo, invoice)
        stripe.pay(page)
        answers = at_once(*[lambda: post(f"evt_same|{DONE}|{account.stripe_account}|{page}")] * 5)
        assert [answer.status_code for answer in answers] == [200] * 5, answers
        # Only one was stored. And if a worker got five all the same:
        [(_, message)] = [job for job in later if job[0] == "handle_message"]
        at_once(*[lambda: stripe_task.handle_message(message)] * 5)
        assert rows(invoice) == [("payment", "1000.00", "done")]
        assert [name for name, _ in later].count("send_receipt") == 1

    @pytest.mark.parametrize("order", permutations([DONE, SLOW_DONE, REFUND]))
    def test_any_order(self, cleo, invoice, stripe, tell, order):
        page = opened(cleo, invoice)
        refund = stripe.give_back(stripe.pay(page), 200)
        for kind in order:
            tell(kind, refund if kind == REFUND else page)
        assert rows(invoice) == [("payment", "1000.00", "done"), ("refund", "200.00", "done")]
        assert where(invoice) == ("200.00", "partly_paid", "0.00")

    def test_a_wrong_signature_and_an_old_one(self, monkeypatch, later):
        monkeypatch.setattr("plane.utils.stripe_gate.gate", lambda: StripeGate("connect", "made-up-key", "whsec_test"))
        event = {
            **{"id": "evt_1", "object": "event", "type": DONE, "account": "acct_1", "livemode": False},
            "data": {"object": {"id": "cs_1", "object": "checkout.session", "customer_details": {"email": "a@b.test"}}},
        }
        body = json.dumps(event)

        def signed(secret="whsec_test", age=0):
            moment = int(time.time()) - age
            found = hmac.new(secret.encode(), f"{moment}.{body}".encode(), hashlib.sha256).hexdigest()
            return f"t={moment},v1={found}"

        refused = [
            *(post(body, signature) for signature in ("", "nonsense", signed("whsec_test2"), signed(age=360))),
            # Someone changed it on the way
            post(body.replace("cs_1", "cs_2"), signed()),
        ]
        assert [answer.status_code for answer in refused] == [400] * 5
        assert not StripeMessage.objects.exists()
        assert post(body, signed()).status_code == 200
        message = StripeMessage.objects.get()
        assert (message.kind, message.account, message.object_id) == (DONE, "acct_1", "cs_1")
        # What's in it isn't kept, since it says who paid
        assert "a@b.test" not in str(vars(message))

    def test_no_key_on_this_server(self, monkeypatch, db):
        monkeypatch.setattr("plane.utils.stripe_gate.gate", lambda: None)
        assert post("evt_1|x|y|z").status_code == 400

    def test_test_messages_on_a_live_server(self, stripe, db, monkeypatch):
        real = stripe.read_message
        monkeypatch.setattr(
            stripe, "read_message", lambda *args: real(*args).__class__("evt_1", DONE, "acct_1", "cs_1", True)
        )
        assert post("evt_1|x|y|z").status_code == 200
        assert not StripeMessage.objects.exists()

    def test_other_things_they_sell(self, invoice, stripe, tell, account):
        """The same Stripe account can take money for a webshop. That's nothing of ours."""
        stripe.payments["pi_shop"] = None
        refund, dispute = stripe.give_back("pi_shop", 50), stripe.contest("pi_shop", 50)
        for kind, about in ((DONE, "cs_shop"), (REFUND, refund), (DISPUTE, dispute), ("invoice.paid", "in_1")):
            tell(kind, about)
        assert not Payment.objects.exists()
        assert set(StripeMessage.objects.values_list("error", flat=True)) == {""}
        assert not StripeMessage.objects.filter(handled_at=None).exists()

    def test_a_message_for_another_agencys_page(self, cleo, invoice, stripe, tell, southside):  # noqa: F811
        page = opened(cleo, invoice)
        payment = stripe.pay(page)
        southside.ok("post", "payment-account/")
        [other] = PaymentAccount.objects.filter(workspace__slug="southside").values_list("stripe_account", flat=True)
        tell(DONE, page, account=other)
        tell(REFUND, stripe.give_back(payment, 200), account=other)
        tell(DISPUTE, stripe.contest(payment, 200), account=other)
        tell("account.application.deauthorized", "", account=other)
        assert rows(invoice) == []
        assert PaymentAccount.objects.get(workspace__slug="northside").state == "ready"

    def test_works_with_billing_off(self, ws, cleo, invoice, stripe, tell):
        turn_off(ws, "billing")
        page = opened(cleo, invoice)
        payment = stripe.pay(page)
        tell(DONE, page)
        tell(REFUND, stripe.give_back(payment, 200))
        assert where(invoice) == ("200.00", "partly_paid", "0.00")
        assert not Notification.objects.exists()
        # The client paid, so they do hear that it arrived
        assert mail.outbox


class TestPaid:
    def test_who_hears_about_it(self, admin, person, cleo, invoice, stripe, tell, messages):
        poor, rich = person(money="none"), person(money="all")
        Invoice.objects.filter(pk=invoice.pk).update(owner=poor.user)
        page = opened(cleo, invoice)
        stripe.pay(page)
        tell(DONE, page)
        [message] = messages
        assert message["to"] == sorted(str(someone.user.id) for someone in (admin, rich))
        assert message["subject"] == "Bakery paid $1,000.00 for INV-0001"
        assert verbs(invoice) == ["payment_recorded", "paid"]
        change = RecordActivity.objects.get(record_id=invoice.id, verb="payment_recorded")
        assert (change.new_value, change.is_money, change.actor) == ("1000.00", True, None)

    def test_the_receipt_of_a_part(self, admin, cleo, invoice, stripe, tell):
        admin.ok("patch", "payment-account/", {"allows_part": True})
        page = opened(cleo, invoice, "400")
        stripe.pay(page)
        tell(DONE, page)
        body = mail.outbox[0].body
        assert "Thank you. $600.00 is still open." in body
        assert f"/portal/northside/invoice/{invoice.link_token}" in body
        assert "stripe.com" not in body

    def test_paid_by_hand_while_the_page_was_open(self, admin, cleo, invoice, stripe, tell, messages, commit):
        page = opened(cleo, invoice)
        stripe.pay(page)
        admin.ok("post", f"invoices/{invoice.id}/payments/", typed("1000"))
        tell(DONE, page)
        assert where(invoice) == ("0.00", "paid", "1000.00")
        [message] = messages
        assert message["subject"] == "Bakery paid INV-0001 twice"
        assert message["body"] == "$1,000.00 is now their credit."

    def test_a_slow_one_that_fails(self, cleo, invoice, stripe, tell, messages):
        """Table A, row 13."""
        page = opened(cleo, invoice)
        stripe.pay(page, slow=True)
        tell(DONE, page)
        assert (where(invoice), rows(invoice)) == (
            ("1000.00", "sent", "0.00"),
            [("payment", "1000.00", "waiting")],
        )
        assert (messages, mail.outbox) == ([], [])
        stripe.bank_says(page, is_fine=False)
        tell("checkout.session.async_payment_failed", page)
        assert (where(invoice), rows(invoice)) == (("1000.00", "sent", "0.00"), [("payment", "1000.00", "failed")])
        assert messages[0]["subject"] == "The bank payment for INV-0001 didn't go through"
        assert "Your bank didn't complete the payment of $1,000.00." in mail.outbox[0].body
        assert verbs(invoice) == ["failed"]
        assert look(cleo, invoice)["can_pay"] is True


class TestRefunds:
    def test_pay_refund_pay_again(self, admin, cleo, invoice, stripe, tell, paid):
        """Table A, row 2."""
        tell(REFUND, stripe.give_back(paid, 200))
        assert where(invoice) == ("200.00", "partly_paid", "0.00")
        assert (invoice.reminders_paused, look(cleo, invoice)["why_not"]) == ("refund", "refund")
        answer(admin, invoice, "to_pay")
        page = opened(cleo, invoice)
        assert stripe.pages[page].amount == 200
        stripe.pay(page)
        tell(DONE, page)
        assert where(invoice) == ("0.00", "paid", "0.00")
        assert invoice.reminders_paused == ""

    def test_the_refund_question(self, admin, invoice, stripe, tell, paid, messages):
        """Table A, rows 6 to 8."""
        credit(admin, invoice, 200, "credit")
        assert where(invoice) == ("0.00", "paid", "200.00")
        refund = stripe.give_back(paid, 200)
        tell(REFUND, refund)
        assert where(invoice) == ("200.00", "partly_paid", "200.00")
        assert messages[-1]["subject"] == "$200.00 went back to Bakery for INV-0001"
        assert messages[-1]["body"] == "Was it for a credit, or is it still to pay?"
        answer(admin, invoice, "credit")
        assert where(invoice) == ("0.00", "paid", "0.00")
        stripe.give_back(paid, 200, state="failed", refund=refund)
        tell("refund.failed", refund)
        assert where(invoice) == ("0.00", "paid", "200.00")
        assert messages[-1]["body"].startswith("The refund of $200.00 for INV-0001 didn't arrive.")

    def test_one_that_waits_and_one_that_fails(self, invoice, stripe, tell, paid):
        refund = stripe.give_back(paid, 200, state="waiting")
        tell(REFUND, refund)
        assert where(invoice) == ("0.00", "paid", "0.00")
        stripe.give_back(paid, 200, refund=refund)
        tell("refund.updated", refund)
        assert where(invoice) == ("200.00", "partly_paid", "0.00")
        stripe.give_back(paid, 200, state="failed", refund=refund)
        tell("refund.failed", refund)
        assert (where(invoice), open_question(invoice)) == (("0.00", "paid", "0.00"), None)
        assert invoice.reminders_paused == ""

    def test_a_promised_refund_is_matched(self, admin, invoice, stripe, tell, paid, messages):
        """Table A, row 17."""
        credit(admin, invoice, 200, "refund")
        assert where(invoice) == ("0.00", "paid", "0.00")
        refund = stripe.give_back(paid, 200, state="waiting")
        tell(REFUND, refund)
        # It counts already while Stripe's is on its way
        assert where(invoice) == ("0.00", "paid", "0.00")
        row = Payment.objects.get(kind="refund")
        assert (row.stripe_id, row.state, open_question(invoice)) == (refund, "done", None)
        stripe.give_back(paid, 200, refund=refund)
        tell("refund.updated", refund)
        assert Payment.objects.filter(kind="refund").count() == 1
        # A second one wasn't promised
        tell(REFUND, stripe.give_back(paid, 200))
        assert where(invoice) == ("200.00", "partly_paid", "0.00")
        assert open_question(invoice) is not None

    def test_a_promised_refund_of_another_amount(self, admin, invoice, stripe, tell, paid):
        credit(admin, invoice, 200, "refund")
        tell(REFUND, stripe.give_back(paid, 150))
        # The rest is still to do
        found = Payment.objects.filter(kind="refund").order_by("amount").values_list("amount", "stripe_id")
        assert [(amount, bool(stripe_id)) for amount, stripe_id in found] == [(50, False), (150, True)]
        assert (open_question(invoice), where(invoice)) == (None, ("0.00", "paid", "0.00"))

    def test_never_more_than_was_paid(self, invoice, stripe, tell, paid):
        tell(REFUND, stripe.give_back(paid, 900))
        tell(REFUND, stripe.give_back(paid, 900))
        assert where(invoice)[0] == "1000.00"


class TestDisputes:
    def test_opened_won_and_lost(self, admin, cleo, invoice, stripe, tell, paid, messages):
        dispute = stripe.contest(paid, 1000)
        tell(DISPUTE, dispute)
        assert (where(invoice), invoice.reminders_paused) == (("0.00", "paid", "0.00"), "dispute")
        assert messages[-1]["body"] == "Bakery's bank asked for $1,000.00 back (INV-0001). Answer it in Stripe."
        [row] = [row for row in admin.ok("get", f"invoices/{invoice.id}/payments/")["payments"] if row["is_dispute"]]
        assert row["stripe_url"].endswith(f"/disputes/{dispute}")
        stripe.contest(paid, 1000, "won", dispute=dispute)
        tell("charge.dispute.closed", dispute)
        assert (where(invoice), invoice.reminders_paused) == (("0.00", "paid", "0.00"), "")
        other = stripe.contest(paid, 1000)
        tell(DISPUTE, other)
        stripe.contest(paid, 1000, "lost", dispute=other)
        tell("charge.dispute.closed", other)
        assert (where(invoice), invoice.reminders_paused) == (("1000.00", "sent", "0.00"), "refund")
        assert messages[-1]["subject"] == "The bank kept $1,000.00 for INV-0001"
        assert look(cleo, invoice)["why_not"] == "refund"

    def test_one_that_opens_as_lost_and_a_late_win(self, admin, invoice, stripe, tell, paid):
        """Table A, rows 18 and 19."""
        dispute = stripe.contest(paid, 1100, "lost")
        tell(DISPUTE, dispute)
        assert (where(invoice), open_question(invoice).amount) == (("1000.00", "sent", "0.00"), 1000)
        # A message that's late changes nothing
        stripe.contest(paid, 1100, "open", dispute=dispute)
        tell("charge.dispute.updated", dispute)
        assert where(invoice)[0] == "1000.00"
        stripe.contest(paid, 1100, "won", dispute=dispute)
        tell("charge.dispute.closed", dispute)
        assert (where(invoice), open_question(invoice)) == (("0.00", "paid", "0.00"), None)
        assert invoice.reminders_paused == ""

    def test_a_question_from_the_bank(self, invoice, stripe, tell, paid):
        tell(DISPUTE, stripe.contest(paid, 1000, "question"))
        assert (len(rows(invoice)), invoice.reminders_paused) == (1, "")

    def test_after_a_part_went_back(self, invoice, stripe, tell, paid):
        tell(REFUND, stripe.give_back(paid, 300))
        tell(DISPUTE, stripe.contest(paid, 1000, "lost"))
        assert where(invoice)[0] == "1000.00"
        assert rows(invoice)[-1] == ("refund", "700.00", "done")

    def test_in_another_currency(self, invoice, stripe, tell, paid):
        tell(DISPUTE, stripe.contest(paid, 850, "lost", currency="EUR"))
        assert where(invoice)[0] == "1000.00"

    def test_paused_by_a_person_stays_paused(self, invoice, stripe, tell, paid):
        Invoice.objects.filter(pk=invoice.pk).update(reminders_paused="person")
        dispute = stripe.contest(paid, 1000)
        tell(DISPUTE, dispute)
        stripe.contest(paid, 1000, "won", dispute=dispute)
        tell("charge.dispute.closed", dispute)
        invoice.refresh_from_db()
        assert invoice.reminders_paused == "person"


class TestTheAccount:
    def test_stopping_us_in_stripe(self, admin, cleo, invoice, stripe, tell, account, messages):
        page = opened(cleo, invoice)
        stripe.forget(account.stripe_account)
        tell("account.application.deauthorized", "ca_1")
        assert look(cleo, invoice)["why_not"] == "not_ready"
        assert PaymentPage.objects.get(stripe_session=page).state == "closed"
        assert messages[0]["to"] == [str(admin.user.id)]
        assert messages[0]["subject"].startswith("Clients can't pay online anymore.")
        tell("account.application.deauthorized", "ca_1")
        assert len(messages) == 1

    def test_without_the_message(self, stripe, account, clock, commit):
        stripe.forget(account.stripe_account)
        stripe_task.look_after_payments()
        account.refresh_from_db()
        assert account.state == "ready"
        clock("2026-12-23T10:01")
        commit(stripe_task.look_after_payments)
        account.refresh_from_db()
        assert account.state == "disconnected"

    def test_a_page_of_an_account_that_is_gone(self, cleo, invoice, stripe, account, messages, clock, commit):
        """The admins hear it once, and Stripe isn't asked about that page again."""
        page = opened(cleo, invoice)
        stripe.forget(account.stripe_account)
        clock("2026-12-23T10:01")
        commit(stripe_task.look_after_payments)
        assert len(messages) == 1
        assert PaymentPage.objects.get(stripe_session=page).state == "expired"
        stripe.asked.clear()
        clock("2026-12-23T10:16")
        commit(stripe_task.look_after_payments)
        assert len(messages) == 1 and stripe.asked == []

    def test_a_payment_on_its_way_when_the_account_goes(
        self, cleo, invoice, stripe, account, tell, messages, clock, commit
    ):
        page = opened(cleo, invoice)
        stripe.pay(page, slow=True)
        tell("checkout.session.completed", page)
        stripe.forget(account.stripe_account)
        messages.clear()
        clock("2026-12-23T10:01")
        commit(stripe_task.look_after_payments)
        stripe.asked.clear()
        clock("2026-12-23T10:16")
        commit(stripe_task.look_after_payments)
        assert len(messages) == 1 and stripe.asked == []

    def test_stopping_here_and_then_in_stripe(self, admin, cleo, invoice, stripe, account, messages, clock, commit):
        """Someone stopped it themselves. That's no news."""
        opened(cleo, invoice)
        admin.ok("delete", "payment-account/")
        stripe.forget(account.stripe_account)
        clock("2026-12-23T10:01")
        commit(stripe_task.look_after_payments)
        assert messages == []

    def test_it_changes(self, stripe, tell, account, messages, person):
        person(money="all")
        stripe.finish_form(account.stripe_account, state="checking")
        tell("account.updated", account.stripe_account)
        stripe.finish_form(account.stripe_account, can_take=["card", "sepa_debit"])
        tell("account.updated", account.stripe_account)
        account.refresh_from_db()
        assert (account.state, account.can_take) == ("ready", ["card", "sepa_debit"])
        assert [message["subject"] for message in messages] == [
            "Stripe checked your details. Clients can pay online now."
        ]
        assert len(messages[0]["to"]) == 1


class TestLookingAfter:
    def test_a_lost_message_is_found(self, cleo, invoice, stripe, account, clock, commit, work):
        page = opened(cleo, invoice)
        stripe.pay(page)
        commit(stripe_task.look_after_payments)
        assert rows(invoice) == []
        clock("2026-12-22T11:05")
        for _ in range(2):
            commit(stripe_task.look_after_payments)
            work()
        assert rows(invoice) == [("payment", "1000.00", "done")]
        assert len([message for message in mail.outbox if message.to == ["books@bakery.test"]]) == 1

    def test_a_message_that_failed_is_tried_again(self, cleo, invoice, stripe, tell, clock, commit):
        page = opened(cleo, invoice)
        stripe.pay(page)
        stripe.trouble = "RateLimitError"
        tell(DONE, page)
        message = StripeMessage.objects.get()
        assert (message.handled_at, message.tries, "RateLimitError" in message.error) == (None, 1, True)
        clock("2026-12-22T10:06")
        commit(stripe_task.look_after_payments)
        message.refresh_from_db()
        assert (bool(message.handled_at), message.tries, message.error) == (True, 2, "")
        assert rows(invoice) == [("payment", "1000.00", "done")]

    def test_ten_tries_at_most(self, stripe, account, clock, commit):
        message = StripeMessage.objects.create(
            **{"event_id": "evt_1", "kind": REFUND, "account": account.stripe_account, "object_id": "re_nothing"},
            is_live=False,
        )
        for day in range(23, 31):
            clock(f"2026-12-{day}T10:00")
            for _ in range(2):
                commit(stripe_task.look_after_payments)
        message.refresh_from_db()
        assert (message.handled_at, message.tries, message.error) == (None, 10, "KeyError")

    def test_a_slow_payment_is_looked_at_once_a_day(self, cleo, invoice, stripe, tell, clock, commit):
        page = opened(cleo, invoice)
        stripe.pay(page, slow=True)
        tell(DONE, page)
        stripe.bank_says(page, is_fine=True)
        clock("2026-12-23T09:00")
        commit(stripe_task.look_after_payments)
        assert rows(invoice) == [("payment", "1000.00", "waiting")]
        clock("2026-12-23T10:05")
        commit(stripe_task.look_after_payments)
        assert rows(invoice) == [("payment", "1000.00", "done")]

    def test_a_refund_and_a_dispute_that_wait(self, invoice, stripe, tell, paid, clock, commit):
        refund, dispute = stripe.give_back(paid, 100, state="waiting"), stripe.contest(paid, 200)
        tell(REFUND, refund)
        tell(DISPUTE, dispute)
        stripe.give_back(paid, 100, refund=refund)
        stripe.contest(paid, 200, "lost", dispute=dispute)
        clock("2026-12-23T10:05")
        commit(stripe_task.look_after_payments)
        assert where(invoice)[0] == "300.00"

    def test_old_messages_go(self, stripe, account, clock, tell):
        tell("invoice.paid", "in_1")
        clock("2027-02-21T10:00")
        stripe_task.look_after_payments()
        assert not StripeMessage.all_objects.exists()

    def test_a_stuck_page_is_let_go(self, invoice, stripe, account, clock):
        PaymentPage.objects.create(
            **{"workspace": account.workspace, "invoice": invoice, "account": account, "amount": 1000},
            **{"currency": "USD", "state": "starting", "back_to": "/"},
        )
        clock("2026-12-22T10:03")
        stripe_task.look_after_payments()
        assert PaymentPage.objects.get().state == "closed"

    def test_closing_a_page_someone_paid_on(self, admin, cleo, invoice, stripe, account, work, commit):
        page = opened(cleo, invoice)
        commit(admin.ok, "post", f"invoices/{invoice.id}/payments/", typed("400"))
        stripe.pay(page)
        work()
        assert where(invoice) == ("0.00", "paid", "400.00")

    @pytest.mark.django_db(transaction=True)
    def test_coming_back_and_the_message_at_once(self, admin, cleo, invoice, stripe, account, later):
        page = opened(cleo, invoice)
        stripe.pay(page)
        post(f"evt_1|{DONE}|{account.stripe_account}|{page}")
        [(_, message)] = later
        found = at_once(
            lambda: stripe_task.handle_message(message),
            lambda: look(cleo, invoice, returned=True),
            lambda: Person(admin.user).ok("post", f"invoices/{invoice.id}/payments/", typed("1000")),
        )
        assert not [error for error in found if isinstance(error, Exception)], found
        assert where(invoice) == ("0.00", "paid", "1000.00")
        assert press(cleo, invoice).status_code == 409
