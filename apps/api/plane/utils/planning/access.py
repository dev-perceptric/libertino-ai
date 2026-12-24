# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Who sees what in the plan, and who may book whom where."""

# Python imports
from functools import cached_property
from uuid import UUID

# Django imports
from django.db.models import Q, QuerySet

# Module imports
from plane.app.permissions import ROLE
from plane.db.models import Booking, PlanSettings, Project, ProjectMember, WorkspaceMember

PRIVATE = 0


class PlanAccess:
    """What one person may see and do. Loads their roles once, so asking about many bookings is cheap."""

    def __init__(self, user, workspace):
        self.user, self.workspace = user, workspace

    @cached_property
    def _role(self) -> int:
        """In the workspace. 0 for guests, clients and everyone from outside."""
        return (
            WorkspaceMember.objects.filter(
                workspace=self.workspace, member=self.user, is_active=True, role__gte=ROLE.MEMBER.value
            )
            .values_list("role", flat=True)
            .first()
            or 0
        )

    @cached_property
    def is_admin(self) -> bool:
        return self._role == ROLE.ADMIN.value

    @cached_property
    def settings(self) -> PlanSettings:
        return PlanSettings.objects.filter(workspace=self.workspace).first() or PlanSettings(workspace=self.workspace)

    @cached_property
    def project_roles(self) -> dict[UUID, int]:
        """The projects they're in."""
        rows = ProjectMember.objects.filter(workspace=self.workspace, member=self.user, is_active=True)
        return dict(rows.values_list("project_id", "role"))

    @cached_property
    def _runs(self) -> set[UUID]:
        return {key for key, role in self.project_roles.items() if role == ROLE.ADMIN.value}

    # Seeing

    def names(self, project: Project) -> bool:
        """Whether they may know about this project. For everyone else it's only "busy"."""
        return bool(self._role) and (self.is_admin or project.network != PRIVATE or project.id in self.project_roles)

    def sees_maybe(self, booking: Booking) -> bool:
        """An admin can hide bookings that aren't certain."""
        return booking.is_firm or self.would_see_as_maybe(booking)

    def would_see_as_maybe(self, booking: Booking) -> bool:
        """Whether they'd still see it if it weren't certain."""
        return (
            self.settings.shows_maybe
            or self.is_admin
            or booking.project_id in self._runs
            or booking.created_by_id == self.user.id
        )

    def sees(self, booking: Booking) -> bool:
        return self.names(booking.project) and self.sees_maybe(booking)

    def sees_work_items(self, project_id: UUID) -> bool:
        return self.is_admin or self.project_roles.get(project_id, 0) >= ROLE.MEMBER.value

    def _maybe_q(self) -> Q:
        if self.settings.shows_maybe or self.is_admin:
            return Q()
        return Q(is_firm=True) | Q(project_id__in=self._runs) | Q(created_by=self.user)

    def all_bookings(self) -> QuerySet[Booking]:
        """Also those of private projects. Show them as minutes only, unless ``names`` says otherwise."""
        if not self._role:
            return Booking.objects.none()
        return Booking.objects.filter(self._maybe_q(), workspace=self.workspace, project__deleted_at__isnull=True)

    def bookings(self) -> QuerySet[Booking]:
        """The ones they see by name. The same as ``sees``, as a query."""
        rows = self.all_bookings()
        return rows if self.is_admin else rows.filter(self._names_q("project__"))

    def deleted_bookings(self) -> QuerySet[Booking]:
        """The deleted ones they could change before: ``can_change`` as a query."""
        rows = Booking.all_objects.filter(workspace=self.workspace, deleted_at__isnull=False)
        if self.is_admin or not self._role:
            return rows if self.is_admin else rows.none()
        theirs = Q(project_id__in=self._runs)
        if self.settings.can_book_self:
            own = [key for key, role in self.project_roles.items() if role >= ROLE.MEMBER.value]
            theirs |= Q(user=self.user, project_id__in=own)
        return rows.filter(self._maybe_q(), theirs)

    def projects(self) -> QuerySet[Project]:
        """The ones they may know about, closed ones too."""
        rows = Project.objects.filter(workspace=self.workspace)
        if not self._role:
            return rows.none()
        return rows if self.is_admin else rows.filter(self._names_q())

    def _names_q(self, prefix="") -> Q:
        return ~Q(**{f"{prefix}network": PRIVATE}) | Q(**{f"{prefix}id__in": list(self.project_roles)})

    # Booking

    def can_add_to(self, project_id: UUID) -> bool:
        """Book anyone here, and add them to the project by that."""
        return self.is_admin or (bool(self._role) and project_id in self._runs)

    def books_self_on(self, project_id: UUID) -> bool:
        """They could book themselves here, as far as the project goes. An admin decides if that's allowed."""
        return bool(self._role) and self.project_roles.get(project_id, 0) >= ROLE.MEMBER.value

    def can_book(self, project_id: UUID, user_id: UUID | None = None) -> bool:
        """Book this person here. ``user_id`` is None for a placeholder."""
        if self.can_add_to(project_id):
            return True
        return self.settings.can_book_self and user_id == self.user.id and self.books_self_on(project_id)

    def can_change(self, booking: Booking) -> bool:
        return self.sees(booking) and self.can_book(booking.project_id, booking.user_id)
