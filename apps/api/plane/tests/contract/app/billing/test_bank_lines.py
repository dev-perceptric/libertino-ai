# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Lines of a bank statement, and the invoices they're probably for."""

import re
from datetime import date
from decimal import Decimal as D
from uuid import UUID

import pytest

from plane.db.models import Invoice, Payment
from plane.tests.contract.app.billing.conftest import Person, with_details
from plane.tests.contract.app.billing.test_payment_account import southside  # noqa: F401
from plane.tests.contract.app.billing.test_payments import at_once, where
from plane.utils.bank_lines import BankLine, OpenInvoice, fingerprint, match_lines

pytestmark = [pytest.mark.contract, pytest.mark.django_db]

DAY = date(2026, 12, 22)
MATCH, BULK = "payments/match/", "payments/bulk/"


def line(amount, text=""):
    return BankLine(DAY, D(amount), text)


def owed(number, client, left):
    return OpenInvoice(UUID(int=int(re.sub(r"\D", "", number))), number, client, D(left))


def found(lines, invoices):
    """The numbers and amounts of each line, and why."""
    numbers = {invoice.id: invoice.number for invoice in invoices}
    return [
        [(numbers[match.invoice_id], str(match.amount), match.why) for match in matches]
        for matches in match_lines(lines, invoices)
    ]


RIVERSIDE = owed("INV-0042", "Riverside Bakery", "1210.00")
LUMEN = owed("INV-0043", "Lumen", "500.00")


class TestMatching:
    @pytest.mark.parametrize(
        "text",
        ["INV-0042 Riverside", "inv 0042", "Payment inv0042.", "ref:INV - 00 42", "INV-\n0042", "XINV-0042/2026"],
    )
    def test_the_number_in_the_text(self, text):
        # Also when they paid another amount
        assert found([line("700", text)], [RIVERSIDE, LUMEN]) == [[("INV-0042", "700", "number")]]

    @pytest.mark.parametrize("text", ["INV-00421", "INV-042", "0042", "INV 0044"])
    def test_another_number(self, text):
        assert found([line("700", text)], [RIVERSIDE, LUMEN]) == [[]]

    def test_a_number_that_starts_with_the_year(self):
        invoice = owed("2026-007", "Lumen", "500.00")
        assert found([line("1", "12026-007"), line("1", "paid 1 2026 007")], [invoice]) == [
            [],
            [("2026-007", "1", "number")],
        ]

    def test_one_line_for_two_invoices(self):
        first, second = owed("INV-0042", "Riverside", "1000.00"), owed("INV-0043", "Riverside", "500.00")
        assert found([line("1500", "INV-0042 INV-0043")], [first, second]) == [
            [("INV-0042", "1000.00", "number"), ("INV-0043", "500.00", "number")]
        ]
        # It doesn't add up, so someone has to look
        assert found([line("1400", "INV-0042 INV-0043")], [first, second]) == [[]]

    def test_the_name_and_the_amount(self):
        same = owed("INV-0050", "Harbor", "1210.00")
        assert found([line("1210", "SEPA from RIVERSIDE BV")], [same, RIVERSIDE]) == [[("INV-0042", "1210", "name")]]
        assert found([line("1200", "SEPA from RIVERSIDE BV")], [same, RIVERSIDE]) == [[]]

    def test_short_words_say_nothing(self):
        both = [owed("INV-0001", "The Inn", "10.00"), owed("INV-0002", "Zen Bar", "10.00")]
        assert found([line("10", "the inn")], both) == [[]]

    def test_only_the_amount(self):
        assert found([line("500", "thanks!")], [RIVERSIDE, LUMEN]) == [[("INV-0043", "500", "amount")]]

    def test_two_invoices_of_the_same_amount_get_no_guess(self):
        both = [RIVERSIDE, owed("INV-0044", "Riverside Bakery", "1210.00")]
        assert found([line("1210", "Riverside"), line("1210", "")], both) == [[], []]

    def test_an_invoice_is_suggested_by_amount_once(self):
        assert found([line("500"), line("500")], [LUMEN]) == [[("INV-0043", "500", "amount")], []]
        # A line with its number goes first, wherever it is
        assert found([line("500"), line("500", "INV-0043")], [LUMEN]) == [[], [("INV-0043", "500", "number")]]

    def test_the_same_line_wrapped_in_another_way(self):
        assert fingerprint(line("10", "INV-1 Riverside ")) == fingerprint(line("10.00", "inv-1\nriverside"))
        others = [line("10.01", "a"), line("10", "b"), BankLine(date(2026, 12, 21), D(10), "a")]
        assert len({fingerprint(other) for other in [line("10", "a"), *others]}) == 4


def typed(amount, text="", day="2026-12-22"):
    return {"date": day, "amount": amount, "text": text}


def picked(invoice, amount, row, **more):
    return {"invoice_id": str(invoice.id), "amount": amount, "date": row["date"], "line": row, **more}


class TestTheStatement:
    def match(self, person, *lines, currency="USD"):
        return person.ok("post", MATCH, {"currency": currency, "lines": list(lines)})

    def test_what_it_answers(self, admin, sent_invoice):
        invoice, euros = sent_invoice(), sent_invoice(currency="EUR")
        lines = [typed("-12", "Rent"), typed("1000", "INV-0001 Bakery"), typed("0"), typed("1000", euros.number)]
        assert self.match(admin, *lines) == {
            "lines": [
                {
                    **{"index": 1, "nth": 1, "is_recorded": False},
                    "matches": [
                        {
                            **{"invoice_id": str(invoice.id), "number": "INV-0001", "client_name": "Bakery"},
                            **{"left": "1000.00", "amount": "1000.00", "why": "number"},
                        }
                    ],
                },
                {"index": 3, "nth": 1, "is_recorded": False, "matches": []},
            ],
            "skipped": 2,
        }
        assert not Payment.objects.exists()

    def test_pasting_the_same_statement_twice(self, admin, sent_invoice):
        first, second = sent_invoice(total="1000"), sent_invoice(total="500")
        row = typed("1500", "INV-0001 INV-0002")
        [answer] = self.match(admin, row)["lines"]
        payments = [
            {**row, "invoice_id": match["invoice_id"], "amount": match["amount"], "line": row}
            for match in answer["matches"]
        ]
        assert admin.ok("post", BULK, {"payments": payments}) == {"recorded": 2, "failed": []}
        assert where(first) == where(second) == ("0.00", "paid")
        assert self.match(admin, {**row, "text": "inv-0001  INV-0002"})["lines"] == [
            {"index": 0, "nth": 1, "is_recorded": True, "matches": []}
        ]
        # A page that was open since before
        text = "This line was recorded already."
        failed = [{"index": 0, "error": text}, {"index": 1, "error": text}]
        assert admin.ok("post", BULK, {"payments": payments}) == {"recorded": 0, "failed": failed}
        assert Payment.objects.count() == 2
        admin.ok("delete", f"invoices/{first.id}/payments/{Payment.objects.get(invoice=first).id}/")
        assert admin.ok("post", BULK, {"payments": payments[:1]})["recorded"] == 1

    def test_two_equal_lines(self, admin, sent_invoice):
        """Someone paid the same twice on one day. Their bank writes that down twice."""
        invoices = [sent_invoice(total="500") for _ in range(2)]
        lines = [typed("500", "Bakery BV"), typed("-3", "Costs"), typed("500", "bakery  bv")]
        rows = self.match(admin, *lines)["lines"]
        assert [(row["index"], row["nth"], row["is_recorded"]) for row in rows] == [(0, 1, False), (2, 2, False)]
        payments = [
            picked(invoice, "500", {**lines[row["index"]], "nth": row["nth"]}) for invoice, row in zip(invoices, rows)
        ]
        assert admin.ok("post", BULK, {"payments": payments}) == {"recorded": 2, "failed": []}
        assert [where(invoice) for invoice in invoices] == [("0.00", "paid")] * 2
        assert [row["is_recorded"] for row in self.match(admin, *lines)["lines"]] == [True, True]
        assert admin.ok("post", BULK, {"payments": payments})["recorded"] == 0
        # The third is new
        assert [row["is_recorded"] for row in self.match(admin, *lines, lines[0])["lines"]] == [True, True, False]

    def test_one_bad_line_does_not_stop_the_others(self, admin, sent_invoice):
        invoice = sent_invoice()
        good, late = typed("400", "a"), typed("300", "b", day="2027-02-01")
        payments = [picked(invoice, "400", good, note="Thanks"), picked(invoice, "300", late)]
        payments.append(picked(invoice, "600", typed("600", "c")))
        answer = admin.ok("post", BULK, {"payments": payments})
        assert answer == {"recorded": 2, "failed": [{"index": 1, "error": "The date can't be in the future."}]}
        assert where(invoice) == ("0.00", "paid")
        assert set(Payment.objects.values_list("how", "note")) == {("transfer", "Thanks"), ("transfer", "")}

    def test_nothing_from_another_workspace(self, admin, southside, sent_invoice):  # noqa: F811
        invoice, row = sent_invoice(), typed("1000", "INV-0001")
        [answer] = self.match(southside, row)["lines"]
        assert answer["matches"] == []
        found = southside.ok("post", BULK, {"payments": [picked(invoice, "1000", row)]})
        assert found == {"recorded": 0, "failed": [{"index": 0, "error": "That invoice isn't here anymore."}]}
        assert not Payment.objects.exists()
        # What they recorded says nothing about ours
        admin.ok("post", BULK, {"payments": [picked(invoice, "1000", row)]})
        assert self.match(southside, row)["lines"][0]["is_recorded"] is False

    def test_who_may(self, person, sent_invoice):
        invoice, row = sent_invoice(), typed("1000", "INV-0001")
        for money, role in (("own", 15), ("none", 15), ("none", 5)):
            someone = person(money=money, role=role)
            assert someone.call("post", MATCH, {"currency": "USD", "lines": [row]}).status_code == 403
            assert someone.call("post", BULK, {"payments": [picked(invoice, "1000", row)]}).status_code == 403
        assert self.match(person(money="all"), row)["lines"][0]["matches"]

    def test_only_what_is_open(self, admin, sent_invoice, make_client):
        with_details(lumen := make_client("Lumen"))
        paid, other = sent_invoice(total="70"), sent_invoice(lumen, total="70")
        admin.ok("post", BULK, {"payments": [picked(paid, "70", typed("70", "x"))]})
        [answer] = self.match(admin, typed("70", "y"))["lines"]
        assert [match["invoice_id"] for match in answer["matches"]] == [str(other.id)]

    def test_too_many_and_none(self, admin):
        text, field = admin.refused("post", MATCH, {"currency": "USD", "lines": [typed("1")] * 501})
        assert (text, field) == ("Do up to 500 lines at a time.", "lines")
        assert admin.call("post", MATCH, {"currency": "USD", "lines": []}).status_code == 400
        assert admin.call("post", BULK, {"payments": [{"amount": "1"}]}).status_code == 400

    @pytest.mark.django_db(transaction=True)
    def test_two_people_with_the_same_statement(self, admin, sent_invoice):
        invoice, row = sent_invoice(), typed("400", "INV-0001")
        data = {"payments": [picked(invoice, "400", row)]}
        answers = at_once(*[lambda: Person(admin.user).ok("post", BULK, data)] * 2)
        assert sorted(answer["recorded"] for answer in answers) == [0, 1], answers
        assert Invoice.objects.get(pk=invoice.pk).state == "partly_paid"

    @pytest.mark.django_db(transaction=True)
    def test_one_line_for_two_clients_at_once(self, admin, sent_invoice, make_client):
        with_details(lumen := make_client("Lumen"))
        row = typed("500", "Deposit")
        jobs = [
            lambda invoice=invoice: Person(admin.user).ok("post", BULK, {"payments": [picked(invoice, "500", row)]})
            for invoice in (sent_invoice(total="500"), sent_invoice(lumen, total="500"))
        ]
        answers = at_once(*jobs)
        assert sorted(answer["recorded"] for answer in answers) == [0, 1], answers
        assert Payment.objects.get().amount == 500
