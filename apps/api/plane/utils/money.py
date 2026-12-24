# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Who sees amounts. Every view that has a price, a rate or a total in its answer asks here.

Someone without access gets an answer without the amounts. Hiding them on screen isn't enough.
"""

# Django imports
from django.db.models import Exists, OuterRef, Q

# Module imports
from plane.app.permissions import ROLE
from plane.db.models import Budget, BudgetState, Deal, DealMember, MoneyAccess, WorkspaceMember
from plane.utils.modules import module_on
from plane.utils.time_tracking import team_project_ids


class Money:
    """What one person may see of the money in a workspace. Made for each request, so a change counts right away."""

    def __init__(self, user, slug):
        self.user = user
        self.slug = slug
        member = WorkspaceMember.objects.filter(workspace__slug=slug, member=user, is_active=True).first()
        role = member.role if member else 0
        self.is_admin = role == ROLE.ADMIN.value
        if self.is_admin:
            self.access = MoneyAccess.ALL
        elif role == ROLE.MEMBER.value:
            self.access = member.money_access
        else:
            # Guests and clients never see money, whatever was saved
            self.access = MoneyAccess.NONE

    @property
    def sees_all(self):
        """Every budget, rate and total."""
        return self.access == MoneyAccess.ALL

    @property
    def sees_some(self):
        """Amounts of at least their own budgets. Also what it takes to make one."""
        return self.access != MoneyAccess.NONE

    def sees(self, budget):
        """The prices and amounts of this budget."""
        if budget.state == BudgetState.PROPOSED:
            return self.deals().filter(budget=budget).exists()
        return self.sees_all or (self.sees_some and budget.owner_id == self.user.id)

    def changes(self, budget):
        """Whoever sees the amounts can also change them, as long as it isn't on an open deal of someone else."""
        if budget.state == BudgetState.PROPOSED:
            deal = self.deals().filter(budget=budget).first()
            return deal is not None and self.changes_deal(deal)
        return self.sees(budget)

    def deals(self):
        """Deals this person can open, with their prices. Access to every budget doesn't open every deal."""
        deals = Deal.objects.filter(workspace__slug=self.slug)
        if not self.sees_some or not module_on(self.slug, "sales"):
            return deals.none()
        if self.is_admin:
            return deals
        return deals.filter(Q(owner=self.user) | Exists(DealMember.objects.filter(deal=OuterRef("pk"), user=self.user)))

    def changes_deal(self, deal):
        return self.is_admin or (self.sees_some and deal.owner_id == self.user.id)

    def proposed_budgets(self):
        """The budgets of open and lost deals this person can open. They're in no other list."""
        return Budget.objects.filter(state=BudgetState.PROPOSED, deal__in=self.deals())

    def budgets(self):
        """Budgets this person can open. Without access to money they show hours only."""
        budgets = Budget.objects.filter(workspace__slug=self.slug).exclude(state=BudgetState.PROPOSED)
        if self.sees_all:
            return budgets
        return budgets.filter(Q(owner=self.user) | Q(project_id__in=team_project_ids(self.user, self.slug)))
