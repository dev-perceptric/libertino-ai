# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Clients, deals, invoices and the other records in the search of a workspace.

Every kind asks the same code as its own page who may open what. What comes back is a name and a word next to it:
no amounts, no notes, no reasons, and no names of projects.
"""

# Django imports
from django.db.models import Case, F, Q, Value, When
from django.db.models.functions import Coalesce, Concat, NullIf, Trim

# Module imports
from plane.app.permissions import ROLE
from plane.app.views.contact import SHOWN_NAME
from plane.db.models import Expense, Invoice, Proposal, TimeOffState, Workspace, WorkspaceMember
from plane.utils.budget_periods import today_in
from plane.utils.client_portal import person_name
from plane.utils.clients import clients_for, contacts_for
from plane.utils.deals import deals_for
from plane.utils.modules import modules_on
from plane.utils.money import Money
from plane.utils.planning.access import PlanAccess
from plane.utils.time_off.access import Reader

MOST = 8
SHORTEST, LONGEST = 2, 100


def search_records(user, slug, query, wanted=None) -> dict[str, list[dict]]:
    """The records this person can open with ``query`` in them, by kind. A kind that's turned off has no key.

    ``wanted`` are the only kinds to look for. Guests, clients and people from outside get nothing.
    """
    query = str(query or "").replace("\x00", "").strip()[:LONGEST]
    kinds = {key: module for key, (module, _) in KINDS.items() if wanted is None or key in wanted}
    if len(query) < SHORTEST or not kinds:
        return {}
    team = WorkspaceMember.objects.filter(
        workspace__slug=slug, member=user, is_active=True, role__gte=ROLE.MEMBER.value
    )
    if not team.exists():
        return {}
    on, search = modules_on(slug), RecordSearch(user, slug, query)
    return {key: KINDS[key][1](search) for key, module in kinds.items() if module in on}


class RecordSearch:
    def __init__(self, user, slug, query):
        self.user, self.slug, self.query = user, slug, query
        self.workspace = Workspace.objects.get(slug=slug)

    def matching(self, *fields) -> Q:
        found = Q()
        for field in fields:
            found |= Q(**{f"{field}__icontains": self.query})
        return found

    def row(self, record_id, name, detail="", **more) -> dict:
        return {"id": str(record_id), "name": name, "detail": detail, "workspace__slug": self.slug, **more}

    def clients(self):
        found = clients_for(self.user, self.slug).filter(self.matching("name", "website"))
        return [self.row(*row) for row in found.order_by("name", "id").values_list("id", "name")[:MOST]]

    def contacts(self):
        found = contacts_for(self.user, self.slug).annotate(shown_name=SHOWN_NAME)
        found = found.filter(self.matching("shown_name", "email")).order_by("shown_name", "email", "id")
        rows = found.values_list("id", "shown_name", "email", "company__name")[:MOST]
        return [self.row(contact_id, name or email, company or "") for contact_id, name, email, company in rows]

    def deals(self):
        found = deals_for(self.user, self.slug).filter(self.matching("name", "client__name"))
        return self.newest(found, "name", "client__name")

    def proposals(self):
        """One for each deal: its newest version, found by its own words."""
        newest = Proposal.readable_by(self.user, self.slug).order_by("deal_id", "-version").distinct("deal_id")
        found = Proposal.objects.filter(id__in=newest.values("id")).filter(
            self.matching("title", "number", "deal__name")
        )
        rows = found.order_by("-created_at", "id").values_list("id", "title", "deal__name", "number", "deal_id")
        return [
            self.row(proposal_id, title or deal, number, deal_id=str(deal_id))
            for proposal_id, title, deal, number, deal_id in rows[:MOST]
        ]

    def budgets(self):
        found = Money(self.user, self.slug).budgets().filter(self.matching("name", "number", "client__name"))
        return self.newest(found, "name", "client__name")

    def expenses(self):
        found = Expense.readable_by(self.user, self.slug).select_related(None)
        return self.newest(found.filter(self.matching("text", "vendor", "number")), "text", "number")

    def invoices(self):
        found = Invoice.readable_by(self.user, self.slug)
        return self.newest(found.filter(self.matching("number", "client__name", "reference")), "number", "client__name")

    def newest(self, found, name, detail):
        rows = found.order_by("-created_at", "id").values_list("id", name, detail)[:MOST]
        return [self.row(record_id, name or "", detail or "") for record_id, name, detail in rows]

    def bookings(self):
        """From today on, by who it's for."""
        who = Case(When(placeholder__isnull=False, then=F("placeholder__name")), default=self.full_name("user"))
        found = PlanAccess(self.user, self.workspace).bookings().annotate(who=who)
        found = found.filter(self.matching("who"), last_day__gte=today_in(self.workspace))
        found = found.select_related("user", "placeholder").order_by("first_day", "created_at", "id")
        return [
            self.days(row, row.user_id, person_name(row.user) if row.user else row.placeholder.name)
            for row in found[:MOST]
        ]

    def time_off(self):
        """What's coming up, by who is away. Not why: that's on the page for whoever may read it."""
        found = Reader(self.user, self.slug).rows().annotate(who=self.full_name("person"))
        found = found.filter(self.matching("who"), state__in=(TimeOffState.WAITING, TimeOffState.APPROVED))
        found = found.filter(Q(last_day__isnull=True) | Q(last_day__gte=today_in(self.workspace)))
        found = found.select_related("person").order_by("first_day", "created_at", "id")
        return [self.days(row, row.person_id, person_name(row.person)) for row in found[:MOST]]

    @staticmethod
    def full_name(user):
        return Coalesce(
            NullIf(Trim(Concat(f"{user}__first_name", Value(" "), f"{user}__last_name")), Value("")),
            F(f"{user}__display_name"),
        )

    def days(self, row, person_id, name) -> dict:
        return self.row(
            row.id,
            name,
            first_day=str(row.first_day),
            last_day=str(row.last_day) if row.last_day else None,
            person_id=str(person_id) if person_id else None,
        )


# The names in the answer, with the module they belong to
KINDS = {
    "client": ("clients", RecordSearch.clients),
    "contact": ("clients", RecordSearch.contacts),
    "deal": ("sales", RecordSearch.deals),
    "proposal": ("sales", RecordSearch.proposals),
    "budget": ("budgets", RecordSearch.budgets),
    "expense": ("budgets", RecordSearch.expenses),
    "invoice": ("billing", RecordSearch.invoices),
    "booking": ("planning", RecordSearch.bookings),
    "time_off": ("time_off", RecordSearch.time_off),
}
