# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

# Django imports
from django.db.models import Q

# Third party imports
from rest_framework import serializers
from rest_framework.response import Response

# Module imports
from plane.api.views.records.base import PAGE, READ_ONLY, TEAM, KeyView, Shape
from plane.app.permissions import allow_permission
from plane.app.views.deal.base import DealBaseView
from plane.db.models import Proposal, ProposalState
from plane.utils.api import asked_page
from plane.utils.openapi.decorators import record_docs
from plane.utils.proposal_rows import proposals_with_relations, row

# A sent one becomes this after its last day
EXPIRED = "expired"
PROPOSAL = Shape(
    *("id", "deal_id", "version", "number", "title", "state", "total", "currency", "per"),
    *("sent_at", "valid_until", "answered_at"),
)


class FiltersSerializer(serializers.Serializer):
    deal = serializers.UUIDField(required=False)
    state = serializers.ChoiceField(choices=[*ProposalState.values, EXPIRED], required=False)


class ProposalView(KeyView, DealBaseView):
    """The app only lists the proposals of one deal, so these lists are made here."""

    shape = PROPOSAL
    http_method_names = READ_ONLY

    def proposals(self):
        return Proposal.readable_by(self.request.user, self.money.slug)

    def row(self, proposal):
        return {**row(proposal, self.today), "deal_id": str(proposal.deal_id)}


class ProposalsAPI(ProposalView):
    reads = PAGE | {"deal", "state"}

    @record_docs(operation_id="list_proposals", summary="List proposals")
    @allow_permission(TEAM, level="WORKSPACE")
    def get(self, request, slug):
        """Every version is a row, the newest first."""
        page, asked = asked_page(request), self.checked(FiltersSerializer, data=request.query_params)
        found = self.proposals()
        if "deal" in asked:
            found = found.filter(deal_id=asked["deal"])
        if state := asked.get("state"):
            is_over = Q(state=ProposalState.SENT, valid_until__lt=self.today)
            found = found.filter(is_over) if state == EXPIRED else found.filter(state=state).exclude(is_over)
        rows = proposals_with_relations(found).order_by("-created_at", "-version", "id")[page]
        return Response({"results": [self.row(proposal) for proposal in rows], "total": found.count()})


class ProposalAPI(ProposalView):
    @record_docs(operation_id="get_proposal", summary="Get a proposal")
    @allow_permission(TEAM, level="WORKSPACE")
    def get(self, request, slug, proposal_id):
        return Response(self.row(proposals_with_relations(self.proposals()).get(pk=proposal_id)))
