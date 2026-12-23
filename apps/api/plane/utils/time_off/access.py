# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Who may know why someone is away. Everyone else only gets that they are."""

# Python imports
from functools import cached_property
from uuid import UUID

# Django imports
from django.db.models import Q, QuerySet

# Module imports
from plane.app.permissions import ROLE
from plane.db.models import TimeOff, User
from plane.utils.approvals import Approvers


class Reader:
    """What one person may read about time off in a workspace.

    Their own, and that of the people they decide for: all of them for an admin, else whoever they manage, stand in
    for or answer today. A former manager has nothing from the next request on.
    """

    def __init__(self, user: User, slug: str, team: Approvers | None = None):
        self.user = user
        self.slug = slug
        self.team = team or Approvers(slug)

    @cached_property
    def _role(self) -> int | None:
        member = self.team.members.get(self.user.id)
        return member.role if member else None

    @property
    def is_admin(self) -> bool:
        return self._role == ROLE.ADMIN.value

    @cached_property
    def _people(self) -> set[UUID]:
        """Who they decide for, without being an admin."""
        return {
            user_id
            for user_id, member in self.team.members.items()
            if user_id != self.user.id
            and (self.team.manages(self.user, user_id) or self.user in self.team.of(member.member))
        }

    def decides_for(self, person_id: UUID) -> bool:
        if self._role is None or person_id == self.user.id:
            return False
        return self.is_admin or person_id in self._people

    @property
    def is_decider(self) -> bool:
        return self.is_admin or (self._role is not None and bool(self._people))

    def sees(self, row: TimeOff) -> bool:
        return self._role is not None and (row.person_id == self.user.id or self.decides_for(row.person_id))

    def rows(self) -> QuerySet[TimeOff]:
        """The same rule as a filter."""
        rows = TimeOff.objects.filter(workspace__slug=self.slug)
        if self._role is None:
            return rows.none()
        return rows if self.is_admin else rows.filter(Q(person=self.user) | Q(person_id__in=self._people))
