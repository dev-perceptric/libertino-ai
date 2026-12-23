# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

from django.urls import path

from plane.app.views.reports import (
    ReportDownloadEndpoint,
    ReportEndpoint,
    ReportExportEndpoint,
    ReportScheduleEndpoint,
    ReportScheduleTestEndpoint,
    ReportRecordsEndpoint,
    ReportsEndpoint,
    ReportSourcesEndpoint,
    RunReportEndpoint,
)

REPORTS = "workspaces/<str:slug>/reports/"

urlpatterns = [
    path(REPORTS, ReportsEndpoint.as_view(), name="reports"),
    path(f"{REPORTS}<uuid:report_id>/", ReportEndpoint.as_view(), name="report"),
    path(f"{REPORTS}sources/", ReportSourcesEndpoint.as_view(), name="report-sources"),
    path(f"{REPORTS}run/", RunReportEndpoint.as_view(), name="report-run"),
    path(f"{REPORTS}records/", ReportRecordsEndpoint.as_view(), name="report-records"),
    path(f"{REPORTS}export/", ReportExportEndpoint.as_view(), name="report-export-unsaved"),
    path(f"{REPORTS}exports/<uuid:export_id>/", ReportDownloadEndpoint.as_view(), name="report-download"),
    path(f"{REPORTS}<uuid:report_id>/export/", ReportExportEndpoint.as_view(), name="report-export"),
    path(f"{REPORTS}<uuid:report_id>/schedule/", ReportScheduleEndpoint.as_view(), name="report-schedule"),
    path(
        f"{REPORTS}<uuid:report_id>/schedule/test/", ReportScheduleTestEndpoint.as_view(), name="report-schedule-test"
    ),
]
