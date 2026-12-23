# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Sending an invoice: one number, one email, and nothing on it changes afterwards."""

import json
import smtplib
from datetime import date
from decimal import Decimal
from unittest import mock

import pytest
from django.core import mail
from django.utils import timezone

from plane.bgtasks import invoice_task
from plane.bgtasks.invoice_task import deliver_invoice, finish_deliveries, send_scheduled_invoices
from plane.db.models import (
    BillingSettings,
    ClientCompany,
    ClientContact,
    Invoice,
    InvoiceEmail,
    InvoiceTime,
    Notification,
    NumberSeries,
    RecordActivity,
    SentDocument,
    Service,
    TaxRate,
    TimeEntry,
    Workspace,
    WorkspaceMember,
)
from plane.tests.contract.app.billing.conftest import HOUR, IBAN, sending, sent
from plane.tests.contract.app.billing.test_budget_invoiced import FIXED, HOURS, Books
from plane.tests.contract.app.billing.test_drafts import change, get, make, pick
from plane.tests.contract.app.test_document_app import PDF
from plane.utils.modules import turn_off, turn_on

pytestmark = [pytest.mark.contract, pytest.mark.django_db]


@pytest.fixture
def books(admin, item):
    return Books(admin, item)


@pytest.fixture
def draft(books, admin, bakery, ready):
    books.budget(HOURS).work(2 * HOUR)
    return make(admin, bakery, pick(books))


def next_free(ws):
    row = NumberSeries.objects.filter(workspace=ws, series="invoice").first()
    return row.next_number if row else 1


class TestSending:
    def test_what_a_sent_one_says(self, draft, admin, books, live):
        found = sent(admin, draft, message="Here's December.")
        assert (found["number"], found["state"], found["total"], found["still_to_pay"]) == (
            *("INV-0001", "sent", "200.00", "200.00"),
        )
        assert (found["date"], found["due_date"]) == ("2026-12-22", "2027-01-21")
        assert (found["can_edit"], found["can_send"], found["missing"]) == (False, False, [])
        [email] = found["emails"]
        assert (email["email"], email["state"]) == ("books@bakery.test", "waiting")
        content = found["content"]
        assert (content["number"], content["date"], content["due_date"]) == ("INV-0001", "2026-12-22", "2027-01-21")
        assert content["seller"]["bank"]["iban"] == IBAN
        row = InvoiceTime.objects.get(line__invoice=draft["id"])
        assert (row.price, row.usual, row.amount, row.minutes) == (100, 200, 200, 120)
        invoice = Invoice.objects.get(pk=draft["id"])
        assert len(invoice.link_token) == 43
        assert found["link"] == f"/portal/northside/invoice/{invoice.link_token}"
        assert (invoice.sent_by, invoice.subtotal, invoice.tax, invoice.total) == (admin.user, 200, 0, 200)
        assert books.numbers == ("4000.00", "200.00", "0.00", "200.00")
        activity = RecordActivity.objects.filter(record_type="invoice", verb="sent").get()
        assert (activity.actor, activity.new_value) == (admin.user, "INV-0001")

    def test_the_email(self, draft, admin, person, web):
        mia = person(money="all", projects=[web], name="Mia")
        draft = change(admin, draft, owner_id=str(mia.user.id))
        sent(admin, draft, message="Here's December.\nThanks for a great year! <b>Tess</b>")
        deliver_invoice(draft["id"])
        [message] = mail.outbox
        assert (message.to, message.reply_to) == (["books@bakery.test"], [mia.user.email])
        assert message.subject == "Invoice INV-0001 from Northside"
        html = message.alternatives[0][0]
        assert "$200.00, to pay by January 21, 2027." in html
        assert "Here&#x27;s December." in html and "&lt;b&gt;Tess&lt;/b&gt;" in html
        assert f"/portal/northside/invoice/{Invoice.objects.get().link_token}" in html
        [(name, pdf, kind)] = message.attachments
        assert (name, pdf, kind) == ("INV-0001.pdf", PDF, "application/pdf")
        assert get(admin, draft)["emails"][0]["state"] == "sent"
        # Again changes nothing
        deliver_invoice(draft["id"])
        assert (len(mail.outbox), SentDocument.objects.count()) == (1, 1)

    def test_no_bank_details_in_the_email(self, draft, admin, ws):
        for typed in ("Pay to NL91 ABNA 0417 1643 00", "account 0417.164.300", IBAN.lower()):
            answer = sending(admin, draft, message=typed)
            assert (answer.status_code, answer.data["field"]) == (400, "message")
            assert answer.data["error"].startswith("Leave your bank details out of the message.")
        assert next_free(ws) == 1
        sent(admin, draft, message="Call 555 0417 if something's wrong")
        deliver_invoice(draft["id"])
        [message] = mail.outbox
        everything = " ".join([message.subject, message.body, message.alternatives[0][0]])
        assert IBAN not in everything and "0417164300" not in everything and "ABNANL2A" not in everything

    def test_i_send_it_myself(self, draft, admin):
        found = sent(admin, draft, how="self", emails=[])
        assert (found["number"], found["emails"]) == ("INV-0001", [])
        deliver_invoice(draft["id"])
        assert mail.outbox == [] and SentDocument.objects.count() == 1
        assert admin.call("get", f"invoices/{draft['id']}/pdf/").content == PDF

    def test_contacts_and_addresses(self, draft, admin, ready, make_client):
        found = sent(admin, draft, contact_ids=[str(ready.id)], emails=["Books@Bakery.test", "boss@bakery.test"])
        assert [(row["email"], row["name"]) for row in found["emails"]] == [
            *(("books@bakery.test", "Cleo Park"), ("boss@bakery.test", "")),
        ]

    def test_wrong_people(self, draft, admin, make_client):
        other = ClientContact.objects.create(company=make_client("Acme"), email="acme@acme.test")
        assert sending(admin, draft, contact_ids=[str(other.id)]).data["field"] == "contact_ids"
        assert sending(admin, draft, emails=["nope"]).data["field"] == "emails"
        many = [f"{number}@bakery.test" for number in range(11)]
        assert sending(admin, draft, emails=many).data["error"] == "Send it to 10 addresses at most."
        answer = sending(admin, draft, emails=[])
        assert (answer.status_code, answer.data["code"], answer.data["missing"]) == (
            *(409, "missing", [{"key": "recipient", "url": None}]),
        )
        assert not Invoice.objects.exclude(number="").exists()

    def test_only_who_sees_everything_sends(self, draft, admin, person, web, books, other_client):
        own = person(money="own", projects=[web])
        type(books.line.budget).objects.update(owner=own.user)
        assert get(own, draft)["can_send"] is False
        for someone, code in ((own, 403), (person(), 403), (person(role=5), 403), (other_client, 404)):
            for method, path in (("post", "send/"), ("delete", "send/"), ("post", "emails/"), ("post", "link/")):
                data = {"version": draft["version"], "total": draft["total"], "emails": ["a@b.test"]}
                answer = someone.call(method, f"invoices/{draft['id']}/{path}", data)
                assert answer.status_code == code, (path, answer.data)
        assert Invoice.objects.get().sent_at is None


@pytest.fixture
def other_client(db):
    """An admin of another workspace, who asks for our invoice through theirs."""
    from plane.tests.contract.app.budget.conftest import Person
    from plane.tests.factories import UserFactory, WorkspaceFactory, WorkspaceMemberFactory

    owner = UserFactory()
    other = WorkspaceFactory(name="Elsewhere", slug="elsewhere", owner=owner)
    WorkspaceMemberFactory(workspace=other, member=owner, role=20)
    turn_on(other, "billing")
    return Person(owner, base="/api/workspaces/elsewhere")


@pytest.fixture
def without_hours(books, admin, bakery, ws, ready):
    """A line of 500 that someone typed, whose hours are gone, next to one of 100. With 21% VAT."""
    TaxRate.objects.create(workspace=ws, name="VAT 21%", percent=21, is_default=True)
    lines = [{**HOURS, "name": "Design"}, {**HOURS, "name": "Other"}]
    budget = admin.make_budget(lines, project_id=str(books.item.project_id))
    for books.line in Service.objects.filter(budget=budget["id"]).order_by("sort_order"):
        books.work(2 * HOUR if books.line.name == "Design" else HOUR)
    draft = make(admin, bakery, pick(books))
    draft = change(admin, draft, f"lines/{draft['lines'][0]['id']}/", amount="500")
    assert (draft["subtotal"], draft["tax"], draft["total"]) == ("600.00", "126.00", "726.00")
    TimeEntry.objects.filter(service__name="Design").delete()
    return draft


class TestALineWithoutHours:
    def test_it_counts_for_nothing(self, without_hours, admin):
        found = get(admin, without_hours)
        assert (found["subtotal"], found["tax"], found["total"]) == ("100.00", "21.00", "121.00")
        assert [(line["amount"], line["is_custom"]) for line in found["lines"]] == [("0.00", True), ("100.00", False)]
        assert found["lines"][0]["changed"] == {"minutes_before": 120, "price_before": None, "amount_before": "500.00"}
        assert found["budgets"][0]["this_invoice"] == "100.00"
        content = found["content"]
        assert [line["text"] for line in content["lines"]] == ["Other"]
        assert (content["subtotal"], content["total"]) == ("100.00", "121.00")
        assert [(tax["subtotal"], tax["amount"]) for tax in content["taxes"]] == [("100.00", "21.00")]

    def test_sending_it(self, without_hours, admin):
        answer = sending(admin, without_hours)
        assert (answer.status_code, answer.data["code"]) == (409, "changed")
        found = sent(admin, answer.data["invoice"])
        assert (found["subtotal"], found["tax"], found["total"]) == ("100.00", "21.00", "121.00")
        assert [(tax["subtotal"], tax["amount"]) for tax in found["content"]["taxes"]] == [("100.00", "21.00")]
        assert [line["text"] for line in found["lines"]] == ["Other"]

    def test_its_tax_rate_goes_with_it(self, without_hours, admin, ws):
        rate = TaxRate.objects.create(workspace=ws, name="VAT 9%", percent=9)
        path = f"lines/{without_hours['lines'][0]['id']}/"
        found = change(admin, without_hours, path, tax_rate_id=str(rate.id))
        assert [tax["name"] for tax in found["content"]["taxes"]] == ["VAT 21%"]

    def test_the_amount_is_back_with_the_hours(self, without_hours, admin):
        seen = change(admin, get(admin, without_hours), "seen/", "post")
        assert (seen["total"], seen["lines"][0]["changed"]) == ("121.00", None)
        # Nothing is typed on what isn't there
        path = f"invoices/{seen['id']}/lines/{seen['lines'][0]['id']}/"
        text, field = admin.refused("patch", path, {"version": seen["version"], "amount": "300"})
        assert (text, field) == ("The hours of this line are gone. Delete it, and add a new line instead.", "amount")
        found = change(admin, seen, discount="10")
        assert (found["subtotal"], found["lines"][0]["changed"]) == ("90.00", None)


class TestWhatStopsIt:
    def test_the_total_changed(self, draft, admin, books, ws):
        books.work(HOUR)
        TimeEntry.objects.filter(minutes=120).update(minutes=180, billable_minutes=180)
        answer = sending(admin, draft)
        assert (answer.status_code, answer.data["code"]) == (409, "changed")
        text = "The total is now $300.00, because hours changed. Check it, and send it again."
        assert (answer.data["error"], answer.data["invoice"]["total"]) == (text, "300.00")
        assert next_free(ws) == 1
        sent(admin, answer.data["invoice"])

    def test_another_version(self, draft, admin):
        newer = change(admin, draft, note="Thanks!")
        answer = sending(admin, draft)
        assert (answer.data["code"], answer.data["invoice"]["version"]) == ("changed", newer["version"])
        sent(admin, newer)

    @pytest.mark.parametrize(
        "key, break_it",
        [
            ("legal_name", lambda: BillingSettings.objects.update(legal_name="")),
            ("address", lambda: BillingSettings.objects.update(address={})),
            ("bank", lambda: BillingSettings.objects.update(bank={})),
            ("payment_days", lambda: BillingSettings.objects.update(payment_days=None)),
            ("client_address", lambda: ClientCompany.objects.update(billing_address={})),
            ("lines", lambda: TimeEntry.objects.update(billable_minutes=0)),
        ],
    )
    def test_each_missing_thing(self, draft, admin, ws, key, break_it):
        break_it()
        answer = sending(admin, get(admin, draft))
        assert (answer.status_code, answer.data["code"]) == (409, "missing")
        [missing] = answer.data["missing"]
        assert missing["key"] == key and (missing["url"] or key == "lines")
        assert next_free(ws) == 1

    def test_missing_tax_numbers(self, draft, admin, ws, bakery):
        rate = TaxRate.objects.create(workspace=ws, name="VAT reverse charged", percent=0, note="Reverse charge")
        draft = change(admin, draft, f"lines/{draft['lines'][0]['id']}/", tax_rate_id=str(rate.id))
        BillingSettings.objects.update(tax_number="")
        answer = sending(admin, draft)
        assert [row["key"] for row in answer.data["missing"]] == ["tax_number", "client_tax_number"]

    def test_another_part_went_out_first(self, books, admin, bakery, ready):
        books.budget(FIXED)
        first = make(admin, bakery, pick(books, [{"key": "part", "amount": "4000"}]))
        second = make(admin, bakery, pick(books, [{"key": "part", "amount": "2000"}]))
        change(admin, first, f"lines/{first['lines'][0]['id']}/", amount="5000", is_confirmed=True)
        sent(admin, get(admin, first))
        answer = sending(admin, second)
        assert (answer.data["code"], answer.data["over"]) == ("over_agreed", "1000.00")
        assert sent(admin, second, is_confirmed=True)["number"] == "INV-0002"

    def test_dates(self, books, draft, admin, bakery):
        assert sending(admin, draft, date="2026-12-23").data["field"] == "date"
        assert sending(admin, draft, date="2026-12-20", due_date="2026-12-19").data["field"] == "due_date"
        books.work(HOUR)
        second = make(admin, bakery, pick(books))
        sent(admin, draft, date="2026-12-21")
        second = change(admin, second, date="2026-12-20")
        assert second["date_warning"] == {"number": "INV-0001", "date": "2026-12-21"}
        found = sent(admin, second)
        assert (found["number"], found["date"], found["due_date"]) == ("INV-0002", "2026-12-20", "2027-01-19")

    def test_a_later_invoice_is_for_who_sees_it(self, books, draft, admin, bakery, person, web):
        books.work(HOUR)
        second = make(admin, bakery, pick(books))
        sent(admin, draft)
        own = person(money="own", projects=[web])
        type(books.line.budget).objects.update(owner=own.user)
        type(books.line.budget).objects.filter(invoice_lines__invoice=draft["id"]).update(owner=own.user)
        second = change(admin, second, date="2026-12-01")
        assert second["date_warning"] == {"number": "INV-0001", "date": "2026-12-22"}
        assert get(own, second)["date_warning"] is None

    def test_letters_the_pdf_cannot_draw(self, draft, admin, live, ws):
        live.answer = (400, {"error": "unsupported_characters", "characters": "あ"})
        answer = sending(admin, draft)
        assert answer.status_code == 400 and "あ" in answer.data["error"]
        assert (next_free(ws), Invoice.objects.get().sent_at) == (1, None)

    def test_the_drawing_service_is_down(self, draft, admin, live):
        live.answer = (500, {})
        assert sent(admin, draft)["number"] == "INV-0001"
        deliver_invoice(draft["id"])
        assert mail.outbox == []
        found = get(admin, draft)
        [email] = found["emails"]
        assert (email["state"], email["problem"]) == ("failed", "We couldn't make the PDF. Try again in a minute.")
        assert Notification.objects.get(title="invoices.notify.not_delivered").receiver == admin.user
        live.answer = (200, PDF)
        admin.ok("post", f"invoices/{draft['id']}/emails/", {"ids": [email["id"]]})
        deliver_invoice(draft["id"])
        assert len(mail.outbox) == 1 and get(admin, draft)["emails"][0]["state"] == "sent"


def write_everywhere(person, invoice):
    """Every way to change an invoice, with the answer to each."""
    path, version = f"invoices/{invoice['id']}/", {"version": invoice["version"]}
    line = f"{path}lines/{invoice['lines'][0]['id']}/"
    budget = invoice["budgets"][0]["id"]
    return {
        (method, where): person.call(method, where, {**version, **data})
        for method, where, data in (
            ("patch", path, {"note": "x"}),
            ("patch", path, {"discount": "50"}),
            ("delete", path, {}),
            ("post", f"{path}lines/", {"text": "x", "quantity": "1", "price": "1"}),
            ("patch", line, {"amount": "1"}),
            ("delete", line, {}),
            ("post", f"{path}order/", {"line_ids": [invoice["lines"][0]["id"]]}),
            ("post", f"{path}group/", {"budget_id": budget, "by": "week"}),
            ("post", f"{path}over/", {"service_id": invoice["lines"][0]["service_id"]}),
            ("post", f"{path}seen/", {}),
            ("post", f"{path}files/", {"name": "x.pdf", "type": "application/pdf", "size": 5}),
            ("delete", f"{path}files/{budget}/", {}),
            ("post", f"{path}send/", {"total": invoice["total"], "emails": ["x@y.test"]}),
            ("delete", f"{path}send/", {}),
        )
    }


def test_nothing_changes_after_sending(draft, admin, ws, bakery, books):
    rate = TaxRate.objects.create(workspace=ws, name="VAT 21%", percent=21)
    draft = change(admin, draft, f"lines/{draft['lines'][0]['id']}/", tax_rate_id=str(rate.id))
    found = sent(admin, draft)
    deliver_invoice(draft["id"])
    before = json.dumps(Invoice.objects.get().content)
    for where, answer in write_everywhere(admin, found).items():
        assert (answer.status_code, answer.data["code"]) == (409, "sent"), (where, answer.data)
    # Neither does it when something around it does
    ClientCompany.objects.filter(pk=bakery.pk).update(name="Bread", legal_name="Bread BV", billing_address={})
    TaxRate.objects.update(name="Other")
    BillingSettings.objects.update(legal_name="Southside", bank={})
    Workspace.objects.update(name="Southside")
    Service.objects.update(price=999)
    books.work(HOUR)
    after = get(admin, draft)
    assert json.dumps(Invoice.objects.get().content) == before
    for name in ("content", "lines", "total", "number", "date"):
        assert after[name] == found[name], name
    assert admin.call("get", f"invoices/{draft['id']}/pdf/").content == PDF
    assert SentDocument.objects.count() == 1


class TestDelivering:
    def test_the_mail_server_stops_halfway(self, draft, admin, person, web):
        mia = person(money="all", projects=[web], name="Mia")
        draft = change(admin, draft, owner_id=str(mia.user.id))
        everyone = [f"{number}@bakery.test" for number in range(5)]
        sent(admin, draft, emails=everyone)
        calls, really = [], invoice_task._send

        def send(emails, *args, **fields):
            calls.append(emails)
            if len(calls) == 3:
                raise smtplib.SMTPRecipientsRefused({})
            if len(calls) > 3:
                raise OSError("gone")
            really(emails, *args, **fields)

        with mock.patch.object(invoice_task, "_send", send):
            deliver_invoice(draft["id"])
        rows = get(admin, draft)["emails"]
        assert [row["state"] for row in rows] == ["sent"] * 2 + ["failed"] * 3
        assert (rows[2]["problem"], rows[3]["problem"]) == (
            *("Refused by their mail server.", "Our mail server didn't take it. Try again in a minute."),
        )
        told = Notification.objects.filter(title="invoices.notify.not_delivered")
        assert {row.receiver for row in told} == {mia.user, admin.user}
        assert told[0].data["params"] == {"number": "INV-0001", "email": "2@bakery.test", "more": 2}
        assert told[0].data["url"] == f"/northside/invoices/{draft['id']}/"
        # Trying all of them again only reaches who missed it
        admin.ok("post", f"invoices/{draft['id']}/emails/", {"ids": [row["id"] for row in rows]})
        deliver_invoice(draft["id"])
        assert sorted(address for message in mail.outbox for address in message.to) == everyone
        assert Invoice.objects.get().number == "INV-0001"

    def test_it_fails_after_everyone_on_it_left(self, draft, admin, person, live):
        gone, money = person(money="all", name="Gone"), person(money="all", name="Mia")
        person(money="own")
        change(admin, draft, owner_id=str(gone.user.id))
        sent(gone, get(gone, draft))
        WorkspaceMember.objects.filter(member=gone.user).update(is_active=False)
        live.answer = (500, {})
        deliver_invoice(draft["id"])
        told = Notification.objects.filter(title="invoices.notify.not_delivered")
        assert {row.receiver for row in told} == {admin.user, money.user}

    def test_someone_else(self, draft, admin):
        sent(admin, draft, message="Hello")
        deliver_invoice(draft["id"])
        path = f"invoices/{draft['id']}/emails/"
        assert admin.refused("post", path, {"emails": ["BOOKS@bakery.test"]})[1] == "emails"
        assert admin.refused("post", path, {})[1] == "emails"
        assert admin.call("post", path, {"ids": [draft["id"]]}).status_code == 404
        admin.ok("post", path, {"emails": ["boss@bakery.test"]})
        deliver_invoice(draft["id"])
        assert [message.to for message in mail.outbox] == [["books@bakery.test"], ["boss@bakery.test"]]
        assert "Hello" in mail.outbox[1].body

    def test_a_worker_that_died(self, draft, admin, on_its_way):
        sent(admin, draft)
        old = timezone.now() - timezone.timedelta(minutes=31)
        InvoiceEmail.objects.update(state="sending", updated_at=old)
        finish_deliveries()
        email = InvoiceEmail.objects.get()
        assert (email.state, email.problem) == ("failed", "We don't know if this one arrived.")
        assert on_its_way == [] and mail.outbox == []

    def test_a_worker_that_never_started(self, draft, admin, on_its_way):
        sent(admin, draft)
        finish_deliveries()
        assert on_its_way == []
        InvoiceEmail.objects.update(updated_at=timezone.now() - timezone.timedelta(minutes=11))
        finish_deliveries()
        assert on_its_way == [draft["id"]]

    def test_a_new_link(self, draft, admin):
        assert admin.call("post", f"invoices/{draft['id']}/link/").data["code"] == "draft"
        old = sent(admin, draft)["link"]
        new = admin.ok("post", f"invoices/{draft['id']}/link/")["link"]
        assert new != old and new.endswith(Invoice.objects.get().link_token)
        assert Invoice.objects.get().link_token not in str(list(RecordActivity.objects.values()))

    def test_the_pdf_of_a_draft(self, draft, admin, live, person, web):
        answer = admin.call("get", f"invoices/{draft['id']}/pdf/")
        assert (answer.content, answer["Content-Type"]) == (PDF, "application/pdf")
        assert live.bodies()[-1]["data"]["is_draft"] is True
        assert not SentDocument.objects.exists()
        assert person(projects=[web]).call("get", f"invoices/{draft['id']}/pdf/").status_code == 404


class TestWhoAnswers:
    def replies(self, draft):
        deliver_invoice(draft["id"])
        return mail.outbox[-1].reply_to

    def test_an_owner_who_left(self, draft, admin, person, ws):
        gone = person(money="all", name="Gone")
        draft = change(admin, draft, owner_id=str(gone.user.id))
        WorkspaceMember.objects.filter(member=gone.user).update(is_active=False)
        sent(admin, draft)
        assert self.replies(draft) == [admin.user.email]

    def test_everyone_on_it_left(self, draft, admin, person):
        gone = person(money="all", name="Gone")
        change(admin, draft, owner_id=str(gone.user.id))
        sent(gone, get(gone, draft))
        WorkspaceMember.objects.filter(member=gone.user).update(is_active=False)
        assert self.replies(draft) == []

    def test_an_owner_who_is_a_guest_now(self, draft, admin, person):
        guest = person(money="all", name="Gina")
        draft = change(admin, draft, owner_id=str(guest.user.id))
        WorkspaceMember.objects.filter(member=guest.user).update(role=5)
        sent(admin, draft)
        assert self.replies(draft) == [admin.user.email]


class TestAnotherDay:
    PLAN = {"send_on": "2027-01-01"}

    def test_scheduled_for_january_first(self, draft, admin, ws, clock):
        Workspace.objects.update(timezone="America/New_York")
        found = sent(admin, draft, **self.PLAN, message="Happy new year!")
        assert (found["state"], found["send_on"], found["number"]) == ("scheduled", "2027-01-01", "")
        assert (found["can_edit"], found["can_send"]) == (False, False)
        for where, answer in write_everywhere(admin, found).items():
            if where[0] == "delete" and where[1].endswith("send/"):
                continue
            assert (answer.status_code, answer.data["code"]) == (409, "scheduled"), (where, answer.data)
        admin.ok("delete", f"invoices/{draft['id']}/send/")
        sent(admin, get(admin, draft), **self.PLAN, message="Happy new year!")
        clock("2027-01-01T12:59")
        send_scheduled_invoices()
        assert Invoice.objects.get().state == "scheduled"
        clock("2027-01-01T13:05")
        send_scheduled_invoices()
        invoice = Invoice.objects.get()
        assert (invoice.state, invoice.number, invoice.date) == ("sent", "INV-0001", date(2027, 1, 1))
        assert (invoice.due_date, invoice.sent_by, invoice.send_on) == (date(2027, 1, 31), None, None)
        [email] = invoice.emails.all()
        assert (email.email, email.message) == ("books@bakery.test", "Happy new year!")
        activity = RecordActivity.objects.get(verb="sent")
        assert activity.actor is None
        send_scheduled_invoices()
        assert next_free(ws) == 2

    def _next_year(self, clock):
        clock("2027-01-01T10:05")
        send_scheduled_invoices()
        return Invoice.objects.get()

    @pytest.mark.parametrize(
        "change_it, reason",
        [
            (
                lambda: TimeEntry.objects.update(minutes=180, billable_minutes=180),
                "The hours or prices on Bakery's invoice changed",
            ),
            (lambda: Service.objects.update(price=120), "The hours or prices on Bakery's invoice changed"),
            (lambda: ClientCompany.objects.update(billing_address={}), "Something's still missing on it"),
        ],
    )
    def test_scheduled_but_changed(
        self, draft, admin, ws, clock, change_it, reason, monkeypatch, django_capture_on_commit_callbacks
    ):
        told = []
        monkeypatch.setattr("plane.utils.notify.send_record_emails.delay", lambda *args, **email: told.append(email))
        sent(admin, draft, **self.PLAN)
        change_it()
        with django_capture_on_commit_callbacks(execute=True):
            invoice = self._next_year(clock)
        assert (invoice.state, invoice.number, invoice.send_on) == ("draft", "", None)
        assert next_free(ws) == 1
        assert Notification.objects.get(title="invoices.notify.not_sent").receiver == admin.user
        assert [email["body"].split(", so it")[0] for email in told] == [reason]

    def test_its_owner_left(self, draft, admin, ws, clock, person):
        """Someone always hears that it didn't go out."""
        gone, money = person(money="all", name="Gone"), person(money="all", name="Mia")
        person(money="own"), person()
        change(admin, draft, owner_id=str(gone.user.id))
        sent(admin, get(admin, draft), **self.PLAN)
        WorkspaceMember.objects.filter(member=gone.user).update(is_active=False)
        TimeEntry.objects.update(minutes=180, billable_minutes=180)
        assert self._next_year(clock).state == "draft"
        told = Notification.objects.filter(title="invoices.notify.not_sent")
        assert {row.receiver for row in told} == {admin.user, money.user}
        assert told[0].data["url"] == f"/northside/invoices/{draft['id']}/"

    @pytest.mark.parametrize(
        "change_it",
        [
            lambda: ClientContact.objects.all().delete(),
            lambda: ClientContact.objects.update(handles_invoices=False),
            lambda: ClientContact.objects.update(email="cleo@elsewhere.test"),
        ],
    )
    def test_a_contact_who_should_not_get_it_anymore(
        self, draft, admin, ready, clock, change_it, monkeypatch, django_capture_on_commit_callbacks
    ):
        told = []
        monkeypatch.setattr("plane.utils.notify.send_record_emails.delay", lambda *args, **email: told.append(email))
        sent(admin, draft, **self.PLAN, contact_ids=[str(ready.id)], emails=["boss@bakery.test"])
        change_it()
        with django_capture_on_commit_callbacks(execute=True):
            invoice = self._next_year(clock)
        assert (invoice.state, invoice.number, invoice.emails.count()) == ("draft", "", 0)
        assert told[0]["body"].startswith("Cleo Park doesn't get Bakery's invoices anymore, so it didn't go out")

    def test_a_contact_who_never_handled_invoices(self, draft, admin, ready, clock):
        ClientContact.objects.update(handles_invoices=False)
        sent(admin, draft, **self.PLAN, contact_ids=[str(ready.id)], emails=[])
        invoice = self._next_year(clock)
        assert (invoice.state, invoice.emails.get().email) == ("sent", "books@bakery.test")

    def test_a_new_entry_is_no_change(self, draft, admin, books, clock):
        sent(admin, draft, **self.PLAN)
        books.work(HOUR)
        assert self._next_year(clock).total == Decimal("200.00")

    def test_scheduled_after_three_days_of_downtime(self, draft, admin, clock):
        sent(admin, draft, **self.PLAN)
        clock("2027-01-04T10:05")
        send_scheduled_invoices()
        assert Invoice.objects.get().state == "draft"

    def test_while_billing_is_off(self, draft, admin, ws, clock):
        sent(admin, draft, **self.PLAN)
        turn_off(ws, "billing")
        assert self._next_year(clock).state == "scheduled"

    def test_days_that_are_refused(self, draft, admin):
        for day in ("2026-12-22", "2026-12-01"):
            answer = sending(admin, draft, send_on=day)
            assert (answer.status_code, answer.data["field"]) == (400, "send_on")
