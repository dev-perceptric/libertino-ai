# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Who sees amounts. Every view that has a price, a rate or a total in its answer asks here.

Someone without access gets an answer without the amounts. Hiding them on screen isn't enough.
"""

# Django imports
from django.db.models import Q

# Module imports
from plane.app.permissions import ROLE
from plane.db.models import Budget, MoneyAccess, WorkspaceMember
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
        """The prices and amounts of this budget. Whoever sees them can also change them."""
        return self.sees_all or (self.sees_some and budget.owner_id == self.user.id)

    def budgets(self):
        """Budgets this person can open. Without access to money they show hours only."""
        budgets = Budget.objects.filter(workspace__slug=self.slug)
        if self.sees_all:
            return budgets
        return budgets.filter(Q(owner=self.user) | Q(project_id__in=team_project_ids(self.user, self.slug)))
