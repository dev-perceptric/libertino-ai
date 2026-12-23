# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

from django.urls import path

from plane.app.views.project_closing import ClientArchiveEndpoint, ProjectCloseEndpoint

urlpatterns = [
    path(
        "workspaces/<str:slug>/clients/<uuid:company_id>/archive/",
        ClientArchiveEndpoint.as_view(),
        name="client-archive",
    ),
    path(
        "workspaces/<str:slug>/projects/<uuid:project_id>/close/",
        ProjectCloseEndpoint.as_view(),
        name="project-close",
    ),
]
