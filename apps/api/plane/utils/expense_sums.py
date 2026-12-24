# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""What expenses add to the numbers of a budget. ``plane.utils.expenses`` says who may see and save them."""

# Python imports
from collections import defaultdict
from datetime import date
from decimal import ROUND_HALF_UP, Decimal
from typing import NamedTuple
from uuid import UUID

# Module imports
from plane.db.models import Expense, Payer

ZERO = Decimal(0)


class ExpenseSums(NamedTuple):
    # What the client pays, and what the agency paid, without tax
    billed: Decimal = ZERO
    net: Decimal = ZERO


class ExpenseRow(NamedTuple):
    budget_id: UUID
    # Empty: it's on the budget, on none of its lines
    line_id: UUID | None
    date: date
    billed: Decimal
    net: Decimal
    id: UUID | None = None


def net_of(amount, tax, currency) -> Decimal:
    """What a receipt comes to without tax, in its own currency."""
    return _round(amount - tax, currency)


def billed_of(net, markup, payer, currency) -> Decimal:
    """What the client pays for it. Nothing, when it's part of the price or the agency's own."""
    return _round(net * (100 + markup) / 100, currency) if payer == Payer.CLIENT else ZERO


def _round(amount, currency):
    # That file builds on this one
    from plane.utils.budget import round_money

    return round_money(amount, currency, ROUND_HALF_UP)


def expense_rows(budget_ids) -> list[ExpenseRow]:
    """Every expense on these budgets, in one query."""
    rows = Expense.objects.filter(budget__in=budget_ids).order_by()
    names = ("budget_id", "service_id", "date", "billable_amount", "net_amount", "id")
    return [ExpenseRow(*row) for row in rows.values_list(*names)]


def expense_sums(rows, first: date | None = None, last: date | None = None) -> dict:
    """What they come to by budget and line, from ``first`` to ``last``. Nothing found is an ``ExpenseSums()``."""
    sums = defaultdict(ExpenseSums)
    for row in rows:
        if (first and row.date < first) or (last and row.date > last):
            continue
        so_far = sums[row.budget_id, row.line_id]
        sums[row.budget_id, row.line_id] = ExpenseSums(so_far.billed + row.billed, so_far.net + row.net)
    return sums
