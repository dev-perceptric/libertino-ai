# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

from django.urls import path

from plane.app.views.billing.credit import InvoiceCreditEndpoint, InvoiceFixEndpoint
from plane.app.views.billing.file import InvoiceFileEndpoint, InvoiceFilesEndpoint
from plane.app.views.billing.invoice import InvoiceChoicesEndpoint, InvoiceEndpoint, InvoicesEndpoint
from plane.app.views.billing.line import (
    InvoiceGroupEndpoint,
    InvoiceLineEndpoint,
    InvoiceLinesEndpoint,
    InvoiceOrderEndpoint,
    InvoiceOverEndpoint,
    InvoiceSeenEndpoint,
)
from plane.app.views.billing.payment import (
    BulkPaymentsEndpoint,
    MatchEndpoint,
    PaymentAnswerEndpoint,
    PaymentEndpoint,
    PaymentsEndpoint,
    UseCreditEndpoint,
)
from plane.app.views.billing.payment_plan import PaymentPlanDraftEndpoint, PaymentPlanEndpoint
from plane.app.views.billing.payment_account import PaymentAccountCheckEndpoint, PaymentAccountEndpoint
from plane.app.views.billing.planned_invoice import InvoicingEndpoint, RetainerDraftEndpoint
from plane.app.views.billing.reminder import (
    ClientRemindersEndpoint,
    InvoiceReminderEndpoint,
    InvoiceRemindersEndpoint,
    ReminderPlanEndpoint,
    ReminderPlansEndpoint,
    WaitingRemindersEndpoint,
)
from plane.app.views.billing.ready import ReadyDraftsEndpoint, ReadyEndpoint
from plane.app.views.billing.send import (
    InvoiceEmailsEndpoint,
    InvoiceLinkEndpoint,
    InvoicePdfEndpoint,
    InvoiceSendEndpoint,
)
from plane.app.views.billing.settings import (
    BillingSettingsEndpoint,
    ClientBillingEndpoint,
    TaxRateEndpoint,
    TaxRatesEndpoint,
)
from plane.app.views.billing.who_owes import (
    InvoiceExportEndpoint,
    InvoiceExportFileEndpoint,
    InvoiceExportsEndpoint,
    TotalsEndpoint,
)

WORKSPACE = "workspaces/<str:slug>/"
BUDGET = f"{WORKSPACE}budgets/<uuid:budget_id>/"
INVOICE = f"{WORKSPACE}invoices/<uuid:invoice_id>/"
PAYMENT = f"{INVOICE}payments/<uuid:payment_id>/"

urlpatterns = [
    path(f"{WORKSPACE}billing-settings/", BillingSettingsEndpoint.as_view(), name="billing-settings"),
    path(f"{WORKSPACE}tax-rates/", TaxRatesEndpoint.as_view(), name="tax-rates"),
    path(f"{WORKSPACE}tax-rates/<uuid:rate_id>/", TaxRateEndpoint.as_view(), name="tax-rate"),
    path(f"{WORKSPACE}clients/<uuid:company_id>/billing/", ClientBillingEndpoint.as_view(), name="client-billing"),
    path(f"{WORKSPACE}invoices/choices/", InvoiceChoicesEndpoint.as_view(), name="invoice-choices"),
    path(f"{WORKSPACE}invoices/ready/", ReadyEndpoint.as_view(), name="invoices-ready"),
    path(f"{WORKSPACE}invoices/drafts/", ReadyDraftsEndpoint.as_view(), name="invoice-drafts"),
    path(f"{WORKSPACE}invoices/", InvoicesEndpoint.as_view(), name="invoices"),
    path(INVOICE, InvoiceEndpoint.as_view(), name="invoice"),
    path(f"{INVOICE}lines/", InvoiceLinesEndpoint.as_view(), name="invoice-lines"),
    path(f"{INVOICE}lines/<uuid:line_id>/", InvoiceLineEndpoint.as_view(), name="invoice-line"),
    path(f"{INVOICE}order/", InvoiceOrderEndpoint.as_view(), name="invoice-order"),
    path(f"{INVOICE}group/", InvoiceGroupEndpoint.as_view(), name="invoice-group"),
    path(f"{INVOICE}over/", InvoiceOverEndpoint.as_view(), name="invoice-over"),
    path(f"{INVOICE}files/", InvoiceFilesEndpoint.as_view(), name="invoice-files"),
    path(f"{INVOICE}files/<uuid:asset_id>/", InvoiceFileEndpoint.as_view(), name="invoice-file"),
    path(f"{INVOICE}pdf/", InvoicePdfEndpoint.as_view(), name="invoice-pdf"),
    path(f"{INVOICE}send/", InvoiceSendEndpoint.as_view(), name="invoice-send"),
    path(f"{INVOICE}emails/", InvoiceEmailsEndpoint.as_view(), name="invoice-emails"),
    path(f"{INVOICE}link/", InvoiceLinkEndpoint.as_view(), name="invoice-link"),
    path(f"{INVOICE}credit/", InvoiceCreditEndpoint.as_view(), name="invoice-credit"),
    path(f"{INVOICE}fix/", InvoiceFixEndpoint.as_view(), name="invoice-fix"),
    path(f"{INVOICE}seen/", InvoiceSeenEndpoint.as_view(), name="invoice-seen"),
    path(f"{INVOICE}payments/", PaymentsEndpoint.as_view(), name="invoice-payments"),
    path(PAYMENT, PaymentEndpoint.as_view(), name="invoice-payment"),
    path(f"{PAYMENT}answer/", PaymentAnswerEndpoint.as_view(), name="invoice-payment-answer"),
    path(f"{INVOICE}use-credit/", UseCreditEndpoint.as_view(), name="invoice-use-credit"),
    path(f"{WORKSPACE}invoices/totals/", TotalsEndpoint.as_view(), name="invoices-totals"),
    path(f"{WORKSPACE}invoice-exports/", InvoiceExportsEndpoint.as_view(), name="invoice-exports"),
    path(f"{WORKSPACE}invoice-exports/<uuid:export_id>/", InvoiceExportEndpoint.as_view(), name="invoice-export"),
    path(
        f"{WORKSPACE}invoice-exports/<uuid:export_id>/file/",
        InvoiceExportFileEndpoint.as_view(),
        name="invoice-export-file",
    ),
    path(f"{WORKSPACE}payments/match/", MatchEndpoint.as_view(), name="payments-match"),
    path(f"{WORKSPACE}payments/bulk/", BulkPaymentsEndpoint.as_view(), name="payments-bulk"),
    path(f"{WORKSPACE}payment-account/", PaymentAccountEndpoint.as_view(), name="payment-account"),
    path(f"{WORKSPACE}reminder-plans/", ReminderPlansEndpoint.as_view(), name="reminder-plans"),
    path(f"{WORKSPACE}reminder-plans/<uuid:plan_id>/", ReminderPlanEndpoint.as_view(), name="reminder-plan"),
    path(f"{WORKSPACE}reminders/waiting/", WaitingRemindersEndpoint.as_view(), name="reminders-waiting"),
    path(
        f"{WORKSPACE}clients/<uuid:company_id>/reminders/",
        ClientRemindersEndpoint.as_view(),
        name="client-reminders",
    ),
    path(f"{INVOICE}reminders/", InvoiceRemindersEndpoint.as_view(), name="invoice-reminders"),
    path(
        f"{INVOICE}reminders/<uuid:reminder_id>/",
        InvoiceReminderEndpoint.as_view(),
        name="invoice-reminder",
    ),
    path(f"{BUDGET}invoicing/", InvoicingEndpoint.as_view(), name="budget-invoicing"),
    path(f"{BUDGET}invoicing/draft/", RetainerDraftEndpoint.as_view(), name="budget-invoicing-draft"),
    path(f"{BUDGET}lines/<uuid:line_id>/payment-plan/", PaymentPlanEndpoint.as_view(), name="payment-plan"),
    path(
        f"{BUDGET}payment-plan-parts/<uuid:part_id>/draft/",
        PaymentPlanDraftEndpoint.as_view(),
        name="payment-plan-draft",
    ),
    path(f"{WORKSPACE}payment-account/check/", PaymentAccountCheckEndpoint.as_view(), name="payment-account-check"),
]
