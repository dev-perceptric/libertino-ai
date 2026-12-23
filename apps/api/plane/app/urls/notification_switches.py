# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

from django.urls import path

from plane.app.views.notification_switches import NotificationSwitchesEndpoint

urlpatterns = [
    path(
        "workspaces/<str:slug>/notification-switches/",
        NotificationSwitchesEndpoint.as_view(),
        name="notification-switches",
    ),
]
