# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""What a deal is worth: the sum of its services, or a rough value as long as nothing has a price.

Nothing here needs the database. Read deals with their client, workspace and ``budget__services`` at once.
"""

# Python imports
from calendar import monthrange
from collections import defaultdict
from dataclasses import dataclass
from decimal import Decimal
from zoneinfo import ZoneInfo

# Module imports
from plane.db.models import Billing, BudgetKind
from plane.utils.budget import LineSums, add_up, client_price_of, round_money

# What a retainer without an end counts as in totals and sorting
OPEN_END_MONTHS = 12


@dataclass(frozen=True)
class DealValue:
    currency: str
    # Of a retainer it's one month
    amount: Decimal | None
    # None with an open end
    total: Decimal | None
    counts_as: Decimal | None
    # "services", "rough" or ""
    comes_from: str
    has_open_hours: bool


def _has_price(line):
    return line.billing != Billing.NOT_BILLED and (line.price is not None or client_price_of(line) is not None)


def is_priced(line):
    """Whether this line says what it comes to. Hours as they come have a price and no total."""
    return line.quantity is not None and _has_price(line)


def agreed_total(lines, today):
    return add_up(LineSums(line, 0, 0, today).total for line in lines if is_priced(line))


def deal_value(deal, today) -> DealValue:
    budget = deal.budget
    is_retainer = budget.kind == BudgetKind.RETAINER
    # A line that stopped has no fee in the months to come. In a one-off budget it still counts
    lines = [line for line in budget.services.all() if not (is_retainer and line.closed_at)]
    for line in lines:
        # The budget came with its client and workspace already
        line.budget = budget
    amount, comes_from = agreed_total(lines, today), "services"
    if amount is None:
        amount, comes_from = deal.rough_value, "rough" if deal.rough_value is not None else ""
        amount = None if amount is None else round_money(amount, budget.currency)
    total = counts_as = amount
    if is_retainer and amount is not None:
        total = amount * deal.months if deal.months else None
        counts_as = amount * (deal.months or OPEN_END_MONTHS)
    return DealValue(
        currency=budget.currency,
        amount=amount,
        total=total,
        counts_as=counts_as,
        comes_from=comes_from,
        has_open_hours=any(line.quantity is None and _has_price(line) for line in lines),
    )


def money_text(amount, currency):
    """Amounts travel as text with the cents of their currency."""
    return None if amount is None else str(round_money(amount, currency))


def value_data(value) -> dict:
    return {
        "currency": value.currency,
        "amount": money_text(value.amount, value.currency),
        "total": money_text(value.total, value.currency),
        "counts_as": money_text(value.counts_as, value.currency),
        "comes_from": value.comes_from,
        "has_open_hours": value.has_open_hours,
    }


def column_totals(values, first) -> list[dict]:
    """One amount per currency, with the workspace's own currency first."""
    totals = defaultdict(Decimal)
    for value in values:
        if value.counts_as is not None:
            totals[value.currency] += value.counts_as
    return [
        {"currency": currency, "amount": money_text(totals[currency], currency)}
        for currency in sorted(totals, key=lambda currency: (currency != first, currency))
    ]


def last_day(starts_on, months):
    """The last day of a retainer. The first month counts, also when it's a short one. None with an open end."""
    if not months:
        return None
    count = starts_on.year * 12 + starts_on.month - 1 + months - 1
    year, month = count // 12, count % 12 + 1
    return starts_on.replace(year=year, month=month, day=monthrange(year, month)[1])


def days_since(moment, now, tz):
    """Calendar days between two moments, in this timezone."""
    zone = ZoneInfo(tz)
    return (now.astimezone(zone).date() - moment.astimezone(zone).date()).days
