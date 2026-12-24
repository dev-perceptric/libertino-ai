# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

from django.urls import path

from plane.app.views.client_reports import (
    ClientReportEndpoint,
    ClientReportPdfEndpoint,
    ClientReportsEndpoint,
    ClientReportSettingsEndpoint,
    CorrectClientReportEndpoint,
    PublishClientReportEndpoint,
)

REPORTS = "workspaces/<str:slug>/client-reports/"

urlpatterns = [
    path(REPORTS, ClientReportsEndpoint.as_view(), name="client-reports"),
    path(f"{REPORTS}<uuid:report_id>/", ClientReportEndpoint.as_view(), name="client-report"),
    path(f"{REPORTS}<uuid:report_id>/publish/", PublishClientReportEndpoint.as_view(), name="client-report-publish"),
    path(f"{REPORTS}<uuid:report_id>/correct/", CorrectClientReportEndpoint.as_view(), name="client-report-correct"),
    path(f"{REPORTS}<uuid:report_id>/pdf/", ClientReportPdfEndpoint.as_view(), name="client-report-pdf"),
    path(
        "workspaces/<str:slug>/clients/<uuid:client_id>/report-settings/",
        ClientReportSettingsEndpoint.as_view(),
        name="client-report-settings",
    ),
]
