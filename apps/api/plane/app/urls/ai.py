# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

from django.urls import path

from plane.app.views.ai import (
    AIActionEndpoint,
    AIAddWorkItemsEndpoint,
    AIActionsEndpoint,
    AIModelsEndpoint,
    AISettingsEndpoint,
    AISummaryEndpoint,
    AIUpdateDraftEndpoint,
    AIUsageEndpoint,
    AIWorkItemsEndpoint,
    AIWriteEndpoint,
)

AI = "workspaces/<str:slug>/ai/"

urlpatterns = [
    path(f"{AI}settings/", AISettingsEndpoint.as_view(), name="ai-settings"),
    path(f"{AI}models/", AIModelsEndpoint.as_view(), name="ai-models"),
    path(f"{AI}usage/", AIUsageEndpoint.as_view(), name="ai-usage"),
    path(f"{AI}write/", AIWriteEndpoint.as_view(), name="ai-write"),
    path(f"{AI}summary/", AISummaryEndpoint.as_view(), name="ai-summary"),
    path(f"{AI}update-draft/", AIUpdateDraftEndpoint.as_view(), name="ai-update-draft"),
    path(f"{AI}work-items/", AIWorkItemsEndpoint.as_view(), name="ai-work-items"),
    path(f"{AI}work-items/add/", AIAddWorkItemsEndpoint.as_view(), name="ai-work-items-add"),
    path(f"{AI}actions/", AIActionsEndpoint.as_view(), name="ai-actions"),
    path(f"{AI}actions/<uuid:action_id>/", AIActionEndpoint.as_view(), name="ai-action"),
]
