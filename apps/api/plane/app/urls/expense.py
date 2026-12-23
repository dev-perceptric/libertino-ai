# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

from django.urls import path

from plane.app.views.budget.expense import ExpenseEndpoint, ExpensesEndpoint, PlaceExpensesEndpoint
from plane.app.views.budget.receipt import ReceiptEndpoint

EXPENSES = "workspaces/<str:slug>/expenses/"

urlpatterns = [
    path(EXPENSES, ExpensesEndpoint.as_view(), name="expenses"),
    path(f"{EXPENSES}place/", PlaceExpensesEndpoint.as_view(), name="place-expenses"),
    path(f"{EXPENSES}<uuid:expense_id>/", ExpenseEndpoint.as_view(), name="expense"),
    path(f"{EXPENSES}<uuid:expense_id>/receipt/", ReceiptEndpoint.as_view(), name="expense-receipt"),
]
