# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

from django.urls import path

from plane.app.views.document import DocumentPreviewEndpoint, DocumentStyleEndpoint

urlpatterns = [
    path("workspaces/<str:slug>/document-style/", DocumentStyleEndpoint.as_view(), name="document-style"),
    path("workspaces/<str:slug>/document-style/preview/", DocumentPreviewEndpoint.as_view(), name="document-preview"),
]
