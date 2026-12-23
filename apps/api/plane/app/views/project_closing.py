# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Closing projects and archiving clients."""

# Django imports
from django.db import transaction
from django.utils import timezone

# Third party imports
from rest_framework.response import Response

# Module imports
from plane.app.permissions import ROLE, allow_permission
from plane.app.views.base import BaseAPIView
from plane.app.views.portal.team import ClientsBaseView
from plane.db.models import BudgetState, ClientCompany, Project, ProjectMember, WorkspaceMember
from plane.db.models.project import ProjectNetwork
from plane.utils.activity import record_activity
from plane.utils.budget_periods import arrange_periods, running_retainers
from plane.utils.closing import ClosingError, close_project, closing_data, is_lead, reopen_project


EVERYONE = [ROLE.ADMIN, ROLE.MEMBER, ROLE.GUEST]


class ProjectCloseEndpoint(BaseAPIView):
    """What's still open in a project, closing it, and opening it again."""

    def get_project(self, slug, project_id):
        project = Project.objects.select_related("workspace").get(pk=project_id, workspace__slug=slug)
        if not self.can_see(project):
            # The same answer as for a project that doesn't exist
            raise Project.DoesNotExist
        reads_closed = self.request.method == "GET" and project.archived_at
        if not reads_closed and not is_lead(self.request.user, project):
            raise ClosingError("Only project admins can close a project.", status=403)
        return project

    def can_see(self, project):
        user = self.request.user
        if ProjectMember.objects.filter(project=project, member=user, is_active=True).exists():
            return True
        role = WorkspaceMember.objects.values_list("role", flat=True).get(
            workspace_id=project.workspace_id, member=user, is_active=True
        )
        is_public = project.network == ProjectNetwork.PUBLIC.value
        return role == ROLE.ADMIN.value or (role == ROLE.MEMBER.value and is_public)

    def respond(self, slug, project_id):
        return Response(closing_data(self.get_project(slug, project_id), self.request.user))

    def handle_exception(self, exc):
        if isinstance(exc, ClosingError):
            return Response({"error": str(exc)}, status=exc.status)
        return super().handle_exception(exc)

    @allow_permission(EVERYONE, level="WORKSPACE")
    def get(self, request, slug, project_id):
        return self.respond(slug, project_id)

    @allow_permission(EVERYONE, level="WORKSPACE")
    def post(self, request, slug, project_id):
        project = self.get_project(slug, project_id)
        keeps_access = request.data.get("client_keeps_access", True)
        if not isinstance(keeps_access, bool):
            raise ClosingError("Choose whether your client can still read this project.", status=400)
        close_project(
            project,
            actor=request.user,
            client_keeps_access=keeps_access,
            resolve=request.data.get("resolve", []),
        )
        return self.respond(slug, project_id)

    @allow_permission(EVERYONE, level="WORKSPACE")
    def delete(self, request, slug, project_id):
        reopen_project(self.get_project(slug, project_id), actor=request.user)
        return self.respond(slug, project_id)


class ClientArchiveEndpoint(ClientsBaseView):
    """An archived client can't open the portal. Projects, hours and files stay with the team."""

    @staticmethod
    def open_this_month(company):
        """Their retainers go on with this month. Nothing ran in the meantime, so nobody owes a fee for it."""
        for budget in running_retainers().filter(client=company, state=BudgetState.ACTIVE).order_by("id"):
            arrange_periods(budget, skip_missed=True)

    def set_archived(self, request, slug, company_id, archived):
        with transaction.atomic():
            company = ClientCompany.objects.select_for_update().get(pk=company_id, workspace__slug=slug)
            if bool(company.archived_at) != archived:
                company.archived_at = timezone.now() if archived else None
                company.save(update_fields=["archived_at", "updated_at"])
                record_activity(company, "closed" if archived else "reopened", actor=request.user)
                if not archived:
                    self.open_this_month(company)
        return self.company_response(slug, company_id)

    @allow_permission([ROLE.ADMIN], level="WORKSPACE")
    def post(self, request, slug, company_id):
        return self.set_archived(request, slug, company_id, True)

    @allow_permission([ROLE.ADMIN], level="WORKSPACE")
    def delete(self, request, slug, company_id):
        return self.set_archived(request, slug, company_id, False)
