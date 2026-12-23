# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""The sums of an invoice: discounts, tax, and what's still to pay. Only numbers in here, no records."""

# Python imports
from collections.abc import Iterable, Sequence
from dataclasses import dataclass, field
from decimal import Decimal

# Module imports
from plane.utils.budget import ZERO, round_money, share_out


def discounted(usual, discount, currency):
    return round_money(usual * (100 - Decimal(discount)) / 100, currency)


def split_amount(amount: Decimal, weights: Sequence, currency) -> list[Decimal]:
    """Split an amount by weight, to the cent. Without any weight it's split evenly."""
    if not any(weights):
        weights = [1] * len(weights)
    everything = sum(weights)
    # Rounded the same way below zero, so a credit note mirrors its invoice
    sign = -1 if amount < 0 else 1
    parts = share_out(weights, abs(amount), lambda so_far: abs(amount) * so_far / everything, currency)
    return [sign * part for part in parts]


@dataclass(frozen=True)
class TaxTotal:
    """All lines with one tax rate. Tax is rounded once per rate."""

    rate_id: str | None
    name: str
    percent: Decimal
    note: str
    subtotal: Decimal
    amount: Decimal


def tax_totals(lines: Iterable, currency) -> list[TaxTotal]:
    """The tax of these lines, as pairs of a rate and an amount. In the order the rates first show up."""
    rates, subtotals = {}, {}
    for rate, amount in lines:
        if rate is None:
            continue
        rates.setdefault(rate.id, rate)
        subtotals[rate.id] = subtotals.get(rate.id, ZERO) + amount
    return [
        TaxTotal(
            rate_id=rate_id,
            name=rate.name,
            percent=rate.percent,
            note=rate.note,
            subtotal=subtotals[rate_id],
            amount=round_money(subtotals[rate_id] * rate.percent / 100, currency),
        )
        for rate_id, rate in rates.items()
    ]


def _of_rate(taxes, rate_id):
    taxes = [tax for tax in taxes if tax.rate_id == rate_id]
    return sum((tax.subtotal for tax in taxes), ZERO), sum((tax.amount for tax in taxes), ZERO)


def credit_tax_totals(lines, invoice_taxes, credited_taxes, currency) -> list[TaxTotal]:
    """The tax of a credit, with all amounts above zero. Together, credits give back exactly the tax there was.

    So the credit that completes a rate takes what's left, and none before it takes more than that.
    """
    totals = []
    for tax in tax_totals(lines, currency):
        subtotal, amount = _of_rate(invoice_taxes, tax.rate_id)
        credited_subtotal, credited_amount = _of_rate(credited_taxes, tax.rate_id)
        left = amount - credited_amount
        completes = credited_subtotal + tax.subtotal == subtotal
        totals.append(
            TaxTotal(**{**vars(tax), "amount": left if completes else min(tax.amount, left, key=abs)}),
        )
    return totals


@dataclass(frozen=True)
class Settled:
    """Where an invoice stands: its total, what was credited, and the money that came in or went out by kind."""

    total: Decimal
    credited: Decimal = ZERO
    amounts: dict[str, Decimal] = field(default_factory=dict)

    @property
    def _received(self):
        """What came in, however it did, less what went back out."""
        came_in = sum(self.amounts.get(kind, ZERO) for kind in ("payment", "credit_used", "written_off"))
        return came_in - sum(self.amounts.get(kind, ZERO) for kind in ("refund", "moved_to_credit"))

    @property
    def balance(self):
        """Below zero, the client paid more than they owe."""
        return self.total - self.credited - self._received

    @property
    def still_to_pay(self):
        return max(self.balance, ZERO)

    @property
    def money_over(self):
        """What someone still has to give back, or keep for the next invoice."""
        return max(-self.balance, ZERO)

    @property
    def state(self):
        if self.credited and self.credited == self.total:
            return "credited"
        if self.balance <= 0:
            return "paid"
        return "partly_paid" if self._received > 0 else "sent"
