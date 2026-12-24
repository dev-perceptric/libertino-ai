# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Proposals. No amounts, and only for people who can open the deal."""

# Django imports
from django.db.models import Exists, OuterRef

# Module imports
from plane.db.models import ClientCompanyProject, Proposal
from plane.utils.automations.parts.base import Field, Trigger, Word
from plane.utils.automations.parts.clients import TeamWideAbout
from plane.utils.client_portal import person_name
from plane.utils.deal_steps import DealTeam


class ProposalAbout(TeamWideAbout):
    """One version. For a rule that works in some projects, it lives where its client's projects are."""

    key = "proposal"
    module = "sales"
    roles = ("owner", "workspace_admins")
    fields = [
        Field("name", "text", "title", show=lambda proposal, ctx: proposal.title),
        Field("client", "ids", "deal__client_id", of="client", show=lambda proposal, ctx: proposal.deal.client.name),
        Field(
            *("owner", "ids", "deal__owner_id"),
            of="person",
            show=lambda proposal, ctx: person_name(proposal.deal.owner),
        ),
    ]
    words = [
        Word("name", lambda proposal, ctx: proposal.title),
        Word("client", lambda proposal, ctx: proposal.deal.client.name),
        Word("owner", lambda proposal, ctx: person_name(proposal.deal.owner)),
        Word("number", lambda proposal, ctx: proposal.number),
    ]

    def base(self, slug):
        proposals = Proposal.objects.filter(workspace__slug=slug)
        return proposals.select_related("workspace", "deal__client", "deal__owner")

    def rows(self, user, slug):
        return self.base(slug).filter(pk__in=Proposal.readable_by(user, slug))

    def readers(self, proposal, user_ids, slug):
        team = DealTeam(proposal.workspace)
        members = [team.members[user_id].member for user_id in user_ids if user_id in team.members]
        return {member.id for member in members if team.opens(member, proposal.deal)}

    def in_projects(self, rows, project_ids):
        links = ClientCompanyProject.objects.filter(company_id=OuterRef("deal__client_id"), project_id__in=project_ids)
        return rows.filter(Exists(links))

    def company(self, proposal):
        return proposal.deal.client

    def url(self, proposal, slug):
        return f"/{slug}/deals/{proposal.deal_id}/"

    def search(self, rows, text):
        return rows.filter(title__icontains=text)


abouts = [ProposalAbout()]
triggers = [
    Trigger(f"proposal.{verb}", "proposal", listens=(("proposal", verb),))
    for verb in ("opened", "accepted", "declined")
]
recipes = []
