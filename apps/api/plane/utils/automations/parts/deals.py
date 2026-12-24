# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Deals. No amounts: a message can reach people who don't see any."""

# Django imports
from django.db.models import Exists, OuterRef

# Module imports
from plane.db.models import ClientCompanyProject, Deal
from plane.utils.automations.dates import as_day
from plane.utils.automations.languages import short_date
from plane.utils.automations.parts.base import Field, Recipe, Trigger, Word, own_text
from plane.utils.automations.parts.clients import TeamWideAbout
from plane.utils.client_portal import person_name
from plane.utils.deal_steps import DealTeam
from plane.utils.deals import deals_for, title_of


class DealAbout(TeamWideAbout):
    """For a rule that works in some projects, a deal lives where its client's projects are."""

    key = "deal"
    module = "sales"
    can_list = True
    roles = ("owner", "made_by", "workspace_admins")
    fields = [
        Field("name", "text", "name", show=lambda deal, ctx: deal.name),
        Field("client", "ids", "client_id", of="client", show=lambda deal, ctx: deal.client.name),
        Field("owner", "ids", "owner_id", of="person", show=lambda deal, ctx: person_name(deal.owner)),
        Field("stage", "ids", "stage_id", of="stage", show=lambda deal, ctx: title_of(deal.stage), can_change=True),
        Field("expected_close", "date", "expected_close", show=lambda deal, ctx: as_day(deal.expected_close)),
        Field("created_at", "date", "created_at", is_moment=True),
    ]
    words = [
        Word("name", lambda deal, ctx: deal.name),
        Word("client", lambda deal, ctx: deal.client.name),
        Word("owner", lambda deal, ctx: person_name(deal.owner)),
        Word("stage", lambda deal, ctx: title_of(deal.stage)),
        Word("expected_close", lambda deal, ctx: short_date(deal.expected_close, ctx.language)),
        Word("made_by", lambda deal, ctx: person_name(deal.created_by)),
    ]

    def base(self, slug):
        deals = Deal.objects.filter(workspace__slug=slug)
        return deals.select_related("workspace", "client", "owner", "stage", "created_by")

    def rows(self, user, slug):
        return self.base(slug).filter(pk__in=deals_for(user, slug))

    def readers(self, deal, user_ids, slug):
        team = DealTeam(deal.workspace)
        members = [team.members[user_id].member for user_id in user_ids if user_id in team.members]
        return {member.id for member in members if team.opens(member, deal)}

    def in_projects(self, rows, project_ids):
        return rows.filter(
            Exists(ClientCompanyProject.objects.filter(company_id=OuterRef("client_id"), project_id__in=project_ids))
        )

    def company(self, deal):
        return deal.client

    def url(self, deal, slug):
        return f"/{slug}/deals/{deal.id}/"


abouts = [DealAbout()]
triggers = [Trigger(f"deal.{verb}", "deal", listens=(("deal", verb),)) for verb in ("created", "moved", "won", "lost")]
recipes = [
    Recipe(
        "deal_won",
        {"key": "deal.won"},
        ({"do": "tell", "people": [], "text": own_text("deal_won"), "by_email": False},),
        blanks={"people": (("actions", 0, "people"),)},
    ),
]
