# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""A client pays an invoice online, from the portal or the link in the email. Stripe is in memory here."""

import logging
from uuid import uuid4

import pytest
from django.core.cache.backends.locmem import LocMemCache
from django.db import connection
from django.test.utils import CaptureQueriesContext
from rest_framework.throttling import SimpleRateThrottle

from plane.db.models import Invoice, Notification, Payment, PaymentAccount, PaymentPage
from plane.tests.contract.app.billing.conftest import draft_with, with_details
from plane.tests.contract.app.billing.test_payments import at_once, typed
from plane.tests.contract.app.billing.test_portal_invoices import follow_link
from plane.tests.contract.app.budget.test_portal_budget import Client
from plane.tests.factories import UserFactory, WorkspaceFactory
from plane.utils.invoice_credits import CreditPick, make_credit
from plane.utils.modules import turn_off
from plane.utils.payments import client_credit

pytestmark = [pytest.mark.contract, pytest.mark.django_db]

ON_ITS_WAY = "A payment is on its way. It can take a few days."


@pytest.fixture(autouse=True)
def _own_throttles(monkeypatch):
    monkeypatch.setattr(SimpleRateThrottle, "cache", LocMemCache(f"throttle-{uuid4().hex}", {}))


@pytest.fixture
def invoice(sent_invoice):
    return sent_invoice()


@pytest.fixture
def cleo(contact, bakery):
    return contact(bakery, handles_invoices=True)


def look(client, invoice, returned=False):
    return client.ok("get", f"invoices/{invoice.id}/pay/{'?returned=1' if returned else ''}")


def press(client, invoice, amount=None, **more):
    data = more if amount is None else {"amount": amount, **more}
    return client.call("post", f"invoices/{invoice.id}/pay/", data)


def opened(client, invoice, amount=None):
    """Press Pay, and answer which page at Stripe opened."""
    answer = press(client, invoice, amount)
    assert answer.status_code == 200, answer.data
    return answer.data["url"].rsplit("/", 1)[1]


def refusal(answer):
    return answer.status_code, answer.data["error"]


class TestPaying:
    def test_pay_all_of_it(self, cleo, invoice, stripe, account):
        assert look(cleo, invoice) == {
            **{"can_pay": True, "why_not": "", "left": "1000.00", "currency": "USD", "allows_part": False},
            **{"smallest": "0.50", "paid": [], "on_its_way": None, "failed": None, "agency": "Northside"},
        }
        page = opened(cleo, invoice)
        assert stripe.opened["title"] == "Invoice INV-0001"
        assert stripe.opened["return_url"].endswith(f"/portal/northside/invoices/{invoice.id}?returned=1")
        assert stripe.opened["cancel_url"].endswith(f"/portal/northside/invoices/{invoice.id}")
        stripe.pay(page)
        # Until someone asks, nothing's here
        assert look(cleo, invoice)["can_pay"] is True
        found = look(cleo, invoice, returned=True)
        assert (found["can_pay"], found["why_not"], found["left"]) == (False, "paid", "0.00")
        assert found["paid"] == [{"date": "2026-12-22", "amount": "1000.00", "is_refund": False}]
        payment = Payment.objects.get()
        assert (payment.how, payment.state, payment.created_by, payment.page.state) == (
            "card",
            "done",
            None,
            "completed",
        )
        invoice.refresh_from_db()
        assert (invoice.state, str(invoice.paid_on)) == ("paid", "2026-12-22")
        assert refusal(press(cleo, invoice)) == (409, "This invoice has been paid already.")

    def test_coming_back_five_times_counts_once(self, cleo, invoice, stripe, account, later):
        stripe.pay(opened(cleo, invoice))
        for _ in range(5):
            look(cleo, invoice, returned=True)
        assert Payment.objects.count() == 1

    def test_what_the_team_sees(self, admin, cleo, invoice, stripe, account):
        page = opened(cleo, invoice)
        path = f"invoices/{invoice.id}/payments/"
        assert admin.ok("get", path)["online"] == {"is_ready": True, "is_open": True, "on_its_way": None}
        payment = stripe.pay(page)
        look(cleo, invoice, returned=True)
        [row] = admin.ok("get", path)["payments"]
        assert (row["typed_by"], row["can_change"]) == (None, False)
        assert row["stripe_url"] == f"https://dashboard.stripe.com/test/payments/{payment}"

    def test_the_amount_in_the_request_is_ignored(self, cleo, invoice, stripe, account):
        page = opened(cleo, invoice, "1.00")
        assert (str(stripe.pages[page].amount), str(PaymentPage.objects.get().amount)) == ("1000.00", "1000.00")

    def test_a_part(self, admin, cleo, invoice, stripe, account):
        admin.ok("patch", "payment-account/", {"allows_part": True})
        assert look(cleo, invoice)["allows_part"] is True
        text = "That leaves $0.30, which is too little to pay online. Pay all of it, or a smaller part."
        for amount, message in {
            **{"999.70": text, "0.20": "Pay $0.50 or more.", "-5": "Pay $0.50 or more."},
            "1000.01": "There's $1,000.00 left to pay.",
        }.items():
            answer = press(cleo, invoice, amount)
            assert refusal(answer) == (400, message)
            assert answer.data["field"] == "amount"
        assert not PaymentPage.objects.exists()
        stripe.pay(opened(cleo, invoice, "400"))
        found = look(cleo, invoice, returned=True)
        assert (found["left"], found["can_pay"]) == ("600.00", True)
        assert stripe.pages[opened(cleo, invoice, "600")].amount == 600

    def test_a_part_of_yen(self, admin, cleo, sent_invoice, stripe, account):
        admin.ok("patch", "payment-account/", {"allows_part": True})
        invoice = sent_invoice(total="10000", currency="JPY")
        assert press(cleo, invoice, "3333.50").status_code == 400
        assert stripe.pages[opened(cleo, invoice, "3333")].amount == 3333

    def test_nobody_is_sent_elsewhere(self, cleo, invoice, stripe, account):
        bad = "https://elsewhere.test"
        press(cleo, invoice, back_to=bad, success_url=bad, return_url=bad, cancel_url=bad, currency="JPY")
        assert "elsewhere" not in str(stripe.opened)
        assert PaymentPage.objects.get().back_to == f"/portal/northside/invoices/{invoice.id}"
        assert PaymentPage.objects.get().currency == "USD"

    def test_paying_works_with_billing_off(self, ws, cleo, invoice, stripe, account):
        turn_off(ws, "billing")
        stripe.pay(opened(cleo, invoice))
        assert look(cleo, invoice, returned=True)["why_not"] == "paid"
        assert not Notification.objects.exists()

    def test_says_nothing_that_is_ours(self, admin, cleo, invoice, stripe, account):
        admin.ok("post", f"invoices/{invoice.id}/payments/", typed("400", note="They're always late"))
        found = look(cleo, invoice)
        assert set(found["paid"][0]) == {"date", "amount", "is_refund"}
        assert "late" not in str(found) and "Tess" not in str(found)


class TestOnePage:
    def test_second_click_gets_the_same_page(self, cleo, contact, bakery, invoice, stripe, account):
        colleague = contact(bakery, name="Ada", handles_invoices=True)
        assert opened(cleo, invoice) == opened(cleo, invoice) == opened(colleague, invoice)
        assert len(stripe.pages) == PaymentPage.objects.count() == 1

    def test_a_page_that_is_nearly_over(self, cleo, invoice, stripe, account, clock):
        first = opened(cleo, invoice)
        clock("2026-12-22T10:56")
        second = opened(cleo, invoice)
        assert first != second
        assert (stripe.pages[first].state, stripe.pages[second].state) == ("expired", "open")

    @pytest.mark.django_db(transaction=True)
    def test_two_clicks_at_once_open_one_page(self, cleo, invoice, stripe, account):
        answers = at_once(*[lambda: press(Client(cleo.user), invoice)] * 2)
        assert [answer.status_code for answer in answers] == [200, 200], answers
        assert answers[0].data == answers[1].data
        assert len(stripe.pages) == PaymentPage.objects.count() == 1

    def test_a_page_that_never_opened(self, cleo, invoice, stripe, account, clock, monkeypatch):
        """Whoever was opening it is gone. The next one waits a moment, and after two minutes starts again."""
        monkeypatch.setattr("plane.utils.online_payments.SECONDS_TO_WAIT", 0)
        PaymentPage.objects.create(
            **{"workspace": account.workspace, "invoice": invoice, "account": account, "amount": 1000},
            **{"currency": "USD", "state": "starting", "back_to": "/"},
        )
        assert refusal(press(cleo, invoice)) == (409, "The payment page is opening. Try again in a moment.")
        clock("2026-12-22T10:03")
        assert opened(cleo, invoice)

    @pytest.mark.parametrize("how", ["payment", "written_off", "credit"])
    def test_what_changes_by_hand_closes_the_page(self, admin, cleo, invoice, stripe, account, work, commit, how):
        page = opened(cleo, invoice)
        if how == "credit":
            note = make_credit(invoice.id, [CreditPick(invoice.lines.get().id, 1000)], by=admin.user)
            data = {"version": note.version, "total": "-1000.00", "how": "self"}
            commit(admin.ok, "post", f"invoices/{note.id}/send/", data)
        else:
            data = typed("1000", kind=how, note="Gone", how="transfer" if how == "payment" else "")
            commit(admin.ok, "post", f"invoices/{invoice.id}/payments/", data)
        assert PaymentPage.objects.get().state == "closed"
        work()
        assert stripe.pages[page].state == "expired"

    def test_a_changed_amount_opens_a_new_page(self, admin, cleo, invoice, stripe, account):
        first = opened(cleo, invoice)
        admin.ok("post", f"invoices/{invoice.id}/payments/", typed("400"))
        second = opened(cleo, invoice)
        assert first != second
        assert (str(stripe.pages[second].amount), stripe.pages[second].state) == ("600.00", "open")

    def test_it_changes_while_the_page_opens(self, admin, cleo, invoice, stripe, account):
        stripe.meanwhile = lambda: admin.ok("post", f"invoices/{invoice.id}/payments/", typed("400"))
        text = "The amount changed a moment ago. Check it, then press Pay again."
        assert refusal(press(cleo, invoice)) == (409, text)
        assert [page.state for page in stripe.pages.values()] == ["expired"]
        assert stripe.pages[opened(cleo, invoice)].amount == 600

    def test_paid_on_the_old_page_a_moment_ago(self, admin, cleo, invoice, stripe, account):
        admin.ok("patch", "payment-account/", {"allows_part": True})
        first = opened(cleo, invoice)
        stripe.pay(first)
        assert refusal(press(cleo, invoice, "400")) == (409, "This invoice has been paid already.")
        assert (len(stripe.pages), Payment.objects.get().amount) == (1, 1000)


class TestNothingToDo:
    """The money is on its way, or some of it went back. Nobody has to pay now, so nothing says they do."""

    @staticmethod
    def about(client, invoice):
        rows = {row["id"]: row for row in client.ok("get", "invoices/")["results"]}
        page = client.ok("get", f"invoices/{invoice.id}/")
        keys = ("on_its_way", "is_on_hold", "is_overdue")
        found = [rows[str(invoice.id)][key] for key in keys]
        assert found == [page[key] for key in keys]
        return found

    @staticmethod
    def due(client):
        found = client.ok("get", "invoices/?due=true")
        assert found["total"] == len(found["results"])
        return found["total"]

    def test_on_its_way(self, admin, cleo, invoice, stripe, account, clock):
        assert (self.about(cleo, invoice), self.due(cleo)) == ([None, False, False], 1)
        page = opened(cleo, invoice)
        stripe.pay(page, slow=True)
        look(cleo, invoice, returned=True)
        clock("2027-03-01")
        assert (self.about(cleo, invoice), self.due(cleo)) == (["1000.00", False, False], 0)
        stripe.bank_says(page, is_fine=False)
        look(cleo, invoice, returned=True)
        assert (self.about(cleo, invoice), self.due(cleo)) == ([None, False, True], 1)

    def test_a_part_on_its_way(self, admin, cleo, invoice, stripe, account, clock):
        admin.ok("patch", "payment-account/", {"allows_part": True})
        stripe.pay(opened(cleo, invoice, "400"), slow=True)
        look(cleo, invoice, returned=True)
        clock("2027-03-01")
        # The other 600 is still to pay
        assert (self.about(cleo, invoice), self.due(cleo)) == (["400.00", False, True], 1)

    def test_some_went_back(self, admin, cleo, invoice, clock):
        path = f"invoices/{invoice.id}/payments/"
        admin.ok("post", path, typed("1000"))
        refund = admin.ok("post", path, typed("200", kind="refund"))["question"]["payment_id"]
        clock("2027-03-01")
        assert (self.about(cleo, invoice), self.due(cleo)) == ([None, True, False], 0)
        admin.ok("post", f"{path}{refund}/answer/", {"answer": "to_pay"})
        assert (self.about(cleo, invoice), self.due(cleo)) == ([None, False, True], 1)


class TestWhenItCannot:
    def test_slow_bank_payment(self, cleo, invoice, stripe, account):
        page = opened(cleo, invoice)
        stripe.pay(page, slow=True)
        found = look(cleo, invoice, returned=True)
        assert (found["why_not"], found["left"]) == ("on_its_way", "1000.00")
        assert found["on_its_way"] == {"amount": "1000.00", "date": "2026-12-22"}
        assert refusal(press(cleo, invoice)) == (409, ON_ITS_WAY)
        stripe.bank_says(page, is_fine=False)
        found = look(cleo, invoice, returned=True)
        assert (found["can_pay"], found["on_its_way"], found["paid"]) == (True, None, [])
        assert found["failed"] == {"amount": "1000.00", "date": "2026-12-22"}
        again = opened(cleo, invoice)
        stripe.pay(again, slow=True)
        assert look(cleo, invoice, returned=True)["failed"] is None
        stripe.bank_says(again, is_fine=True)
        found = look(cleo, invoice, returned=True)
        assert (found["why_not"], found["failed"]) == ("paid", None)
        assert sorted(Payment.objects.values_list("state", "how")) == [("done", "bank_debit"), ("failed", "bank_debit")]

    def test_stripe_is_down(self, cleo, invoice, stripe, account):
        stripe.trouble = ""
        text = "The payment page didn't open. Try again in a minute, or pay by bank transfer."
        assert refusal(press(cleo, invoice)) == (502, text)
        assert opened(cleo, invoice)
        stripe.trouble = ""
        # Coming back works too. The message says it later
        assert look(cleo, invoice, returned=True)["can_pay"] is True

    @pytest.mark.parametrize("total, currency, why_not", [("0.30", "USD", "too_small"), ("100.00", "MGA", "currency")])
    def test_too_small_and_not_offered(self, cleo, sent_invoice, stripe, account, total, currency, why_not):
        invoice = sent_invoice(total=total, currency=currency)
        assert look(cleo, invoice)["why_not"] == why_not
        assert press(cleo, invoice).status_code == 409
        assert not stripe.pages

    def test_stripe_refuses_the_amount(self, admin, cleo, invoice, stripe, account, messages, commit):
        stripe.trouble = "amount_too_small"
        answer = commit(press, cleo, invoice)
        assert refusal(answer) == (400, "This amount can't be paid online. Please pay by bank transfer.")
        assert PaymentPage.objects.get().state == "closed"
        [message] = messages
        assert (message["to"], message["url"]) == ([str(admin.user.id)], f"/northside/invoices/{invoice.id}/")
        assert "$1,000.00 is too small for your Stripe account" in message["body"]

    def test_the_account_is_gone(self, cleo, invoice, stripe, account):
        stripe.forget(account.stripe_account)
        text = "You can't pay this online right now. Please pay by bank transfer."
        assert refusal(press(cleo, invoice)) == (409, text)
        assert PaymentAccount.objects.get().state == "disconnected"
        assert look(cleo, invoice)["why_not"] == "not_ready"

    def test_credited_and_a_refund_with_a_question(self, admin, cleo, invoice, stripe, account):
        path = f"invoices/{invoice.id}/payments/"
        admin.ok("post", path, typed("1000"))
        refund = admin.ok("post", path, typed("200", kind="refund"))["question"]["payment_id"]
        found = look(cleo, invoice)
        assert (found["why_not"], found["left"]) == ("refund", "200.00")
        assert press(cleo, invoice).status_code == 409
        admin.ok("post", f"{path}{refund}/answer/", {"answer": "to_pay"})
        assert look(cleo, invoice)["can_pay"] is True

    def test_the_button_in_a_list(self, admin, cleo, sent_invoice, stripe, account):
        def with_button():
            return {row["number"] for row in cleo.ok("get", "invoices/")["results"] if row["can_pay"]}

        # The last two are too small, and in a currency Stripe doesn't take
        amounts = [("1000", "USD"), ("500", "USD"), ("300", "USD"), ("0.30", "USD"), ("100", "MGA")]
        invoices = [sent_invoice(total=total, currency=currency) for total, currency in amounts]
        waiting, asked, free = [invoice.number for invoice in invoices[:3]]
        assert with_button() == {waiting, asked, free}
        stripe.pay(opened(cleo, invoices[0]), slow=True)
        look(cleo, invoices[0], returned=True)
        path = f"invoices/{invoices[1].id}/payments/"
        admin.ok("post", path, typed("500"))
        admin.ok("post", path, typed("200", kind="refund"))
        assert with_button() == {free}
        for invoice in invoices:
            assert look(cleo, invoice)["can_pay"] is (invoice.number == free)
        admin.ok("delete", "payment-account/")
        assert with_button() == set()

    def test_a_credit_note_and_a_draft(self, admin, cleo, invoice, stripe, account, bakery):
        note = make_credit(invoice.id, [CreditPick(invoice.lines.get().id, 1000)], by=admin.user)
        assert press(cleo, note).status_code == 404
        admin.ok("post", f"invoices/{note.id}/send/", {"version": note.version, "total": "-1000.00", "how": "self"})
        assert press(cleo, note).status_code == 400
        assert look(cleo, invoice)["why_not"] == "credited"
        assert press(cleo, draft_with(bakery, by=admin.user)).status_code == 404


class TestByLink:
    def test_by_link_without_signing_in(self, invoice, stripe, account):
        answer = follow_link(invoice.link_token, "pay/", "post")
        assert answer.status_code == 200, answer.data
        page = PaymentPage.objects.get()
        assert (page.back_to, page.opened_by) == (f"/portal/northside/invoice/{invoice.link_token}", None)
        stripe.pay(answer.data["url"].rsplit("/", 1)[1])
        assert follow_link(invoice.link_token, "pay/?returned=1").data["why_not"] == "paid"

    def test_who_is_signed_in_does_not_matter(self, admin, invoice, stripe, account):
        assert follow_link(invoice.link_token, "pay/", "post", user=admin.user).status_code == 200
        assert PaymentPage.objects.get().opened_by is None

    def test_a_link_that_is_wrong(self, invoice, stripe, account):
        other = WorkspaceFactory(name="Southside", slug="southside", owner=UserFactory())
        for method in ("get", "post"):
            for token in (None, "nothing", str(uuid4())):
                assert follow_link(token, "pay/", method).status_code == 404
            assert follow_link(invoice.link_token, "pay/", method, slug=other.slug).status_code == 404
        assert not PaymentPage.objects.exists()


class TestWho:
    def test_two_clients_and_a_preview(self, admin, cleo, contact, bakery, make_client, invoice, stripe, account):
        lumen = make_client("Lumen")
        strangers = [contact(lumen, handles_invoices=True), contact(bakery, handles_invoices=False)]
        for someone in [*strangers, Client(UserFactory())]:
            for method in ("get", "post"):
                assert someone.call(method, f"invoices/{invoice.id}/pay/").status_code == 404
        preview = Client(admin.user).call("post", f"invoices/{invoice.id}/pay/?preview={bakery.id}")
        assert preview.status_code == 403
        assert not PaymentPage.objects.exists()

    def test_the_other_clients_money_stays_theirs(
        self, cleo, contact, make_client, invoice, sent_invoice, stripe, account
    ):
        with_details(lumen := make_client("Lumen"))
        theirs, them = sent_invoice(lumen, total="70.00"), contact(lumen, handles_invoices=True)
        stripe.pay(opened(them, theirs))
        look(them, theirs, returned=True)
        assert look(cleo, invoice, returned=True)["left"] == "1000.00"
        assert client_credit([invoice.client_id, lumen.id]) == {}
        assert Payment.objects.get().invoice_id == theirs.id

    def test_the_eleventh_click_in_a_minute_is_429(self, cleo, contact, bakery, invoice, stripe, account):
        assert [press(cleo, invoice).status_code for _ in range(11)] == [200] * 10 + [429]
        assert look(cleo, invoice)["can_pay"] is True
        # Someone else isn't held up by it
        assert press(contact(bakery, handles_invoices=True), invoice).status_code == 200


def test_looking_takes_as_many_queries_with_ten_payments(admin, cleo, invoice, stripe, account):
    def queries():
        with CaptureQueriesContext(connection) as found:
            look(cleo, invoice)
        return len(found)

    before = queries()
    for _ in range(10):
        admin.ok("post", f"invoices/{invoice.id}/payments/", typed("10"))
    assert queries() == before


def test_no_address_in_the_log(cleo, invoice, stripe, account, caplog):
    with caplog.at_level(logging.DEBUG, logger="plane.api"):
        page = opened(cleo, invoice)
        stripe.pages[page] = stripe.pages[page].__class__(**{**stripe.pages[page].__dict__, "amount": 5})
        stripe.pay(page)
        look(cleo, invoice, returned=True)
    # Stripe took another amount: that's what counts, and someone has to know
    assert Payment.objects.get().amount == 5
    assert "Stripe took another amount" in caplog.text
    assert Invoice.objects.get(pk=invoice.pk).link_token not in caplog.text
