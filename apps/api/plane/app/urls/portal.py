# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

from django.urls import path

from plane.app.views.portal.budget import (
    PortalBudgetEndpoint,
    PortalBudgetsEndpoint,
    PortalBudgetTimeEndpoint,
    PortalReceiptEndpoint,
)
from plane.app.views.portal.client import (
    PortalCommentEndpoint,
    PortalEndpoint,
    PortalFileEndpoint,
    PortalFilesEndpoint,
    PortalItemEndpoint,
    PortalItemsEndpoint,
    PortalJoinEndpoint,
    PortalListEndpoint,
    PortalReviewEndpoint,
    PortalUpdatesEndpoint,
)
from plane.app.views.portal.invoice import (
    InvoiceLinkEndpoint,
    InvoiceLinkFileEndpoint,
    InvoiceLinkOpenedEndpoint,
    InvoiceLinkPdfEndpoint,
    InvoiceLinkQuestionsEndpoint,
    PortalInvoiceEndpoint,
    PortalInvoiceFileEndpoint,
    PortalInvoiceOpenedEndpoint,
    PortalInvoicePdfEndpoint,
    PortalInvoiceQuestionsEndpoint,
    PortalInvoicesEndpoint,
)
from plane.app.views.portal.pay import InvoiceLinkPayEndpoint, PortalPayEndpoint, PortalPaymentPlansEndpoint
from plane.app.views.portal.proposal import (
    PortalProposalAnswerEndpoint,
    PortalProposalAskAgainEndpoint,
    PortalProposalEndpoint,
    PortalProposalOpenedEndpoint,
    PortalProposalPdfEndpoint,
    PortalProposalsEndpoint,
    ProposalLinkAnswerEndpoint,
    ProposalLinkAskAgainEndpoint,
    ProposalLinkCodeEndpoint,
    ProposalLinkEndpoint,
    ProposalLinkOpenedEndpoint,
    ProposalLinkPdfEndpoint,
)
from plane.app.views.portal.report import PortalReportEndpoint, PortalReportPdfEndpoint, PortalReportsEndpoint
from plane.app.views.portal.team import (
    ClientContactEndpoint,
    ClientContactsEndpoint,
    ClientEndpoint,
    ClientFilesEndpoint,
    ClientItemsEndpoint,
    ClientLeadsEndpoint,
    ClientsEndpoint,
    ClientSummaryEndpoint,
    PortalSettingsEndpoint,
    ProjectClientItemsEndpoint,
    RequestTypeEndpoint,
    RequestTypesEndpoint,
    WorkItemClientEndpoint,
    WorkItemReviewEndpoint,
    WorkItemReviewReminderEndpoint,
    WorkItemReviewsEndpoint,
)

INVOICE, INVOICE_LINK = "portal/<str:slug>/invoices/<uuid:invoice_id>/", "portal/<str:slug>/invoice-link/"
PROPOSAL, PROPOSAL_LINK = "portal/<str:slug>/proposals/<uuid:proposal_id>/", "portal/<str:slug>/proposal-link/"
WORK_ITEM = "workspaces/<str:slug>/projects/<uuid:project_id>/issues/<uuid:issue_id>/client/"

urlpatterns = [
    # For clients
    path("portal/", PortalListEndpoint.as_view(), name="portals"),
    path("portal/<str:slug>/", PortalEndpoint.as_view(), name="portal"),
    path("portal/<str:slug>/join/", PortalJoinEndpoint.as_view(), name="portal-join"),
    path("portal/<str:slug>/items/", PortalItemsEndpoint.as_view(), name="portal-items"),
    path("portal/<str:slug>/items/<uuid:item_id>/", PortalItemEndpoint.as_view(), name="portal-item"),
    path("portal/<str:slug>/items/<uuid:item_id>/comments/", PortalCommentEndpoint.as_view(), name="portal-comments"),
    path(
        "portal/<str:slug>/items/<uuid:item_id>/reviews/<uuid:round_id>/",
        PortalReviewEndpoint.as_view(),
        name="portal-review",
    ),
    path("portal/<str:slug>/updates/", PortalUpdatesEndpoint.as_view(), name="portal-updates"),
    path("portal/<str:slug>/files/", PortalFilesEndpoint.as_view(), name="portal-files"),
    path("portal/<str:slug>/files/<uuid:asset_id>/", PortalFileEndpoint.as_view(), name="portal-file"),
    path("portal/<str:slug>/invoices/", PortalInvoicesEndpoint.as_view(), name="portal-invoices"),
    path(INVOICE, PortalInvoiceEndpoint.as_view(), name="portal-invoice"),
    path(f"{INVOICE}pdf/", PortalInvoicePdfEndpoint.as_view(), name="portal-invoice-pdf"),
    path(f"{INVOICE}files/<uuid:asset_id>/", PortalInvoiceFileEndpoint.as_view(), name="portal-invoice-file"),
    path(f"{INVOICE}opened/", PortalInvoiceOpenedEndpoint.as_view(), name="portal-invoice-opened"),
    path(f"{INVOICE}questions/", PortalInvoiceQuestionsEndpoint.as_view(), name="portal-invoice-questions"),
    path(f"{INVOICE}pay/", PortalPayEndpoint.as_view(), name="portal-invoice-pay"),
    path(INVOICE_LINK, InvoiceLinkEndpoint.as_view(), name="invoice-by-link"),
    path(f"{INVOICE_LINK}pdf/", InvoiceLinkPdfEndpoint.as_view(), name="invoice-by-link-pdf"),
    path(f"{INVOICE_LINK}files/<uuid:asset_id>/", InvoiceLinkFileEndpoint.as_view(), name="invoice-by-link-file"),
    path(f"{INVOICE_LINK}opened/", InvoiceLinkOpenedEndpoint.as_view(), name="invoice-by-link-opened"),
    path(f"{INVOICE_LINK}questions/", InvoiceLinkQuestionsEndpoint.as_view(), name="invoice-by-link-questions"),
    path("portal/<str:slug>/proposals/", PortalProposalsEndpoint.as_view(), name="portal-proposals"),
    path(PROPOSAL, PortalProposalEndpoint.as_view(), name="portal-proposal"),
    path(f"{PROPOSAL}opened/", PortalProposalOpenedEndpoint.as_view(), name="portal-proposal-opened"),
    path(f"{PROPOSAL}answer/", PortalProposalAnswerEndpoint.as_view(), name="portal-proposal-answer"),
    path(f"{PROPOSAL}ask-again/", PortalProposalAskAgainEndpoint.as_view(), name="portal-proposal-ask-again"),
    path(f"{PROPOSAL}pdf/", PortalProposalPdfEndpoint.as_view(), name="portal-proposal-pdf"),
    path(PROPOSAL_LINK, ProposalLinkEndpoint.as_view(), name="proposal-by-link"),
    path(f"{PROPOSAL_LINK}opened/", ProposalLinkOpenedEndpoint.as_view(), name="proposal-by-link-opened"),
    path(f"{PROPOSAL_LINK}code/", ProposalLinkCodeEndpoint.as_view(), name="proposal-by-link-code"),
    path(f"{PROPOSAL_LINK}answer/", ProposalLinkAnswerEndpoint.as_view(), name="proposal-by-link-answer"),
    path(f"{PROPOSAL_LINK}ask-again/", ProposalLinkAskAgainEndpoint.as_view(), name="proposal-by-link-ask-again"),
    path(f"{PROPOSAL_LINK}pdf/", ProposalLinkPdfEndpoint.as_view(), name="proposal-by-link-pdf"),
    path("portal/<str:slug>/reports/", PortalReportsEndpoint.as_view(), name="portal-reports"),
    path("portal/<str:slug>/reports/<uuid:report_id>/", PortalReportEndpoint.as_view(), name="portal-report"),
    path(
        "portal/<str:slug>/reports/<uuid:report_id>/pdf/", PortalReportPdfEndpoint.as_view(), name="portal-report-pdf"
    ),
    path(f"{INVOICE_LINK}pay/", InvoiceLinkPayEndpoint.as_view(), name="invoice-by-link-pay"),
    path("portal/<str:slug>/payment-plans/", PortalPaymentPlansEndpoint.as_view(), name="portal-payment-plans"),
    path("portal/<str:slug>/budgets/", PortalBudgetsEndpoint.as_view(), name="portal-budgets"),
    path("portal/<str:slug>/budgets/<uuid:budget_id>/", PortalBudgetEndpoint.as_view(), name="portal-budget"),
    path(
        "portal/<str:slug>/budgets/<uuid:budget_id>/time/",
        PortalBudgetTimeEndpoint.as_view(),
        name="portal-budget-time",
    ),
    path(
        "portal/<str:slug>/budgets/<uuid:budget_id>/receipts/<uuid:expense_id>/",
        PortalReceiptEndpoint.as_view(),
        name="portal-receipt",
    ),
    # For the team
    path("workspaces/<str:slug>/clients/", ClientsEndpoint.as_view(), name="clients"),
    path("workspaces/<str:slug>/clients/leads/", ClientLeadsEndpoint.as_view(), name="client-leads"),
    path(
        "workspaces/<str:slug>/clients/<uuid:company_id>/summary/",
        ClientSummaryEndpoint.as_view(),
        name="client-summary",
    ),
    path("workspaces/<str:slug>/clients/<uuid:company_id>/", ClientEndpoint.as_view(), name="client"),
    path("workspaces/<str:slug>/clients/<uuid:company_id>/items/", ClientItemsEndpoint.as_view(), name="client-items"),
    path("workspaces/<str:slug>/clients/<uuid:company_id>/files/", ClientFilesEndpoint.as_view(), name="client-files"),
    path(
        "workspaces/<str:slug>/clients/<uuid:company_id>/contacts/",
        ClientContactsEndpoint.as_view(),
        name="client-contacts",
    ),
    path(
        "workspaces/<str:slug>/clients/<uuid:company_id>/contacts/<uuid:contact_id>/",
        ClientContactEndpoint.as_view(),
        name="client-contact",
    ),
    path("workspaces/<str:slug>/request-types/", RequestTypesEndpoint.as_view(), name="request-types"),
    path("workspaces/<str:slug>/request-types/<uuid:type_id>/", RequestTypeEndpoint.as_view(), name="request-type"),
    path("workspaces/<str:slug>/portal-settings/", PortalSettingsEndpoint.as_view(), name="portal-settings"),
    path(
        "workspaces/<str:slug>/projects/<uuid:project_id>/client-items/",
        ProjectClientItemsEndpoint.as_view(),
        name="project-client-items",
    ),
    path(WORK_ITEM, WorkItemClientEndpoint.as_view(), name="work-item-client"),
    path(f"{WORK_ITEM}reviews/", WorkItemReviewsEndpoint.as_view(), name="work-item-reviews"),
    path(f"{WORK_ITEM}reviews/<uuid:round_id>/", WorkItemReviewEndpoint.as_view(), name="work-item-review"),
    path(
        f"{WORK_ITEM}reviews/<uuid:round_id>/remind/",
        WorkItemReviewReminderEndpoint.as_view(),
        name="work-item-review-remind",
    ),
]
