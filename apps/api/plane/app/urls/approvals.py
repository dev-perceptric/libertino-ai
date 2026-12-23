# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

from django.urls import path

from plane.app.views.approvals import (
    ApprovalCountEndpoint,
    ApprovalDecideEndpoint,
    ApprovalsEndpoint,
    ApprovalSettingsEndpoint,
    ApprovalStandInEndpoint,
    MemberManagerEndpoint,
)

urlpatterns = [
    path("workspaces/<str:slug>/approvals/", ApprovalsEndpoint.as_view(), name="approvals"),
    path("workspaces/<str:slug>/approvals/count/", ApprovalCountEndpoint.as_view(), name="approval-count"),
    path("workspaces/<str:slug>/approvals/decide/", ApprovalDecideEndpoint.as_view(), name="approval-decide"),
    path("workspaces/<str:slug>/approval-settings/", ApprovalSettingsEndpoint.as_view(), name="approval-settings"),
    path("workspaces/<str:slug>/approval-stand-in/", ApprovalStandInEndpoint.as_view(), name="approval-stand-in"),
    path(
        "workspaces/<str:slug>/members/<uuid:pk>/manager/",
        MemberManagerEndpoint.as_view(),
        name="workspace-member-manager",
    ),
]
