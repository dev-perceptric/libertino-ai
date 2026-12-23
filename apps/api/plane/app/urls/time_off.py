# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

from django.urls import path

from plane.app.views.time_off.allowances import TimeOffAllowancesEndpoint, TimeOffShareEndpoint
from plane.app.views.time_off.kinds import TimeOffKindEndpoint, TimeOffKindsEndpoint, TimeOffSettingsEndpoint

TIME_OFF = "workspaces/<str:slug>/time-off/"

urlpatterns = [
    path(f"{TIME_OFF}settings/", TimeOffSettingsEndpoint.as_view(), name="time-off-settings"),
    path(f"{TIME_OFF}kinds/", TimeOffKindsEndpoint.as_view(), name="time-off-kinds"),
    path(f"{TIME_OFF}kinds/<uuid:pk>/", TimeOffKindEndpoint.as_view(), name="time-off-kind"),
    path(f"{TIME_OFF}allowances/", TimeOffAllowancesEndpoint.as_view(), name="time-off-allowances"),
    path(f"{TIME_OFF}allowances/share/", TimeOffShareEndpoint.as_view(), name="time-off-share"),
]
