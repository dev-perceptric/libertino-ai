# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

from django.urls import path

from plane.app.views.budget.budget import (
    BudgetEndpoint,
    BudgetsEndpoint,
    BudgetTimeEndpoint,
    BudgetUnplacedEndpoint,
)
from plane.app.views.budget.finish import FinishBudgetEndpoint, FinishBudgetsEndpoint
from plane.app.views.budget.line import (
    BudgetLineEndpoint,
    BudgetLinesEndpoint,
    BudgetOrderEndpoint,
    BudgetSectionEndpoint,
    BudgetSectionsEndpoint,
)
from plane.app.views.budget.move import MoveEntriesEndpoint, MoveLineEndpoint
from plane.app.views.budget.period import BudgetPeriodsEndpoint, CorrectionEndpoint, FirstMonthEndpoint
from plane.app.views.budget.price import (
    KindOfWorkEndpoint,
    KindsOfWorkEndpoint,
    LineSuggestionsEndpoint,
    MergeKindEndpoint,
    RateCardsEndpoint,
    RateLineEndpoint,
    RateLinesEndpoint,
)
from plane.app.views.budget.profit import BudgetProfitEndpoint

BUDGETS = "workspaces/<str:slug>/budgets/"
BUDGET = f"{BUDGETS}<uuid:budget_id>/"

urlpatterns = [
    path(BUDGETS, BudgetsEndpoint.as_view(), name="budgets"),
    path(f"{BUDGETS}first-month/", FirstMonthEndpoint.as_view(), name="budget-first-month"),
    path(f"{BUDGETS}finish/", FinishBudgetsEndpoint.as_view(), name="finish-budgets"),
    path(BUDGET, BudgetEndpoint.as_view(), name="budget"),
    path(f"{BUDGET}time/", BudgetTimeEndpoint.as_view(), name="budget-time"),
    path(f"{BUDGET}unplaced/", BudgetUnplacedEndpoint.as_view(), name="budget-unplaced"),
    path(f"{BUDGET}profit/", BudgetProfitEndpoint.as_view(), name="budget-profit"),
    path(f"{BUDGET}finish/", FinishBudgetEndpoint.as_view(), name="finish-budget"),
    path(f"{BUDGET}suggestions/", LineSuggestionsEndpoint.as_view(), name="budget-suggestions"),
    path(f"{BUDGET}lines/", BudgetLinesEndpoint.as_view(), name="budget-lines"),
    path(f"{BUDGET}lines/<uuid:line_id>/", BudgetLineEndpoint.as_view(), name="budget-line"),
    path(f"{BUDGET}lines/<uuid:line_id>/move/", MoveLineEndpoint.as_view(), name="move-budget-line"),
    path(f"{BUDGET}move-entries/", MoveEntriesEndpoint.as_view(), name="move-budget-entries"),
    path(f"{BUDGET}periods/", BudgetPeriodsEndpoint.as_view(), name="budget-periods"),
    path(
        f"{BUDGET}periods/<uuid:period_id>/lines/<uuid:line_id>/correction/",
        CorrectionEndpoint.as_view(),
        name="budget-correction",
    ),
    path(f"{BUDGET}sections/", BudgetSectionsEndpoint.as_view(), name="budget-sections"),
    path(f"{BUDGET}sections/<uuid:section_id>/", BudgetSectionEndpoint.as_view(), name="budget-section"),
    path(f"{BUDGET}order/", BudgetOrderEndpoint.as_view(), name="budget-order"),
    path("workspaces/<str:slug>/kinds-of-work/", KindsOfWorkEndpoint.as_view(), name="kinds-of-work"),
    path("workspaces/<str:slug>/kinds-of-work/<uuid:kind_id>/", KindOfWorkEndpoint.as_view(), name="kind-of-work"),
    path(
        "workspaces/<str:slug>/kinds-of-work/<uuid:kind_id>/merge/",
        MergeKindEndpoint.as_view(),
        name="merge-kind-of-work",
    ),
    path("workspaces/<str:slug>/rate-cards/", RateCardsEndpoint.as_view(), name="rate-cards"),
    path("workspaces/<str:slug>/rate-lines/", RateLinesEndpoint.as_view(), name="rate-lines"),
    path("workspaces/<str:slug>/rate-lines/<uuid:line_id>/", RateLineEndpoint.as_view(), name="rate-line"),
]
