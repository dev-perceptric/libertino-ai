# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

from django.urls import path

from plane.app.views.left_to_plan import BookingLinesEndpoint, NotPlannedEndpoint, ProjectBarsEndpoint

LEFT = "workspaces/<str:slug>/left-to-plan/"

urlpatterns = [
    path(LEFT, NotPlannedEndpoint.as_view(), name="left-to-plan"),
    path(f"{LEFT}lines/", BookingLinesEndpoint.as_view(), name="left-to-plan-lines"),
    path(f"{LEFT}projects/", ProjectBarsEndpoint.as_view(), name="left-to-plan-projects"),
]
