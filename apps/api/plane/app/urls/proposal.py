# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

from django.urls import path

from plane.app.views.deal.proposal import ClientProposalsEndpoint, DealProposalsEndpoint, ProposalEndpoint

WORKSPACE = "workspaces/<str:slug>/"

urlpatterns = [
    path(f"{WORKSPACE}deals/<uuid:deal_id>/proposals/", DealProposalsEndpoint.as_view(), name="deal-proposals"),
    path(
        f"{WORKSPACE}clients/<uuid:company_id>/proposals/", ClientProposalsEndpoint.as_view(), name="client-proposals"
    ),
    path(f"{WORKSPACE}proposals/<uuid:proposal_id>/", ProposalEndpoint.as_view(), name="proposal"),
]
