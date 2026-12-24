# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Planned hours of one work item."""

# Third party imports
from rest_framework import serializers
from rest_framework.response import Response

# Module imports
from plane.app.permissions import ROLE, allow_permission
from plane.app.views.base import BaseAPIView
from plane.app.views.budget.asked import read, texts
from plane.db.models import Issue
from plane.utils.modules import NeedsModule
from plane.utils.planned_hours import MAX_MINUTES, Hours, set_planned, tree_hours


class PlannedSerializer(serializers.Serializer):
    # Zero or empty: nothing is planned anymore
    planned_minutes = serializers.IntegerField(
        min_value=0,
        max_value=MAX_MINUTES,
        allow_null=True,
        error_messages=texts("Type hours between 0 and 10,000."),
    )


class WorkItemHoursEndpoint(NeedsModule, BaseAPIView):
    module = "budgets"

    def get_issue(self, slug, project_id, issue_id):
        return Issue.objects.get(pk=issue_id, project_id=project_id, workspace__slug=slug)

    @staticmethod
    def hours_of(issue):
        hours = tree_hours([issue.id]).get(issue.id, Hours())
        return {
            "planned_minutes": hours.planned,
            "planned_total": hours.planned_total,
            "worked_minutes": hours.worked,
            "worked_total": hours.worked_total,
            "is_over": hours.is_over,
        }

    @allow_permission([ROLE.ADMIN, ROLE.MEMBER])
    def get(self, request, slug, project_id, issue_id):
        return Response(self.hours_of(self.get_issue(slug, project_id, issue_id)))

    @allow_permission([ROLE.ADMIN, ROLE.MEMBER])
    def put(self, request, slug, project_id, issue_id):
        issue = self.get_issue(slug, project_id, issue_id)
        set_planned(issue, read(PlannedSerializer, request.data)["planned_minutes"])
        return Response(self.hours_of(issue))
