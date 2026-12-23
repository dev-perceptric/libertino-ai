# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

from django.urls import path

from plane.app.views.time_weeks.changes import ChangeManyEndpoint, TimeChangeEndpoint, TimeChangesEndpoint
from plane.app.views.time_weeks.entries import ProjectLinesEndpoint
from plane.app.views.time_weeks.review import (
    ApproveUnmarkedEndpoint,
    DecideWeekEndpoint,
    OneWeekEndpoint,
    ReopenEntryEndpoint,
    ReopenWeekEndpoint,
    SendBackEndpoint,
    SendWeekEndpoint,
    WithdrawWeekEndpoint,
)
from plane.app.views.time_weeks.settings import TimeSettingsEndpoint
from plane.app.views.time_weeks.unfinished import OneUnfinishedTimeEndpoint, UnfinishedTimeEndpoint
from plane.app.views.time_weeks.week import WeekEndpoint, WeekPeopleEndpoint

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
    path("workspaces/<str:slug>/time/week/people/", WeekPeopleEndpoint.as_view(), name="time-week-people"),
    path("workspaces/<str:slug>/time/entries/change/", ChangeManyEndpoint.as_view(), name="change-time"),
    path("workspaces/<str:slug>/time/entries/send-back/", SendBackEndpoint.as_view(), name="send-time-back"),
    path(
        "workspaces/<str:slug>/time/entries/<uuid:entry_id>/reopen/",
        ReopenEntryEndpoint.as_view(),
        name="reopen-time",
    ),
    path("workspaces/<str:slug>/time/changes/", TimeChangesEndpoint.as_view(), name="time-changes"),
    path("workspaces/<str:slug>/time/changes/<uuid:change_id>/", TimeChangeEndpoint.as_view(), name="time-change"),
    path("workspaces/<str:slug>/time/weeks/send/", SendWeekEndpoint.as_view(), name="send-time-week"),
    path("workspaces/<str:slug>/time/weeks/withdraw/", WithdrawWeekEndpoint.as_view(), name="withdraw-time-week"),
    path(
        "workspaces/<str:slug>/time/weeks/approve-unmarked/",
        ApproveUnmarkedEndpoint.as_view(),
        name="approve-unmarked-time-weeks",
    ),
    path("workspaces/<str:slug>/time/weeks/<uuid:week_id>/", OneWeekEndpoint.as_view(), name="one-time-week"),
    path(
        "workspaces/<str:slug>/time/weeks/<uuid:week_id>/decide/",
        DecideWeekEndpoint.as_view(),
        name="decide-time-week",
    ),
    path(
        "workspaces/<str:slug>/time/weeks/<uuid:week_id>/reopen/",
        ReopenWeekEndpoint.as_view(),
        name="reopen-time-week",
    ),
    path("workspaces/<str:slug>/time/settings/", TimeSettingsEndpoint.as_view(), name="time-settings"),
]
