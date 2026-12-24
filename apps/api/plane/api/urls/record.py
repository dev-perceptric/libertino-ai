# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

from django.urls import path

from plane.api.views.records.booking import BookingAPI, BookingsAPI
from plane.api.views.records.budget import BudgetAPI, BudgetsAPI
from plane.api.views.records.client import ClientAPI, ClientsAPI
from plane.api.views.records.contact import ContactAPI, ContactsAPI
from plane.api.views.records.deal import DealAPI, DealMoveAPI, DealsAPI
from plane.api.views.records.expense import ExpenseAPI, ExpensesAPI
from plane.api.views.records.invoice import InvoiceAPI, InvoicesAPI
from plane.api.views.records.proposal import ProposalAPI, ProposalsAPI
from plane.api.views.records.time_off import TimeOffAPI, TimeOffListAPI, TimeOffWithdrawAPI

WORKSPACE = "workspaces/<str:slug>/"

urlpatterns = [
    path(f"{WORKSPACE}clients/", ClientsAPI.as_view(), name="api-clients"),
    path(f"{WORKSPACE}clients/<uuid:company_id>/", ClientAPI.as_view(), name="api-client"),
    path(f"{WORKSPACE}contacts/", ContactsAPI.as_view(), name="api-contacts"),
    path(f"{WORKSPACE}contacts/<uuid:contact_id>/", ContactAPI.as_view(), name="api-contact"),
    path(f"{WORKSPACE}deals/", DealsAPI.as_view(), name="api-deals"),
    path(f"{WORKSPACE}deals/<uuid:deal_id>/", DealAPI.as_view(), name="api-deal"),
    path(f"{WORKSPACE}deals/<uuid:deal_id>/move/", DealMoveAPI.as_view(), name="api-deal-move"),
    path(f"{WORKSPACE}proposals/", ProposalsAPI.as_view(), name="api-proposals"),
    path(f"{WORKSPACE}proposals/<uuid:proposal_id>/", ProposalAPI.as_view(), name="api-proposal"),
    path(f"{WORKSPACE}budgets/", BudgetsAPI.as_view(), name="api-budgets"),
    path(f"{WORKSPACE}budgets/<uuid:budget_id>/", BudgetAPI.as_view(), name="api-budget"),
    path(f"{WORKSPACE}expenses/", ExpensesAPI.as_view(), name="api-expenses"),
    path(f"{WORKSPACE}expenses/<uuid:expense_id>/", ExpenseAPI.as_view(), name="api-expense"),
    path(f"{WORKSPACE}invoices/", InvoicesAPI.as_view(), name="api-invoices"),
    path(f"{WORKSPACE}invoices/<uuid:invoice_id>/", InvoiceAPI.as_view(), name="api-invoice"),
    path(f"{WORKSPACE}bookings/", BookingsAPI.as_view(), name="api-bookings"),
    path(f"{WORKSPACE}bookings/<uuid:pk>/", BookingAPI.as_view(), name="api-booking"),
    path(f"{WORKSPACE}time-off/", TimeOffListAPI.as_view(), name="api-time-off"),
    path(f"{WORKSPACE}time-off/<uuid:pk>/", TimeOffAPI.as_view(), name="api-time-off-request"),
    path(f"{WORKSPACE}time-off/<uuid:pk>/withdraw/", TimeOffWithdrawAPI.as_view(), name="api-time-off-withdraw"),
]
