# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

from django.urls import path

from plane.app.views.time_tracking import (
    StopTimerEndpoint,
    TimeEntriesEndpoint,
    TimeEntryEndpoint,
    TimeReportEndpoint,
    TimerEndpoint,
    WorkItemLineEndpoint,
    WorkItemTimeEndpoint,
)

urlpatterns = [
    path("workspaces/<str:slug>/timer/", TimerEndpoint.as_view(), name="timer"),
    path("workspaces/<str:slug>/timer/stop/", StopTimerEndpoint.as_view(), name="timer-stop"),
    path("workspaces/<str:slug>/time/", TimeReportEndpoint.as_view(), name="time-report"),
    path("workspaces/<str:slug>/time/entries/", TimeEntriesEndpoint.as_view(), name="time-entries"),
    path("workspaces/<str:slug>/time/entries/<uuid:entry_id>/", TimeEntryEndpoint.as_view(), name="time-entry"),
    path(
        "workspaces/<str:slug>/projects/<uuid:project_id>/issues/<uuid:issue_id>/time/",
        WorkItemTimeEndpoint.as_view(),
        name="work-item-time",
    ),
    path(
        "workspaces/<str:slug>/projects/<uuid:project_id>/issues/<uuid:issue_id>/line/",
        WorkItemLineEndpoint.as_view(),
        name="work-item-line",
    ),
]
