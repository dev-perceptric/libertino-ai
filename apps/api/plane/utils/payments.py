# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""The money that came in for invoices, and what's still to pay.

Whoever changes something holds the lock on the invoice, so two payments at once are both counted.
"""

# Python imports
from collections import defaultdict
from decimal import Decimal
from uuid import UUID

# Django imports
from django.db.models import Sum

# Module imports
from plane.db.models import Invoice, InvoiceKind, Payment, PaymentKind, PaymentState
from plane.utils.budget import ZERO
from plane.utils.invoice_sums import Settled


def settled(invoices) -> dict[UUID, Settled]:
    """Where each of these sent invoices stands. Takes two queries."""
    invoices = {invoice.id: invoice for invoice in invoices}
    credited = dict(
        Invoice.objects.filter(credits__in=invoices, kind=InvoiceKind.CREDIT_NOTE, sent_at__isnull=False)
        .order_by()
        .values_list("credits_id")
        .annotate(Sum("total"))
    )
    amounts = defaultdict(dict)
    payments = Payment.objects.filter(invoice__in=invoices, state=PaymentState.DONE)
    for invoice_id, kind, amount in payments.order_by().values_list("invoice_id", "kind").annotate(Sum("amount")):
        amounts[invoice_id][kind] = amount
    return {
        # The total of a credit note is below zero
        invoice_id: Settled(invoice.total, -credited.get(invoice_id, ZERO), amounts[invoice_id])
        for invoice_id, invoice in invoices.items()
    }


def settle(invoice) -> Settled:
    """Work out where a sent invoice stands, and keep it on the invoice. The caller holds the lock on it."""
    found = settled([invoice])[invoice.id]
    if invoice.state != found.state:
        invoice.state = found.state
        invoice.save(update_fields=["state", "updated_at"])
    return found


def add_payment(invoice, *, kind, amount: Decimal, date, by, how="", note="", state=PaymentState.DONE) -> Payment:
    """The caller holds the lock on the invoice. Without ``by`` it came in by itself."""
    payment = Payment(
        workspace_id=invoice.workspace_id,
        invoice=invoice,
        kind=kind,
        amount=amount,
        date=date,
        how=how,
        note=note,
        state=state,
        created_by=by,
    )
    payment.save(disable_auto_set_user=True)
    settle(invoice)
    return payment


def client_credit(client_ids) -> dict[tuple[UUID, str], Decimal]:
    """What each client can still use for a next invoice, by client and currency. Takes one query."""
    credit = defaultdict(lambda: ZERO)
    payments = Payment.objects.filter(
        invoice__client__in=client_ids,
        kind__in=(PaymentKind.MOVED_TO_CREDIT, PaymentKind.CREDIT_USED),
        state=PaymentState.DONE,
    )
    rows = payments.order_by().values_list("invoice__client_id", "invoice__currency", "kind").annotate(Sum("amount"))
    for client_id, currency, kind, amount in rows:
        credit[client_id, currency] += amount if kind == PaymentKind.MOVED_TO_CREDIT else -amount
    return {key: amount for key, amount in credit.items() if amount}
