# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

from django.urls import path

from plane.app.views.shared_pages import (
    PageShareCommentsEndpoint,
    PageShareDetailEndpoint,
    PageShareEndpoint,
    ProjectPageSharesEndpoint,
)

PROJECT = "workspaces/<str:slug>/projects/<uuid:project_id>/"
SHARE = f"{PROJECT}pages/<uuid:page_id>/share/"

urlpatterns = [
    path(f"{PROJECT}page-shares/", ProjectPageSharesEndpoint.as_view(), name="project-page-shares"),
    path(SHARE, PageShareEndpoint.as_view(), name="page-share"),
    path(f"{SHARE}<uuid:share_id>/", PageShareDetailEndpoint.as_view(), name="page-share-detail"),
    path(f"{SHARE}<uuid:share_id>/comments/", PageShareCommentsEndpoint.as_view(), name="page-share-comments"),
]
