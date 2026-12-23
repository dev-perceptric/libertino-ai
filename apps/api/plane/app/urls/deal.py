# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

from django.urls import path

from plane.app.views.deal.stage import (
    DealStageEndpoint,
    DealStageOrderEndpoint,
    DealStagesEndpoint,
    LostReasonEndpoint,
    LostReasonsEndpoint,
)

WORKSPACE = "workspaces/<str:slug>/"

urlpatterns = [
    path(f"{WORKSPACE}deal-stages/", DealStagesEndpoint.as_view(), name="deal-stages"),
    path(f"{WORKSPACE}deal-stages/order/", DealStageOrderEndpoint.as_view(), name="deal-stage-order"),
    path(f"{WORKSPACE}deal-stages/<uuid:stage_id>/", DealStageEndpoint.as_view(), name="deal-stage"),
    path(f"{WORKSPACE}lost-reasons/", LostReasonsEndpoint.as_view(), name="lost-reasons"),
    path(f"{WORKSPACE}lost-reasons/<uuid:reason_id>/", LostReasonEndpoint.as_view(), name="lost-reason"),
]
