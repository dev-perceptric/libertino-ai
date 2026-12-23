# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Reports people make themselves."""

# Python imports
from datetime import date, timedelta
from urllib.parse import quote

# Django imports
from django.core.cache import cache
from django.db import transaction
from django.db.models import Exists, OuterRef, Q
from django.db.models.functions import Coalesce, Lower
from django.http import HttpResponse, HttpResponseRedirect
from django.utils import timezone

# Third party imports
from rest_framework import serializers, status
from rest_framework.exceptions import PermissionDenied
from rest_framework.response import Response

# Module imports
from plane.app.permissions import ROLE, allow_permission
from plane.app.views.base import BaseAPIView
from plane.db.models import (
    Dashboard,
    Project,
    Report,
    ReportExport,
    ReportSchedule,
    ReportSharing,
    User,
    Workspace,
    WorkspaceMember,
)
from plane.utils.activity import changes_between, record_activity
from plane.utils.client_portal import person_name
from plane.utils.modules import NeedsModule
from plane.utils.reporting.answers import asked_definition, job_key, records_answer, run_or_start_job
from plane.utils.reporting.catalog import catalog_for
from plane.utils.reporting.definition import MAX_VALUES, clean_definition
from plane.utils.reporting.export import download_link, file_or_export
from plane.utils.reporting.files import CONTENT_TYPES
from plane.utils.reporting.periods import COMPARES, ReportError
from plane.utils.reporting.query import Reader
from plane.utils.time_tracking import is_workspace_admin, team_project_ids

TEAM = [ROLE.ADMIN, ROLE.MEMBER]
MAX_PAGE = 200
MAX_PEOPLE = 200
# Opening a report again within the hour isn't noted
OPENED_AGAIN = timedelta(hours=1)
UNUSED_AFTER = timedelta(days=183)


class DaySerializer(serializers.Serializer):
    # The reader's own day and first day of the week, where Sunday is 0
    today = serializers.DateField()
    week_start = serializers.IntegerField(min_value=0, max_value=6, default=1)

    def validate_today(self, value):
        if not 2000 <= value.year <= 2100:
            raise serializers.ValidationError("Pick a day in this century.")
        return value


class DashboardPageSerializer(serializers.Serializer):
    """The choices on top of a dashboard. None in a list is work without a client, or nobody."""

    period = serializers.DictField(required=False)
    client = serializers.ListField(child=serializers.UUIDField(allow_null=True), max_length=MAX_VALUES, required=False)
    project = serializers.ListField(child=serializers.UUIDField(allow_null=True), max_length=MAX_VALUES, required=False)
    person = serializers.ListField(child=serializers.UUIDField(allow_null=True), max_length=MAX_VALUES, required=False)
    compare = serializers.ChoiceField(choices=COMPARES, allow_blank=True, required=False)


class QuestionSerializer(DaySerializer):
    # One of these, or both: a saved report with changes that aren't saved
    report_id = serializers.UUIDField(required=False, allow_null=True)
    definition = serializers.JSONField(required=False, allow_null=True)
    page = DashboardPageSerializer(required=False)
    limit = serializers.IntegerField(min_value=1, max_value=MAX_PAGE, default=50)
    offset = serializers.IntegerField(min_value=0, default=0)

    def question(self):
        """What was asked, as plain JSON, so a background job gets the same."""
        self.is_valid(raise_exception=True)
        return self.data_as_json(self.validated_data)

    def data_as_json(self, data):
        page = data.get("page") or {}
        return {
            **data,
            "today": data["today"].isoformat(),
            "report_id": str(data["report_id"]) if data.get("report_id") else None,
            "page": {
                key: [item and str(item) for item in value] if isinstance(value, list) else value
                for key, value in page.items()
            },
        }


class ExportSerializer(DaySerializer):
    format = serializers.ChoiceField(choices=list(CONTENT_TYPES))
    name = serializers.CharField(max_length=100, allow_blank=True, default="")
    definition = serializers.JSONField(allow_null=True, default=None)
    # The reader's own words for columns and values
    labels = serializers.DictField(default=dict)


class RecordsSerializer(QuestionSerializer):
    # The keys of the row that was clicked. Empty: the total
    keys = serializers.JSONField()
    column = serializers.CharField(max_length=50)


class ReportsBaseView(NeedsModule, BaseAPIView):
    module = "reports"

    def handle_exception(self, exc):
        if isinstance(exc, ReportError):
            return Response(exc.payload, status=exc.status)
        return super().handle_exception(exc)

    def get_workspace(self, slug):
        return Workspace.objects.get(slug=slug)

    def reader(self, slug, today, week_start):
        return Reader(self.request.user, self.get_workspace(slug), today, week_start)


class ReportSerializer(serializers.Serializer):
    name = serializers.CharField(max_length=100)
    text = serializers.CharField(max_length=500, allow_blank=True, default="")
    definition = serializers.JSONField(allow_null=True)
    # The report counts this project only, and shows on its overview
    project_id = serializers.UUIDField(allow_null=True, default=None)
    sharing = serializers.ChoiceField(choices=ReportSharing.choices, default=ReportSharing.PRIVATE)
    people = serializers.ListField(child=serializers.UUIDField(), max_length=MAX_PEOPLE, default=list)


class NewReportSerializer(ReportSerializer):
    # The report this is a copy of. Its filters come along, also the ones this person can't see
    copy_of = serializers.UUIDField(allow_null=True, default=None)


class ReportListSerializer(serializers.Serializer):
    show = serializers.ChoiceField(choices=["all", "mine", "unused"], default="all")
    project = serializers.UUIDField(required=False)
    limit = serializers.IntegerField(min_value=1, max_value=MAX_PAGE, default=50)
    offset = serializers.IntegerField(min_value=0, default=0)


def team_ids(slug):
    """Everyone who can read reports."""
    members = WorkspaceMember.objects.filter(
        workspace__slug=slug, role__in=[role.value for role in TEAM], is_active=True, member__is_active=True
    )
    return set(members.values_list("member_id", flat=True))


def placed_ids(slug):
    """The reports that are a chart on a dashboard."""
    return {
        chart["report_id"]
        for charts in Dashboard.objects.filter(workspace__slug=slug).values_list("charts", flat=True)
        for chart in charts
        if chart.get("report_id")
    }


def unused_reports(reports, slug):
    """Reports nobody opened for half a year, that aren't emailed or on a dashboard either."""
    emailed = ReportSchedule.objects.filter(report_id=OuterRef("pk"), state=ReportSchedule.State.ON)
    return (
        reports.annotate(last_used_at=Coalesce("last_opened_at", "created_at"))
        .filter(~Exists(emailed), last_used_at__lt=timezone.now() - UNUSED_AFTER)
        .exclude(id__in=placed_ids(slug))
    )


def tracked(report):
    """What the history of a report is about."""
    return {
        "name": report.name,
        "text": report.text,
        **report.own_definition(),
        "project_id": str(report.project_id) if report.project_id else None,
        "sharing": report.sharing,
        "people": sorted(str(id) for id in report.people.values_list("id", flat=True)) if report.pk else [],
    }


class ReportSourcesEndpoint(ReportsBaseView):
    @allow_permission(TEAM, level="WORKSPACE")
    def get(self, request, slug):
        return Response(catalog_for(self.reader(slug, date.today(), 1)))


class RunReportEndpoint(ReportsBaseView):
    @allow_permission(TEAM, level="WORKSPACE")
    def post(self, request, slug):
        question = QuestionSerializer(data=request.data).question()
        answer, job = run_or_start_job(request.user, self.get_workspace(slug), question)
        return Response({"job": job}, status=status.HTTP_202_ACCEPTED) if job else Response(answer)

    @allow_permission(TEAM, level="WORKSPACE")
    def get(self, request, slug):
        """The answer of a job, once it's there. Only for the person who asked."""
        job = request.query_params.get("job", "")
        found = cache.get(job_key(request.user.id, self.get_workspace(slug).id, job))
        if found is None:
            return Response(
                {"error": "This answer isn't there anymore. Run the report again."}, status=status.HTTP_404_NOT_FOUND
            )
        if found["state"] == "running":
            return Response({"job": job}, status=status.HTTP_202_ACCEPTED)
        if found["state"] == "failed":
            return Response(found["error"], status=found["status"])
        return Response(found["answer"])


class ReportRecordsEndpoint(ReportsBaseView):
    @allow_permission(TEAM, level="WORKSPACE")
    def post(self, request, slug):
        question = RecordsSerializer(data=request.data).question()
        reader = self.reader(slug, date.fromisoformat(question["today"]), question["week_start"])
        return Response(records_answer(reader, question))


class ReportsEndpoint(ReportsBaseView):
    def reports_data(self, slug, reports, unused=None):
        user, is_admin, team = self.request.user, is_workspace_admin(self.request.user, slug), team_ids(slug)
        reports = reports.select_related("owner").prefetch_related("people", "schedules")
        reports = list(reports)
        if unused is None:
            ids = [report.id for report in reports]
            unused = set(unused_reports(Report.objects.filter(id__in=ids), slug).values_list("id", flat=True))
        return [self.report_data(report, user, is_admin, team, report.id in unused) for report in reports]

    def report_data(self, report, user, is_admin, team, is_unused):
        can_edit = report.can_be_changed_by(user, is_admin)
        schedule = next(iter(report.schedules.all()), None)
        return {
            "id": str(report.id),
            "name": report.name,
            "text": report.text,
            "source": report.source,
            "definition": report.own_definition(),
            "project_id": str(report.project_id) if report.project_id else None,
            "owner_id": str(report.owner_id) if report.owner_id else None,
            "owner_name": person_name(report.owner),
            "sharing": report.sharing,
            "can_edit": can_edit,
            "last_opened_at": report.last_opened_at,
            "is_unused": is_unused,
            # Who else gets it is between its maker and admins
            **(
                {
                    "people": [str(person.id) for person in report.people.all() if person.id in team],
                    "schedule": {
                        "every": schedule.every,
                        "weekday": schedule.weekday,
                        "day": schedule.day,
                        "time": schedule.time.strftime("%H:%M"),
                        "state": schedule.state,
                    }
                    if schedule
                    else None,
                }
                if can_edit
                else {}
            ),
        }

    def one(self, slug, report_id):
        [data] = self.reports_data(slug, Report.objects.filter(pk=report_id))
        return data

    def stopped(self, slug):
        """Reports that aren't emailed anymore because their owner left. An admin can take over."""
        schedules = ReportSchedule.objects.filter(
            workspace__slug=slug, state=ReportSchedule.State.STOPPED, report__deleted_at__isnull=True
        ).select_related("report__owner", "owner")
        return [
            {
                "report_id": str(schedule.report_id),
                "name": schedule.report.name,
                "owner_name": person_name(schedule.owner or schedule.report.owner),
            }
            for schedule in schedules
        ]

    def save_report(self, report, data, kept=None):
        """Checks everything that points at something else, then saves."""
        slug = self.kwargs["slug"]
        reader = self.reader(slug, date.today(), 1)
        before = tracked(report) if not report._state.adding else {}
        if "definition" in data:
            definition = clean_definition(data["definition"], reader, kept=kept)
            for field, value in definition.items():
                setattr(report, field, value)
        if "project_id" in data and data["project_id"] != report.project_id:
            if data["project_id"] and not self.projects(slug).filter(pk=data["project_id"]).exists():
                raise ReportError("Pick a project you're on.", "project_id")
            report.project_id = data["project_id"]
        if report.project_id and report.source == "clients":
            raise ReportError(
                "A report about clients can't be placed in a project. Take the project out.", "project_id"
            )
        for field in ("name", "text", "sharing"):
            setattr(report, field, data.get(field, getattr(report, field)))
        people = None
        if "people" in data:
            known = set(report.people.values_list("id", flat=True)) if before else set()
            team = team_ids(slug)
            if not set(data["people"]) <= team | known:
                raise ReportError("Some of these people aren't on your team anymore. Take them out.", "people")
            people = User.objects.filter(id__in=set(data["people"]) & team)
        report.save()
        if people is not None:
            report.people.set(people)
        changes = changes_between(before, tracked(report))
        if changes:
            record_activity(
                report, "updated" if before else "created", actor=self.request.user, changes=changes if before else ()
            )
        return report

    def projects(self, slug):
        return Project.objects.filter(workspace__slug=slug, id__in=team_project_ids(self.request.user, slug))

    @allow_permission(TEAM, level="WORKSPACE")
    def get(self, request, slug):
        serializer = ReportListSerializer(data=request.query_params)
        serializer.is_valid(raise_exception=True)
        query = serializer.validated_data
        is_admin = is_workspace_admin(request.user, slug)
        reports = Report.readable_by(request.user, slug)
        if "project" in query:
            reports = reports.filter(project=self.projects(slug).get(pk=query["project"]))
        if query["show"] == "mine":
            reports = reports.filter(owner=request.user)
        if query["show"] == "unused":
            # Someone who can't delete a report has nothing to clean up
            reports = unused_reports(reports, slug).filter(Q() if is_admin else Q(owner=request.user))
        page = reports.order_by(Lower("name"), "created_at")[query["offset"] : query["offset"] + query["limit"]]
        return Response(
            {
                "results": self.reports_data(slug, page),
                "total": reports.count(),
                **({"stopped": self.stopped(slug)} if is_admin else {}),
            }
        )

    @allow_permission(TEAM, level="WORKSPACE")
    def post(self, request, slug):
        serializer = NewReportSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        data = serializer.validated_data
        original = Report.readable_by(request.user, slug).get(pk=data["copy_of"]) if data["copy_of"] else None
        with transaction.atomic():
            report = self.save_report(
                Report(workspace=self.get_workspace(slug), owner=request.user),
                data,
                kept=original.own_definition() if original else None,
            )
        return Response(self.one(slug, report.id), status=status.HTTP_201_CREATED)


class ReportEndpoint(ReportsEndpoint):
    http_method_names = ["get", "patch", "delete", "head", "options"]

    def editable_report(self, slug, report_id):
        """Call it inside a transaction: two people can change a report at the same moment."""
        report = Report.readable_by(self.request.user, slug).get(pk=report_id)
        if not report.can_be_changed_by(self.request.user, is_workspace_admin(self.request.user, slug)):
            raise PermissionDenied({"error": "Only its maker and admins can change this report. You can make a copy."})
        return Report.objects.select_for_update().get(pk=report.id)

    @allow_permission(TEAM, level="WORKSPACE")
    def get(self, request, slug, report_id):
        report = Report.readable_by(request.user, slug).get(pk=report_id)
        now = timezone.now()
        if report.last_opened_at is None or report.last_opened_at < now - OPENED_AGAIN:
            # Not a change, so it leaves the rest alone
            Report.objects.filter(pk=report.pk).update(last_opened_at=now)
        return Response(self.one(slug, report.id))

    @allow_permission(TEAM, level="WORKSPACE")
    def patch(self, request, slug, report_id):
        with transaction.atomic():
            report = self.editable_report(slug, report_id)
            serializer = ReportSerializer(data=request.data, partial=True)
            serializer.is_valid(raise_exception=True)
            self.save_report(report, serializer.validated_data, kept=report.own_definition())
        return Response(self.one(slug, report.id))

    @allow_permission(TEAM, level="WORKSPACE")
    def delete(self, request, slug, report_id):
        with transaction.atomic():
            report = self.editable_report(slug, report_id)
            report.schedules.all().delete()
            report.delete()
            record_activity(report, "deleted", actor=request.user)
        return Response(status=status.HTTP_204_NO_CONTENT)


class ReportExportEndpoint(ReportsBaseView):
    @allow_permission(TEAM, level="WORKSPACE")
    def post(self, request, slug, report_id=None):
        serializer = ExportSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        data = serializer.validated_data
        reader = self.reader(slug, data["today"], data["week_start"])
        report = Report.readable_by(request.user, slug).get(pk=report_id) if report_id else None
        file, export = file_or_export(
            reader,
            asked_definition(reader, report_id, data["definition"]),
            format=data["format"],
            name=data["name"] or (report.name if report else ""),
            labels=data["labels"],
            report=report,
        )
        if export:
            return Response({"id": str(export.id), "email": request.user.email}, status=status.HTTP_202_ACCEPTED)
        filename, content, content_type = file
        response = HttpResponse(content, content_type=content_type)
        response["Content-Disposition"] = f"attachment; filename*=UTF-8''{quote(filename)}"
        return response


class ReportDownloadEndpoint(ReportsBaseView):
    @allow_permission(TEAM, level="WORKSPACE")
    def get(self, request, slug, export_id):
        """The file of a finished export, for the person who asked."""
        exports = ReportExport.objects.filter(workspace__slug=slug, owner=request.user)
        export = exports.select_related("asset").get(pk=export_id)
        if export.state == ReportExport.State.WAITING:
            return Response({"state": export.state}, status=status.HTTP_202_ACCEPTED)
        if export.state == ReportExport.State.FAILED:
            raise ReportError("We couldn't make this file. Download the report again.")
        link = download_link(export, request) if export.asset and export.expires_at > timezone.now() else None
        if link is None:
            raise ReportError(
                "This link worked for seven days. Download the report again.", status=status.HTTP_410_GONE
            )
        return HttpResponseRedirect(link)
