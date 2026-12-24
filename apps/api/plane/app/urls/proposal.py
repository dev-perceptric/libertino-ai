# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

from django.urls import path

from plane.app.views.deal.proposal import (
    ClientProposalsEndpoint,
    DealProposalsEndpoint,
    ProposalEmailsEndpoint,
    ProposalEndpoint,
    ProposalFileEndpoint,
    ProposalFilesEndpoint,
    ProposalLinkEndpoint,
    ProposalPdfEndpoint,
    ProposalRecipientsEndpoint,
    ProposalRecordYesEndpoint,
    ProposalRemindEndpoint,
    ProposalSendEndpoint,
)

WORKSPACE = "workspaces/<str:slug>/"
PROPOSAL = f"{WORKSPACE}proposals/<uuid:proposal_id>/"

urlpatterns = [
    path(f"{WORKSPACE}deals/<uuid:deal_id>/proposals/", DealProposalsEndpoint.as_view(), name="deal-proposals"),
    path(
        f"{WORKSPACE}clients/<uuid:company_id>/proposals/", ClientProposalsEndpoint.as_view(), name="client-proposals"
    ),
    path(PROPOSAL, ProposalEndpoint.as_view(), name="proposal"),
    path(f"{PROPOSAL}send/", ProposalSendEndpoint.as_view(), name="proposal-send"),
    path(f"{PROPOSAL}remind/", ProposalRemindEndpoint.as_view(), name="proposal-remind"),
    path(f"{PROPOSAL}emails/", ProposalEmailsEndpoint.as_view(), name="proposal-emails"),
    path(f"{PROPOSAL}recipients/", ProposalRecipientsEndpoint.as_view(), name="proposal-recipients"),
    path(f"{PROPOSAL}link/", ProposalLinkEndpoint.as_view(), name="proposal-link"),
    path(f"{PROPOSAL}pdf/", ProposalPdfEndpoint.as_view(), name="proposal-pdf"),
    path(f"{PROPOSAL}files/", ProposalFilesEndpoint.as_view(), name="proposal-files"),
    path(f"{PROPOSAL}files/<uuid:asset_id>/", ProposalFileEndpoint.as_view(), name="proposal-file"),
    path(f"{PROPOSAL}record-yes/", ProposalRecordYesEndpoint.as_view(), name="proposal-record-yes"),
]
