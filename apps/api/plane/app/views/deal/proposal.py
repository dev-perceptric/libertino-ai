# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Proposals for the team: writing them from a deal, and what became of them."""

# Django imports
from django.db import transaction
from django.db.models import OuterRef, Subquery

# Third party imports
from rest_framework import serializers, status
from rest_framework.response import Response

# Module imports
from plane.app.permissions import allow_permission
from plane.app.views.deal.base import TEAM, DealBaseView
from plane.app.views.deal.deal import texts
from plane.db.models import PriceShows, Proposal, ProposalState
from plane.utils import proposal_sending
from plane.utils.api import asked_page
from plane.utils.billing import LANGUAGES
from plane.utils.clients import clients_for
from plane.utils.content_validator import validate_html_content
from plane.utils.proposal_page import PARTS
from plane.utils.proposal_rows import of_deals, proposal_data, proposals_with_relations, row

MOST_HTML = 200_000
MOST_MESSAGE = 5000
TOO_LONG_TITLE = "Keep the title under 200 characters."
TOO_LONG_MESSAGE = "Keep the message under 5,000 characters."
RELOAD = "Something's wrong with the parts of this proposal. Reload the page and try again."


class PartSerializer(serializers.Serializer):
    id = serializers.ChoiceField(choices=PARTS)
    title = serializers.CharField(max_length=200, allow_blank=True, error_messages={"max_length": TOO_LONG_TITLE})
    html = serializers.CharField(allow_blank=True)
    is_hidden = serializers.BooleanField()

    def validate_html(self, html):
        if len(html.encode()) > MOST_HTML:
            raise serializers.ValidationError("This part is too long. Make it shorter, or split it up.")
        return validate_html_content(html)[2] or ""


class RevisionSerializer(serializers.Serializer):
    """Which version of the draft was on the screen."""

    revision = serializers.IntegerField(error_messages=texts("Reload the page and try again."))


class ProposalSerializer(RevisionSerializer):
    title = serializers.CharField(
        max_length=200, required=False, allow_blank=True, error_messages={"max_length": TOO_LONG_TITLE}
    )
    parts = PartSerializer(many=True, required=False)
    price_shows = serializers.ChoiceField(choices=PriceShows.choices, required=False)
    shows_hours = serializers.BooleanField(required=False)
    shows_not_billed = serializers.BooleanField(required=False)
    language = serializers.ChoiceField(choices=LANGUAGES, required=False)
    message = serializers.CharField(
        max_length=MOST_MESSAGE, required=False, allow_blank=True, error_messages={"max_length": TOO_LONG_MESSAGE}
    )
    starts_on = serializers.DateField(required=False, allow_null=True, error_messages=texts("Pick a date.", "invalid"))
    ends_on = serializers.DateField(required=False, allow_null=True, error_messages=texts("Pick a date.", "invalid"))
    valid_until = serializers.DateField(
        required=False, allow_null=True, error_messages=texts("Pick a date.", "invalid")
    )

    def validate_parts(self, parts):
        """All five, each once. The price can move, and a proposal without one says nothing."""
        if sorted(part["id"] for part in parts) != sorted(PARTS):
            raise serializers.ValidationError(RELOAD)
        if any(part["id"] == "price" and part["is_hidden"] for part in parts):
            raise serializers.ValidationError("The price always shows.")
        return [dict(part) for part in parts]


class ProposalBaseView(DealBaseView):
    def proposals(self):
        """The ones of deals this person can open."""
        return Proposal.objects.filter(deal__in=self.money.deals())

    def to_change(self, proposal_id):
        """The proposal, with its deal held until the end of the transaction."""
        deal = self.deal_to_change(self.proposals().values_list("deal_id", flat=True).get(pk=proposal_id))
        proposal = Proposal.objects.select_for_update().get(pk=proposal_id)
        proposal.deal, proposal.workspace = deal, deal.workspace
        return proposal

    def answer(self, proposal_id, status_code=status.HTTP_200_OK):
        proposal = proposals_with_relations(self.proposals()).get(pk=proposal_id)
        can_edit = self.money.changes_deal(proposal.deal)
        return Response(proposal_data(proposal, self.today, can_edit=can_edit), status=status_code)


class DealProposalsEndpoint(ProposalBaseView):
    @allow_permission(TEAM, level="WORKSPACE")
    def get(self, request, slug, deal_id):
        deal = self.money.deals().select_related("workspace").get(pk=deal_id)
        versions = list(of_deals([deal]).order_by("-version"))
        return Response(
            {
                "can_edit": self.money.changes_deal(deal),
                "has_draft": any(proposal.state == ProposalState.DRAFT for proposal in versions),
                "versions": [row(proposal, self.today) for proposal in versions],
            }
        )

    @allow_permission(TEAM, level="WORKSPACE")
    def post(self, request, slug, deal_id):
        with transaction.atomic():
            proposal = proposal_sending.new_version(self.deal_to_change(deal_id), by=request.user)
        return self.answer(proposal.id, status.HTTP_201_CREATED)


class ClientProposalsEndpoint(ProposalBaseView):
    @allow_permission(TEAM, level="WORKSPACE")
    def get(self, request, slug, company_id):
        """The newest version of each deal of this client that the reader can open."""
        page = asked_page(request)
        client = clients_for(request.user, slug).get(pk=company_id)
        self.check_money()
        versions = Proposal.objects.filter(deal=OuterRef("deal")).order_by("-version")
        found = of_deals(self.money.deals().filter(client=client)).filter(
            pk=Subquery(versions.values("pk")[:1]),
        )
        found = found.order_by("-created_at", "-id")
        rows = [
            {**row(proposal, self.today), "deal_id": str(proposal.deal_id), "deal_name": proposal.deal.name}
            for proposal in found[page]
        ]
        return Response({"results": rows, "total": found.count()})


class ProposalEndpoint(ProposalBaseView):
    @allow_permission(TEAM, level="WORKSPACE")
    def get(self, request, slug, proposal_id):
        return self.answer(proposal_id)

    @allow_permission(TEAM, level="WORKSPACE")
    def patch(self, request, slug, proposal_id):
        with transaction.atomic():
            proposal = self.to_change(proposal_id)
            proposal_sending.check_draft(proposal)
            proposal_sending.change_draft(proposal, **self.checked(ProposalSerializer))
        return self.answer(proposal_id)

    @allow_permission(TEAM, level="WORKSPACE")
    def delete(self, request, slug, proposal_id):
        with transaction.atomic():
            proposal_sending.delete_draft(self.to_change(proposal_id), by=request.user)
        return Response(status=status.HTTP_204_NO_CONTENT)
