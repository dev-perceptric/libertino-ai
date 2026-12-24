# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Reports for clients, for the people who make them."""

# Third party imports
from rest_framework import serializers, status
from rest_framework.exceptions import PermissionDenied
from rest_framework.response import Response

# Module imports
from plane.app.permissions import ROLE, allow_permission
from plane.app.views.base import BaseAPIView
from plane.db.models import ClientCompany, ClientReport, ClientReportState, Workspace
from plane.utils.api import asked_page, first_error, refuse
from plane.utils.client_report_content import PARTS, copies_of, gather
from plane.utils.client_report_files import COPIES, draft_pdf, file_name, published_pdf
from plane.utils.client_reports import (
    MAX_TEXT,
    NOT_IN_IT,
    Changed,
    ReportProblem,
    check_period,
    correct,
    delete_report,
    make_report,
    publish,
    report_data,
    report_row,
    report_scopes,
    save_report,
    save_settings,
    scope_for,
    settings_data,
    with_related,
)
from plane.utils.documents import DocumentError, document_response, pdf_response
from plane.utils.modules import NeedsModule
from plane.utils.money import Money

TEAM = [ROLE.ADMIN, ROLE.MEMBER]
NO_ACCESS = "You need access to money to make reports for clients. An admin can give it to you."
WRONG_DAY = "Pick the first and the last day."


def says(message, **others):
    codes = ("required", "null", "invalid", "not_a_list", "invalid_choice", "min_length", "max_length")
    return {"error_messages": {**dict.fromkeys(codes, message), **others}}


class NewReportSerializer(serializers.Serializer):
    client_id = serializers.UUIDField(**says("Pick a client."))
    first_day = serializers.DateField(**says(WRONG_DAY))
    last_day = serializers.DateField(**says(WRONG_DAY))


class PartSerializer(serializers.Serializer):
    key = serializers.ChoiceField(PARTS, **says(NOT_IN_IT))
    is_hidden = serializers.BooleanField(**says(NOT_IN_IT))


class ChangeSerializer(serializers.Serializer):
    edit = serializers.IntegerField(**says("Reload the page and try again."))
    text = serializers.CharField(
        max_length=MAX_TEXT, allow_blank=True, required=False, **says("Keep the text under 5,000 characters.")
    )
    parts = PartSerializer(many=True, required=False, **says(NOT_IN_IT))
    hidden = serializers.ListField(
        child=serializers.CharField(max_length=80, **says(NOT_IN_IT)),
        max_length=1000,
        required=False,
        **says(NOT_IN_IT),
    )


class PublishSerializer(serializers.Serializer):
    edit = serializers.IntegerField(**says("Reload the page and try again."))
    seen = serializers.CharField(max_length=64, **says("Reload the page and try again."))


class SettingsSerializer(serializers.Serializer):
    makes_drafts = serializers.BooleanField(required=False, **says("Pick yes or no."))
    person_id = serializers.UUIDField(required=False, allow_null=True, **says("Pick a person."))


class CopySerializer(serializers.Serializer):
    copy = serializers.ChoiceField(list(COPIES), default="full")


class AskedSerializer(serializers.Serializer):
    client = serializers.UUIDField(required=False)
    state = serializers.ChoiceField(ClientReportState.choices, required=False)


class ClientReportsBaseView(NeedsModule, BaseAPIView):
    module = "reports"

    def initial(self, request, *args, **kwargs):
        super().initial(request, *args, **kwargs)
        if not Money(request.user, kwargs["slug"]).sees_some:
            raise PermissionDenied({"error": NO_ACCESS})

    def handle_exception(self, exc):
        if isinstance(exc, ReportProblem):
            payload = {**exc.payload, "report": report_data(exc.report)} if isinstance(exc, Changed) else exc.payload
            return Response(payload, status=exc.status)
        if isinstance(exc, DocumentError):
            return refuse(str(exc), getattr(exc, "status", status.HTTP_400_BAD_REQUEST))
        return super().handle_exception(exc)

    @property
    def reports(self):
        return with_related(ClientReport.readable_by(self.request.user, self.kwargs["slug"]))

    def get_report(self, report_id) -> ClientReport:
        report = self.reports.filter(pk=report_id).first()
        if report is None:
            raise ReportProblem("There's no report here that you can open.", status.HTTP_404_NOT_FOUND)
        return report


class ClientReportsEndpoint(ClientReportsBaseView):
    @allow_permission(TEAM, level="WORKSPACE")
    def get(self, request, slug):
        asked = AskedSerializer(data=request.query_params)
        asked.is_valid(raise_exception=True)
        names = {"client": "client_id", "state": "state"}
        reports = self.reports.filter(**{names[key]: value for key, value in asked.validated_data.items()})
        return Response(
            {
                "results": [
                    report_row(row) for row in reports.order_by("-first_day", "-created_at")[asked_page(request)]
                ],
                "total": reports.count(),
                "can_make": [
                    {
                        "client_id": str(scope.client.id),
                        "name": scope.client.name,
                        "is_whole_client": scope.is_whole_client,
                    }
                    for scope in report_scopes(request.user, slug)
                ],
            }
        )

    @allow_permission(TEAM, level="WORKSPACE")
    def post(self, request, slug):
        serializer = NewReportSerializer(data=request.data)
        if not serializer.is_valid():
            return refuse(first_error(serializer))
        data = serializer.validated_data
        scope = scope_for(request.user, slug, data["client_id"])
        check_period(Workspace.objects.get(slug=slug), data["first_day"], data["last_day"])
        report = make_report(scope, data["first_day"], data["last_day"], by=request.user)
        return Response(report_data(self.get_report(report.id)), status=status.HTTP_201_CREATED)


class ClientReportEndpoint(ClientReportsBaseView):
    @allow_permission(TEAM, level="WORKSPACE")
    def get(self, request, slug, report_id):
        return Response(report_data(self.get_report(report_id)))

    @allow_permission(TEAM, level="WORKSPACE")
    def patch(self, request, slug, report_id):
        self.get_report(report_id)
        serializer = ChangeSerializer(data=request.data)
        if not serializer.is_valid():
            return refuse(first_error(serializer))
        save_report(report_id, serializer.validated_data, by=request.user)
        return Response(report_data(self.get_report(report_id)))

    @allow_permission(TEAM, level="WORKSPACE")
    def delete(self, request, slug, report_id):
        self.get_report(report_id)
        delete_report(report_id, by=request.user)
        return Response(status=status.HTTP_204_NO_CONTENT)


class PublishClientReportEndpoint(ClientReportsBaseView):
    @allow_permission(TEAM, level="WORKSPACE")
    def post(self, request, slug, report_id):
        self.get_report(report_id)
        serializer = PublishSerializer(data=request.data)
        if not serializer.is_valid():
            return refuse(first_error(serializer))
        publish(report_id, by=request.user, **serializer.validated_data)
        return Response(report_data(self.get_report(report_id)))


class CorrectClientReportEndpoint(ClientReportsBaseView):
    @allow_permission(TEAM, level="WORKSPACE")
    def post(self, request, slug, report_id):
        self.get_report(report_id)
        report = correct(report_id, by=request.user)
        return Response(report_data(self.get_report(report.id)), status=status.HTTP_201_CREATED)


class ClientReportPdfEndpoint(ClientReportsBaseView):
    @allow_permission(TEAM, level="WORKSPACE")
    def get(self, request, slug, report_id):
        """The file as it was sent, or how a draft looks now."""
        report = self.get_report(report_id)
        serializer = CopySerializer(data=request.query_params)
        serializer.is_valid(raise_exception=True)
        copy, inline = serializer.validated_data["copy"], bool(request.query_params.get("inline"))
        if report.state == ClientReportState.PUBLISHED:
            return document_response(published_pdf(report, copy), inline=inline)
        found = copies_of(gather(report))[list(COPIES).index(copy)]
        return pdf_response(draft_pdf(report, found), file_name(report), inline=inline)


class ClientReportSettingsEndpoint(ClientReportsBaseView):
    """Whether a draft is made each month, and who hears about it."""

    def get_client(self, slug, client_id) -> ClientCompany:
        client = ClientCompany.objects.select_related("workspace").filter(workspace__slug=slug, pk=client_id).first()
        if client is None:
            raise ReportProblem("There's no client here that you can open.", status.HTTP_404_NOT_FOUND)
        return client

    @allow_permission([ROLE.ADMIN], level="WORKSPACE")
    def get(self, request, slug, client_id):
        return Response(settings_data(self.get_client(slug, client_id)))

    @allow_permission([ROLE.ADMIN], level="WORKSPACE")
    def patch(self, request, slug, client_id):
        client = self.get_client(slug, client_id)
        serializer = SettingsSerializer(data=request.data)
        if not serializer.is_valid():
            return refuse(first_error(serializer))
        save_settings(client, serializer.validated_data)
        return Response(settings_data(client))
