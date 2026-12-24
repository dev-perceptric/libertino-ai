# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

from django.urls import path

from plane.app.views.deal.close import DealLoseEndpoint, DealReopenEndpoint, DealStartEndpoint, DealWinEndpoint
from plane.app.views.deal.deal import (
    DealBoardEndpoint,
    DealEndpoint,
    DealKindEndpoint,
    DealMoveEndpoint,
    DealPeopleEndpoint,
    DealsEndpoint,
)
from plane.app.views.deal.stage import (
    DealStageEndpoint,
    DealStageOrderEndpoint,
    DealStagesEndpoint,
    LostReasonEndpoint,
    LostReasonsEndpoint,
)
from plane.app.views.deal.step import DealStepEndpoint, DealStepsEndpoint, MyDealStepsEndpoint
from plane.app.views.deal.view import DealViewEndpoint, DealViewsEndpoint

WORKSPACE = "workspaces/<str:slug>/"

urlpatterns = [
    path(f"{WORKSPACE}deals/", DealsEndpoint.as_view(), name="deals"),
    path(f"{WORKSPACE}deals/board/", DealBoardEndpoint.as_view(), name="deal-board"),
    path(f"{WORKSPACE}deals/<uuid:deal_id>/", DealEndpoint.as_view(), name="deal"),
    path(f"{WORKSPACE}deals/<uuid:deal_id>/move/", DealMoveEndpoint.as_view(), name="deal-move"),
    path(f"{WORKSPACE}deals/<uuid:deal_id>/kind/", DealKindEndpoint.as_view(), name="deal-kind"),
    path(f"{WORKSPACE}deals/<uuid:deal_id>/people/", DealPeopleEndpoint.as_view(), name="deal-people"),
    path(f"{WORKSPACE}deals/<uuid:deal_id>/win/", DealWinEndpoint.as_view(), name="deal-win"),
    path(f"{WORKSPACE}deals/<uuid:deal_id>/start/", DealStartEndpoint.as_view(), name="deal-start"),
    path(f"{WORKSPACE}deals/<uuid:deal_id>/lose/", DealLoseEndpoint.as_view(), name="deal-lose"),
    path(f"{WORKSPACE}deals/<uuid:deal_id>/reopen/", DealReopenEndpoint.as_view(), name="deal-reopen"),
    path(f"{WORKSPACE}deals/<uuid:deal_id>/steps/", DealStepsEndpoint.as_view(), name="deal-steps"),
    path(f"{WORKSPACE}deal-steps/mine/", MyDealStepsEndpoint.as_view(), name="my-deal-steps"),
    path(f"{WORKSPACE}deal-steps/<uuid:step_id>/", DealStepEndpoint.as_view(), name="deal-step"),
    path(f"{WORKSPACE}deal-stages/", DealStagesEndpoint.as_view(), name="deal-stages"),
    path(f"{WORKSPACE}deal-stages/order/", DealStageOrderEndpoint.as_view(), name="deal-stage-order"),
    path(f"{WORKSPACE}deal-stages/<uuid:stage_id>/", DealStageEndpoint.as_view(), name="deal-stage"),
    path(f"{WORKSPACE}lost-reasons/", LostReasonsEndpoint.as_view(), name="lost-reasons"),
    path(f"{WORKSPACE}lost-reasons/<uuid:reason_id>/", LostReasonEndpoint.as_view(), name="lost-reason"),
    path(f"{WORKSPACE}deal-views/", DealViewsEndpoint.as_view(), name="deal-views"),
    path(f"{WORKSPACE}deal-views/<uuid:view_id>/", DealViewEndpoint.as_view(), name="deal-view"),
]
