# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

from django.urls import path

from plane.app.views.dashboard import ChartDataEndpoint, ChartRecordsEndpoint, DashboardEndpoint, DashboardsEndpoint

DASHBOARDS = "workspaces/<str:slug>/dashboards/"

urlpatterns = [
    path(DASHBOARDS, DashboardsEndpoint.as_view(), name="dashboards"),
    path(f"{DASHBOARDS}<uuid:dashboard_id>/", DashboardEndpoint.as_view(), name="dashboard"),
    path(f"{DASHBOARDS}chart/", ChartDataEndpoint.as_view(), name="dashboard-chart"),
    path(f"{DASHBOARDS}chart/records/", ChartRecordsEndpoint.as_view(), name="dashboard-chart-records"),
]
