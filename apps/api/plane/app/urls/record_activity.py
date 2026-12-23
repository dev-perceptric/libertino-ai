# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

from django.urls import path

from plane.app.views.record_activity import RecordActivityEndpoint

urlpatterns = [
    path(
        "workspaces/<str:slug>/activity/<str:record_type>/<uuid:record_id>/",
        RecordActivityEndpoint.as_view(),
        name="record-activity",
    ),
]
