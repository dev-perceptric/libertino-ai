# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

from django.urls import path

from plane.app.views.project_templates import (
    CopyProjectEndpoint,
    ProjectBuildEndpoint,
    ProjectTemplateEndpoint,
    ProjectTemplatesEndpoint,
    SaveAsTemplateEndpoint,
    UseTemplateEndpoint,
)

TEMPLATES = "workspaces/<str:slug>/project-templates/"
PROJECT = "workspaces/<str:slug>/projects/<uuid:project_id>/"

urlpatterns = [
    path(TEMPLATES, ProjectTemplatesEndpoint.as_view(), name="project-templates"),
    path(f"{TEMPLATES}jobs/<uuid:job_id>/", ProjectBuildEndpoint.as_view(), name="project-build"),
    path(f"{TEMPLATES}<uuid:template_id>/", ProjectTemplateEndpoint.as_view(), name="project-template"),
    path(f"{TEMPLATES}<uuid:template_id>/use/", UseTemplateEndpoint.as_view(), name="use-project-template"),
    path(f"{PROJECT}save-as-template/", SaveAsTemplateEndpoint.as_view(), name="save-as-template"),
    path(f"{PROJECT}copy/", CopyProjectEndpoint.as_view(), name="copy-project"),
]
