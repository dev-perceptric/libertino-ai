# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Putting an invoice right: crediting a part of it, or fixing all of it."""

from decimal import Decimal

import pytest
from django.core import mail

from plane.bgtasks.invoice_task import deliver_invoice
from plane.db.models import Invoice, InvoiceTime, NumberSeries, Payment, RecordActivity, Service, TaxRate, TimeEntry
from plane.tests.contract.app.billing.conftest import HOUR, Person, sending, sent
from plane.tests.contract.app.billing.test_budget_invoiced import FIXED, HOURS, Books
from plane.tests.contract.app.billing.test_drafts import change, get, make, pick
from plane.tests.contract.app.billing.test_invoice_month import Retainer
from plane.utils import invoice_sending
from plane.utils.budget_periods import today_in
from plane.utils.payments import add_payment, client_credit

pytestmark = [pytest.mark.contract, pytest.mark.django_db]


@pytest.fixture
def books(admin, item):
    return Books(admin, item)


@pytest.fixture
def bill(books, admin, bakery, ready):
    """Send an invoice for these hours."""

    def go(hours=10, **fields):
        if not hasattr(books, "line"):
            books.budget(HOURS)
        books.work(hours * HOUR)
        return sent(admin, make(admin, bakery, pick(books)), **fields)

    return go


@pytest.fixture
def paid(admin):
    def pay(invoice, amount, kind="payment"):
        invoice = Invoice.objects.get(pk=invoice["id"])
        add_payment(invoice, kind=kind, amount=Decimal(amount), date=today_in(invoice.workspace), by=admin.user)

    return pay


def credit(person, invoice, amount=None, bill_again=False, line=0, **fields):
    row = {"line_id": invoice["lines"][line]["id"], "amount": amount, "bill_again": bill_again}
    return person.call("post", f"invoices/{invoice['id']}/credit/", {"lines": [row], **fields})


def credited(person, invoice, amount=None, bill_again=False, **fields):
    """A credit note that went out."""
    answer = credit(person, invoice, amount, bill_again)
    assert answer.status_code == 201, answer.data
    return sent(person, answer.data, **fields)


def fix(person, invoice):
    return person.ok("post", f"invoices/{invoice['id']}/fix/")


def money_of(client):
    return {currency: f"{amount:.2f}" for (_, currency), amount in client_credit([client.id]).items()}


class TestCredit:
    def test_the_example_in_the_spec(self, admin, bill, books, paid, bakery):
        invoice = bill()
        paid(invoice, 1000)
        draft = credit(admin, invoice, "200").data
        assert (draft["kind"], draft["total"], draft["state"]) == ("credit_note", "-200.00", "draft")
        answer = sending(admin, draft)
        assert (answer.status_code, answer.data["code"], answer.data["amount"]) == (409, "money_over", "200.00")
        assert not NumberSeries.objects.filter(series="credit_note").exists()
        note = sent(admin, draft, money_over="credit")
        assert (note["number"], note["state"], note["due_date"]) == ("CN-2026-0001", "sent", None)
        found = get(admin, invoice)
        assert (found["state"], found["still_to_pay"]) == ("paid", "0.00")
        assert [(row["number"], row["total"]) for row in found["credit_notes"]] == [("CN-2026-0001", "-200.00")]
        assert (books.numbers[1], books.numbers[3]) == ("800.00", "800.00")
        assert money_of(bakery) == {"USD": "200.00"}
        verbs = RecordActivity.objects.filter(record_type="invoice", record_id=invoice["id"], verb="credited")
        assert verbs.get().new_value == "CN-2026-0001"

    @pytest.mark.parametrize(
        "payment, amount, money_over, still, state, kept",
        [
            (1000, "200", "refund", "0.00", "paid", {}),
            (0, "200", None, "800.00", "sent", {}),
            (500, "800", "credit", "0.00", "paid", {"USD": "300.00"}),
            (500, "800", "refund", "0.00", "paid", {}),
            (0, None, None, "0.00", "credited", {}),
            (400, "100", None, "500.00", "partly_paid", {}),
        ],
    )
    def test_table_g(self, admin, bill, paid, bakery, payment, amount, money_over, still, state, kept):
        invoice = bill()
        if payment:
            paid(invoice, payment)
        credited(admin, invoice, amount, money_over=money_over)
        found = get(admin, invoice)
        assert (found["still_to_pay"], found["state"], money_of(bakery)) == (still, state, kept)

    def test_table_a(self, admin, bill, books):
        invoice = bill()
        credited(admin, invoice, "200")
        assert books.numbers == ("4000.00", "800.00", "0.00", "800.00")

    def test_table_a_bill_again(self, admin, bill, books):
        credited(admin, bill(), bill_again=True)
        assert books.numbers == ("4000.00", "0.00", "1000.00", "1000.00")
        books.price(120)
        assert books.numbers == ("4800.00", "0.00", "1200.00", "1200.00")

    def test_table_d(self, admin, books, bakery, ready):
        books.budget(FIXED)
        part = [{"key": "part", "amount": "2000"}]
        credited(admin, sent(admin, make(admin, bakery, pick(books, part))), "200")
        assert books.numbers[:3] == ("5800.00", "1800.00", "4000.00")
        credited(admin, sent(admin, make(admin, bakery, pick(books, part))), bill_again=True)
        assert books.numbers[:3] == ("5800.00", "1800.00", "4000.00")

    def test_table_e(self, admin, bill, books, bakery, ready):
        books.budget(HOURS)
        for hours in (3, 5):
            books.work(hours * HOUR)
        draft = bill(2)
        credited(admin, draft, "200")
        rows = InvoiceTime.objects.filter(line__invoice__kind="credit_note").order_by("entry__created_at")
        assert [str(row.amount) for row in rows] == ["-60.00", "-100.00", "-40.00"]
        assert {(row.minutes, row.usual) for row in rows} == {(0, 0)}

    def test_table_f(self, admin, bill, ws):
        """10.05 at 10 percent has 1.01 of tax. Two credits together give back exactly that."""
        invoice = bill()
        rate = TaxRate.objects.create(workspace=ws, name="Ten", percent=10)
        draft = admin.ok("post", "invoices/", {"client_id": invoice["client_id"], "currency": "USD"})
        typed = {"text": "Stamps", "quantity": "1", "price": "10.05", "tax_rate_id": str(rate.id)}
        invoice = sent(admin, change(admin, draft, "lines/", "post", **typed))
        assert (invoice["tax"], invoice["total"]) == ("1.01", "11.06")
        first = credited(admin, invoice, "5.02")
        assert (first["tax"], first["content"]["taxes"][0]["amount"]) == ("-0.50", "0.50")
        second = credited(admin, invoice, "5.03")
        assert (second["tax"], second["total"]) == ("-0.51", "-5.54")
        assert get(admin, invoice)["state"] == "credited"

    def test_credits_never_pass_the_invoice(self, admin, bill):
        invoice = bill(1)
        credited(admin, invoice, "60")
        answer = credit(admin, invoice, "60")
        assert (answer.status_code, answer.data["error"]) == (400, "There's $40.00 left to credit on this line.")
        credited(admin, invoice, "40")
        for amount in ("0.01", None):
            answer = credit(admin, invoice, amount)
            assert (answer.status_code, answer.data["error"]) == (400, "All of this line is credited already.")

    def test_a_line_says_what_is_left(self, admin, bill):
        invoice = bill()
        assert [line["left"] for line in invoice["lines"]] == ["1000.00"]
        note = credited(admin, invoice, "200.00")
        assert [line["left"] for line in get(admin, invoice)["lines"]] == ["800.00"]
        assert [line["left"] for line in note["lines"]] == [None]
        # A draft takes nothing off yet
        credit(admin, invoice, "300.00")
        assert [line["left"] for line in get(admin, invoice)["lines"]] == ["800.00"]

    def test_one_draft_at_a_time(self, admin, bill):
        invoice = bill()
        first = credit(admin, invoice, "60").data
        answer = credit(admin, invoice, "60")
        assert (answer.status_code, answer.data["code"], answer.data["id"]) == (409, "has_draft", first["id"])
        assert admin.call("post", f"invoices/{invoice['id']}/fix/").data["code"] == "has_draft"
        admin.ok("delete", f"invoices/{first['id']}/")
        assert credit(admin, invoice, "60").status_code == 201

    def test_what_cannot_be_billed_again(self, admin, bill, ready, bakery):
        invoice = bill()
        assert credit(admin, invoice, "10", bill_again=True).data["error"] == "Only a whole line can be billed again."
        credited(admin, invoice, "10")
        assert credit(admin, invoice, bill_again=True).data["error"] == "Only a whole line can be billed again."
        draft = admin.ok("post", "invoices/", {"client_id": str(bakery.id), "currency": "USD"})
        typed = sent(admin, change(admin, draft, "lines/", "post", text="Stamps", quantity="1", price="10"))
        text = "This line isn't from a budget, so it can't be billed again."
        assert credit(admin, typed, bill_again=True).data["error"] == text

    def test_wrong_lines(self, admin, bill):
        invoice, other = bill(), bill()
        path = f"invoices/{invoice['id']}/credit/"
        row = {"line_id": other["lines"][0]["id"], "amount": None, "bill_again": False}
        assert admin.call("post", path, {"lines": [row]}).status_code == 404
        assert admin.refused("post", path, {"lines": []})[1] == "lines"
        row["line_id"] = invoice["lines"][0]["id"]
        assert admin.refused("post", path, {"lines": [row, row]})[0] == "Pick each line once."
        for amount in ("0", "-5", "0.001"):
            admin.refused("post", path, {"lines": [{**row, "amount": amount}]})
        assert not Invoice.objects.filter(kind="credit_note").exists()

    def test_only_a_sent_invoice(self, admin, bill, books, bakery):
        books.budget(HOURS).work(HOUR)
        draft = make(admin, bakery, pick(books))
        assert credit(admin, draft).data["code"] == "draft"
        assert admin.call("post", f"invoices/{draft['id']}/fix/").data["code"] == "draft"
        note = credited(admin, bill(), "10")
        assert admin.refused("post", f"invoices/{note['id']}/fix/")[0] == "A credit note can't be credited."

    def test_bill_again_unlocks_the_hours(self, admin, bill):
        invoice, entry = bill(), TimeEntry.objects.get()
        draft = credit(admin, invoice, bill_again=True).data
        admin.refused("patch", f"time/entries/{entry.id}/", {"minutes": 60})
        sent(admin, draft)
        admin.ok("patch", f"time/entries/{entry.id}/", {"minutes": 60})

    def test_a_credit_note_names_its_invoice(self, admin, bill):
        note = credited(admin, bill(), "200")
        content = note["content"]
        assert content["corrects"] == {"number": "INV-0001", "date": "2026-12-22"}
        assert (content["subtotal"], content["total"], content["lines"][0]["amount"]) == ("200.00",) * 3
        assert note["credits"]["number"] == "INV-0001"
        deliver_invoice(note["id"])
        assert mail.outbox[0].subject == "Credit note CN-2026-0001 for invoice INV-0001"
        assert "$200.00 comes off invoice INV-0001." in mail.outbox[0].body

    def test_a_whole_line_says_its_hours(self, admin, bill):
        [line] = credited(admin, bill(), bill_again=True)["content"]["lines"]
        assert (line["quantity"], line["price"], line["minutes"], line["amount"]) == ("10", "100.00", 600, "1000.00")

    def test_own_cannot_credit(self, admin, bill, person, web, books):
        invoice = bill()
        own = person(money="own", projects=[web])
        type(books.line.budget).objects.update(owner=own.user)
        for someone, code in ((own, 403), (person(), 403), (person(role=5), 403)):
            assert credit(someone, invoice).status_code == code
            assert someone.call("post", f"invoices/{invoice['id']}/fix/").status_code == code
        assert Invoice.objects.count() == 1


class TestRetainer:
    @pytest.fixture
    def care(self, admin, item, clock, ready):
        clock("2026-07-15T10:00")
        return Retainer(admin, item)

    def test_the_fee_is_offered_again(self, care, admin, bakery):
        care.start()
        invoice = sent(admin, make(admin, bakery, care.pick("06")))
        assert "2026-06-01" not in care.choices()
        credited(admin, invoice, bill_again=True)
        assert care.choices()["2026-06-01"]["fee"] == "4000.00"
        assert care.money("06") == ("0.00", "4000.00", "4000.00")
        # It can go away again too
        admin.ok("patch", f"budgets/{care.id}/", {"starts_on": "2026-07-01"})

    def test_extra_hours_that_stopped_being_extra(self, care, admin, bakery):
        care.start().work(38, "06-02")
        late = care.work(7, "06-10")
        extra = sent(admin, make(admin, bakery, care.pick("06", parts=["extra"])))
        assert extra["total"] == "500.00"
        # The first hours turn out to be another month's, and 5 of the last ones aren't past the fee anymore
        TimeEntry.objects.exclude(pk=late.pk).update(date="2026-07-02")
        [budget] = get(admin, extra)["budgets"]
        assert budget["not_extra_anymore"] == 300
        assert care.money("06")[0] == "500.00"
        credited(admin, extra, bill_again=True)
        assert care.money("06") == ("0.00", "4000.00", "4000.00")
        assert get(admin, extra)["budgets"][0]["not_extra_anymore"] == 0


class TestFix:
    def test_what_it_makes(self, admin, bill, books):
        invoice = bill()
        draft = fix(admin, invoice)
        assert (draft["kind"], draft["state"], draft["total"], draft["replaces"]["number"]) == (
            *("invoice", "draft", "1000.00", "INV-0001"),
        )
        [line] = draft["lines"]
        assert (line["text"], line["quantity"], line["price"], line["changed"]) == ("Design", "10", "100.00", None)
        [note] = get(admin, invoice)["credit_notes"]
        assert note["state"] == "draft"
        # Another price now changes nothing: it's the same work as before
        books.price(120)
        assert get(admin, draft)["total"] == "1000.00"
        [budget] = draft["budgets"]
        assert (budget["invoiced"], budget["this_invoice"]) == ("0.00", "1000.00")

    def test_sends_both(self, admin, bill, books, paid):
        invoice = bill()
        draft = fix(admin, invoice)
        note_id = get(admin, invoice)["credit_notes"][0]["id"]
        alone = sending(admin, get(admin, {"id": note_id}))
        assert (alone.status_code, alone.data["code"], alone.data["id"]) == (409, "goes_together", draft["id"])
        found = sent(admin, draft)
        assert (found["number"], found["replaces"]["number"]) == ("INV-0002", "INV-0001")
        assert Invoice.objects.get(pk=note_id).number == "CN-2026-0001"
        assert get(admin, invoice)["state"] == "credited"
        assert books.numbers == ("4000.00", "1000.00", "0.00", "1000.00")
        deliver_invoice(draft["id"])
        [message] = mail.outbox
        assert [name for name, *_ in message.attachments] == ["CN-2026-0001.pdf", "INV-0002.pdf"]
        assert "It takes the place of invoice INV-0001, which is credited." in message.body

    def test_sends_both_or_neither(self, admin, bill, monkeypatch):
        invoice = bill()
        draft, really = fix(admin, invoice), invoice_sending.next_number

        def next_number(workspace, series, on):
            if series == "invoice":
                raise RuntimeError("Something broke")
            return really(workspace, series, on)

        monkeypatch.setattr(invoice_sending, "next_number", next_number)
        assert sending(admin, draft).status_code == 500
        assert Invoice.objects.filter(sent_at__isnull=False).count() == 1
        monkeypatch.undo()
        monkeypatch.setattr("plane.utils.invoice_sending.deliver_invoice.delay", lambda invoice_id: None)
        sent(admin, draft)
        assert Invoice.objects.get(kind="credit_note").number == "CN-2026-0001"

    @pytest.mark.parametrize(
        "amount, money_over, kept, still, state",
        [
            ("800", "credit", {"USD": "200.00"}, "0.00", "paid"),
            ("800", "refund", {}, "0.00", "paid"),
            ("1200", None, {}, "200.00", "partly_paid"),
        ],
    )
    def test_another_total(self, admin, bill, paid, bakery, amount, money_over, kept, still, state):
        invoice = bill()
        paid(invoice, 1000)
        draft = fix(admin, invoice)
        draft = change(admin, draft, f"lines/{draft['lines'][0]['id']}/", amount=amount)
        if money_over:
            answer = sending(admin, draft)
            assert (answer.data["code"], answer.data["amount"]) == ("money_over", "200.00")
        found = sent(admin, draft, money_over=money_over)
        old = get(admin, invoice)
        assert (old["state"], old["still_to_pay"]) == ("credited", "0.00")
        assert (found["state"], found["still_to_pay"], money_of(bakery)) == (state, still, kept)
        used = Payment.objects.get(kind="credit_used")
        assert (str(used.invoice_id), used.amount) == (found["id"], min(Decimal(amount), 1000))

    def test_changing_the_fix(self, admin, bill, books):
        books.budget(HOURS).work(2 * HOUR, day=8)
        invoice = bill(3)
        draft = fix(admin, invoice)
        draft = change(admin, draft, "group/", "post", budget_id=str(books.line.budget_id), by="week")
        assert [(line["text"], line["amount"], line["quantity"]) for line in draft["lines"]] == [
            *(("Week of November 30", "300.00", "3"), ("Week of December 7", "200.00", "2")),
        ]
        draft = change(admin, draft, f"lines/{draft['lines'][0]['id']}/", "delete")
        assert sent(admin, draft)["total"] == "200.00"
        # The three hours that were left out can be billed again
        assert books.numbers == ("4000.00", "200.00", "300.00", "500.00")

    def test_another_part_of_a_fixed_price(self, admin, books, bakery, ready):
        books.budget(FIXED)
        invoice = sent(admin, make(admin, bakery, pick(books, [{"key": "part", "amount": "2000"}])))
        draft = fix(admin, invoice)
        path = f"lines/{draft['lines'][0]['id']}/"
        draft = change(admin, draft, path, amount="6000")
        answer = admin.call("patch", f"invoices/{draft['id']}/{path}", {"version": draft["version"], "amount": "6500"})
        assert (answer.data["code"], answer.data["over"]) == ("over_agreed", "500.00")
        # Someone else bills a part in the meantime
        sent(admin, make(admin, bakery, pick(books, [{"key": "part", "amount": "1000"}])))
        assert sending(admin, draft).data["over"] == "1000.00"
        sent(admin, draft, is_confirmed=True)
        assert books.numbers[1] == "7000.00"

    def test_a_typed_amount_stays(self, admin, books, bakery, ready):
        books.budget(HOURS).work(3 * HOUR)
        draft = make(admin, bakery, pick(books))
        draft = change(admin, draft, f"lines/{draft['lines'][0]['id']}/", amount="250", discount="10")
        invoice = sent(admin, draft)
        assert invoice["total"] == "225.00"
        draft = fix(admin, invoice)
        assert draft["total"] == "225.00"
        draft = change(admin, draft, f"lines/{draft['lines'][0]['id']}/", amount=None)
        assert draft["total"] == "300.00"

    def test_deleting_one_deletes_both(self, admin, bill):
        invoice = bill()
        admin.ok("delete", f"invoices/{fix(admin, invoice)['id']}/")
        assert Invoice.objects.count() == 1
        fix(admin, invoice)
        admin.ok("delete", f"invoices/{get(admin, invoice)['credit_notes'][0]['id']}/")
        assert Invoice.objects.count() == 1

    def test_no_fix_after_a_partial_credit(self, admin, bill):
        invoice = bill()
        credited(admin, invoice, "10")
        answer = admin.call("post", f"invoices/{invoice['id']}/fix/")
        text = "Part of this invoice is credited already. Credit the rest, and make a new one."
        assert (answer.status_code, answer.data["code"], answer.data["error"]) == (409, "credited", text)

    def test_it_goes_out_right_away(self, admin, bill):
        draft = fix(admin, bill())
        assert sending(admin, draft, send_on="2027-01-01").data["field"] == "send_on"

    def test_a_fix_of_a_fix(self, admin, bill, books):
        second = sent(admin, fix(admin, bill()))
        third = sent(admin, fix(admin, second))
        assert (third["number"], books.numbers[1]) == ("INV-0003", "1000.00")


@pytest.mark.django_db(transaction=True)
def test_two_people_credit_at_once(admin, bill):
    from plane.tests.contract.app.billing.test_sending_together import together

    invoice = bill()
    answers = together(4, lambda: credit(Person(admin.user), invoice, "600"))
    assert sorted(answer.status_code for answer in answers) == [201, 409, 409, 409]
    assert Service.objects.count() == 1
