# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Dashboards: pages of charts for the team."""

# Python imports
from datetime import date

# Django imports
from django.db import transaction

# Third party imports
from rest_framework import serializers, status
from rest_framework.exceptions import PermissionDenied
from rest_framework.response import Response

# Module imports
from plane.app.permissions import ROLE, allow_permission
from plane.app.views.base import BaseAPIView
from plane.db.models import Dashboard, ReadyMade, Report, ReportingSettings, Workspace
from plane.utils.dashboard import ChartData, Measure, Split, can_split, fitting_kinds, ready_made_charts
from plane.utils.modules import module_is_off, module_on, modules_on
from plane.utils.money import Money
from plane.utils.reporting.measure_records import ALL, measure_records
from plane.utils.reporting.measures import MEASURES, money_charts
from plane.utils.reporting.periods import COMPARES, PERIODS, ReportError, period_days
from plane.utils.reporting.query import Reader
from plane.utils.reporting.questions import NO_NUMBER
from plane.utils.time_tracking import is_workspace_admin

TEAM = [ROLE.ADMIN, ROLE.MEMBER]
MAX_CHARTS = 30
# Everything a chart is asked goes in its address, and that can't be too long
MAX_PICKED = 20
MAX_PAGE = 200


def refuse(error, field):
    raise serializers.ValidationError({"error": error, "field": field})


def period_of(period, today, week_start):
    try:
        return period_days(period, today, week_start)
    except ReportError as error:
        raise serializers.ValidationError(error.payload)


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
    kind = serializers.ChoiceField(choices=["number", "bars", "columns", "donut", "line", "list"])
    # Out of four columns
    width = serializers.IntegerField(min_value=1, max_value=4)

    def validate(self, data):
        data = super().validate(data)
        if data["kind"] not in fitting_kinds(data["measure"], data["split"]):
            raise serializers.ValidationError("This can't be shown that way.")
        return data


class ReportChartSerializer(serializers.Serializer):
    """A saved report on a dashboard. Its numbers come from the reports."""

    id = serializers.CharField(max_length=40)
    name = serializers.CharField(max_length=100, allow_blank=True, default="")
    width = serializers.IntegerField(min_value=1, max_value=4)
    report_id = serializers.UUIDField()

    def validate_report_id(self, value):
        return str(value)


class DashboardChartSerializer(serializers.Serializer):
    def to_internal_value(self, data):
        is_report = isinstance(data, dict) and "report_id" in data
        serializer = (ReportChartSerializer if is_report else ChartSerializer)(data=data)
        serializer.is_valid(raise_exception=True)
        return serializer.validated_data


class PickedField(serializers.ListField):
    """Ids to filter by. "none" in an address, and null in JSON, stand for no client or nobody."""

    child = serializers.UUIDField(allow_null=True)

    def __init__(self, **kwargs):
        super().__init__(max_length=MAX_PICKED, **kwargs)

    def to_internal_value(self, data):
        return super().to_internal_value(
            [None if id == "none" else id for id in data] if isinstance(data, list) else data
        )


class FiltersSerializer(serializers.Serializer):
    client = PickedField(default=list)
    project = PickedField(default=list)
    person = PickedField(default=list)


class ChartDataSerializer(CountSerializer, FiltersSerializer):
    # The reader's own day and first day of the week, where Sunday is 0
    today = serializers.DateField()
    week_start = serializers.IntegerField(min_value=0, max_value=6, default=1)
    # The period of the whole dashboard. Without one, each chart has its own
    period = serializers.ChoiceField(choices=list(PERIODS), allow_blank=True, default="")
    start = serializers.CharField(max_length=10, required=False)
    end = serializers.CharField(max_length=10, required=False)
    compare = serializers.ChoiceField(choices=COMPARES, allow_blank=True, default="")


class ChartRecordsSerializer(ChartDataSerializer):
    # The key of the bar that was clicked, where null is the one without a client. Left out: the whole number
    key = serializers.CharField(max_length=100, allow_null=True, required=False)
    # Which column of a chart that has two for each month
    part = serializers.ChoiceField(choices=["earned", "cost"], required=False)
    # Without one, the workspace's own
    currency = serializers.CharField(max_length=3, required=False)
    limit = serializers.IntegerField(min_value=1, max_value=MAX_PAGE, default=50)
    offset = serializers.IntegerField(min_value=0, default=0)


class DashboardSerializer(serializers.Serializer):
    name = serializers.CharField(max_length=100)
    charts = DashboardChartSerializer(many=True, max_length=MAX_CHARTS)
    # Empty: each chart has its own dates, and counts everything
    period = serializers.DictField(required=False)
    filters = serializers.DictField(required=False)

    def validate_charts(self, charts):
        if len({chart["id"] for chart in charts}) < len(charts):
            raise serializers.ValidationError("Two charts have the same id.")
        return charts

    def validate_period(self, period):
        if not period:
            return {}
        compare = period.get("compare") or ""
        if compare not in ("", *COMPARES):
            raise serializers.ValidationError("Pick what to compare with.")
        # The dates follow the reader's day, so only the choice is kept
        days = period_of(period, date.today(), 1)
        dates = {"start": days.start.isoformat(), "end": days.end.isoformat()} if period["key"] == "custom" else {}
        return {"key": period["key"], **dates, **({"compare": compare} if compare else {})}

    def validate_filters(self, filters):
        serializer = FiltersSerializer(data=filters)
        serializer.is_valid(raise_exception=True)
        picked = {field: [id and str(id) for id in ids] for field, ids in serializer.validated_data.items()}
        return picked if any(picked.values()) else {}


def check_choices(user, slug, data, dashboard=None):
    """Only reports, clients, projects and people this person can see. What's there already can stay."""
    before = dashboard.charts if dashboard else []
    asked = {chart["report_id"] for chart in data.get("charts", []) if "report_id" in chart}
    asked -= {chart.get("report_id") for chart in before}
    if asked:
        seen = Report.readable_by(user, slug).filter(id__in=asked).count()
        if seen < len(asked):
            refuse("One of these reports isn't there anymore, or you can't open it. Take it out.", "charts")
    filters = data.get("filters") or {}
    if filters:
        kept = dashboard.filters if dashboard else {}
        reader = Reader(user, Workspace.objects.get(slug=slug), date.today(), 1)
        for field, ids in filters.items():
            known = {None, *map(str, reader.names(field)), *kept.get(field, [])}
            if not set(ids) <= known:
                refuse("One of these isn't there anymore, or you can't see it. Pick another.", "filters")


def dashboard_data(dashboard, user, is_admin):
    return {
        "id": str(dashboard.id),
        "name": dashboard.name,
        "ready_made": dashboard.ready_made,
        "charts": dashboard.charts,
        "period": dashboard.period,
        "filters": dashboard.filters,
        "can_edit": is_admin or dashboard.owner_id == user.id,
    }


def needs_money_dashboard(slug):
    """Someone who deleted it doesn't get it back."""
    made = ReportingSettings.objects.filter(workspace__slug=slug, has_money_dashboard=True)
    return module_on(slug, "budgets") and not made.exists()


class DashboardsEndpoint(BaseAPIView):
    @allow_permission(TEAM, level="WORKSPACE")
    def get(self, request, slug):
        is_admin = is_workspace_admin(request.user, slug)
        dashboards = self.dashboards_for(request.user, slug)
        return Response([dashboard_data(dashboard, request.user, is_admin) for dashboard in dashboards])

    @staticmethod
    def dashboards_for(user, slug):
        """Two of them make themselves: the overview for someone who'd have none, and once the one about money."""
        dashboards = Dashboard.objects.filter(workspace__slug=slug)
        if not Money(user, slug).sees_some:
            # It would be a page of refusals
            dashboards = dashboards.exclude(ready_made=ReadyMade.MONEY)
        needs_money = needs_money_dashboard(slug)
        if needs_money or not dashboards.exists():
            with transaction.atomic():
                # Two people can open the page for the first time at the same moment
                workspace = Workspace.objects.select_for_update().get(slug=slug)
                if not dashboards.exists():
                    Dashboard.objects.create(
                        workspace=workspace, charts=ready_made_charts(), ready_made=ReadyMade.AGENCY
                    )
                if needs_money and needs_money_dashboard(slug):
                    charts = money_charts()
                    Dashboard.objects.create(workspace=workspace, charts=charts, ready_made=ReadyMade.MONEY)
                    ReportingSettings.objects.update_or_create(
                        workspace=workspace, defaults={"has_money_dashboard": True}
                    )
        return dashboards.all()

    @allow_permission(TEAM, level="WORKSPACE")
    def post(self, request, slug):
        serializer = DashboardSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        check_choices(request.user, slug, serializer.validated_data)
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
        check_choices(request.user, slug, serializer.validated_data, dashboard)
        for field, value in serializer.validated_data.items():
            setattr(dashboard, field, value)
        dashboard.save()
        return Response(dashboard_data(dashboard, request.user, is_workspace_admin(request.user, slug)))

    @allow_permission(TEAM, level="WORKSPACE")
    def delete(self, request, slug, dashboard_id):
        self.get_dashboard(slug, dashboard_id).delete()
        return Response(status=status.HTTP_204_NO_CONTENT)


class ChartBaseView(BaseAPIView):
    def handle_exception(self, exc):
        if isinstance(exc, ReportError):
            return Response(exc.payload, status=exc.status)
        return super().handle_exception(exc)

    @staticmethod
    def asked(request, slug, serializer):
        """What was asked, and the numbers for it. Only when this person may see them."""
        serializer.is_valid(raise_exception=True)
        query = serializer.validated_data
        if query["measure"] == Measure.WORTH and not Money(request.user, slug).sees_all:
            raise PermissionDenied("Ask an admin if you need to see what time is worth.")
        if measure := MEASURES.get(query["measure"]):
            if not set(measure.needs) <= modules_on(slug):
                raise module_is_off()
            if not measure.may_see(Money(request.user, slug)):
                raise PermissionDenied({"error": NO_NUMBER})
        period = {key: query[key] for key in ("start", "end") if key in query} | {"key": query["period"]}
        days = period_of(period, query["today"], query["week_start"]) if query["period"] else None
        filters = {field: query[field] for field in ("client", "project", "person")}
        return query, ChartData(request.user, slug, query["today"], query["week_start"], days, filters)


class ChartDataEndpoint(ChartBaseView):
    @allow_permission(TEAM, level="WORKSPACE")
    def get(self, request, slug):
        query, data = self.asked(request, slug, ChartDataSerializer(data=request.query_params))
        return Response(data.answer(query["measure"], query["split"], query["period"], query["compare"]))


class ChartRecordsEndpoint(ChartBaseView):
    """What a bar or a number is made of. Only for numbers about money and the team."""

    @allow_permission(TEAM, level="WORKSPACE")
    def post(self, request, slug):
        query, data = self.asked(request, slug, ChartRecordsSerializer(data=request.data))
        currency = query.get("currency") or data.reader.workspace.currency
        measure = query["measure"]
        if measure == Measure.EARNED_AND_COST:
            measure = query.get("part", Measure.EARNED)
        column, behind = measure_records(data, measure, query["split"], query.get("key", ALL), currency)
        return Response(behind.data(column, query["limit"], query["offset"]))
