# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""What's left of what a budget earned after people and expenses. Only for people with ``Money.sees_all``."""

# Python imports
from dataclasses import dataclass, field
from decimal import ROUND_HALF_UP, Decimal
from uuid import UUID

ZERO = Decimal(0)


@dataclass(frozen=True)
class Profit:
    """The numbers of a line, a month or a budget. Every amount is rounded already, so they can be added up."""

    currency: str
    earned: Decimal = ZERO
    # Of it, what hours and fixed prices earned. Expenses say nothing about an hour
    earned_by_work: Decimal = ZERO
    worked: int = 0
    people_cost: Decimal = ZERO
    expense_cost: Decimal = ZERO
    # What people cost in other currencies. Never added to the rest
    other_costs: dict[str, Decimal] = field(default_factory=dict)
    # Minutes of people who have no cost set
    people_without: dict[UUID, int] = field(default_factory=dict)

    @property
    def cost(self) -> Decimal:
        return self.people_cost + self.expense_cost

    @property
    def profit(self) -> Decimal | None:
        """None when a part of the cost is in another currency."""
        return None if self.other_costs else self.earned - self.cost

    @property
    def margin(self) -> Decimal | None:
        """How much of what's earned is left, in percent."""
        if self.profit is None or not self.earned:
            return None
        return (self.profit * 100 / self.earned).quantize(Decimal("0.1"), ROUND_HALF_UP)

    @property
    def hour_brought_in(self) -> Decimal | None:
        """What an hour of work earned, however long it took. Not rounded."""
        return self.earned_by_work * 60 / self.worked if self.worked else None


def _merged(parts) -> dict:
    whole = {}
    for part in parts:
        for key, value in part.items():
            whole[key] = whole.get(key, 0) + value
    return whole


def add_profit(currency, parts) -> Profit:
    parts = list(parts)
    return Profit(
        currency=currency,
        earned=sum((part.earned for part in parts), ZERO),
        earned_by_work=sum((part.earned_by_work for part in parts), ZERO),
        worked=sum(part.worked for part in parts),
        people_cost=sum((part.people_cost for part in parts), ZERO),
        expense_cost=sum((part.expense_cost for part in parts), ZERO),
        other_costs=_merged(part.other_costs for part in parts),
        people_without=_merged(part.people_without for part in parts),
    )


class AfterCost:
    """Gives the sums of a line, a month or a budget these numbers. They're there once the cost was loaded."""

    @property
    def after_cost(self) -> Profit:
        raise NotImplementedError

    cost = property(lambda self: self.after_cost.cost)
    people_cost = property(lambda self: self.after_cost.people_cost)
    expense_cost = property(lambda self: self.after_cost.expense_cost)
    other_costs = property(lambda self: self.after_cost.other_costs)
    profit = property(lambda self: self.after_cost.profit)
    margin = property(lambda self: self.after_cost.margin)
    hour_brought_in = property(lambda self: self.after_cost.hour_brought_in)


class LineAfterCost(AfterCost):
    """For ``LineSums``."""

    @property
    def after_cost(self) -> Profit:
        if self.people is None:
            raise RuntimeError("Load the cost first.")
        costs = dict(self.people.amounts)
        return Profit(
            currency=self.currency,
            earned=self.earned,
            earned_by_work=ZERO if self.is_cost else self.earned,
            worked=self.worked,
            people_cost=costs.pop(self.currency, ZERO),
            expense_cost=self.expenses.net,
            other_costs={currency: amount for currency, amount in costs.items() if amount},
            people_without=self.people.people_without,
        )


class BudgetAfterCost(AfterCost):
    """For ``BudgetSums``: its lines, and the expenses that are on none of them."""

    @property
    def off_lines_after_cost(self) -> Profit:
        off = self.off_lines
        return Profit(currency=self.budget.currency, earned=off.billed, expense_cost=off.net)

    @property
    def after_cost(self) -> Profit:
        lines = [line.after_cost for line in self.lines]
        return add_profit(self.budget.currency, [*lines, self.off_lines_after_cost])
