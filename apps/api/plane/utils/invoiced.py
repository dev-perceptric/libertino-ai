# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Which expenses and budget lines are on an invoice. For hours, see ``plane.utils.invoiced_time``."""

# Python imports
from decimal import Decimal
from uuid import UUID

# Django imports
from django.db.models import Sum

# Module imports
from plane.db.models import Invoice, InvoiceKind, InvoiceTime
from plane.utils.modules import module_on


def knows_invoices(slug) -> bool:
    """Whether this workspace makes its invoices here. If not, nobody can say what still has to go on one."""
    return module_on(slug, "billing")


def invoiced_expenses(expense_ids) -> dict[UUID, Decimal]:
    """What each of these expenses came to on the invoice it's on. ``expense_ids`` can be a query.

    One that was credited to bill again is free again. One that was given away isn't: it was invoiced.
    """
    rows = InvoiceTime.objects.filter(expense__in=expense_ids, line__invoice__sent_at__isnull=False)
    usual = rows.order_by().values_list("expense_id").annotate(Sum("usual"))
    return {expense_id: amount for expense_id, amount in usual if amount}


def was_invoiced(line) -> bool:
    """Whether anything of this budget line ever went out."""
    return InvoiceTime.objects.filter(service=line, line__invoice__sent_at__isnull=False).exists()


def drafts_with_expenses():
    """The rows of drafts that took an expense. A draft that replaces an invoice has the ones of that invoice."""
    return InvoiceTime.objects.filter(
        expense__isnull=False,
        line__invoice__sent_at__isnull=True,
        line__invoice__kind=InvoiceKind.INVOICE,
        line__invoice__replaces__isnull=True,
    )


def draft_with(*, line=None, expense=None) -> Invoice | None:
    """A draft with this budget line or this expense on it."""
    rows = drafts_with_expenses().filter(expense=expense) if expense else InvoiceTime.objects.filter(service=line)
    row = rows.filter(line__invoice__sent_at__isnull=True).select_related("line__invoice__client").first()
    return row.line.invoice if row else None
