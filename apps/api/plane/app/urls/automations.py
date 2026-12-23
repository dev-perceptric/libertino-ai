# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

from django.urls import path

from plane.app.views.automations import (
    AutomationEndpoint,
    AutomationMatchesEndpoint,
    AutomationOptionsEndpoint,
    AutomationsEndpoint,
    AutomationPreviewEndpoint,
    AutomationSettingsEndpoint,
    AutomationTestEndpoint,
)

WORKSPACE = "workspaces/<str:slug>/"

urlpatterns = [
    path(f"{WORKSPACE}automations/", AutomationsEndpoint.as_view(), name="automations"),
    path(f"{WORKSPACE}automations/options/", AutomationOptionsEndpoint.as_view(), name="automation-options"),
    path(f"{WORKSPACE}automations/matches/", AutomationMatchesEndpoint.as_view(), name="automation-matches"),
    path(f"{WORKSPACE}automations/preview/", AutomationPreviewEndpoint.as_view(), name="automation-preview"),
    path(
        f"{WORKSPACE}automations/<uuid:automation_id>/test/", AutomationTestEndpoint.as_view(), name="automation-test"
    ),
    path(f"{WORKSPACE}automations/<uuid:automation_id>/", AutomationEndpoint.as_view(), name="automation"),
    path(f"{WORKSPACE}automation-settings/", AutomationSettingsEndpoint.as_view(), name="automation-settings"),
]
