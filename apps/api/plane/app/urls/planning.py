# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

from django.urls import path

from plane.app.views.planning.bookings import BookingChangeEndpoint, BookingEndpoint, BookingsEndpoint
from plane.app.views.planning.my_plan import MyPlanEndpoint
from plane.app.views.planning.placeholders import PlaceholderEndpoint, PlaceholdersEndpoint
from plane.app.views.planning.plan import PlanEndpoint, PlanUndoEndpoint
from plane.app.views.planning.views import PlanSettingsEndpoint, PlanViewEndpoint, PlanViewsEndpoint

PLAN = "workspaces/<str:slug>/plan/"
BOOKINGS = "workspaces/<str:slug>/bookings/"
PLACEHOLDERS = "workspaces/<str:slug>/placeholders/"

urlpatterns = [
    path(PLAN, PlanEndpoint.as_view(), name="plan"),
    path(f"{PLAN}undo/", PlanUndoEndpoint.as_view(), name="plan-undo"),
    path(f"{PLAN}settings/", PlanSettingsEndpoint.as_view(), name="plan-settings"),
    path(f"{PLAN}views/", PlanViewsEndpoint.as_view(), name="plan-views"),
    path(f"{PLAN}views/<uuid:pk>/", PlanViewEndpoint.as_view(), name="plan-view"),
    path(BOOKINGS, BookingsEndpoint.as_view(), name="bookings"),
    path(f"{BOOKINGS}change/", BookingChangeEndpoint.as_view(), name="booking-change"),
    path(f"{BOOKINGS}<uuid:pk>/", BookingEndpoint.as_view(), name="booking"),
    path(PLACEHOLDERS, PlaceholdersEndpoint.as_view(), name="placeholders"),
    path(f"{PLACEHOLDERS}<uuid:pk>/", PlaceholderEndpoint.as_view(), name="placeholder"),
    path("workspaces/<str:slug>/my-plan/", MyPlanEndpoint.as_view(), name="my-plan"),
]
