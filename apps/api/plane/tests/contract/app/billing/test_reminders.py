# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Reminders: the emails clients get about an invoice that's still open, and everything that keeps one from going.

The invoice is $1,000.00, due on Friday, January 15, 2027, and the client is in New York.
"""

import smtplib
from datetime import date
from decimal import Decimal as D

import pytest
from django.core import mail

from plane.bgtasks import client_portal_task
from plane.bgtasks.invoice_task import send_scheduled_invoices
from plane.bgtasks.reminders_task import send_reminders
from plane.db.models import (
    ClientCompany,
    ClientContact,
    Invoice,
    InvoiceReminder,
    Payment,
    RecordActivity,
    ReminderPlan,
)
from plane.tests.contract.app.billing.conftest import draft_with, send_draft, sending, with_details
from plane.tests.contract.app.billing.test_drafts import get
from plane.tests.contract.app.billing.test_payment_account import southside  # noqa: F401 -- a fixture
from plane.tests.contract.app.billing.test_payments import at_once
from plane.utils.invoice_credits import CreditPick, make_credit
from plane.utils.modules import turn_off, turn_on
from plane.utils.online_payments import start_payment
from plane.utils.payments import answer_refund, record_payment, remove_payment

pytestmark = [pytest.mark.contract, pytest.mark.django_db]

DUE = "2027-01-15"
# Monday, the reminder of one day after. New York is five hours behind
MONDAY, NINE = "2027-01-18", "2027-01-18T14:00"


@pytest.fixture(autouse=True)
def in_new_york(bakery, ready):
    ClientCompany.objects.filter(pk=bakery.pk).update(timezone="America/New_York")


@pytest.fixture
def invoice(sent_invoice):
    return sent_invoice(due_date=DUE)


@pytest.fixture
def run(clock, commit):
    """What runs by itself at this moment."""

    def at(moment):
        clock(moment)
        commit(send_reminders)
        found, mail.outbox[:] = list(mail.outbox), []
        return found

    return at


@pytest.fixture
def pay(admin):
    def record(invoice, amount="1000", kind="payment", on=date(2026, 12, 22), **fields):
        fields = {"how": "transfer", "date": on, "by": admin.user, **fields}
        return record_payment(invoice, kind=kind, amount=D(amount), **fields)

    return record


def states(invoice):
    rows = InvoiceReminder.objects.filter(invoice=invoice).order_by("days", "created_at")
    return [(row.days, str(row.on), row.state, row.reason) for row in rows]


def one(invoice, days=1):
    row = InvoiceReminder.objects.get(invoice=invoice, days=days)
    return row.state, row.reason


def path(invoice):
    return f"invoices/{invoice.id}/reminders/"


class TestWhen:
    def test_nine_in_the_morning_in_new_york(self, invoice, run):
        assert run("2027-01-12T13:59") == []
        [email] = run("2027-01-12T14:00")
        assert email.to == ["books@bakery.test"]
        assert email.subject == "Invoice INV-0001 is due on January 15"
        assert run("2027-01-12T14:15") == []
        [email] = run(NINE)
        assert email.subject == "Invoice INV-0001 was due on January 15"
        assert "Invoice INV-0001 was due on January 15, and $1,000.00 is still open." in email.body
        assert f"/portal/northside/invoice/{invoice.link_token}" in email.body
        assert states(invoice) == [
            (-3, "2027-01-12", "sent", ""),
            (1, MONDAY, "sent", ""),
            (7, "2027-01-22", "planned", ""),
            (14, "2027-01-29", "planned", ""),
        ]
        row = InvoiceReminder.objects.get(days=1)
        assert (row.amount, row.by, row.subject) == (D(1000), None, "Invoice INV-0001 was due on January 15")

    @pytest.mark.parametrize(
        "timezone, before, at",
        [
            ("Australia/Sydney", "2027-01-17T21:59", "2027-01-17T22:00"),
            ("Asia/Kolkata", "2027-01-18T03:15", "2027-01-18T03:30"),
            # Without one of their own it's the workspace's, which is UTC here
            ("", "2027-01-18T08:59", "2027-01-18T09:00"),
        ],
    )
    def test_everyone_has_their_own_nine(self, bakery, sent_invoice, run, timezone, before, at):
        ClientCompany.objects.filter(pk=bakery.pk).update(timezone=timezone)
        invoice = sent_invoice(due_date=DUE)
        InvoiceReminder.objects.filter(days=-3).delete()
        assert run(before) == []
        assert len(run(at)) == 1
        assert one(invoice) == ("sent", "")

    def test_a_morning_that_passed(self, invoice, run):
        """Nothing ran on that day. It isn't sent in the afternoon, or a day later."""
        assert run("2027-01-12T17:01") == []
        assert one(invoice, -3) == ("planned", "")
        assert run("2027-01-13T14:00") == []
        assert one(invoice, -3) == ("skipped", "passed")

    def test_after_a_weekend_there_is_one_email(self, bakery, sent_invoice, run, pay):
        """Three invoices were due on days that make a Monday of it."""
        invoices = [
            sent_invoice(total=total, due_date=due)
            for total, due in (
                ("100", "2027-01-15"),
                ("200", "2027-01-16"),
                ("300", "2027-01-17"),
                ("400", "2027-01-15"),
            )
        ]
        InvoiceReminder.objects.filter(days=-3).delete()
        pay(invoices[3], "400")
        [email] = run(NINE)
        numbers = [number for number in ("INV-0001", "INV-0002", "INV-0003", "INV-0004") if number in email.body]
        assert numbers == ["INV-0001", "INV-0002", "INV-0003"]
        assert "Also open:" in email.body and "$200.00" in email.body and "$300.00" in email.body
        assert f"/invoice/{invoices[1].link_token}" in email.body
        assert [one(invoice)[0] for invoice in invoices] == ["sent", "sent", "sent", "skipped"]

    def test_what_is_kept_of_a_shared_email(self, admin, sent_invoice, run):
        """Whoever has the link opens the invoice, so it's in no list."""
        first, second = (sent_invoice(total=total, due_date=DUE) for total in ("100", "200"))
        InvoiceReminder.objects.filter(days=-3).delete()
        [email] = run(NINE)
        assert email.subject == InvoiceReminder.objects.get(invoice=first, state="sent").subject
        row = InvoiceReminder.objects.get(invoice=second, state="sent")
        assert (row.subject, row.text) == (email.subject.replace("INV-0001", "INV-0002"), "INV-0002, $200.00")
        # As it was kept before
        origin = "https://agency.test"
        InvoiceReminder.objects.filter(pk=row.pk).update(
            text=f"INV-0002, $200.00: {origin}/portal/northside/invoice/{second.link_token}"
        )
        found = admin.ok("get", path(second))
        assert "INV-0002, $200.00" in str(found) and second.link_token not in str(found)

    def test_two_steps_on_one_day(self, admin, bakery, sent_invoice, run):
        """The firmest goes out."""
        plan = admin.ok("get", "reminder-plans/")["plans"][0]
        steps = [{**plan["steps"][0], "days": 1}, {**plan["steps"][3], "days": 2}]
        admin.ok("patch", f"reminder-plans/{plan['id']}/", {"steps": steps})
        invoice = sent_invoice(due_date=DUE)
        [email] = run(NINE)
        assert email.subject == "Please pay invoice INV-0001"
        assert (one(invoice, 1), one(invoice, 2)) == (("skipped", "passed"), ("sent", ""))

    def test_one_a_day(self, admin, invoice, run, clock):
        clock("2027-01-18T13:00")
        admin.ok("post", path(invoice), {"action": "send_now", "subject": "Hello", "text": "A word about {number}"})
        assert mail.outbox.pop().subject == "Hello"
        assert run(NINE) == []
        assert InvoiceReminder.objects.get(days=1).on == date(2027, 1, 19)
        assert len(run("2027-01-19T14:00")) == 1

    def test_scheduled_invoices_get_theirs(self, admin, bakery, commit, clock):
        draft = get(admin, {"id": draft_with(bakery, by=admin.user).id})
        assert sending(admin, draft, due_date=DUE, send_on="2027-01-04").status_code == 200
        assert not InvoiceReminder.objects.exists()
        clock("2027-01-04T10:00")
        commit(send_scheduled_invoices)
        assert [days for days, *_ in states(Invoice.objects.get())] == [-3, 1, 7, 14]


class TestStillOpen:
    """No client hears about an invoice that was paid before that minute."""

    def test_paid_a_minute_before(self, invoice, run, pay, clock):
        clock("2027-01-18T13:59")
        pay(invoice)
        assert run(NINE) == []
        assert one(invoice) == ("skipped", "paid")

    def test_the_amount_is_todays(self, invoice, run, pay):
        pay(invoice, "400")
        assert "$600.00 is still open" in run(NINE)[0].body

    def test_on_its_way_credited_and_paused(self, admin, sent_invoice, bakery, run):
        waits, credited, paused = [sent_invoice(due_date=DUE) for _ in range(3)]
        Payment.objects.create(
            **{"workspace": waits.workspace, "invoice": waits, "kind": "payment", "amount": 1000},
            **{"date": date(2027, 1, 17), "how": "bank_debit", "state": "waiting"},
        )
        note = make_credit(credited.id, [CreditPick(credited.lines.get().id, D(1000))], by=admin.user)
        send_draft(note, by=admin.user, total=-1000)
        admin.ok("post", path(paused), {"action": "pause"})
        assert run(NINE) == []
        found = [one(invoice)[1] for invoice in (waits, credited, paused)]
        assert found == ["on_its_way", "credited", "paused"]

    def test_a_removed_payment(self, admin, invoice, run, pay):
        """Paid before the second one, and removed before the third."""
        payment = pay(invoice)
        assert run(NINE) == [] and run("2027-01-22T14:00") == []
        remove_payment(payment, by=admin.user)
        assert run("2027-01-23T14:00") == []
        assert (one(invoice, 7), len(run("2027-01-29T14:00"))) == (("skipped", "paid"), 1)

    @pytest.mark.parametrize("answer, emails", [("to_pay", 1), ("credit", 0)])
    def test_a_refund_waits_for_the_answer(self, admin, invoice, run, pay, answer, emails):
        pay(invoice)
        refund = pay(invoice, "200", kind="refund")
        assert run(NINE) == []
        assert one(invoice) == ("skipped", "paused")
        note = make_credit(invoice.id, [CreditPick(invoice.lines.get().id, D(200))], by=admin.user)
        if answer == "credit":
            send_draft(note, by=admin.user, total=-200, money_over="credit")
        else:
            answer_refund(Payment.objects.get(pk=refund.pk), answer, by=admin.user)
        assert len(run("2027-01-22T14:00")) == emails

    @pytest.fixture
    def page(self, invoice, account, stripe, clock):
        """The client opened a page to pay on, and this is its number at Stripe."""

        def opened(moment):
            clock(moment)
            return start_payment(invoice, amount=None, back_to="/portal").rsplit("/", 1)[1]

        return opened

    def test_paid_at_stripe_and_we_did_not_hear_yet(self, invoice, page, stripe, run):
        stripe.pay(page("2027-01-18T13:20"))
        assert run(NINE) == []
        assert one(invoice) == ("skipped", "paid")

    def test_someone_is_paying_right_now(self, invoice, page, run):
        page("2027-01-18T13:50")
        assert run(NINE) == []
        assert one(invoice) == ("planned", "")
        assert len(run("2027-01-18T14:21")) == 1

    def test_someone_was_paying_all_morning(self, invoice, page, run):
        page("2027-01-18T16:50")
        assert run("2027-01-18T17:00") == []
        assert InvoiceReminder.objects.get(days=1).on == date(2027, 1, 19)

    def test_stripe_does_not_answer(self, invoice, page, stripe, run):
        """Then nobody knows if it was paid."""
        page("2027-01-18T13:00")
        stripe.trouble = "down"
        assert run(NINE) == []
        assert one(invoice) == ("planned", "")
        assert len(run("2027-01-18T14:15")) == 1

    @pytest.mark.django_db(transaction=True)
    def test_paid_while_the_job_runs(self, invoice, pay, clock, monkeypatch):
        """The payment waits until the email went, or there's no email."""
        InvoiceReminder.objects.filter(days=-3).delete()
        clock(NINE)
        order, real = [], client_portal_task._send
        monkeypatch.setattr(
            "plane.utils.reminders._send", lambda *args, **fields: (order.append("email"), real(*args, **fields))
        )

        def paid():
            pay(invoice)
            order.append("paid")

        assert at_once(send_reminders, paid) == [None, None]
        assert order in (["email", "paid"], ["paid"])

    @pytest.mark.django_db(transaction=True)
    def test_two_workers(self, invoice, clock):
        InvoiceReminder.objects.filter(days=-3).delete()
        clock(NINE)
        assert at_once(send_reminders, send_reminders) == [None, None]
        assert len(mail.outbox) == 1


class TestTheEmail:
    @pytest.fixture
    def sends(self, monkeypatch):
        """Each try to send, and what goes wrong with it."""
        tried, trouble = [], {}

        def send(emails, *args, **fields):
            tried.append((emails[0], fields["timeout"]))
            if emails[0] in trouble:
                raise trouble[emails[0]]

        monkeypatch.setattr("plane.utils.reminders._send", send)
        return tried, trouble

    def test_mail_that_hangs(self, invoice, run, sends):
        tried, trouble = sends
        trouble["books@bakery.test"] = TimeoutError()
        run(NINE)
        assert (tried, one(invoice)) == ([("books@bakery.test", 10)], ("planned", ""))
        trouble.clear()
        run("2027-01-18T14:15")
        assert one(invoice) == ("sent", "")

    def test_the_timeout_reaches_the_mail_server(self, ws, monkeypatch):
        found, real = [], client_portal_task.get_connection
        monkeypatch.setattr(
            client_portal_task, "get_connection", lambda **fields: (found.append(fields["timeout"]), real())[1]
        )
        client_portal_task._send(["a@b.test"], ws, "/", "Hi", "Hi", "Hi", "Open", timeout=10)
        client_portal_task._send(["a@b.test"], ws, "/", "Hi", "Hi", "Hi", "Open")
        assert found == [10, None]

    def test_one_address_that_does_not_exist(self, bakery, invoice, run, sends):
        """The other one got it, so nobody gets it again."""
        ClientContact.objects.create(company=bakery, name="Ada", email="ada@bakery.test", handles_invoices=True)
        tried, trouble = sends
        trouble["ada@bakery.test"] = smtplib.SMTPRecipientsRefused({})
        run(NINE)
        run("2027-01-18T14:15")
        assert sorted(tried) == [("ada@bakery.test", 10), ("books@bakery.test", 10)]
        assert one(invoice) == ("sent", "")

    def test_braces_in_a_text(self, admin, invoice, clock):
        clock("2027-01-18T10:00")
        text = "{left.__class__} {x} {0} {number} {left} {due} {client}"
        admin.ok("post", path(invoice), {"action": "send_now", "subject": "{number}", "text": text})
        assert "{left.__class__} {x} {0} INV-0001 $1,000.00 January 15 Bakery" in mail.outbox[0].body

    def test_a_reply_reaches_the_owner(self, admin, invoice, run):
        [email] = run(NINE)
        assert "reply to this email" in email.body
        assert email.reply_to == [admin.user.email]

    def test_nobody_to_send_it_to(self, invoice, run, messages):
        ClientContact.objects.update(handles_invoices=False)
        assert run(NINE) == [] and run("2027-01-22T14:00") == []
        assert one(invoice) == ("skipped", "no_address")
        [message] = [message for message in messages if "remind" in message["subject"]]
        assert message["subject"] == "We couldn't remind Bakery about INV-0001"
        assert message["body"] == "Nobody there gets invoices yet. Add someone, and the next reminder goes out."

    def test_with_billing_off(self, ws, invoice, run):
        turn_off(ws, "billing")
        assert run(NINE) == []
        turn_on(ws, "billing")
        assert run("2027-01-19T14:00") == []
        assert one(invoice) == ("skipped", "passed")


class TestLookFirst:
    @pytest.fixture
    def waits(self, admin, sent_invoice):
        plan = admin.ok("get", "reminder-plans/")["plans"][0]
        admin.ok("patch", f"reminder-plans/{plan['id']}/", {"asks_first": True})
        invoice = sent_invoice(due_date=DUE)
        InvoiceReminder.objects.filter(days=-3).delete()
        return invoice

    def test_someone_looks_first(self, admin, waits, run, messages):
        assert run(NINE) == []
        [message] = messages
        assert message["subject"] == "A reminder for INV-0001 waits for you"
        found = admin.ok("get", "reminders/waiting/")
        row = InvoiceReminder.objects.get(days=1)
        assert found == {
            "results": [
                {
                    **{"id": str(row.id), "invoice_id": str(waits.id), "number": "INV-0001", "client_name": "Bakery"},
                    **{"left": "1000.00", "currency": "USD", "days": 1},
                    "subject": "Invoice INV-0001 was due on January 15",
                    "text": "Invoice INV-0001 was due on January 15, and $1,000.00 is still open. "
                    "Could you have a look? If something's not right, reply to this email.",
                }
            ],
            "total": 1,
        }
        admin.ok("post", f"{path(waits)}{row.id}/", {"action": "send"})
        row.refresh_from_db()
        assert (len(mail.outbox), row.state, row.by) == (1, "sent", admin.user)
        assert admin.ok("get", "reminders/waiting/")["total"] == 0

    def test_the_next_one_takes_its_place(self, waits, run):
        run(NINE)
        run("2027-01-22T14:00")
        assert (one(waits, 1), one(waits, 7)) == (("skipped", "passed"), ("waiting", ""))

    def test_paid_while_it_waited(self, admin, waits, run, pay):
        run(NINE)
        pay(waits)
        assert admin.ok("get", "reminders/waiting/")["total"] == 0
        row = InvoiceReminder.objects.get(days=1)
        answer = admin.call("post", f"{path(waits)}{row.id}/", {"action": "send"})
        assert (answer.status_code, answer.data["error"]) == (409, "This invoice has been paid already.")
        assert mail.outbox == []


class TestLate:
    def late(self):
        return RecordActivity.objects.filter(verb="late").count()

    def test_told_once(self, invoice, run):
        run("2027-01-15T23:00")
        assert self.late() == 0
        for hour in ("00:00", "00:15", "14:00"):
            run(f"2027-01-16T{hour}")
        assert self.late() == 1

    def test_paid_on_the_due_date(self, invoice, run, pay):
        pay(invoice)
        run("2027-01-16T10:00")
        assert self.late() == 0

    def test_an_old_one_is_not_told_anymore(self, invoice, run):
        run("2027-01-23T10:00")
        assert self.late() == 0

    @pytest.mark.django_db(transaction=True)
    def test_two_workers(self, invoice, clock):
        clock("2027-01-16T03:00")
        assert at_once(send_reminders, send_reminders) == [None, None]
        assert self.late() == 1


class TestThePage:
    def test_what_the_send_window_shows(self, admin, bakery):
        draft = draft_with(bakery, by=admin.user)
        found = admin.ok("get", f"{path(draft)}?date=2026-12-22&due_date={DUE}")
        assert [(row["days"], row["on"], row["state"]) for row in found["reminders"]] == [
            (-3, "2027-01-12", "planned"),
            (1, "2027-01-18", "planned"),
            (7, "2027-01-22", "planned"),
            (14, "2027-01-29", "planned"),
        ]
        assert found["addresses"] == ["books@bakery.test"]
        assert not InvoiceReminder.objects.exists()
        # Without dates it's what the draft would get today
        assert admin.ok("get", path(draft))["reminders"][0]["on"] == "2027-01-18"

    def test_after_it_was_sent(self, admin, invoice, run):
        run(NINE)
        found = admin.ok("get", path(invoice))
        assert (found["paused"], found["last_sent"], found["gets_reminders"]) == ("", MONDAY, True)
        assert [row["state"] for row in found["reminders"]] == ["skipped", "sent", "planned", "planned"]
        assert (found["reminders"][1]["amount"], found["reminders"][2]["amount"]) == ("1000.00", None)
        # As it would read now
        assert found["reminders"][0]["subject"] == "Invoice INV-0001 is due on January 15"
        assert found["reminders"][2]["subject"] == "Invoice INV-0001 is still open"
        assert "$1,000.00" in found["reminders"][2]["text"]
        # The words are filled in when it goes, so the amount is right at that moment
        assert found["now"]["subject"] == "Invoice {number} was due on {due}"

    def test_pause_and_go_on(self, admin, invoice, run):
        assert admin.ok("post", path(invoice), {"action": "pause"})["paused"] == "person"
        assert run("2027-01-12T14:00") == []
        assert admin.ok("post", path(invoice), {"action": "resume"})["paused"] == ""
        assert len(run(NINE)) == 1
        changes = RecordActivity.objects.filter(field="reminders_paused").order_by("created_at")
        assert [(row.old_value, row.new_value) for row in changes] == [(None, "person"), ("person", None)]

    def test_going_on_while_there_is_a_question(self, admin, invoice, pay):
        pay(invoice)
        pay(invoice, "200", kind="refund")
        assert admin.ok("get", path(invoice))["paused"] == "refund"
        answer = admin.call("post", path(invoice), {"action": "resume"})
        assert answer.status_code == 409
        assert answer.data["error"] == "Say what the refund was for first. Then reminders go on."
        admin.ok("post", path(invoice), {"action": "pause"})
        # The question is still there
        assert admin.ok("post", path(invoice), {"action": "resume"})["paused"] == "refund"

    def test_skip_one(self, admin, invoice, run):
        row = InvoiceReminder.objects.get(days=1)
        admin.ok("post", f"{path(invoice)}{row.id}/", {"action": "skip"})
        assert one(invoice) == ("skipped", "person")
        assert run(NINE) == []
        for action in ("skip", "send"):
            assert admin.call("post", f"{path(invoice)}{row.id}/", {"action": action}).status_code == 409

    def test_send_one_now(self, admin, invoice, pay, clock):
        clock("2027-01-20T18:00")
        data = {"action": "send_now", "subject": "Hello", "text": "Could you look?"}
        found = admin.ok("post", path(invoice), data)
        sent = next(row for row in found["reminders"] if row["state"] == "sent")
        assert (sent["days"], sent["on"], sent["amount"]) == (None, "2027-01-20", "1000.00")
        answer = admin.call("post", path(invoice), data)
        assert (answer.status_code, answer.data["error"]) == (409, "Bakery got a reminder for this invoice today.")
        assert len(mail.outbox) == 1
        clock("2027-01-21T18:00")
        ClientContact.objects.update(handles_invoices=False)
        answer = admin.call("post", path(invoice), data)
        assert (answer.status_code, answer.data["error"]) == (409, "Nobody at Bakery gets invoices yet.")
        pay(invoice)
        answer = admin.call("post", path(invoice), data)
        assert (answer.status_code, answer.data["error"]) == (409, "This invoice has been paid already.")

    def test_an_email_that_did_not_go(self, admin, invoice, monkeypatch):
        def down(*args, **fields):
            raise TimeoutError

        monkeypatch.setattr("plane.utils.reminders._send", down)
        answer = admin.call("post", path(invoice), {"action": "send_now", "subject": "Hello", "text": "Hi"})
        assert (answer.status_code, answer.data["error"]) == (
            502,
            "Our mail server didn't take it. Try again in a minute.",
        )
        assert not InvoiceReminder.objects.filter(days=None).exists()

    def test_what_is_refused(self, admin, invoice, bakery):
        draft = draft_with(bakery, by=admin.user)
        for action in ("pause", "send_now"):
            data = {"action": action, "subject": "Hi", "text": "Hi"}
            assert admin.refused("post", path(draft), data)[0] == "Send this invoice first."
        assert admin.call("post", path(invoice), {"action": "burn"}).status_code == 400
        bank = {"action": "send_now", "subject": "Hi", "text": "Pay to NL91 ABNA 0417 1643 00"}
        assert "bank details" in admin.refused("post", path(invoice), bank)[0]

    def test_an_address_in_the_wrong_place(self, admin, invoice, sent_invoice):
        """A reminder of one invoice isn't there on another."""
        other = sent_invoice(due_date=DUE)
        row = InvoiceReminder.objects.get(invoice=other, days=1)
        assert admin.call("post", f"{path(invoice)}{row.id}/", {"action": "skip"}).status_code == 404
        assert one(other) == ("planned", "")


STEP = {"days": 2, "subject": "Hi", "text": "Hi"}


class TestPlans:
    def plans(self, person):
        return person.ok("get", "reminder-plans/")["plans"]

    def test_the_plans(self, admin, bakery, make_client):
        [first] = self.plans(admin)
        assert (first["name"], first["is_default"], first["clients"]) == ("Standard", True, 1)
        lumen = make_client("Lumen")
        found = admin.ok("post", "reminder-plans/", {"name": "Firm", "steps": [STEP]})["plans"]
        firm = found[1]
        assert (firm["steps"], firm["is_default"], firm["clients"]) == ([STEP], False, 0)
        answer = admin.ok("patch", f"clients/{lumen.id}/reminders/", {"plan_id": firm["id"]})
        assert answer == {
            **{"plan_id": firm["id"], "gets_reminders": True, "timezone": "", "default_timezone": "UTC"},
        }
        assert [plan["clients"] for plan in self.plans(admin)] == [1, 1]
        # The default moves
        admin.ok("patch", f"reminder-plans/{firm['id']}/", {"is_default": True})
        assert [plan["is_default"] for plan in self.plans(admin)] == [False, True]
        text = "This is the plan everyone starts with. Make another one the default first."
        assert admin.refused("delete", f"reminder-plans/{firm['id']}/")[0] == text
        admin.ok("patch", f"reminder-plans/{first['id']}/", {"is_default": True})
        admin.ok("delete", f"reminder-plans/{firm['id']}/")
        assert admin.ok("get", f"clients/{lumen.id}/reminders/")["plan_id"] is None
        assert [plan["clients"] for plan in self.plans(admin)] == [2]

    def test_a_client_with_their_own_plan(self, admin, bakery, sent_invoice):
        firm = admin.ok("post", "reminder-plans/", {"name": "Firm", "steps": [STEP]})["plans"][-1]
        admin.ok("patch", f"clients/{bakery.id}/reminders/", {"plan_id": firm["id"]})
        invoice = sent_invoice(due_date=DUE)
        assert states(invoice) == [(2, MONDAY, "planned", "")]
        # What was sent before keeps what it had
        admin.ok("patch", f"reminder-plans/{firm['id']}/", {"steps": [{**STEP, "days": 9}]})
        assert states(invoice) == [(2, MONDAY, "planned", "")]

    def test_no_reminders_for_this_client(self, admin, bakery, invoice, sent_invoice, run):
        admin.ok("patch", f"clients/{bakery.id}/reminders/", {"gets_reminders": False})
        assert {(state, reason) for _, _, state, reason in states(invoice)} == {("skipped", "person")}
        later = sent_invoice(due_date=DUE)
        assert states(later) == [] and run(NINE) == []
        assert admin.ok("get", path(later))["gets_reminders"] is False

    def test_what_is_refused(self, admin, bakery):
        twice = "Two reminders are 7 days after the due date. Change one of them."
        for steps, text in (
            ([{**STEP, "days": 7}, {**STEP, "days": 7}], twice),
            ([{**STEP, "days": -3}] * 2, "Two reminders are 3 days before the due date. Change one of them."),
            ([{**STEP, "days": 1}] * 2, "Two reminders are 1 day after the due date. Change one of them."),
            ([{**STEP, "days": 0}] * 2, "Two reminders are on the due date. Change one of them."),
        ):
            assert admin.refused("post", "reminder-plans/", {"name": "Mine", "steps": steps})[0] == text
        for steps in ([], [{**STEP, "days": -31}], [{**STEP, "days": 121}], [{**STEP, "text": " "}]):
            assert admin.call("post", "reminder-plans/", {"name": "Mine", "steps": steps}).status_code == 400
        nine = [{**STEP, "days": days} for days in range(9)]
        assert admin.refused("post", "reminder-plans/", {"name": "Mine", "steps": nine})[0] == "Have up to 8 reminders."
        assert admin.refused("patch", f"clients/{bakery.id}/reminders/", {"timezone": "Mars/Base"})[1] == "timezone"
        [plan] = self.plans(admin)
        text = "Make another plan the default, and this one stops being it."
        assert admin.refused("patch", f"reminder-plans/{plan['id']}/", {"is_default": False})[0] == text


class TestWhoMay:
    def everything(self, invoice, client, plan, row):
        now = {"action": "send_now", "subject": "Hi", "text": "Hi"}
        return [
            ("post", "reminder-plans/", {"name": "Mine", "steps": [STEP]}),
            ("patch", f"reminder-plans/{plan}/", {"name": "Mine"}),
            ("delete", f"reminder-plans/{plan}/", None),
            ("patch", f"clients/{client.id}/reminders/", {"gets_reminders": False}),
            ("post", path(invoice), {"action": "pause"}),
            ("post", path(invoice), now),
            ("post", f"{path(invoice)}{row}/", {"action": "skip"}),
        ]

    @pytest.fixture
    def scene(self, admin, invoice, bakery):
        plan = admin.ok("get", "reminder-plans/")["plans"][0]["id"]
        return self.everything(invoice, bakery, plan, InvoiceReminder.objects.get(days=1).id)

    def test_each_role(self, scene, admin, person, web, invoice, bakery):
        reading = ("reminder-plans/", f"clients/{bakery.id}/reminders/", path(invoice), "reminders/waiting/")
        all_money = person(money="all", projects=[web])
        for address in reading:
            all_money.ok("get", address)
        own = person(money="own", projects=[web])
        own.ok("get", "reminder-plans/")
        own.ok("get", f"clients/{bakery.id}/reminders/")
        assert own.ok("get", "reminders/waiting/") == {"results": [], "total": 0}
        assert own.call("get", path(invoice)).status_code == 404
        for someone in (own, person(projects=[web]), person(role=5, projects=[web])):
            for method, address, data in scene:
                assert someone.call(method, address, data).status_code in (403, 404), (method, address)
        for someone in (person(projects=[web]), person(role=5, projects=[web])):
            for address in reading:
                assert someone.call("get", address).status_code == 403, address
        assert one(invoice) == ("planned", "") and mail.outbox == []

    def test_whoever_owns_all_its_budgets_reads_them(self, admin, person, web, bakery, sent_invoice):
        from plane.db.models import Budget

        mia = person(money="own", projects=[web], name="Mia")
        site = admin.make_budget([], project_id=str(web.id))
        Budget.objects.filter(pk=site["id"]).update(owner=mia.user)
        invoice = sent_invoice(due_date=DUE, budget=Budget.objects.get(pk=site["id"]))
        assert len(mia.ok("get", path(invoice))["reminders"]) == 4
        assert mia.call("post", path(invoice), {"action": "pause"}).status_code == 403

    def test_another_workspace(self, scene, southside, admin, bakery, invoice):  # noqa: F811
        for method, address, data in scene:
            if address != "reminder-plans/":
                assert southside.call(method, address, data).status_code == 404, address
        for address in (f"clients/{bakery.id}/reminders/", path(invoice)):
            assert southside.call("get", address).status_code == 404
        # A plan of theirs isn't one of ours
        theirs = southside.ok("get", "reminder-plans/")["plans"][0]["id"]
        assert admin.call("patch", f"clients/{bakery.id}/reminders/", {"plan_id": theirs}).status_code == 404
        assert ReminderPlan.objects.count() == 2
        assert southside.ok("get", "reminders/waiting/")["total"] == 0

    def test_two_clients(self, admin, invoice, make_client, sent_invoice, run):
        """Each client reads about their own invoices only."""
        lumen = make_client("Lumen")
        with_details(lumen)
        ClientCompany.objects.filter(pk=lumen.pk).update(timezone="America/New_York")
        other = sent_invoice(client=ClientCompany.objects.get(pk=lumen.pk), total="77.00", due_date=DUE)
        emails = {email.to[0]: email.body for email in run(NINE)}
        assert set(emails) == {"books@bakery.test", "books@lumen.test"}
        assert other.number not in emails["books@bakery.test"] and "77.00" not in emails["books@bakery.test"]
        assert invoice.number not in emails["books@lumen.test"] and "Bakery" not in emails["books@lumen.test"]
