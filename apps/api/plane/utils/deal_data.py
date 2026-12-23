# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""What the team reads of a deal. Every answer about deals is written here.

Whoever can open a deal sees its prices, so nothing is left out for some people. Pass only deals from
``Money.deals()``.
"""

# Python imports
from datetime import date

# Django imports
from django.db.models import OuterRef, Prefetch, Subquery
from django.utils import timezone
from django.utils.functional import cached_property

# Module imports
from plane.app.permissions import ROLE
from plane.db.models import DealMove, DealStep, Service, StageKind, User
from plane.utils import proposals
from plane.utils.api import person_data, person_ref
from plane.utils.client_portal import person_name
from plane.utils.clients import clients_for
from plane.utils.deal_value import days_since, deal_value, money_text


def deals_with_relations(deals):
    """Everything ``DealRows`` reads for a list, in a fixed number of queries."""
    moves = DealMove.objects.filter(deal=OuterRef("pk")).order_by("-moved_at")
    return (
        deals.select_related("workspace", "stage", "owner", "client", "budget__client__workspace")
        .prefetch_related(
            Prefetch("budget__services", queryset=Service.objects.order_by("sort_order", "created_at")),
            Prefetch("steps", queryset=DealStep.objects.select_related("person")),
        )
        .annotate(in_stage_since=Subquery(moves.values("moved_at")[:1]))
    )


def step_order(step):
    """The earliest day first. Steps without one come after that, the oldest first."""
    return (step.due_on is None, step.due_on or date.max, step.created_at)


def next_step(steps):
    return min((step for step in steps if step.done_at is None), key=step_order, default=None)


class DealRows:
    """The deals of one answer. What's the same for all of them is looked up once."""

    def __init__(self, deals, money, today):
        self.deals = deals
        self.money = money
        self.today = today
        self.values = {deal.id: deal_value(deal, today) for deal in deals}
        self.next_steps = {deal.id: next_step(deal.steps.all()) for deal in deals}

    @cached_property
    def team(self):
        """Who is on the team now, by id."""
        members = User.objects.filter(
            member_workspace__workspace__slug=self.money.slug,
            member_workspace__role__gte=ROLE.MEMBER.value,
            member_workspace__is_active=True,
            member_workspace__deleted_at__isnull=True,
            is_active=True,
        )
        return set(members.values_list("id", flat=True))

    @cached_property
    def clients(self):
        """The clients this person can open, by id. None: all of them."""
        if self.money.sees_all:
            return None
        return set(clients_for(self.money.user, self.money.slug).values_list("id", flat=True))

    def is_late(self, deal):
        return bool(deal.stage.kind == StageKind.OPEN and deal.expected_close and deal.expected_close < self.today)

    def chance(self, deal):
        return deal.stage.chance if deal.chance is None else deal.chance

    def days_in_stage(self, deal):
        return days_since(deal.in_stage_since or deal.created_at, timezone.now(), deal.workspace.timezone)

    def responsible(self, deal, step):
        """Whoever a step is for now: its person, or the owner of the deal once that person left."""
        return next(
            (person for person in (step.person, deal.owner) if person and person.id in self.team),
            None,
        )

    def row(self, deal) -> dict:
        value, owner, step = self.values[deal.id], deal.owner, self.next_steps[deal.id]
        return {
            "id": str(deal.id),
            "name": deal.name,
            "state": deal.stage.kind,
            "stage_id": str(deal.stage_id),
            "days_in_stage": self.days_in_stage(deal),
            "client": {
                "id": str(deal.client_id),
                "name": deal.client.name,
                "stage": deal.client.stage,
                "can_open": self.clients is None or deal.client_id in self.clients,
            },
            "owner": {**person_data(owner), "has_left": owner.id not in self.team} if owner else None,
            "currency": value.currency,
            "kind": deal.budget.kind,
            "months": deal.months,
            "amount": money_text(value.amount, value.currency),
            "total": money_text(value.total, value.currency),
            "counts_as": money_text(value.counts_as, value.currency),
            "value_comes_from": value.comes_from,
            "has_open_hours": value.has_open_hours,
            "chance": self.chance(deal),
            "has_own_chance": deal.chance is not None,
            "expected_close": deal.expected_close,
            "is_late": self.is_late(deal),
            "next_step": self._next_step(deal, step) if step else None,
            "can_edit": self.money.changes_deal(deal),
        }

    def _next_step(self, deal, step):
        person = self.responsible(deal, step)
        return {
            "id": str(step.id),
            "text": step.text,
            "due_on": step.due_on,
            "is_late": self.is_step_late(step),
            "person_name": person_name(person) if person else None,
        }

    def is_step_late(self, step):
        return step.done_at is None and step.due_on is not None and step.due_on < self.today

    def step(self, deal, step) -> dict:
        person = self.responsible(deal, step)
        is_theirs = person is not None and person.id == self.money.user.id
        return {
            "id": str(step.id),
            "text": step.text,
            "person": person_ref(person),
            "due_on": step.due_on,
            "is_late": self.is_step_late(step),
            "done_at": step.done_at,
            "kind": step.kind,
            "can_edit": self.money.changes_deal(deal) or is_theirs,
        }

    def page(self, deal) -> dict:
        """One deal, with everything its page shows."""
        steps = sorted(deal.steps.all(), key=step_order)
        done = sorted((step for step in steps if step.done_at), key=lambda step: step.done_at, reverse=True)
        contact, reason, project = deal.main_contact, deal.lost_reason, deal.budget.project
        people = User.objects.filter(deal_members__deal=deal, deal_members__deleted_at__isnull=True)
        return {
            **self.row(deal),
            "budget_id": str(deal.budget_id),
            "rough_value": money_text(deal.rough_value, deal.budget.currency),
            "source": deal.source,
            "opened_on": deal.opened_on,
            "closed_at": deal.closed_at,
            "started_at": deal.started_at,
            "main_contact": contact
            and {
                "id": str(contact.id),
                "name": person_name(contact.user) if contact.user else contact.name,
                "email": contact.email,
            },
            "people": [person_data(person) for person in people.order_by("first_name", "last_name", "id")],
            "steps": [self.step(deal, step) for step in [*(step for step in steps if not step.done_at), *done]],
            "project": project and {"id": str(project.id), "name": project.name},
            "lost_reason": reason and {"id": str(reason.id), "key": reason.key, "name": reason.name},
            "lost_note": deal.lost_note,
            "client_is_fixed": proposals.client_is_fixed(deal),
            "start_job": None,
            "can_set_owner": self.money.is_admin,
            "can_reopen": False,
            "budget_can_open": self._can_open_budget(deal),
        }

    def _can_open_budget(self, deal):
        """After a win only its owner and people who see every budget can, not everyone on the deal."""
        budgets = self.money.budgets() | self.money.proposed_budgets()
        return budgets.filter(pk=deal.budget_id).exists()
