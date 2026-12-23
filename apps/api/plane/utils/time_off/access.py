# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Who may know why someone is away. Everyone else only gets that they are.

Answering and reading are two things. A stand-in answers what waits today, and never gets the history or a file.
"""

# Python imports
from functools import cached_property
from uuid import UUID

# Django imports
from django.db.models import Q, QuerySet

# Module imports
from plane.app.permissions import ROLE
from plane.db.models import TimeOff, TimeOffState, User
from plane.utils.approvals import Approvers


class Reader:
    """What one person may read about time off in a workspace.

    Their own, and all of the people they manage, or of everyone for an admin. Whoever stands in for one of those only
    gets what waits for their answer today. A former manager has nothing from the next request on.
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
    def _managed(self) -> set[UUID]:
        """Whose manager they are."""
        members = self.team.members.items()
        return {user_id for user_id, member in members if member.manager_id == self.user.id != user_id}

    @cached_property
    def _people(self) -> set[UUID]:
        """Who they decide for, without being an admin."""
        answered = {
            user_id
            for user_id, member in self.team.members.items()
            if user_id != self.user.id and self.user in self.team.of(member.member)
        }
        return self._managed | answered

    def decides_for(self, person_id: UUID) -> bool:
        if self._role is None or person_id == self.user.id:
            return False
        return self.is_admin or person_id in self._people

    def knows_all_of(self, person_id: UUID) -> bool:
        """Whether they may read everything of this person, with the files."""
        return self._role is not None and (
            self.is_admin or person_id == self.user.id or person_id in self._managed
        )

    @property
    def is_decider(self) -> bool:
        return self.is_admin or (self._role is not None and bool(self._people))

    def sees(self, row: TimeOff) -> bool:
        return self.knows_all_of(row.person_id) or (
            row.state == TimeOffState.WAITING and self.decides_for(row.person_id)
        )

    def rows(self) -> QuerySet[TimeOff]:
        """The same rule as a filter."""
        rows = TimeOff.objects.filter(workspace__slug=self.slug)
        if self._role is None:
            return rows.none()
        if self.is_admin:
            return rows
        answers = Q(person_id__in=self._people, state=TimeOffState.WAITING)
        return rows.filter(Q(person=self.user) | Q(person_id__in=self._managed) | answers)
