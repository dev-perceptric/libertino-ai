# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

from django.urls import path

from plane.app.views.project_overview import ProjectOverviewEndpoint, ProjectUpdateEndpoint, ProjectUpdatesEndpoint

PROJECT = "workspaces/<str:slug>/projects/<uuid:project_id>/"

urlpatterns = [
    path(f"{PROJECT}overview/", ProjectOverviewEndpoint.as_view(), name="project-overview"),
    path(f"{PROJECT}updates/", ProjectUpdatesEndpoint.as_view(), name="project-updates"),
    path(f"{PROJECT}updates/<uuid:update_id>/", ProjectUpdateEndpoint.as_view(), name="project-update"),
]
