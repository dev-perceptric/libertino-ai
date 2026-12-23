# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""The team's side of milestones. The rules are in ``plane.utils.milestones``."""

# Django imports
from django.db import transaction

# Third party imports
from rest_framework import status
from rest_framework.exceptions import NotFound, PermissionDenied
from rest_framework.response import Response

# Module imports
from plane.app.permissions import allow_permission
from plane.app.views.base import BaseAPIView
from plane.app.views.portal.team import TEAM
from plane.app.views.project_overview import is_project_admin
from plane.db.models import Milestone, Project
from plane.utils.activity import record_activity
from plane.utils.client_portal import PortalError
from plane.utils.milestones import (
    MilestoneSerializer,
    clean,
    milestone_data,
    milestones_data,
    project_clients,
    save_milestone,
    team_milestones,
)


class PlainErrors:
    """Answers every refusal as ``{"error": text}``."""

    def handle_exception(self, exc):
        if isinstance(exc, PortalError):
            return Response(exc.payload, status=status.HTTP_400_BAD_REQUEST)
        response = super().handle_exception(exc)
        if isinstance(exc, (NotFound, PermissionDenied)):
            response.data = {"error": str(exc.detail)}
        return response


class MilestonesBaseView(PlainErrors, BaseAPIView):
    def check_can_edit(self, slug, project_id):
        if not is_project_admin(self.request.user, slug, project_id):
            raise PermissionDenied("Only admins of this project can change its milestones.")

    def answer(self, slug, project_id, milestone, status_code=status.HTTP_200_OK, **extra):
        row = team_milestones(project_id, slug).get(pk=milestone.pk)
        return Response({**milestone_data(row), **extra}, status=status_code)


class MilestonesEndpoint(MilestonesBaseView):
    @allow_permission(TEAM)
    def get(self, request, slug, project_id):
        return Response(
            {
                "can_edit": is_project_admin(request.user, slug, project_id),
                "clients": project_clients(project_id),
                "milestones": milestones_data(project_id, slug),
            }
        )

    @allow_permission(TEAM)
    def post(self, request, slug, project_id):
        self.check_can_edit(slug, project_id)
        project = Project.objects.get(pk=project_id, workspace__slug=slug)
        data = clean(MilestoneSerializer(data=request.data))
        milestone = Milestone(project=project)
        with transaction.atomic():
            save_milestone(milestone, data, actor=request.user, slug=slug)
        return self.answer(slug, project_id, milestone, status.HTTP_201_CREATED)


class MilestoneEndpoint(MilestonesBaseView):
    def get_locked(self, slug, project_id, milestone_id):
        """The milestone, kept from other people's changes until this one is saved."""
        milestones = Milestone.objects.select_for_update().filter(project_id=project_id, workspace__slug=slug)
        return milestones.get(pk=milestone_id)

    @allow_permission(TEAM)
    def patch(self, request, slug, project_id, milestone_id):
        self.check_can_edit(slug, project_id)
        with transaction.atomic():
            milestone = self.get_locked(slug, project_id, milestone_id)
            data = clean(MilestoneSerializer(data=request.data, partial=True))
            told = save_milestone(milestone, data, actor=request.user, slug=slug)
        return self.answer(slug, project_id, milestone, told=told)

    @allow_permission(TEAM)
    def delete(self, request, slug, project_id, milestone_id):
        self.check_can_edit(slug, project_id)
        with transaction.atomic():
            milestone = self.get_locked(slug, project_id, milestone_id)
            record_activity(milestone, "deleted", actor=request.user)
            milestone.delete()
        return Response(status=status.HTTP_204_NO_CONTENT)
