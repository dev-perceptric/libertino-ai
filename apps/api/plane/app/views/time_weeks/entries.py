# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""The lines time without a work item can go on."""

# Django imports
from django.utils import timezone

# Third party imports
from rest_framework import serializers
from rest_framework.exceptions import PermissionDenied
from rest_framework.response import Response

# Module imports
from plane.app.permissions import allow_permission
from plane.app.views.base import BaseAPIView
from plane.app.views.time_tracking import TEAM, EntrySaver, WorkItemLineEndpoint
from plane.db.models import Project
from plane.utils.budget_periods import open_for
from plane.utils.modules import NeedsModule
from plane.utils.time_entries import on_the_team
from plane.utils.time_errors import refuse
from plane.utils.time_tracking import latest_date, team_project_ids


class LinesQuerySerializer(serializers.Serializer):
    date = serializers.DateField(required=False)
    # Whose time it is. Left out: the reader's own
    user_id = serializers.UUIDField(required=False)


class ProjectLinesEndpoint(NeedsModule, BaseAPIView):
    module = "time"

    @allow_permission(TEAM, level="WORKSPACE")
    def get(self, request, slug, project_id):
        serializer = LinesQuerySerializer(data=request.query_params)
        serializer.is_valid(raise_exception=True)
        saver = EntrySaver(request.user, slug)
        is_admin, picker = saver.money.is_admin, saver.picker
        projects = Project.objects.filter(workspace__slug=slug)
        if not is_admin:
            projects = projects.filter(id__in=team_project_ids(request.user, slug))
        project = projects.get(pk=project_id)
        person = self.whose(serializer.validated_data.get("user_id"), project, slug, is_admin, saver.admin_of)
        day = serializer.validated_data.get("date") or timezone.now().date()

        client = picker.clients.companies.get(picker.clients.client_id(None, project.id))
        answer = {
            # Where the time goes when nobody chooses
            "picked_id": None,
            "can_bill": saver.can_bill(project.id),
            # None too when there are two, until someone picks a line
            "client_name": client.name if client else None,
            "lines": [],
        }
        if not saver.has_lines:
            return Response(answer)
        if day <= latest_date():
            for client_id in picker.clients_in(project.id):
                open_for(slug, project.id, client_id, day)
        lines = list(picker.lines_without_item(project.id, day, with_closed=is_admin))
        months, left = WorkItemLineEndpoint.months_and_left(lines, day)
        picked = picker.pick(None, person, day, project.id)
        rows = [
            {**WorkItemLineEndpoint.row(line, months, left), "client_name": line.budget.client.name} for line in lines
        ]
        return Response({**answer, "picked_id": str(picked.id) if picked else None, "lines": rows})

    def whose(self, user_id, project, slug, is_admin, admin_of):
        if user_id is None or user_id == self.request.user.id:
            return self.request.user
        if not is_admin and project.id not in admin_of:
            raise PermissionDenied("Only admins of this project can log time for someone else.")
        person = on_the_team(user_id, project.id, slug)
        if person is None:
            refuse("Pick someone from this project's team.", field="user_id")
        return person
