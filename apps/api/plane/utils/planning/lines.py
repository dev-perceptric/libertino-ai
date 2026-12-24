# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""The budget lines people can be booked on."""

# Python imports
from datetime import date
from functools import cached_property
from uuid import UUID

# Django imports
from django.db.models import Q

# Module imports
from plane.db.models import Billing, Booking, BudgetState, Issue, Service
from plane.utils.budget_lines import LinePicker, covers
from plane.utils.modules import module_on
from plane.utils.money import Money

OPEN = Q(closed_at__isnull=True, budget__state=BudgetState.ACTIVE, budget__deleted_at__isnull=True)


class BookingLines:
    """What one person can pick. Work for one client never gets a line of another."""

    def __init__(self, user, slug: str):
        self.user, self.slug = user, slug

    @cached_property
    def is_on(self) -> bool:
        return module_on(self.slug, "budgets")

    @cached_property
    def _picker(self) -> LinePicker:
        return LinePicker(self.slug)

    @cached_property
    def _budgets(self):
        return Money(self.user, self.slug).budgets()

    def find(self, line_id: UUID) -> Service | None:
        """A line this person can open, also one that's closed."""
        if not self.is_on:
            return None
        lines = Service.objects.filter(budget__in=self._budgets).select_related("budget")
        return lines.filter(id=line_id).first()

    def clients(self, project_id: UUID, issue: Issue | None) -> list[UUID]:
        """Who the work can be for. Without a work item, a project of two clients leaves it to whoever books."""
        if issue is None:
            return self._picker.clients_in(project_id)
        client_id = self._picker.client_of(issue)
        return [client_id] if client_id else []

    def _open(self, project_id, client_ids) -> list[Service]:
        lines = [line for client_id in client_ids for line in self._picker.lines(project_id, client_id)]
        # Nobody works on something that was bought
        return [line for line in lines if line.billing != Billing.COST]

    def offered(self, project_id: UUID, client_ids: list[UUID]) -> list[Service]:
        """The open lines for these clients that this person can open too."""
        if not self.is_on:
            return []
        lines = self._open(project_id, client_ids)
        seen = set(self._budgets.filter(id__in={line.budget_id for line in lines}).values_list("id", flat=True))
        return [line for line in lines if line.budget_id in seen]

    def pick(self, project_id: UUID, client_ids: list[UUID], first: date) -> Service | None:
        """The only line there is on this day. None as well when it's one this person can't open."""
        if not self.is_on:
            return None
        lines = [line for line in self._open(project_id, client_ids) if covers(line.budget, first)]
        if len(lines) != 1 or not self._budgets.filter(id=lines[0].budget_id).exists():
            return None
        return lines[0]

    def pick_again(self, before: Booking, project_id: UUID, issue: Issue | None, first: date) -> Service | None:
        """The line of a booking that gets this work, when nobody says which one. ``before`` is how it was.

        It keeps the one it has while that's for the same client, and else it gets the only one there is.
        """
        line = before.service if before.service_id and not before.service.deleted_at else None
        if (before.project_id, before.issue_id) == (project_id, issue.id if issue else None):
            return line
        # In the same project a line that closed can stay
        stays = self.fits if before.project_id == project_id else self.is_open
        if line and stays(line, project_id, issue):
            return line
        clients = self.clients(project_id, issue) if self.is_on else []
        return self.pick(project_id, clients, first)

    def is_open(self, line: Service, project_id: UUID, issue: Issue | None) -> bool:
        """Whether someone can be booked on it from now on."""
        return line.id in {row.id for row in self._open(project_id, self.clients(project_id, issue))}

    def fits(self, line: Service, project_id: UUID, issue: Issue | None) -> bool:
        """Whether it's for the client of this work, open or not."""
        budget = line.budget
        return budget.project_id in (None, project_id) and budget.client_id in self.clients(project_id, issue)


def still_open(line_ids) -> set[UUID]:
    return set(Service.objects.filter(OPEN, id__in=line_ids).values_list("id", flat=True))
