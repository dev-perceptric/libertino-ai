# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

from django.urls import path

from plane.app.views.time_off.allowances import TimeOffAllowancesEndpoint, TimeOffShareEndpoint
from plane.app.views.time_off.away import TimeOffAwayEndpoint
from plane.app.views.time_off.files import TimeOffFileEndpoint
from plane.app.views.time_off.kinds import TimeOffKindEndpoint, TimeOffKindsEndpoint, TimeOffSettingsEndpoint
from plane.app.views.time_off.requests import (
    TimeOffCancelEndpoint,
    TimeOffPreviewEndpoint,
    TimeOffRequestEndpoint,
    TimeOffRequestsEndpoint,
    TimeOffWithdrawEndpoint,
)
from plane.app.views.time_off.sick import TimeOffSickEndpoint

TIME_OFF = "workspaces/<str:slug>/time-off/"

urlpatterns = [
    path(f"{TIME_OFF}settings/", TimeOffSettingsEndpoint.as_view(), name="time-off-settings"),
    path(f"{TIME_OFF}kinds/", TimeOffKindsEndpoint.as_view(), name="time-off-kinds"),
    path(f"{TIME_OFF}kinds/<uuid:pk>/", TimeOffKindEndpoint.as_view(), name="time-off-kind"),
    path(f"{TIME_OFF}allowances/", TimeOffAllowancesEndpoint.as_view(), name="time-off-allowances"),
    path(f"{TIME_OFF}allowances/share/", TimeOffShareEndpoint.as_view(), name="time-off-share"),
    path(f"{TIME_OFF}requests/", TimeOffRequestsEndpoint.as_view(), name="time-off-requests"),
    path(f"{TIME_OFF}requests/preview/", TimeOffPreviewEndpoint.as_view(), name="time-off-preview"),
    path(f"{TIME_OFF}requests/<uuid:pk>/", TimeOffRequestEndpoint.as_view(), name="time-off-request"),
    path(f"{TIME_OFF}requests/<uuid:pk>/withdraw/", TimeOffWithdrawEndpoint.as_view(), name="time-off-withdraw"),
    path(f"{TIME_OFF}requests/<uuid:pk>/cancel/", TimeOffCancelEndpoint.as_view(), name="time-off-cancel"),
    path(f"{TIME_OFF}requests/<uuid:pk>/file/", TimeOffFileEndpoint.as_view(), name="time-off-file"),
    path(f"{TIME_OFF}away/", TimeOffAwayEndpoint.as_view(), name="time-off-away"),
    path(f"{TIME_OFF}sick/", TimeOffSickEndpoint.as_view(), name="time-off-sick"),
]
