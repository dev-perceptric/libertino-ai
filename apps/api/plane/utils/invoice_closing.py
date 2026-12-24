# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""What invoices say about deleting a client, and about closing a month of a retainer."""

# Module imports
from plane.db.models import Billing, ClientCompany, InvoiceTime
from plane.utils.closing import CloseCheck
from plane.utils.modules import module_on


class ClientInvoices(CloseCheck):
    """What was sent has to stay, and a draft has work on it that someone still wants to bill."""

    key = "invoices"
    records = (ClientCompany,)
    blocks_delete = True
    asks_on_close = False

    def count(self, record, reader=None):
        return record.invoices.count()


def fee_is_invoiced(period) -> bool:
    """Whether a month may close: once its fee went out. Agencies that invoice elsewhere don't have to wait."""
    # It builds on the sums, which ask this file
    from plane.utils.budget_periods import retainer_periods, today_in

    budget = period.budget
    if budget.nothing_more_on or not module_on(budget.workspace.slug, "billing"):
        return True
    sent = InvoiceTime.objects.filter(service__budget=budget, line__invoice__sent_at__isnull=False)
    if budget.bills_at:
        if budget.bills_from and period.starts_on < budget.bills_from:
            # Billed elsewhere, before this budget made its own
            return True
    elif not sent.filter(expense__isnull=True).exists():
        return True
    months = retainer_periods([budget], today_in(budget.workspace))[budget.id]
    month = next((month for month in months if month.period.id == period.id), None)
    lines = [line for line in month.lines if line.line.billing in (Billing.HOURS, Billing.FIXED)] if month else []
    return not any(line.fee_left for line in lines)
