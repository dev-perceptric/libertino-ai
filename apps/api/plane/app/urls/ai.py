# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

from django.urls import path

from plane.app.views.ai import AIModelsEndpoint, AISettingsEndpoint, AIUsageEndpoint

AI = "workspaces/<str:slug>/ai/"

urlpatterns = [
    path(f"{AI}settings/", AISettingsEndpoint.as_view(), name="ai-settings"),
    path(f"{AI}models/", AIModelsEndpoint.as_view(), name="ai-models"),
    path(f"{AI}usage/", AIUsageEndpoint.as_view(), name="ai-usage"),
]
