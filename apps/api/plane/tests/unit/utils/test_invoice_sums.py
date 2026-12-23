# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Splitting, discounts, tax and what's still to pay. The values come from the tables that were agreed."""

import random
from dataclasses import dataclass
from decimal import Decimal as D

import pytest

from plane.utils.invoice_sums import Settled, credit_tax_totals, discounted, split_amount, tax_totals

pytestmark = pytest.mark.unit


@dataclass(frozen=True)
class Rate:
    id: str
    name: str
    percent: D
    note: str = ""


VAT = Rate("a", "VAT 21%", D(21))
REVERSE = Rate("b", "VAT 0%", D(0), "VAT reverse charged")
TEN = Rate("c", "VAT 10%", D(10))


def numbers(*values):
    return [D(value) for value in values]


class TestSplit:
    @pytest.mark.parametrize(
        "amount, weights, currency, parts",
        [
            ("900.00", [180, 300, 120], "USD", numbers("270.00", "450.00", "180.00")),
            ("-200.00", [180, 300, 120], "USD", numbers("-60.00", "-100.00", "-40.00")),
            ("100.00", [20, 20, 20], "USD", numbers("33.33", "33.33", "33.34")),
            ("12500", [25, 25, 25], "JPY", numbers(4166, 4167, 4167)),
            ("10.00", [0, 5, 0], "USD", numbers(0, "10.00", 0)),
            ("10.00", [0, 0, 0], "USD", numbers("3.33", "3.33", "3.34")),
            ("0", [1, 2], "USD", numbers(0, 0)),
            ("10.00", [], "USD", []),
        ],
    )
    def test_by_weight(self, amount, weights, currency, parts):
        assert split_amount(D(amount), weights, currency) == parts

    @pytest.mark.parametrize("seed", range(200))
    def test_split_never_loses_a_cent(self, seed):
        dice = random.Random(seed)
        currency, cent = ("JPY", D(1)) if seed % 2 else ("USD", D("0.01"))
        amount = dice.randint(-10_000_000, 10_000_000) * cent
        weights = [dice.choice([0, dice.randint(1, 5000)]) for _ in range(dice.randint(1, 60))]
        parts = split_amount(amount, weights, currency)
        assert sum(parts) == amount
        exact = [amount * weight / sum(weights) for weight in weights] if any(weights) else parts
        # One more cent than fair at most, and never on the wrong side of zero
        assert all(abs(part - fair) <= cent and part * amount >= 0 for part, fair in zip(parts, exact))


@pytest.mark.parametrize(
    "usual, discount, currency, amount",
    [
        ("1234.56", "7.5", "USD", "1141.97"),
        ("1000", 0, "USD", "1000.00"),
        ("1000", 100, "USD", "0.00"),
        ("12345", "7.5", "JPY", "11419"),
    ],
)
def test_a_discount(usual, discount, currency, amount):
    assert discounted(D(usual), D(discount), currency) == D(amount)


class TestTax:
    @pytest.mark.parametrize(
        "lines, currency, totals",
        [
            ([(VAT, "826.45"), (REVERSE, "500.00")], "EUR", [("a", "826.45", "173.55"), ("b", "500.00", "0.00")]),
            ([(VAT, "1.07")] * 3, "EUR", [("a", "3.21", "0.67")]),
            ([(TEN, "33333")], "JPY", [("c", "33333", "3333")]),
            ([(TEN, "10.05")], "EUR", [("c", "10.05", "1.01")]),
            # In the order of first use, and what has no rate isn't in it
            ([(None, "9.00"), (REVERSE, "1.00"), (VAT, "1.00"), (REVERSE, "2.00")], "EUR", [("b", "3.00", "0.00"), ("a", "1.00", "0.21")]),  # noqa: E501
            ([(VAT, "100.00"), (VAT, "-20.00")], "EUR", [("a", "80.00", "16.80")]),
            ([], "EUR", []),
        ],
    )  # fmt: skip
    def test_is_worked_out_per_rate(self, lines, currency, totals):
        found = tax_totals([(rate, D(amount)) for rate, amount in lines], currency)
        assert [(tax.rate_id, tax.subtotal, tax.amount) for tax in found] == [
            (rate_id, D(subtotal), D(amount)) for rate_id, subtotal, amount in totals
        ]

    def test_says_what_the_rate_says(self):
        (tax,) = tax_totals([(REVERSE, D(5))], "EUR")
        assert (tax.name, tax.percent, tax.note) == ("VAT 0%", 0, "VAT reverse charged")

    @staticmethod
    def credit_all(rate, amounts, currency="EUR"):
        """The tax of each of these credits, one after the other, on an invoice they're all of."""
        invoice, credited, taxes = tax_totals([(rate, sum(amounts))], currency), [], []
        for amount in amounts:
            totals = credit_tax_totals([(rate, amount)], invoice, credited, currency)
            credited += totals
            taxes.append(totals[0].amount)
        return invoice[0].amount, taxes

    def test_the_credit_that_completes_a_rate_takes_what_is_left(self):
        assert self.credit_all(TEN, numbers("5.02", "5.03")) == (D("1.01"), numbers("0.50", "0.51"))

    def test_small_credits_never_give_back_more_tax_than_there_was(self):
        total, taxes = self.credit_all(TEN, [D("0.05")] * 40)
        assert (total, sum(taxes), max(taxes), min(taxes)) == (D("0.20"), D("0.20"), D("0.01"), 0)

    def test_two_rates_are_credited_apart(self):
        invoice = tax_totals([(VAT, D("100.00")), (TEN, D("10.05"))], "EUR")
        found = credit_tax_totals([(TEN, D("10.05")), (None, D(3)), (VAT, D("50.00"))], invoice, [], "EUR")
        assert [(tax.rate_id, tax.amount) for tax in found] == [("c", D("1.01")), ("a", D("10.50"))]


@pytest.mark.parametrize(
    "total, credited, amounts, still, over, state",
    [
        (1000, 0, {}, 1000, 0, "sent"),
        (1000, 0, {"payment": 400}, 600, 0, "partly_paid"),
        (1000, 200, {"payment": 1000, "moved_to_credit": 200}, 0, 0, "paid"),
        (1000, 200, {"payment": 1000, "refund": 200}, 0, 0, "paid"),
        (1000, 200, {}, 800, 0, "sent"),
        (1000, 800, {"payment": 500}, 0, 300, "paid"),
        (1000, 800, {"payment": 500, "refund": 300}, 0, 0, "paid"),
        (1000, 1000, {}, 0, 0, "credited"),
        (1000, 0, {"payment": 1000, "refund": 1000}, 1000, 0, "sent"),
        (1000, 0, {"payment": 995, "written_off": 5}, 0, 0, "paid"),
        (1000, 1000, {"payment": 1000, "moved_to_credit": 1000}, 0, 0, "credited"),
        (800, 0, {"credit_used": 800}, 0, 0, "paid"),
        (1200, 0, {"credit_used": 1000}, 200, 0, "partly_paid"),
        (0, 0, {}, 0, 0, "paid"),
    ],
)
def test_still_to_pay(total, credited, amounts, still, over, state):
    settled = Settled(D(total), D(credited), {kind: D(amount) for kind, amount in amounts.items()})
    assert (settled.still_to_pay, settled.money_over, settled.state) == (still, over, state)
