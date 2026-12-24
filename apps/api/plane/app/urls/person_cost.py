# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

from django.urls import path

from plane.app.views.budget.person_cost import CostSettingsEndpoint, PersonCostEndpoint, PersonCostsEndpoint

COSTS = "workspaces/<str:slug>/person-costs/"

urlpatterns = [
    path(COSTS, PersonCostsEndpoint.as_view(), name="person-costs"),
    path(f"{COSTS}settings/", CostSettingsEndpoint.as_view(), name="person-cost-settings"),
    path(f"{COSTS}<uuid:cost_id>/", PersonCostEndpoint.as_view(), name="person-cost"),
]
