# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

from django.urls import path

from plane.app.views.reports import (
    ReportEndpoint,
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
]
