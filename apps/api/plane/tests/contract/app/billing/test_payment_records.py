# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""The tables behind payments: what the database itself refuses, and what's gone with a workspace."""

from datetime import date, timedelta

import pytest
from django.db import IntegrityError, transaction
from django.utils import timezone

from plane.bgtasks.deletion_task import hard_delete, soft_delete_related_objects
from plane.db.models import (
    Invoice,
    InvoiceExport,
    InvoiceReminder,
    Payment,
    PaymentAccount,
    PaymentPage,
    PaymentPlanPart,
    ReminderPlan,
    Service,
    StripeMessage,
    Workspace,
)
from plane.db.models.invoice import SentInvoiceError

pytestmark = [pytest.mark.contract, pytest.mark.django_db]

DAY = date(2026, 12, 22)


def refused(make):
    with pytest.raises(IntegrityError), transaction.atomic():
        make()


@pytest.fixture
def invoice(sent_invoice):
    return sent_invoice()


@pytest.fixture
def account(ws):
    return PaymentAccount.objects.create(workspace=ws, stripe_account="acct_1", state="ready")


@pytest.fixture
def line(admin, web, bakery):
    data = admin.make_budget(
        [{"name": "Site", "billing": "fixed", "unit": "piece", "quantity": "1", "price": "6000"}],
        project_id=str(web.id),
    )
    return Service.objects.get(pk=data["lines"][0]["id"])


def pay(invoice, **fields):
    return Payment.objects.create(
        **{"workspace": invoice.workspace, "invoice": invoice, "amount": 10, "date": DAY, **fields}
    )


def test_an_amount_is_above_zero(ws, line):
    for amount in (0, -1):
        refused(lambda: PaymentPlanPart.objects.create(workspace=ws, service=line, text="x", amount=amount))


def test_a_stripe_id_is_used_once_even_after_deleting(invoice):
    first = pay(invoice, stripe_id="pi_1")
    refused(lambda: pay(invoice, stripe_id="pi_1"))
    first.delete()
    refused(lambda: pay(invoice, stripe_id="pi_1"))
    pay(invoice)
    pay(invoice)


def test_an_invoice_has_one_open_page(ws, invoice, account):
    def page(state):
        return PaymentPage.objects.create(
            workspace=ws, invoice=invoice, account=account, amount=10, currency="USD", state=state
        )

    page("starting")
    refused(lambda: page("open"))
    PaymentPage.objects.update(state="completed")
    page("open")
    refused(lambda: page("starting"))
    page("expired")


def test_one_account_per_workspace(ws, account):
    refused(lambda: PaymentAccount.objects.create(workspace=ws))
    PaymentAccount.objects.update(state="disconnected")
    refused(lambda: PaymentAccount.objects.create(workspace=ws, stripe_account="acct_1"))
    PaymentAccount.objects.create(workspace=ws, stripe_account="acct_2")


def test_one_default_plan_and_one_reminder_for_a_day(ws, invoice):
    # Sending the invoice made the first one
    assert ReminderPlan.objects.get(workspace=ws).is_default
    refused(lambda: ReminderPlan.objects.create(workspace=ws, name="Other", is_default=True))
    ReminderPlan.objects.create(workspace=ws, name="Other")
    asked = {"workspace": ws, "invoice": invoice, "on": DAY, "subject": "x", "text": "x"}
    InvoiceReminder.objects.filter(invoice=invoice).delete()
    InvoiceReminder.objects.create(days=1, **asked)
    refused(lambda: InvoiceReminder.objects.create(days=1, **asked))
    # By hand there can be more
    InvoiceReminder.objects.create(**asked)
    InvoiceReminder.objects.create(**asked)


def test_deleting_a_workspace_takes_everything(ws, admin, invoice, account, line):
    page = PaymentPage.objects.create(workspace=ws, invoice=invoice, account=account, amount=10, currency="USD")
    refund = pay(invoice, kind="refund", page=page, stripe_id="re_1")
    pay(invoice, kind="credit_used", refund=refund)
    ReminderPlan.objects.create(workspace=ws, name="Other")
    InvoiceReminder.objects.create(workspace=ws, invoice=invoice, on=DAY, subject="x", text="x")
    PaymentPlanPart.objects.create(workspace=ws, service=line, text="Start", amount=10, invoice_line=None)
    InvoiceExport.objects.create(workspace=ws, made_by=admin.user, first_day=DAY, last_day=DAY)
    StripeMessage.objects.create(event_id="evt_1", kind="x")
    ws.delete()
    soft_delete_related_objects("db", "workspace", ws.pk)
    Workspace.all_objects.filter(pk=ws.pk).update(deleted_at=timezone.now() - timedelta(days=100))
    hard_delete()
    models = (
        *(Workspace, Invoice, Payment, PaymentPage, PaymentAccount, ReminderPlan, InvoiceReminder, PaymentPlanPart),
        InvoiceExport,
    )
    assert [model.all_objects.count() for model in models] == [0] * len(models)


def test_a_sent_invoice_takes_paid_on_and_a_pause(invoice):
    invoice.paid_on, invoice.reminders_paused = DAY, "person"
    invoice.save()
    found = Invoice.objects.get(pk=invoice.pk)
    assert (found.paid_on, found.reminders_paused) == (DAY, "person")
    invoice.uses_credit = False
    with pytest.raises(SentInvoiceError):
        invoice.save()
