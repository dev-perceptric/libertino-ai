# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Who owes what: the tabs, filters and totals of the invoice list."""

from datetime import date
from decimal import Decimal

import pytest
from django.db import connection
from django.test.utils import CaptureQueriesContext

from plane.db.models import Budget, Payment
from plane.tests.contract.app.billing.conftest import draft_with, send_draft, with_details
from plane.tests.contract.app.billing.test_payment_account import southside  # noqa: F401
from plane.tests.contract.app.billing.test_payments import typed
from plane.utils.invoice_credits import CreditPick, make_credit
from plane.utils.modules import turn_off
from plane.utils.who_owes import age_of

pytestmark = [pytest.mark.contract, pytest.mark.django_db]

NOTHING = {"count": 0, "amount": "0.00"}
TABS = ("draft,scheduled", "open", "overdue", "paid", "credited")


def due(invoice, day):
    """As if it had been sent long ago."""
    with connection.cursor() as cursor:
        cursor.execute("UPDATE invoices SET due_date = %s WHERE id = %s", [day, str(invoice.pk)])
    return invoice


def numbers(person, query):
    return sorted(row["number"] for row in person.ok("get", f"invoices/{query}")["results"])


def totals(person, query=""):
    return {row["currency"]: row for row in person.ok("get", f"invoices/totals/{query}")["currencies"]}


def pay(admin, invoice, amount, **fields):
    return admin.ok("post", f"invoices/{invoice.id}/payments/", typed(amount, **fields))


def credit(admin, invoice, amount):
    note = make_credit(invoice.id, [CreditPick(invoice.lines.get().id, amount)], by=admin.user)
    return send_draft(note, by=admin.user, total=f"-{amount}")


@pytest.mark.parametrize(
    "due_on, age",
    [
        ("2027-02-16", "not_due"),
        ("2027-02-15", "not_due"),
        ("2027-02-14", "up_to_30"),
        ("2027-01-16", "up_to_30"),
        ("2027-01-15", "up_to_60"),
        ("2026-12-17", "up_to_60"),
        ("2026-12-16", "older"),
    ],
)
def test_ages_of_the_example(admin, sent_invoice, clock, due_on, age):
    """Table F."""
    invoice = due(sent_invoice(), due_on)
    pay(admin, invoice, "400")
    clock("2027-02-15T12:00")
    assert age_of(date.fromisoformat(due_on), date(2027, 2, 15)) == age
    found = totals(admin)["USD"]
    assert {key: value for key, value in found["ages"].items() if value != "0.00"} == {age: "600.00"}
    for name in found["ages"]:
        assert numbers(admin, f"?age={name}") == (["INV-0001"] if name == age else [])
    group, other = ("open", "overdue") if age == "not_due" else ("overdue", "open")
    assert (found[group], found[other]) == ({"count": 1, "amount": "600.00"}, NOTHING)


@pytest.fixture
def books(admin, bakery, sent_invoice):
    """One of each: a draft, one that's open, one that's late, a paid one with a credit, and a credited one."""
    draft = draft_with(bakery, "90.00", by=admin.user)
    late, part = due(sent_invoice(total="100"), "2026-12-12"), sent_invoice(total="200")
    pay(admin, part, "50")
    paid, gone = sent_invoice(total="1000"), sent_invoice(total="70")
    pay(admin, paid, "1000")
    credit(admin, gone, 70)
    note = make_credit(paid.id, [CreditPick(paid.lines.get().id, 300)], by=admin.user)
    send_draft(note, by=admin.user, total="-300", money_over="credit")
    return {"draft": draft, "late": late, "part": part, "paid": paid, "gone": gone}


class TestTheList:
    def test_each_is_in_one_tab(self, admin, books):
        found = [numbers(admin, f"?state={state}") for state in TABS]
        assert found == [[""], ["INV-0002"], ["INV-0001"], ["INV-0003"], ["INV-0004"]]
        # As it was: what's late is sent too
        assert numbers(admin, "?state=sent,partly_paid") == ["INV-0001", "INV-0002"]
        assert numbers(admin, "?state=open,overdue") == ["INV-0001", "INV-0002"]
        assert len(numbers(admin, "")) == 7

    def test_the_rows(self, admin, books):
        waiting = {"kind": "payment", "amount": 100, "date": "2026-12-22", "state": "waiting"}
        Payment.objects.create(workspace=books["late"].workspace, invoice=books["late"], **waiting)
        pay(admin, books["part"], "20", kind="refund")
        rows = {row["number"]: row for row in admin.ok("get", "invoices/?state=open,overdue,paid")["results"]}
        found = {number: (row["days_late"], row["on_its_way"], row["has_question"]) for number, row in rows.items()}
        assert found == {
            **{"INV-0001": (10, "100.00", False), "INV-0002": (0, None, True)},
            "INV-0003": (0, None, False),
        }

    def test_by_client_and_budget_and_text(self, admin, books, make_client, sent_invoice):
        with_details(lumen := make_client("Lumen"))
        sent_invoice(lumen)
        assert numbers(admin, f"?client={lumen.id}") == ["INV-0005"]
        assert numbers(admin, "?search=lumen&state=open") == ["INV-0005"]
        assert list(totals(admin, f"?client={lumen.id}").values())[0]["open"] == {"count": 1, "amount": "1000.00"}
        assert totals(admin, "?search=lumen")["USD"]["paid"] == NOTHING

    def test_by_period(self, admin, sent_invoice, bakery, clock):
        old = sent_invoice()
        draft_with(bakery, by=admin.user)
        clock("2027-01-10T10:00")
        pay(admin, old, "1000", date="2027-01-08")
        sent_invoice(due_date="2027-02-10")
        december, january = "?from=2026-12-01&to=2026-12-31", "?from=2027-01-01&to=2027-01-31"
        assert (numbers(admin, december), numbers(admin, january)) == (["INV-0001"], ["", "INV-0002"])
        # What's paid goes by the day it was paid
        assert numbers(admin, f"{december}&state=paid") == []
        assert numbers(admin, f"{january}&state=paid") == ["INV-0001"]
        assert totals(admin, january)["USD"]["paid"] == {"count": 1, "amount": "1000.00"}
        assert totals(admin, december) == {}
        assert numbers(admin, "?from=2027-01-01") == ["", "INV-0002"]
        text = "Pick a last day that's after the first."
        assert admin.refused("get", "invoices/?from=2027-01-02&to=2027-01-01") == (text, "to")

    @pytest.mark.parametrize("query", ["?age=x", "?state=late", "?from=x", "?client=x"])
    def test_wrong_ones(self, admin, query):
        assert admin.call("get", f"invoices/{query}").status_code == 400

    def test_the_list_takes_the_same_queries_for_1_and_12(self, admin, sent_invoice, bakery):
        def queries(path):
            with CaptureQueriesContext(connection) as found:
                admin.ok("get", path)
            return len(found)

        def add():
            pay(admin, sent_invoice(), "10")
            draft_with(bakery, by=admin.user)
            pay(admin, sent_invoice(total="5"), "5")

        add()
        before = queries("invoices/"), queries("invoices/totals/")
        for _ in range(4):
            add()
        assert (queries("invoices/"), queries("invoices/totals/")) == before


class TestTotals:
    def test_one_of_each(self, admin, books):
        assert totals(admin) == {
            "USD": {
                "currency": "USD",
                "drafts": {"count": 1, "amount": "90.00"},
                "open": {"count": 1, "amount": "150.00"},
                "overdue": {"count": 1, "amount": "100.00"},
                # A part of it was credited
                "paid": {"count": 1, "amount": "700.00"},
                "ages": {"not_due": "150.00", "up_to_30": "100.00", "up_to_60": "0.00", "older": "0.00"},
            }
        }

    def test_currencies_side_by_side(self, admin, sent_invoice):
        sent_invoice(), sent_invoice(currency="EUR", total="5"), sent_invoice(currency="JPY", total="700")
        found = totals(admin)
        assert list(found) == ["EUR", "JPY", "USD"]
        assert [row["open"]["amount"] for row in found.values()] == ["5.00", "700", "1000.00"]

    def test_only_what_they_may_open(self, admin, person, web, bakery, sent_invoice, southside):  # noqa: F811
        own = person(money="own", projects=[web])
        theirs = admin.make_budget(project_id=str(web.id), owner_id=str(own.user.id))
        sent_invoice(total="40", budget=Budget.objects.get(pk=theirs["id"]))
        sent_invoice()
        assert totals(own)["USD"]["open"] == {"count": 1, "amount": "40.00"}
        assert totals(admin)["USD"]["open"] == {"count": 2, "amount": "1040.00"}
        assert totals(southside) == {}
        assert person(projects=[web]).call("get", "invoices/totals/").status_code == 403


class TestOnThePageOfTheClient:
    """How much is still to pay, on top of every tab."""

    @staticmethod
    def unpaid(person, client):
        return person.ok("get", f"clients/{client.id}/summary/").get("unpaid")

    def test_what_is_left_in_each_currency(self, admin, bakery, sent_invoice):
        assert self.unpaid(admin, bakery) is None
        first = sent_invoice()
        pay(admin, first, "400")
        due(sent_invoice(total="50.00"), "2026-12-01")
        sent_invoice(total="70.00", currency="EUR")
        draft_with(bakery, "999.00", by=admin.user)
        assert self.unpaid(admin, bakery) == [
            {"currency": "EUR", "amount": "70.00"},
            {"currency": "USD", "amount": "650.00"},
        ]

    def test_paid_and_credited(self, admin, bakery, sent_invoice):
        pay(admin, sent_invoice(), "1000")
        credit(admin, sent_invoice(), Decimal("1000.00"))
        assert self.unpaid(admin, bakery) is None

    def test_who_reads_it(self, admin, bakery, sent_invoice, person, ws, web):
        sent_invoice()
        assert self.unpaid(person(projects=[web]), bakery) is None
        turn_off(ws, "billing")
        assert self.unpaid(admin, bakery) is None
