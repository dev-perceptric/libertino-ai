# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

from django.urls import path

from plane.app.views.planning.plan import PlanEndpoint

PLAN = "workspaces/<str:slug>/plan/"

urlpatterns = [
    path(PLAN, PlanEndpoint.as_view(), name="plan"),
]
