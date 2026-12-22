# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Dashboards: pages of charts for the team."""

# Django imports
from django.db import transaction

# Third party imports
from rest_framework import serializers, status
from rest_framework.exceptions import PermissionDenied
from rest_framework.response import Response

# Module imports
from plane.app.permissions import ROLE, allow_permission
from plane.app.views.base import BaseAPIView
from plane.db.models import Dashboard, Workspace
from plane.utils.dashboard import ChartData, Measure, Split, can_split, ready_made_charts
from plane.utils.money import Money
from plane.utils.time_tracking import is_workspace_admin

TEAM = [ROLE.ADMIN, ROLE.MEMBER]
MAX_CHARTS = 30


class CountSerializer(serializers.Serializer):
    measure = serializers.ChoiceField(choices=Measure.choices)
    # Empty: one number
    split = serializers.ChoiceField(choices=Split.choices, allow_blank=True, default="")

    def validate(self, data):
        if not can_split(data["measure"], data["split"]):
            raise serializers.ValidationError("This can't be split that way.")
        return data


class ChartSerializer(CountSerializer):
    id = serializers.CharField(max_length=40)
    # Empty: the app names it after what it counts
    name = serializers.CharField(max_length=100, allow_blank=True, default="")
    kind = serializers.ChoiceField(choices=["number", "bars", "donut", "line"])
    # Out of four columns
    width = serializers.IntegerField(min_value=1, max_value=4)

    def validate(self, data):
        data = super().validate(data)
        fitting = {"": ["number"], Split.WEEK: ["line", "bars"]}.get(data["split"], ["bars", "donut"])
        if data["kind"] not in fitting:
            raise serializers.ValidationError("This can't be shown that way.")
        return data


class ChartDataSerializer(CountSerializer):
    # The reader's own day and first day of the week, where Sunday is 0
    today = serializers.DateField()
    week_start = serializers.IntegerField(min_value=0, max_value=6, default=1)


class DashboardSerializer(serializers.Serializer):
    name = serializers.CharField(max_length=100)
    charts = ChartSerializer(many=True, max_length=MAX_CHARTS)

    def validate_charts(self, charts):
        if len({chart["id"] for chart in charts}) < len(charts):
            raise serializers.ValidationError("Two charts have the same id.")
        return charts


def dashboard_data(dashboard, user, is_admin):
    return {
        "id": str(dashboard.id),
        "name": dashboard.name,
        "charts": dashboard.charts,
        "can_edit": is_admin or dashboard.owner_id == user.id,
    }


class DashboardsEndpoint(BaseAPIView):
    @allow_permission(TEAM, level="WORKSPACE")
    def get(self, request, slug):
        dashboards = Dashboard.objects.filter(workspace__slug=slug)
        if not dashboards.exists():
            with transaction.atomic():
                # Two people can open the page for the first time at the same moment
                workspace = Workspace.objects.select_for_update().get(slug=slug)
                if not dashboards.exists():
                    Dashboard.objects.create(workspace=workspace, charts=ready_made_charts())
        is_admin = is_workspace_admin(request.user, slug)
        return Response([dashboard_data(dashboard, request.user, is_admin) for dashboard in dashboards.all()])

    @allow_permission(TEAM, level="WORKSPACE")
    def post(self, request, slug):
        serializer = DashboardSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        dashboard = Dashboard.objects.create(
            workspace=Workspace.objects.get(slug=slug), owner=request.user, **serializer.validated_data
        )
        return Response(dashboard_data(dashboard, request.user, True), status=status.HTTP_201_CREATED)


class DashboardEndpoint(BaseAPIView):
    def get_dashboard(self, slug, dashboard_id):
        """A dashboard this person can change: their own, and every one for admins."""
        dashboards = Dashboard.objects.filter(workspace__slug=slug)
        if not is_workspace_admin(self.request.user, slug):
            dashboards = dashboards.filter(owner=self.request.user)
        return dashboards.get(pk=dashboard_id)

    @allow_permission(TEAM, level="WORKSPACE")
    def patch(self, request, slug, dashboard_id):
        dashboard = self.get_dashboard(slug, dashboard_id)
        serializer = DashboardSerializer(data=request.data, partial=True)
        serializer.is_valid(raise_exception=True)
        for field, value in serializer.validated_data.items():
            setattr(dashboard, field, value)
        dashboard.save()
        return Response(dashboard_data(dashboard, request.user, is_workspace_admin(request.user, slug)))

    @allow_permission(TEAM, level="WORKSPACE")
    def delete(self, request, slug, dashboard_id):
        self.get_dashboard(slug, dashboard_id).delete()
        return Response(status=status.HTTP_204_NO_CONTENT)


class ChartDataEndpoint(BaseAPIView):
    @allow_permission(TEAM, level="WORKSPACE")
    def get(self, request, slug):
        serializer = ChartDataSerializer(data=request.query_params)
        serializer.is_valid(raise_exception=True)
        query = serializer.validated_data
        if query["measure"] == Measure.WORTH and not Money(request.user, slug).sees_all:
            raise PermissionDenied("Ask an admin if you need to see what time is worth.")
        data = ChartData(request.user, slug, query["today"], query["week_start"])
        return Response(data.get(query["measure"], query["split"]))
