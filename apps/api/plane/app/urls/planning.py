# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

from django.urls import path

from plane.app.views.planning.bookings import BookingChangeEndpoint, BookingEndpoint, BookingsEndpoint
from plane.app.views.planning.plan import PlanEndpoint, PlanUndoEndpoint

PLAN = "workspaces/<str:slug>/plan/"
BOOKINGS = "workspaces/<str:slug>/bookings/"

urlpatterns = [
    path(PLAN, PlanEndpoint.as_view(), name="plan"),
    path(f"{PLAN}undo/", PlanUndoEndpoint.as_view(), name="plan-undo"),
    path(BOOKINGS, BookingsEndpoint.as_view(), name="bookings"),
    path(f"{BOOKINGS}change/", BookingChangeEndpoint.as_view(), name="booking-change"),
    path(f"{BOOKINGS}<uuid:pk>/", BookingEndpoint.as_view(), name="booking"),
]
