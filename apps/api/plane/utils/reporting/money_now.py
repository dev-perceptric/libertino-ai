# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""How things stand with the money today: which budgets need a look, and who hasn't paid.

The charts on a dashboard and the questions both read it here, so they can't disagree. Everything takes a
``plane.utils.reporting.query.Reader`` and gives only what that person may see.
"""

# Python imports
from dataclasses import dataclass
from datetime import date
from decimal import Decimal

# Module imports
from plane.db.models import BudgetState, Invoice, InvoiceKind, InvoiceState
from plane.utils.budget import ZERO, BudgetSums, budget_sums
from plane.utils.invoice_sources import ReadyBudget, ready_to_invoice
from plane.utils.invoices import follow
from plane.utils.payments import settled
from plane.utils.who_owes import waiting_for

UNPAID = (InvoiceState.SENT, InvoiceState.PARTLY_PAID)
# How late, and up to how many days
AGES = (("not_late", 0), ("up_to_30", 30), ("31_to_60", 60), ("more_than_60", None))


@dataclass(frozen=True)
class OpenInvoice:
    invoice: Invoice
    left: Decimal
    days_late: int
    # A bank payment that takes a few days. It's part of ``left`` until it's there
    on_its_way: Decimal = ZERO

    @property
    def age(self) -> str:
        return next(key for key, until in AGES if until is None or self.days_late <= until)


def open_invoices(reader) -> list[OpenInvoice]:
    """What still has to come in, the longest late first. What was credited is off it already."""
    invoices = Invoice.readable_by(reader.user, reader.workspace.slug).filter(
        kind=InvoiceKind.INVOICE, state__in=UNPAID, sent_at__isnull=False
    )
    invoices = list(invoices.select_related("client").order_by("due_date", "number"))
    stands, (waiting, _) = settled(invoices), waiting_for(invoices)
    return [
        OpenInvoice(
            *(invoice, stands[invoice.id].still_to_pay, _days_late(invoice, reader.today)),
            on_its_way=waiting.get(invoice.id, ZERO),
        )
        for invoice in invoices
        if stands[invoice.id].still_to_pay > 0
    ]


def has_sent_invoices(reader) -> bool:
    """Whether any went out, so "nothing is open" says that they were paid."""
    invoices = Invoice.readable_by(reader.user, reader.workspace.slug)
    return invoices.filter(kind=InvoiceKind.INVOICE, sent_at__isnull=False).exists()


def _days_late(invoice, today: date) -> int:
    return max(0, (today - invoice.due_date).days) if invoice.due_date else 0


def ready_now(reader) -> list[ReadyBudget]:
    """The same as Billing's list of what's ready."""
    return ready_to_invoice(reader.money, reader.today)


def waiting_drafts(reader) -> list[tuple[Invoice, Decimal]]:
    """Drafts, and what they come to without tax."""
    drafts = Invoice.readable_by(reader.user, reader.workspace.slug).filter(
        kind=InvoiceKind.INVOICE, state__in=(InvoiceState.DRAFT, InvoiceState.SCHEDULED)
    )
    drafts = list(drafts.select_related("workspace", "client__workspace", "client__tax_rate"))
    live = follow(drafts) if drafts else {}
    return [(draft, live[draft.id].subtotal) for draft in drafts if live[draft.id].subtotal]


# Budgets


def active_budgets(reader):
    """The ones this person can open that are going on."""
    return reader.money.budgets().filter(state=BudgetState.ACTIVE)


def has_active_budgets(reader) -> bool:
    return active_budgets(reader).exists()


def active_sums(reader) -> list[BudgetSums]:
    """The sums of those. Of a retainer, the period that's shown."""
    budgets = active_budgets(reader).select_related("client__workspace", "workspace", "project")
    return list(budget_sums(budgets, reader.today).values())


@dataclass(frozen=True)
class Look:
    """A budget someone should look at."""

    sums: BudgetSums
    # "over", "nearly" or "past_end"
    reason: str
    sees_money: bool

    @property
    def budget(self):
        return self.sums.budget

    @property
    def used_minutes(self) -> int:
        return self.sums.used_of_planned_minutes + self.sums.over_minutes

    @property
    def money_left(self) -> Decimal | None:
        """What's left of the amounts that time uses up. Only for someone who sees them."""
        if not self.sees_money or self.sums.left is None:
            return None
        return self.sums.left

    @property
    def percent(self) -> int:
        """How much of it is used, in hours."""
        planned = self.sums.planned_minutes
        return round(Decimal(self.used_minutes) * 100 / planned) if planned else 0


def budgets_to_look_at(reader) -> list[Look]:
    """Worst first: over, then nearly used up, then past the end."""
    found = []
    for sums in active_sums(reader):
        sees_money = reader.money.sees(sums.budget)
        reason = sums.attention(sees_money)
        if reason:
            found.append(Look(sums, reason, sees_money))
    order = ("over", "nearly", "past_end")
    return sorted(
        found,
        key=lambda look: (order.index(look.reason), -look.percent, look.budget.name.casefold(), look.budget.number),
    )
