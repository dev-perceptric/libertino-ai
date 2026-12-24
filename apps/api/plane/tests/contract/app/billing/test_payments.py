# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Payments that are typed, what's left after each, and the credit a client keeps. The numbers are the agreed ones."""

import random
from datetime import date
from decimal import Decimal as D
from html import unescape
from threading import Barrier, Thread
from uuid import uuid4

import pytest
from django.core import mail
from django.db import connection

from plane.bgtasks.invoice_task import deliver_invoice, send_scheduled_invoices
from plane.db.models import Budget, Invoice, Payment, RecordActivity
from plane.tests.contract.app.billing.conftest import (
    Person,
    draft_with,
    send_draft,
    sending,
    sent,
    with_details,
)
from plane.tests.contract.app.billing.test_drafts import get
from plane.tests.factories import UserFactory, WorkspaceFactory, WorkspaceMemberFactory
from plane.utils.invoice_credits import CreditPick, make_credit
from plane.utils.modules import turn_on
from plane.utils.payments import (
    answer_refund,
    client_credit,
    credit_of,
    left_to_pay,
    money_lock,
    open_question,
    rebalance,
    record_payment,
    remove_payment,
    settled,
    use_credit,
)

pytestmark = [pytest.mark.contract, pytest.mark.django_db]

DAY = date(2026, 12, 22)


@pytest.fixture
def by(admin):
    return admin.user


@pytest.fixture
def invoice(sent_invoice):
    return sent_invoice()


@pytest.fixture
def pay(by):
    def record(invoice, amount, kind="payment", **fields):
        fields = {"date": DAY, "how": "" if kind == "written_off" else "transfer", "by": by, **fields}
        return record_payment(invoice, kind=kind, amount=D(amount), **fields)

    return record


@pytest.fixture
def credit(by):
    """Credit a part of an invoice, given away."""

    def make(invoice, amount, money_over=None):
        note = make_credit(invoice.id, [CreditPick(invoice.lines.get().id, D(amount))], by=by)
        return send_draft(note, by=by, total=f"-{amount}", due_date="2027-01-21", money_over=money_over)

    return make


def where(invoice):
    """What's left, and the state that's kept."""
    found = Invoice.objects.get(pk=invoice.pk)
    stand = settled([found])[found.id]
    assert found.state == stand.state
    assert stand.money_over == 0
    return f"{stand.still_to_pay:.2f}", found.state


def credit_left(invoice):
    return f"{client_credit([invoice.client_id]).get((invoice.client_id, invoice.currency), D(0)):.2f}"


class TestTheAgreedNumbers:
    def test_row_1_in_two_parts(self, invoice, pay):
        pay(invoice, "400")
        assert where(invoice) == ("600.00", "partly_paid")
        pay(invoice, "600")
        assert (where(invoice), credit_left(invoice)) == (("0.00", "paid"), "0.00")

    def test_row_2_refunded_and_paid_again(self, invoice, pay, by):
        pay(invoice, "1000")
        refund = pay(invoice, "200", kind="refund")
        assert where(invoice) == ("200.00", "partly_paid")
        answer_refund(refund, "to_pay", by=by)
        assert where(invoice) == ("200.00", "partly_paid")
        pay(invoice, "200")
        assert (where(invoice), credit_left(invoice)) == (("0.00", "paid"), "0.00")

    def test_rows_3_and_4_paid_twice_and_one_removed(self, invoice, pay, by):
        pay(invoice, "1000")
        second = pay(invoice, "1000")
        assert (where(invoice), credit_left(invoice)) == (("0.00", "paid"), "1000.00")
        remove_payment(second, by=by)
        assert (where(invoice), credit_left(invoice)) == (("0.00", "paid"), "0.00")

    def test_row_5_the_credit_was_used_already(self, invoice, pay, sent_invoice, by):
        pay(invoice, "1000")
        second = pay(invoice, "1000")
        other = sent_invoice()
        assert (where(other), credit_left(invoice)) == (("0.00", "paid"), "0.00")
        remove_payment(second, by=by)
        assert (where(invoice), credit_left(invoice)) == (("1000.00", "sent"), "0.00")
        assert where(other) == ("0.00", "paid")

    def test_rows_6_and_7_a_credit_that_goes_back(self, invoice, pay, credit, by):
        pay(invoice, "1000")
        credit(invoice, "200", money_over="credit")
        assert (where(invoice), credit_left(invoice)) == (("0.00", "paid"), "200.00")
        refund = pay(invoice, "200", kind="refund")
        assert where(invoice) == ("200.00", "partly_paid")
        answer_refund(refund, "credit", by=by)
        assert (where(invoice), credit_left(invoice)) == (("0.00", "paid"), "0.00")

    def test_row_9_the_refund_came_before_the_credit_note(self, invoice, pay, credit):
        pay(invoice, "1000")
        refund = pay(invoice, "200", kind="refund")
        assert (where(invoice), open_question(invoice)) == (("200.00", "partly_paid"), refund)
        credit(invoice, "200")
        assert (where(invoice), credit_left(invoice)) == (("0.00", "paid"), "0.00")
        refund.refresh_from_db()
        assert (refund.answer, open_question(invoice)) == ("credit", None)

    def test_row_10_credited_and_never_paid(self, invoice, credit):
        credit(invoice, "1000")
        assert (where(invoice), credit_left(invoice)) == (("0.00", "credited"), "0.00")

    def test_row_11_the_rest_is_written_off(self, sent_invoice, pay):
        invoice = sent_invoice(total="1210.37")
        pay(invoice, "1210")
        assert where(invoice) == ("0.37", "partly_paid")
        pay(invoice, "0.37", kind="written_off", note="Rounding")
        assert (where(invoice), credit_left(invoice)) == (("0.00", "paid"), "0.00")

    def test_row_12_credit_comes_off_the_next_one(self, invoice, pay, sent_invoice):
        pay(invoice, "1200")
        following = sent_invoice(total="800.00")
        assert (where(following), credit_left(invoice)) == (("600.00", "partly_paid"), "0.00")

    def test_row_14_yen(self, sent_invoice, pay):
        invoice = sent_invoice(total="10000", currency="JPY")
        pay(invoice, "3333")
        assert (left_to_pay(invoice), where(invoice)[1]) == (6667, "partly_paid")

    def test_row_15_a_credited_one_and_its_payment_removed(self, invoice, pay, credit, by):
        payment = pay(invoice, "1000")
        credit(invoice, "200", money_over="credit")
        remove_payment(payment, by=by)
        assert (where(invoice), credit_left(invoice)) == (("800.00", "sent"), "0.00")

    def test_row_16_a_refund_above_the_credit(self, invoice, pay, credit, by):
        pay(invoice, "1000")
        credit(invoice, "200", money_over="credit")
        refund = pay(invoice, "500", kind="refund")
        assert where(invoice) == ("500.00", "partly_paid")
        answer_refund(refund, "credit", by=by)
        assert (where(invoice), credit_left(invoice)) == (("300.00", "partly_paid"), "0.00")


class TestCredit:
    def test_two_currencies(self, invoice, pay, sent_invoice):
        pay(invoice, "2000")
        euros = sent_invoice(currency="EUR")
        assert where(euros) == ("1000.00", "sent")
        assert credit_of(invoice.client_id, "EUR") == 0
        assert where(sent_invoice()) == ("0.00", "paid")

    def test_never_below_zero_whatever_happens(self, sent_invoice, pay, credit, by):
        rng = random.Random(8)
        invoices = [sent_invoice(total=total) for total in ("1000.00", "333.33", "50.01")]
        kinds = ["pay"] * 4 + ["refund", "write_off", "remove", "remove", "answer", "use"]
        for step in range(300):
            invoice, what = rng.choice(invoices), rng.choice(kinds)
            stand = settled([invoice])[invoice.id]
            paid = Payment.objects.filter(invoice=invoice)
            if what == "pay":
                pay(invoice, D(rng.randint(1, 60000)) / 100)
            elif what == "refund":
                came_in = stand.amounts.get("payment", D(0)) - stand.amounts.get("refund", D(0))
                if came_in > 0:
                    pay(invoice, D(rng.randint(1, int(came_in * 100))) / 100, kind="refund")
            elif what == "write_off" and stand.still_to_pay:
                pay(invoice, stand.still_to_pay / 2 if stand.still_to_pay == 1 else D("0.01"), "written_off", note="x")
            elif what == "remove":
                typed = list(paid.filter(kind__in=["payment", "written_off"]).order_by("created_at", "id"))
                if typed:
                    row = rng.choice(typed)
                    left = stand.amounts.get("payment", D(0)) - stand.amounts.get("refund", D(0))
                    if row.kind == "written_off" or left >= row.amount:
                        remove_payment(row, by=by)
            elif what == "answer" and (question := open_question(invoice)):
                answer_refund(question, rng.choice(["credit", "to_pay"]), by=by)
            elif what == "use":
                with money_lock(invoice.client_id):
                    use_credit(invoice, D(rng.randint(1, 9000)) / 100, by=by)
                    rebalance(invoice)
            stands = settled(invoices)
            credit_now = credit_of(invoice.client_id, "USD")
            assert all(found.balance >= 0 for found in stands.values()), step
            assert credit_now >= 0, step

            def everything(kind):
                return sum((found.amounts.get(kind, D(0)) for found in stands.values()), D(0))

            taken = sum((found.total - found.credited - found.still_to_pay for found in stands.values()), D(0))
            taken -= everything("written_off")
            assert everything("payment") - everything("refund") == taken + credit_now, step

    def test_credit_is_on_the_document(self, invoice, pay, bakery, admin, by):
        pay(invoice, "1200")
        draft = draft_with(bakery, "800.00", by=by)
        before = get(admin, {"id": str(draft.id)})
        assert (before["content"]["credit_used"], before["content"]["to_pay"]) == ("200.00", "600.00")
        found = sent(admin, {"id": str(draft.id), "version": 1, "total": "800.00"})
        content = found["content"]
        assert (content["credit_used"], content["to_pay"], content["total"]) == ("200.00", "600.00", "800.00")
        assert (found["total"], found["still_to_pay"], found["state"]) == ("800.00", "600.00", "partly_paid")
        deliver_invoice(str(draft.id))
        assert "$600.00, to pay by January 21, 2027." in mail.outbox[-1].alternatives[0][0]
        assert credit_left(invoice) == "0.00"

    def test_credit_of_invoices_they_cannot_open(self, invoice, pay, bakery, admin, by, person, web, monkeypatch):
        """They see that it can come off, and not how much."""
        pay(invoice, "1200")
        made = admin.make_budget([{"name": "Design", "billing": "fixed", "price": "800"}], project_id=str(web.id))
        draft = draft_with(bakery, "800.00", by=by, budget=Budget.objects.get(pk=made["id"]))
        path = f"invoices/{draft.id}/"
        rendered = []

        def draw(workspace, name, content, **options):
            rendered.append(content)
            return b"%PDF"

        monkeypatch.setattr("plane.app.views.billing.send.render_pdf", draw)
        mia = person(money="own", projects=[web])
        Budget.objects.filter(pk=made["id"]).update(owner=mia.user)
        for reader, shows in ((admin, True), (mia, False)):
            found = reader.ok("get", path)
            assert found["may_use_credit"] is True
            assert reader.call("get", f"{path}pdf/").status_code == 200
            for content in (found["content"], rendered.pop()):
                assert [key in content for key in ("credit_used", "to_pay")] == [shows, shows]
        assert admin.ok("patch", path, {"version": 1, "uses_credit": False})["may_use_credit"] is False

    def test_all_of_it_from_credit(self, invoice, pay, bakery, admin, by):
        pay(invoice, "2000")
        draft = draft_with(bakery, "800.00", by=by)
        found = sent(admin, {"id": str(draft.id), "version": 1, "total": "800.00"})
        assert (found["content"]["to_pay"], found["state"]) == ("0.00", "paid")
        deliver_invoice(str(draft.id))
        assert "nothing to pay" in mail.outbox[-1].alternatives[0][0]
        assert credit_left(invoice) == "200.00"

    def test_credit_stays_when_they_say_so(self, invoice, pay, bakery, admin, by):
        pay(invoice, "1200")
        draft = draft_with(bakery, "800.00", by=by)
        path = f"invoices/{draft.id}/"
        assert get(admin, {"id": str(draft.id)})["uses_credit"] is True
        found = admin.ok("patch", path, {"version": 1, "uses_credit": False})
        assert found["uses_credit"] is False and "credit_used" not in found["content"]
        assert found["client_credit"] == "200.00"
        found = sent(admin, found)
        assert "credit_used" not in found["content"] and found["still_to_pay"] == "800.00"
        assert credit_left(invoice) == "200.00"

    def test_an_invoice_without_credit_says_nothing_about_it(self, invoice):
        assert not {"credit_used", "to_pay"} & set(invoice.content)

    def test_credit_on_a_scheduled_invoice(self, invoice, pay, bakery, admin, by, clock):
        pay(invoice, "1200")
        draft = draft_with(bakery, "800.00", by=by)
        answer = sending(admin, {"id": str(draft.id), "version": 1, "total": "800.00"}, send_on="2026-12-24")
        assert answer.status_code == 200, answer.data
        clock("2026-12-24T09:00")
        send_scheduled_invoices()
        found = Invoice.objects.get(pk=draft.id)
        assert (found.content["credit_used"], where(found)) == ("200.00", ("600.00", "partly_paid"))

    def test_an_invoice_that_replaces_another_takes_no_credit(self, invoice, pay, admin, by):
        """What was paid on the old one moves over already."""
        pay(invoice, "1200")
        fix = admin.ok("post", f"invoices/{invoice.id}/fix/")
        assert "credit_used" not in fix["content"]
        found = sent(admin, fix)
        assert (found["still_to_pay"], credit_left(invoice)) == ("0.00", "200.00")
        assert Payment.objects.filter(invoice=fix["id"], kind="credit_used").count() == 1

    @pytest.mark.parametrize(
        "paid, to_pay, text",
        [
            ("1000", "0.00", "$1,000.00, already paid. There's nothing to pay."),
            ("400", "600.00", "$600.00, to pay by January 21, 2027."),
        ],
    )
    def test_the_new_invoice_says_what_was_paid_before(self, invoice, pay, admin, paid, to_pay, text):
        pay(invoice, paid)
        found = sent(admin, admin.ok("post", f"invoices/{invoice.id}/fix/"))
        content = found["content"]
        assert (content["total"], content["to_pay"], found["still_to_pay"]) == ("1000.00", to_pay, to_pay)
        assert content["credit_used"] == f"{paid}.00"
        assert Payment.objects.filter(invoice=found["id"], kind="credit_used").count() == 1
        deliver_invoice(found["id"])
        body = unescape(mail.outbox[-1].alternatives[0][0])
        assert f"{text} It takes the place of invoice {invoice.number}, which is credited." in body

    def test_money_sent_back_from_a_credit_note_has_its_answer(self, invoice, pay, credit):
        pay(invoice, "1000")
        credit(invoice, "200", money_over="refund")
        refund = Payment.objects.get(invoice=invoice, kind="refund")
        assert (refund.answer, where(invoice), open_question(invoice)) == ("credit", ("0.00", "paid"), None)
        # As the first part of Billing wrote it
        Payment.objects.filter(pk=refund.pk).update(answer="", how="")
        assert open_question(invoice) is None


class TestPaidOn:
    def test_the_day_of_the_last_payment(self, invoice, pay, by):
        pay(invoice, "400", date=date(2026, 12, 20))
        assert Invoice.objects.get(pk=invoice.pk).paid_on is None
        last = pay(invoice, "600", date=date(2026, 12, 21))
        assert Invoice.objects.get(pk=invoice.pk).paid_on == date(2026, 12, 21)
        assert RecordActivity.objects.filter(record_id=invoice.pk, verb="paid").count() == 1
        remove_payment(last, by=by)
        assert Invoice.objects.get(pk=invoice.pk).paid_on is None
        pay(invoice, "600")
        assert RecordActivity.objects.filter(record_id=invoice.pk, verb="paid").count() == 2

    def test_credited_isnt_paid(self, invoice, credit):
        credit(invoice, "1000")
        assert Invoice.objects.get(pk=invoice.pk).paid_on is None
        assert not RecordActivity.objects.filter(record_id=invoice.pk, verb="paid").exists()


def money(person, invoice, method="get", data=None, path=""):
    return person.call(method, f"invoices/{invoice.id}/payments/{path}", data)


def typed(amount="400.00", **fields):
    return {"kind": "payment", "amount": amount, "date": "2026-12-22", "how": "transfer", **fields}


class TestByHand:
    def test_what_it_answers(self, admin, invoice):
        answer = money(admin, invoice, "post", typed(note="Statement 12"))
        assert answer.status_code == 201
        [row] = answer.data.pop("payments")
        assert answer.data == {
            **{"currency": "USD", "total": "1000.00", "credited": "0.00", "left": "600.00", "state": "partly_paid"},
            **{"client_credit": "0.00", "can_record": True, "question": None},
            "online": {"is_ready": False, "is_open": False, "on_its_way": None},
        }
        assert row == {
            **{"id": row["id"], "kind": "payment", "amount": "400.00", "date": "2026-12-22", "how": "transfer"},
            **{"state": "done", "note": "Statement 12", "typed_by": "Tess Hill", "answer": "", "can_change": True},
            **{"can_answer": False, "is_promised": False, "is_dispute": False, "stripe_url": None},
        }
        assert money(admin, invoice).data["payments"] == [row]

    def test_part_and_the_rest_written_off(self, admin, sent_invoice):
        invoice = sent_invoice(total="1210.37")
        data = typed("1210.00", write_off_rest=True, note="Rounding")
        found = money(admin, invoice, "post", data).data
        assert (found["left"], found["state"]) == ("0.00", "paid")
        assert [(row["kind"], row["amount"]) for row in found["payments"]] == [
            *(("payment", "1210.00"), ("written_off", "0.37")),
        ]

    def test_too_much_becomes_credit(self, admin, invoice):
        found = money(admin, invoice, "post", typed("1200")).data
        assert (found["left"], found["client_credit"]) == ("0.00", "200.00")
        assert [row["kind"] for row in found["payments"]] == ["payment", "moved_to_credit"]
        assert [row["can_change"] for row in found["payments"]] == [True, False]

    def test_a_draft_takes_no_payment(self, admin, bakery, by, ready):
        draft = draft_with(bakery, by=by)
        assert admin.refused("post", f"invoices/{draft.id}/payments/", typed())[0] == "Send this invoice first."
        assert money(admin, draft).status_code == 400

    def test_a_credit_note_takes_no_payment(self, admin, invoice, credit):
        note = credit(invoice, "200")
        assert admin.refused("post", f"invoices/{note.id}/payments/", typed())[0] == (
            "A credit note isn't paid. Record it on the invoice."
        )

    def test_correcting_keeps_the_history(self, admin, invoice):
        [row] = money(admin, invoice, "post", typed()).data["payments"]
        found = money(admin, invoice, "patch", {"amount": "450.00", "how": "cash"}, f"{row['id']}/").data
        assert (found["left"], found["payments"][0]["how"]) == ("550.00", "cash")
        rows = RecordActivity.objects.filter(record_id=invoice.pk, verb="payment_changed")
        changes = {row.field: (row.old_value, row.new_value, row.is_money) for row in rows}
        assert changes == {"amount": ("400.00", "450.00", True), "how": ("transfer", "cash", False)}

    def test_removing_one_brings_the_amount_back(self, admin, invoice):
        [row] = money(admin, invoice, "post", typed("1000")).data["payments"]
        answer = money(admin, invoice, "delete", path=f"{row['id']}/")
        assert (answer.status_code, answer.data["left"], answer.data["payments"]) == (200, "1000.00", [])
        [activity] = RecordActivity.objects.filter(record_id=invoice.pk, verb="payment_removed")
        assert (activity.old_value, activity.is_money, activity.actor) == ("1000.00", True, admin.user)

    def test_stripes_payments_stay_as_they_are(self, admin, invoice, pay):
        payment = pay(invoice, "400")
        Payment.objects.filter(pk=payment.pk).update(stripe_id="pi_1", how="card")
        text = "This payment came through Stripe. Refund it there, and it shows up here."
        path = f"invoices/{invoice.id}/payments/{payment.id}/"
        assert admin.refused("patch", path, {"amount": "1"})[0] == text
        assert admin.refused("delete", path)[0] == text
        [row] = money(admin, invoice).data["payments"]
        assert (row["can_change"], row["typed_by"]) == (False, None)
        assert row["stripe_url"] == "https://dashboard.stripe.com/payments/pi_1"

    def test_what_moves_by_itself_stays(self, admin, invoice, pay):
        pay(invoice, "1200")
        moved = Payment.objects.get(kind="moved_to_credit")
        path = f"invoices/{invoice.id}/payments/{moved.id}/"
        text = "This follows from the payments. Change the payment it came from."
        assert admin.refused("patch", path, {"amount": "1"})[0] == text
        assert admin.refused("delete", path)[0] == text

    @pytest.mark.parametrize(
        "data, text, field",
        [
            (typed("0"), "Fill in an amount above 0.", "amount"),
            (typed("-5"), "Fill in an amount above 0.", "amount"),
            (typed(date="2026-12-24"), "The date can't be in the future.", "date"),
            (typed(kind="refund"), "Bakery paid $300.00, so you can't give back more than that.", "amount"),
            (typed("700.1", kind="written_off", note="x"), "There's $700.00 left. You can't write off more.", "amount"),
            (typed("1", kind="written_off"), "Say why you're writing this off.", "note"),
            (typed("1", write_off_rest=True), "Say why you're writing this off.", "note"),
            (typed(how=""), "Say how it was paid.", "how"),
            (typed(kind="credit_used"), None, "kind"),
            (typed("1.234"), None, "amount"),
        ],
    )
    def test_every_refusal(self, admin, invoice, pay, data, text, field):
        pay(invoice, "300")
        found = admin.refused("post", f"invoices/{invoice.id}/payments/", data)
        assert found == (text or found[0], field)
        assert Payment.objects.count() == 1

    def test_yen_has_no_cents(self, admin, sent_invoice):
        invoice = sent_invoice(total="10000", currency="JPY")
        found = admin.refused("post", f"invoices/{invoice.id}/payments/", typed("10.50"))
        assert found == ("Yen has no cents. Fill in a whole amount.", "amount")
        found = money(admin, invoice, "post", typed("10")).data
        assert (found["left"], found["total"]) == ("9990", "10000")

    def test_correcting_checks_the_same(self, admin, invoice):
        [row] = money(admin, invoice, "post", typed("1000")).data["payments"]
        money(admin, invoice, "post", typed("600", kind="refund", answer="to_pay"))
        path = f"invoices/{invoice.id}/payments/{row['id']}/"
        text = "$600.00 of it went back to Bakery already, so it can't be less than that."
        assert admin.refused("patch", path, {"amount": "500"}) == (text, "amount")
        assert admin.refused("delete", path)[0] == text
        refund = money(admin, invoice).data["payments"][1]
        path = f"invoices/{invoice.id}/payments/{refund['id']}/"
        assert admin.refused("patch", path, {"amount": "1000.01"})[1] == "amount"

    def test_the_question(self, admin, invoice, pay, credit):
        pay(invoice, "1000")
        credit(invoice, "200", money_over="credit")
        found = money(admin, invoice, "post", typed("500", kind="refund")).data
        refund = next(row for row in found["payments"] if row["kind"] == "refund")
        assert found["question"] == {
            **{"payment_id": refund["id"], "amount": "500.00", "is_dispute": False, "credit": "200.00"},
            **{"left_after_credit": "300.00", "left_after_to_pay": "500.00"},
        }
        assert Invoice.objects.get(pk=invoice.pk).reminders_paused == "refund"
        path = f"{refund['id']}/answer/"
        found = money(admin, invoice, "post", {"answer": "credit"}, path).data
        assert (found["left"], found["question"], found["client_credit"]) == ("300.00", None, "0.00")
        assert Invoice.objects.get(pk=invoice.pk).reminders_paused == ""
        # They can think again
        found = money(admin, invoice, "post", {"answer": "to_pay"}, path).data
        assert (found["left"], found["client_credit"]) == ("500.00", "200.00")
        assert admin.refused("post", f"invoices/{invoice.id}/payments/{path}", {"answer": "maybe"})[1] == "answer"

    def test_answered_right_away(self, admin, invoice, pay):
        pay(invoice, "1000")
        found = money(admin, invoice, "post", typed("200", kind="refund", answer="to_pay")).data
        assert (found["left"], found["question"]) == ("200.00", None)
        assert Invoice.objects.get(pk=invoice.pk).reminders_paused == ""

    def test_only_a_refund_has_an_answer(self, admin, invoice, pay):
        payment = pay(invoice, "100")
        path = f"invoices/{invoice.id}/payments/{payment.id}/answer/"
        assert admin.refused("post", path, {"answer": "credit"})[0] == "Only money that went back needs an answer."

    def test_using_credit(self, admin, invoice, pay, bakery, by):
        draft = draft_with(bakery, "800.00", by=by, uses_credit=False)
        other = send_draft(draft, by=by)
        pay(invoice, "1200")
        path = f"invoices/{other.id}/use-credit/"
        assert admin.refused("post", path, {"amount": "200.01"}) == ("Bakery has $200.00 in credit.", "amount")
        found = admin.ok("post", path, {"amount": "150"})
        assert (found["left"], found["client_credit"]) == ("650.00", "50.00")
        pay(invoice, "5000")
        assert admin.refused("post", path, {"amount": "700"})[0] == "There's $650.00 left to pay."

    def test_credit_that_was_used_can_be_taken_off_again(self, admin, invoice, pay, bakery, by):
        other = send_draft(draft_with(bakery, "800.00", by=by, uses_credit=False), by=by)
        pay(invoice, "1200")
        found = admin.ok("post", f"invoices/{other.id}/use-credit/", {"amount": "200"})
        [row] = found["payments"]
        assert (row["kind"], row["can_change"]) == ("credit_used", True)
        found = admin.ok("delete", f"invoices/{other.id}/payments/{row['id']}/")
        assert (found["left"], found["client_credit"]) == ("800.00", "200.00")


class TestWho:
    @pytest.fixture
    def theirs(self, person, web, sent_invoice):
        """Mia looks after one budget. One invoice is about that, and one about a budget of someone else too."""
        mia = person(money="own", projects=[web], name="Mia")
        mine = Budget.objects.get(pk=mia.make_budget([{"name": "x"}], project_id=str(web.id))["id"])
        return mia, sent_invoice(budget=mine)

    def test_who_may(self, theirs, person, web, pay, admin):
        mia, invoice = theirs
        payment = pay(invoice, "100")
        found = money(mia, invoice)
        assert (found.status_code, found.data["left"], found.data["can_record"]) == (200, "900.00", False)
        assert found.data["payments"][0]["can_change"] is False
        writes = [
            ("post", f"invoices/{invoice.id}/payments/", typed()),
            ("patch", f"invoices/{invoice.id}/payments/{payment.id}/", {"amount": "1"}),
            ("delete", f"invoices/{invoice.id}/payments/{payment.id}/", None),
            ("post", f"invoices/{invoice.id}/payments/{payment.id}/answer/", {"answer": "credit"}),
            ("post", f"invoices/{invoice.id}/use-credit/", {"amount": "1"}),
        ]
        for call in writes:
            assert mia.call(*call).status_code == 403, call
        shared = Invoice.objects.exclude(pk=invoice.pk).first()
        assert shared is None
        for someone in (person(projects=[web]), person(role=5, projects=[web])):
            for call in [("get", f"invoices/{invoice.id}/payments/", None), *writes]:
                assert someone.call(*call).status_code in (403, 404), call
        everything = person(money="all")
        assert money(everything, invoice, "post", typed()).status_code == 201

    def test_a_shared_invoice(self, theirs, invoice, admin, web):
        mia, _ = theirs
        assert money(mia, invoice).status_code == 404

    def test_another_workspace(self, invoice, pay, admin):
        payment = pay(invoice, "100")
        owner = UserFactory()
        other = WorkspaceFactory(name="Elsewhere", slug="elsewhere", owner=owner)
        WorkspaceMemberFactory(workspace=other, member=owner, role=20)
        turn_on(other, "billing")
        them = Person(owner, base="/api/workspaces/elsewhere")
        for call in (
            ("get", f"invoices/{invoice.id}/payments/", None),
            ("post", f"invoices/{invoice.id}/payments/", typed()),
            ("patch", f"invoices/{invoice.id}/payments/{payment.id}/", {"amount": "1"}),
            ("delete", f"invoices/{invoice.id}/payments/{payment.id}/", None),
            ("post", f"invoices/{invoice.id}/payments/{payment.id}/answer/", {"answer": "credit"}),
            ("post", f"invoices/{invoice.id}/use-credit/", {"amount": "1"}),
        ):
            assert them.call(*call).status_code == 404, call
        assert Payment.objects.get().amount == 100

    def test_a_payment_of_another_invoice(self, invoice, sent_invoice, pay, admin, make_client):
        payment, other = pay(invoice, "100"), sent_invoice(client=self._lumen(make_client))
        for method, path, data in (
            ("patch", f"{payment.id}/", {"amount": "1"}),
            ("delete", f"{payment.id}/", None),
            ("post", f"{payment.id}/answer/", {"answer": "credit"}),
            ("delete", f"{uuid4()}/", None),
        ):
            assert money(admin, other, method, data, path).status_code == 404

    @staticmethod
    def _lumen(make_client):
        lumen = make_client("Lumen")
        with_details(lumen)
        return lumen

    def test_credit_of_one_client_never_pays_for_another(self, invoice, pay, sent_invoice, make_client, admin):
        pay(invoice, "5000")
        other = sent_invoice(client=self._lumen(make_client))
        assert money(admin, other).data["client_credit"] == "0.00"
        found = admin.refused("post", f"invoices/{other.id}/use-credit/", {"amount": "1"})
        assert found[0] == "Lumen has no credit."


def at_once(*jobs):
    """Do these at the same moment, each with its own connection. Answers what each gave, or the error."""
    barrier, found = Barrier(len(jobs)), [None] * len(jobs)

    def run(index, job):
        try:
            barrier.wait()
            found[index] = job()
        except Exception as error:
            found[index] = error
        finally:
            connection.close()

    threads = [Thread(target=run, args=pair) for pair in enumerate(jobs)]
    for thread in threads:
        thread.start()
    for thread in threads:
        thread.join(timeout=30)
    assert not any(thread.is_alive() for thread in threads), "They wait for each other"
    return found


@pytest.mark.django_db(transaction=True)
class TestAtTheSameMoment:
    def test_two_people_record_at_once(self, invoice, admin):
        answers = at_once(*[lambda: money(Person(admin.user), invoice, "post", typed("1000"))] * 2)
        assert [answer.status_code for answer in answers] == [201, 201]
        assert Payment.objects.filter(kind="payment").count() == 2
        assert (where(invoice), credit_left(invoice)) == (("0.00", "paid"), "1000.00")

    def test_two_uses_of_the_same_credit_at_once(self, invoice, pay, bakery, by):
        others = [send_draft(draft_with(bakery, "800.00", by=by, uses_credit=False), by=by) for _ in range(2)]
        pay(invoice, "1200")

        def use(other):
            with money_lock(other.client_id):
                return use_credit(other, D(200), by=by)

        found = at_once(*[lambda other=other: use(other) for other in others])
        assert sorted(row is None for row in found) == [False, True], found
        assert credit_left(invoice) == "0.00"

    def test_sending_and_recording_at_once(self, invoice, bakery, by, pay):
        draft = draft_with(bakery, "800.00", by=by)
        found = at_once(lambda: send_draft(draft, by=by), lambda: pay(invoice, "1200"))
        assert not [error for error in found if isinstance(error, Exception)], found
        # Whoever was first, nothing is lost
        assert where(invoice) == ("0.00", "paid")
        assert left_to_pay(Invoice.objects.get(pk=draft.pk)) + 200 == 800 + credit_of(invoice.client_id, "USD")
