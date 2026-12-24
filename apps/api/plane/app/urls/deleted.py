# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

from django.urls import path

from plane.app.views.deleted import DeletedEndpoint, RestoreEndpoint

DELETED = "workspaces/<str:slug>/deleted/"

urlpatterns = [
    path(DELETED, DeletedEndpoint.as_view(), name="deleted"),
    path(f"{DELETED}<uuid:row_id>/restore/", RestoreEndpoint.as_view(), name="deleted-restore"),
]
