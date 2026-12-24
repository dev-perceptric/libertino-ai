# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Budgets: how far their hours are, whether they still pay off, and when they end.

A percentage and a margin aren't columns, so ``BudgetLook`` works them out with the sums of the Budgets page.
"""

# Python imports
import math
import operator
from decimal import Decimal
from fractions import Fraction
from functools import cached_property, partial

# Django imports
from django.db.models import Exists, OuterRef, Q

# Module imports
from plane.app.permissions import ROLE
from plane.db.models import Budget, BudgetKind, BudgetState, ClientCompanyProject, MoneyAccess
from plane.utils.automations.dates import as_day
from plane.utils.automations.languages import short_date
from plane.utils.automations.parts.base import About, Field, Recipe, Trigger, Word, on_projects, on_team, own_text
from plane.utils.budget import budget_sums
from plane.utils.client_portal import person_name
from plane.utils.money import Money
from plane.utils.reporting.words import duration

# The ones that waiting rules look at. The others are neither over a line nor back
ACTIVE = Q(state=BudgetState.ACTIVE, client__archived_at__isnull=True)
# A retainer earns its fee by the day. Before this part of a period has gone, one day of work looks like a loss
JUDGED_AFTER = Fraction(1, 4)


def once(ctx, key, make):
    """Work something out once for whoever looks through this ``ctx``."""
    known = ctx.__dict__.setdefault("_about_budgets", {})
    if key not in known:
        known[key] = make()
    return known[key]


class BudgetLook:
    """The numbers of some budgets, by id. A budget is left out where there's nothing to say about it."""

    def __init__(self, budgets, ctx):
        self.budgets, self.today = budgets, ctx.today

    @classmethod
    def of(cls, ctx):
        """The active budgets the owner of a rule can open. A run about one looks at that one only."""

        def look():
            budgets = ctx.rows(BUDGET).filter(ACTIVE)
            return cls(list(budgets.filter(pk=ctx.record_id) if ctx.record_id else budgets), ctx)

        return once(ctx, "all", look)

    @classmethod
    def at(cls, budget, ctx):
        """One budget as it is now, for a text. A finished one has numbers too."""
        return once(ctx, (budget.pk, budget.state), lambda: cls([budget], ctx))

    @cached_property
    def _hours(self):
        return budget_sums(self.budgets, self.today)

    @cached_property
    def _after_cost(self):
        return budget_sums(self.budgets, self.today, with_cost=True)

    @cached_property
    def percent(self) -> dict:
        """How much of the planned hours is used, not rounded. Hours aren't money, so everyone may know."""
        return {
            pk: Fraction((sums.used_of_planned_minutes + sums.over_minutes) * 100, sums.planned_minutes)
            for pk, sums in self._hours.items()
            if sums.planned_minutes and sums.planned_minutes > 0
        }

    @cached_property
    def left_minutes(self) -> dict:
        """Below zero when it's over."""
        return {pk: sums.left_minutes for pk, sums in self._hours.items() if sums.left_minutes is not None}

    @cached_property
    def margin(self) -> dict[object, Decimal]:
        """As people see it, so with one decimal."""
        found = {pk: sums.margin for pk, sums in self._after_cost.items()}
        return {pk: margin for pk, margin in found.items() if margin is not None}

    @cached_property
    def judged_margin(self) -> dict[object, Decimal]:
        """Without retainers whose period just started."""
        return {pk: margin for pk, margin in self.margin.items() if self._is_judged(self._after_cost[pk].period)}

    def _is_judged(self, period) -> bool:
        if period is None:
            return True
        gone = (self.today - period.starts_on).days + 1
        return gone >= JUDGED_AFTER * ((period.ends_on - period.starts_on).days + 1)


def is_known(numbers):
    """``Trigger.looks_at`` for the budgets that have this number."""
    return lambda data, ctx: Q(pk__in=list(getattr(BudgetLook.of(ctx), numbers)))


def percent_reached(data, ctx):
    return Q(pk__in=[pk for pk, percent in BudgetLook.of(ctx).percent.items() if percent >= data["percent"]])


def margin_below(data, ctx):
    return Q(pk__in=[pk for pk, margin in BudgetLook.of(ctx).judged_margin.items() if margin < data["margin"]])


def hours_left_are(op, value, ctx):
    left = BudgetLook.of(ctx).left_minutes
    if op == "empty":
        return ~Q(pk__in=list(left))
    compare = {"is": operator.eq, "more": operator.gt, "less": operator.lt}[op]
    return Q(pk__in=[pk for pk, minutes in left.items() if compare(minutes, value)])


# ----- Words -----


def for_who_can_open(value):
    """A rule can make work in another project. People there read nothing about a budget they can't open."""

    def filled(budget, ctx, readers):
        readers = frozenset(readers)
        key = ("readers", budget.pk, budget.owner_id, readers)
        can_open = once(ctx, key, lambda: BUDGET.readers(budget, readers, ctx.slug))
        return str(value(budget, ctx)) if readers <= can_open else ""

    return filled


def percent_words(budget, ctx):
    """Rounded down, as in the messages of the budget itself: 99.6 is still 99."""
    percent = BudgetLook.at(budget, ctx).percent.get(budget.pk)
    return "" if percent is None else math.floor(percent)


def hours_left_words(budget, ctx):
    left = BudgetLook.at(budget, ctx).left_minutes.get(budget.pk)
    if left is None:
        return ""
    return duration(left) if left > 0 else "0h"


def margin_words(budget, ctx):
    margin = BudgetLook.at(budget, ctx).margin.get(budget.pk)
    return "" if margin is None else margin


def word(key, value, **data):
    return Word(key, for_who_can_open(value), by_reader=True, **data)


# ----- The record -----


class BudgetAbout(About):
    """A budget can be in a project, and still isn't for everyone who works there or only for them."""

    key = "budget"
    module = "budgets"
    has_project = False
    can_list = True
    # "owner" is whoever looks after the deal
    roles = ("budget_owner", "made_by", "lead", "workspace_admins")
    actions = ("tell", "make_work_item", "finish_budget")
    fields = [
        Field("name", "text", "name", show=lambda budget, ctx: budget.name),
        Field("client", "ids", "client_id", of="client", show=lambda budget, ctx: budget.client.name),
        Field(
            *("project", "ids", "project_id"),
            of="project",
            show=lambda budget, ctx: budget.project.name if budget.project else "",
        ),
        Field("owner", "ids", "owner_id", of="person", show=lambda budget, ctx: person_name(budget.owner)),
        Field(
            *("budget_kind", "choice", "kind"),
            choices=tuple(BudgetKind.values),
            show=lambda budget, ctx: str(budget.kind),
        ),
        Field(
            *("budget_state", "choice", "state"),
            choices=(BudgetState.ACTIVE.value, BudgetState.FINISHED.value),
            show=lambda budget, ctx: str(budget.state),
        ),
        Field("ends_on", "date", "ends_on", show=lambda budget, ctx: as_day(budget.ends_on)),
        Field("left_minutes", "number", match=hours_left_are),
        Field("created_at", "date", "created_at", is_moment=True),
    ]
    words = [
        word("name", lambda budget, ctx: budget.name),
        word("client", lambda budget, ctx: budget.client.name),
        word("project", lambda budget, ctx: budget.project.name if budget.project else ""),
        word("budget_owner", lambda budget, ctx: person_name(budget.owner)),
        word("ends_on", lambda budget, ctx: short_date(budget.ends_on, ctx.language)),
        word("percent", percent_words),
        word("hours_left", hours_left_words),
        word("margin", margin_words, is_money=True),
    ]

    def base(self, slug):
        budgets = Budget.objects.filter(workspace__slug=slug).exclude(state=BudgetState.PROPOSED)
        return budgets.select_related("workspace", "client__workspace", "project", "owner", "created_by")

    def rows(self, user, slug):
        is_on_team = Exists(on_team(slug).filter(member=user))
        return self.base(slug).filter(is_on_team, pk__in=Money(user, slug).budgets().order_by().values("pk"))

    def readers(self, budget, user_ids, slug):
        """As ``rows``: whoever sees all money, its owner, and the team of its project."""
        if budget.workspace.slug != slug or budget.state == BudgetState.PROPOSED:
            return set()
        members = on_team(slug).filter(member_id__in=user_ids).values_list("member_id", "role", "money_access")
        on_project = on_projects([budget.project_id], user_ids, slug) if budget.project_id else set()
        return {
            user_id
            for user_id, role, access in members
            if role == ROLE.ADMIN.value
            or access == MoneyAccess.ALL
            or user_id == budget.owner_id
            or (budget.project_id, user_id) in on_project
        }

    def in_projects(self, rows, project_ids):
        """Without a project, a budget counts for all projects of its client."""
        of_client = ClientCompanyProject.objects.filter(company=OuterRef("client_id"), project_id__in=project_ids)
        return rows.filter(Q(project_id__in=project_ids) | Q(Exists(of_client), project_id__isnull=True))

    def project_ids(self, budget):
        if budget.project_id:
            return {str(budget.project_id)}
        links = ClientCompanyProject.objects.filter(company=budget.client_id)
        return {str(project_id) for project_id in links.values_list("project_id", flat=True)}

    def client(self, budget, ctx):
        return budget.client

    def url(self, budget, slug):
        return f"/{slug}/budgets/{budget.id}/"

    def search(self, rows, text):
        return rows.filter(Q(name__icontains=text) | Q(client__name__icontains=text))


BUDGET = BudgetAbout()

abouts = [BUDGET]
about_budget = partial(Trigger, about="budget")
triggers = [
    about_budget("budget.percent", needs=("percent",), over=percent_reached, looks_at=is_known("percent")),
    about_budget(
        "budget.margin",
        needs=("margin",),
        over=margin_below,
        looks_at=is_known("judged_margin"),
        is_money=True,
        # A whole project would read it
        leaves_out=("make_work_item",),
    ),
    about_budget("budget.finished", listens=(("budget", "closed"),), leaves_out=("finish_budget",)),
    about_budget(
        "budget.past_end",
        over=lambda data, ctx: Q(ends_on__lt=ctx.today),
        looks_at=lambda data, ctx: ACTIVE,
        from_hour=8,
    ),
]
recipes = [
    Recipe(
        "budget_margin",
        {"key": "budget.margin", "margin": 20},
        (
            {
                "do": "tell",
                "people": [{"role": "workspace_admins"}],
                "text": own_text("budget_margin"),
                "by_email": False,
            },
        ),
        blanks={"margin": (("trigger", "margin"),)},
    ),
    Recipe(
        "budget_past_end",
        {"key": "budget.past_end"},
        ({"do": "tell", "people": [{"role": "budget_owner"}], "text": own_text("budget_past_end"), "by_email": False},),
    ),
]
