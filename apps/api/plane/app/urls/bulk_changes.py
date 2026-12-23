# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

from django.urls import path

from plane.app.views.bulk_changes import BulkChangeEndpoint, BulkChangesEndpoint, BulkChangeUndoEndpoint

urlpatterns = [
    path("workspaces/<str:slug>/bulk-changes/", BulkChangesEndpoint.as_view(), name="bulk-changes"),
    path("workspaces/<str:slug>/bulk-changes/<uuid:change_id>/", BulkChangeEndpoint.as_view(), name="bulk-change"),
    path(
        "workspaces/<str:slug>/bulk-changes/<uuid:change_id>/undo/",
        BulkChangeUndoEndpoint.as_view(),
        name="bulk-change-undo",
    ),
]
