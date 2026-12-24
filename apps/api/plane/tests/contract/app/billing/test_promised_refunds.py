# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""A credit note says that money goes back. When it does, it counts once, however it went."""

from datetime import date
from decimal import Decimal as D

import pytest

from plane.db.models import Payment, PaymentAccount
from plane.tests.contract.app.billing.test_pay_online import look, opened, press
from plane.tests.contract.app.billing.test_payments import typed
from plane.tests.contract.app.billing.test_stripe_messages import (  # noqa: F401
    DISPUTE,
    DONE,
    REFUND,
    answer,
    cleo,
    credit,
    invoice,
    paid,
    tell,
    verbs,
    where,
)
from plane.utils.payments import open_question, record_payment

pytestmark = [pytest.mark.contract, pytest.mark.django_db]

NOTHING_LEFT = ("0.00", "paid", "0.00")


def payments(admin, invoice):  # noqa: F811
    return admin.ok("get", f"invoices/{invoice.id}/payments/")


def refunds(admin, invoice):  # noqa: F811
    """Each refund on the card: how much, whether it's still to do in Stripe, and its state."""
    found = payments(admin, invoice)["payments"]
    return [(row["amount"], row["is_promised"], row["state"]) for row in found if row["kind"] == "refund"]


def promise(admin, invoice):  # noqa: F811
    [row] = [row for row in payments(admin, invoice)["payments"] if row["is_promised"]]
    return row, f"invoices/{invoice.id}/payments/{row['id']}/"


@pytest.fixture
def by_transfer(admin):
    def pay(invoice, amount):  # noqa: F811
        fields = {"date": date(2026, 12, 22), "how": "transfer", "by": admin.user}
        return record_payment(invoice, kind="payment", amount=D(amount), **fields)

    return pay


class TestInStripe:
    def test_in_two_parts(self, admin, cleo, invoice, stripe, tell, paid, messages):  # noqa: F811
        credit(admin, invoice, 200, "refund")
        for left in ([("100.00", True, "done")], []):
            tell(REFUND, stripe.give_back(paid, D(100)))
            assert (where(invoice), open_question(invoice)) == (NOTHING_LEFT, None)
            assert [row for row in refunds(admin, invoice) if row[1]] == left
        assert (invoice.reminders_paused, look(cleo, invoice)["why_not"]) == ("", "paid")
        # They went back as agreed, so there's nothing to say
        assert [message["subject"] for message in messages if "went back" in message["subject"]] == []
        assert verbs(invoice).count("refunded") == 2

    def test_of_two_card_payments(self, admin, cleo, invoice, stripe, tell, account):  # noqa: F811
        PaymentAccount.objects.filter(pk=account.pk).update(allows_part=True)
        ids = []
        for _ in range(2):
            page = press(cleo, invoice, amount="500.00").data["url"].rsplit("/", 1)[1]
            ids.append(stripe.pay(page))
            tell(DONE, page)
        credit(admin, invoice, 700, "refund")
        assert refunds(admin, invoice) == [("700.00", True, "done")]
        tell(REFUND, stripe.give_back(ids[0], D(500)))
        assert (where(invoice), promise(admin, invoice)[0]["amount"]) == (NOTHING_LEFT, "200.00")
        tell(REFUND, stripe.give_back(ids[1], D(200)))
        assert (where(invoice), open_question(invoice)) == (NOTHING_LEFT, None)
        assert look(cleo, invoice)["can_pay"] is False

    def test_more_than_was_promised(self, admin, invoice, stripe, tell, paid, messages):  # noqa: F811
        credit(admin, invoice, 200, "refund")
        tell(REFUND, stripe.give_back(paid, D(300)))
        assert where(invoice) == ("100.00", "partly_paid", "0.00")
        assert messages[-1]["subject"] == "$100.00 went back to Bakery for INV-0001"
        question = payments(admin, invoice)["question"]
        assert (question["amount"], question["credit"], question["left_after_credit"]) == ("100.00", "0.00", "100.00")
        # The part above it can still be either, as often as they like
        for what in ("to_pay", "credit", "to_pay"):
            row = Payment.objects.get(kind="refund")
            admin.ok("post", f"invoices/{invoice.id}/payments/{row.id}/answer/", {"answer": what})
            assert where(invoice)[0] == "100.00"
        assert refunds(admin, invoice) == [("300.00", False, "done")]

    def test_one_that_waited_already(self, admin, invoice, stripe, tell, paid):  # noqa: F811
        refund = stripe.give_back(paid, D(200), state="waiting")
        tell(REFUND, refund)
        credit(admin, invoice, 200, "refund")
        # Nobody has to make it again
        assert not any(is_promised for _, is_promised, _ in refunds(admin, invoice))
        stripe.give_back(paid, D(200), refund=refund)
        tell("refund.updated", refund)
        assert (where(invoice), open_question(invoice)) == (NOTHING_LEFT, None)
        assert refunds(admin, invoice) == [("200.00", False, "done")]

    def test_one_that_waited_for_a_part(self, admin, invoice, stripe, tell, paid):  # noqa: F811
        refund = stripe.give_back(paid, D(150), state="waiting")
        tell(REFUND, refund)
        credit(admin, invoice, 200, "refund")
        assert (where(invoice), promise(admin, invoice)[0]["amount"]) == (NOTHING_LEFT, "50.00")
        stripe.give_back(paid, D(150), refund=refund)
        tell("refund.updated", refund)
        assert where(invoice) == NOTHING_LEFT

    def test_a_larger_one_that_waits(self, admin, invoice, stripe, tell, paid):  # noqa: F811
        credit(admin, invoice, 200, "refund")
        refund = stripe.give_back(paid, D(300), state="waiting")
        tell(REFUND, refund)
        assert where(invoice) == NOTHING_LEFT
        stripe.give_back(paid, D(300), refund=refund)
        tell("refund.updated", refund)
        assert (where(invoice)[0], payments(admin, invoice)["question"]["amount"]) == ("100.00", "100.00")

    def test_one_that_fails_is_still_to_do(self, admin, invoice, stripe, tell, paid, messages):  # noqa: F811
        credit(admin, invoice, 200, "refund")
        refund = stripe.give_back(paid, D(150))
        tell(REFUND, refund)
        stripe.give_back(paid, D(150), state="failed", refund=refund)
        tell("refund.failed", refund)
        assert messages[-1]["body"].startswith("The refund of $150.00 for INV-0001 didn't arrive.")
        assert where(invoice) == NOTHING_LEFT
        assert sum(D(amount) for amount, is_promised, _ in refunds(admin, invoice) if is_promised) == 200
        tell(REFUND, stripe.give_back(paid, D(200)))
        assert (where(invoice), open_question(invoice)) == (NOTHING_LEFT, None)
        assert not any(is_promised for _, is_promised, _ in refunds(admin, invoice))

    def test_a_lost_dispute(self, admin, invoice, stripe, tell, paid):  # noqa: F811
        """Their bank took it all back, so also what we'd give back."""
        credit(admin, invoice, 200, "refund")
        dispute = stripe.contest(paid, D(1000), "lost")
        tell(DISPUTE, dispute)
        assert (where(invoice)[0], payments(admin, invoice)["question"]["amount"]) == ("800.00", "800.00")
        stripe.contest(paid, D(1000), "won", dispute=dispute)
        tell("charge.dispute.closed", dispute)
        assert (where(invoice), promise(admin, invoice)[0]["amount"]) == (NOTHING_LEFT, "200.00")


class TestAnotherWay:
    def test_paid_by_transfer_and_by_card(self, admin, cleo, invoice, stripe, tell, by_transfer):  # noqa: F811
        by_transfer(invoice, 500)
        page = opened(cleo, invoice)
        payment = stripe.pay(page)
        tell(DONE, page)
        credit(admin, invoice, 700, "refund")
        # Stripe can't give back more than came in there
        assert sorted(refunds(admin, invoice)) == [("200.00", False, "done"), ("500.00", True, "done")]
        tell(REFUND, stripe.give_back(payment, D(500)))
        assert (where(invoice), open_question(invoice)) == (NOTHING_LEFT, None)
        # The rest goes back by bank, and they type that too
        found = admin.call("post", f"invoices/{invoice.id}/payments/", typed("200", kind="refund"))
        assert (found.status_code, found.data["question"]["left_after_credit"]) == (201, "0.00")
        answer(admin, invoice, "credit")
        assert where(invoice) == NOTHING_LEFT
        assert sorted(refunds(admin, invoice)) == [("200.00", False, "done"), ("500.00", False, "done")]

    def test_all_of_it_by_hand(self, admin, invoice, by_transfer):  # noqa: F811
        by_transfer(invoice, 1000)
        credit(admin, invoice, 1000, "refund")
        # There's no other money this can be, so nobody has to say what it was
        found = admin.ok("post", f"invoices/{invoice.id}/payments/", typed("1000", kind="refund"))
        assert (found["left"], found["question"], len(found["payments"])) == ("0.00", None, 2)
        path = f"invoices/{invoice.id}/payments/"
        text = "Bakery paid $0.00, so you can't give back more than that."
        assert admin.refused("post", path, typed("1", kind="refund"))[0] == text

    def test_the_answer_can_change(self, admin, invoice, by_transfer):  # noqa: F811
        by_transfer(invoice, 1000)
        credit(admin, invoice, 200, "refund")
        admin.ok("post", f"invoices/{invoice.id}/payments/", typed("300", kind="refund"))
        assert where(invoice)[0] == "300.00"
        row = next(row for row in payments(admin, invoice)["payments"] if row["kind"] == "refund" and row["how"])
        for what, left in (("credit", "100.00"), ("to_pay", "300.00"), ("credit", "100.00")):
            path = f"invoices/{invoice.id}/payments/{row['id']}/"
            assert admin.ok("post", f"{path}answer/", {"answer": what})["left"] == left
        # Without it, the credit note is as before
        assert admin.ok("delete", path)["left"] == "0.00"
        assert refunds(admin, invoice) == [("200.00", False, "done")]


class TestChangingIt:
    @pytest.fixture
    def promised(self, admin, invoice, paid):  # noqa: F811
        credit(admin, invoice, 200, "refund")
        row, path = promise(admin, invoice)
        assert (row["can_change"], row["can_answer"]) == (True, False)
        return path

    def test_the_amount(self, admin, invoice, promised):  # noqa: F811
        assert admin.ok("patch", promised, {"amount": "150"})["client_credit"] == "50.00"
        assert promise(admin, invoice)[0]["amount"] == "150.00"
        assert admin.ok("patch", promised, {"amount": "200", "how": "card"})["client_credit"] == "0.00"
        assert (where(invoice), promise(admin, invoice)[0]["amount"]) == (NOTHING_LEFT, "200.00")
        text = "That's more than the credit notes give back."
        assert admin.refused("patch", promised, {"amount": "250"}) == (text, "amount")
        assert where(invoice) == NOTHING_LEFT

    def test_removed_it_is_their_credit(self, admin, invoice, promised):  # noqa: F811
        found = admin.ok("delete", promised)
        assert (found["left"], found["client_credit"]) == ("0.00", "200.00")

    def test_given_back_by_bank_after_all(self, admin, invoice, stripe, tell, paid, promised):  # noqa: F811
        found = admin.ok("patch", promised, {"amount": "150", "how": "transfer", "note": "Statement 3"})
        assert (found["left"], found["client_credit"], found["question"]) == ("0.00", "0.00", None)
        [typed_row] = [row for row in found["payments"] if row["how"] == "transfer"]
        assert (typed_row["amount"], typed_row["answer"], typed_row["note"]) == ("150.00", "credit", "Statement 3")
        # The rest is still to do
        assert promise(admin, invoice)[0]["amount"] == "50.00"
        tell(REFUND, stripe.give_back(paid, D(50)))
        assert (where(invoice), open_question(invoice)) == (NOTHING_LEFT, None)

    def test_what_a_credit_note_gave_back_by_hand(self, admin, invoice, by_transfer):  # noqa: F811
        by_transfer(invoice, 1000)
        credit(admin, invoice, 200, "refund")
        [row] = [row for row in payments(admin, invoice)["payments"] if row["kind"] == "refund"]
        assert (row["how"], row["can_change"]) == ("", True)
        path = f"invoices/{invoice.id}/payments/{row['id']}/"
        assert admin.refused("patch", path, {"amount": "100"})[1] == "how"
        found = admin.ok("delete", path)
        assert (found["left"], found["client_credit"]) == ("0.00", "200.00")

    def test_a_refund_that_was_matched_has_no_answer(self, admin, invoice, stripe, tell, paid):  # noqa: F811
        credit(admin, invoice, 200, "refund")
        tell(REFUND, stripe.give_back(paid, D(200)))
        [row] = [row for row in payments(admin, invoice)["payments"] if row["kind"] == "refund"]
        assert (row["can_answer"], row["answer"], row["can_change"]) == (False, "credit", False)
        path = f"invoices/{invoice.id}/payments/{row['id']}/answer/"
        text = "This is the money of a credit note, so there's nothing to answer."
        assert admin.refused("post", path, {"answer": "to_pay"})[0] == text
