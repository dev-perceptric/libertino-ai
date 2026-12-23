# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""What a new rate does to hours that were worked already.

An hours line without a price of its own follows what its client pays. When that changes, its hours come to
something else, so whoever changes it sees the difference and says yes first.
"""

# Django imports
from django.db.models import Sum

# Module imports
from plane.db.models import Billing, BudgetKind, BudgetState, Service
from plane.utils.activity import Change
from plane.utils.budget import LineSums, client_price_of, live_time, round_money, taken_of
from plane.utils.budget_history import about_line, record_changes

QUESTION = "This changes what hours that were worked already come to."


class Repricing:
    """Compares active one-off budgets before and after ``change``, which alters the client or the budgets in memory.

    Making one also makes the change. A finished budget has its prices written in, and a retainer keeps the price
    of each month, so neither changes.
    """

    def __init__(self, budgets, change):
        self.budgets = [
            budget
            for budget in budgets
            if budget.state == BudgetState.ACTIVE and budget.kind == BudgetKind.ONE_OFF and budget.pk
        ]
        self.lines = self._lines()
        before = self._sums()
        old_prices = self._prices()
        change()
        after = self._sums()
        self.new_prices = [
            (line, old, new) for line, old, new in zip(self.lines, old_prices, self._prices()) if old != new
        ]
        # A row for each budget with worked hours that come to something else
        self.rows = [row for budget in self.budgets if (row := self._row(budget, before[budget.id], after[budget.id]))]

    def _lines(self):
        budgets = {budget.id: budget for budget in self.budgets}
        lines = list(
            Service.objects.filter(
                budget__in=budgets, billing=Billing.HOURS, price__isnull=True, deleted_at__isnull=True
            )
        )
        for line in lines:
            # The same client in memory, so the change shows
            line.budget = budgets[line.budget_id]
        time = live_time().filter(service__in=lines).order_by().values("service_id")
        self.time = {
            row["service_id"]: (row["worked"], row["billed"])
            for row in time.annotate(worked=Sum("minutes"), billed=Sum("billable_minutes"))
        }
        self.taken = taken_of(self.time)
        return lines

    def _prices(self):
        return [client_price_of(line) for line in self.lines]

    def _sums(self):
        sums = {budget.id: [] for budget in self.budgets}
        for line in self.lines:
            if line.id in self.time:
                sums[line.budget_id].append(LineSums(line, *self.time[line.id], taken=self.taken[line.id]))
        return sums

    @staticmethod
    def _row(budget, before, after):
        """What the client pays for these hours. When that stays the same, what they use up can still change."""
        for amount in ("earned", "used"):
            changed = [(old, new) for old, new in zip(before, after) if getattr(old, amount) != getattr(new, amount)]
            if changed:
                return {
                    "id": str(budget.id),
                    "name": budget.name,
                    "number": budget.number,
                    "minutes": sum(new.used_minutes for _, new in changed),
                    "currency": budget.currency,
                    "before": str(round_money(sum(getattr(old, amount) for old, _ in changed), budget.currency)),
                    "after": str(round_money(sum(getattr(new, amount) for _, new in changed), budget.currency)),
                }
        return None

    @property
    def question(self):
        """What a 409 answers."""
        return {"code": "price_change", "error": QUESTION, "budgets": self.rows}

    def record(self, *, actor):
        """Keep the new prices in the history of each budget."""
        for budget in self.budgets:
            changes = [
                Change(
                    "line_price",
                    *({**about_line(line), "value": None if price is None else f"{price:.2f}"} for price in prices),
                    is_money=True,
                )
                for line, *prices in self.new_prices
                if line.budget_id == budget.id
            ]
            record_changes(budget, changes, actor=actor)


def reprice_client(client, change) -> Repricing:
    """The same for every budget of a client. ``change`` alters this client. Lock the client first."""
    budgets = list(
        client.budgets.filter(state=BudgetState.ACTIVE, kind=BudgetKind.ONE_OFF)
        .select_related("workspace")
        .order_by("created_at")
    )
    for budget in budgets:
        budget.client = client
    return Repricing(budgets, change)
