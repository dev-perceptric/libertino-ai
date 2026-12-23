# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

from django.urls import path

from plane.app.views.time_weeks.entries import ProjectLinesEndpoint
from plane.app.views.time_weeks.settings import TimeSettingsEndpoint
from plane.app.views.time_weeks.unfinished import OneUnfinishedTimeEndpoint, UnfinishedTimeEndpoint
from plane.app.views.time_weeks.week import WeekEndpoint

urlpatterns = [
    path(
        "workspaces/<str:slug>/projects/<uuid:project_id>/time/lines/",
        ProjectLinesEndpoint.as_view(),
        name="project-time-lines",
    ),
    path("workspaces/<str:slug>/time/unfinished/", UnfinishedTimeEndpoint.as_view(), name="unfinished-time"),
    path(
        "workspaces/<str:slug>/time/unfinished/<uuid:timer_id>/",
        OneUnfinishedTimeEndpoint.as_view(),
        name="one-unfinished-time",
    ),
    path("workspaces/<str:slug>/time/week/", WeekEndpoint.as_view(), name="time-week"),
    path("workspaces/<str:slug>/time/settings/", TimeSettingsEndpoint.as_view(), name="time-settings"),
]
