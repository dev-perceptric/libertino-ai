# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

from django.urls import path

from plane.app.views.holidays import (
    HolidayCalendarEndpoint,
    HolidayCalendarsEndpoint,
    HolidayCountriesEndpoint,
    HolidayEndpoint,
    HolidaysEndpoint,
)
from plane.app.views.working_hours import (
    WorkingHoursConfirmEndpoint,
    WorkingHoursDetailEndpoint,
    WorkingHoursEndpoint,
)

CALENDARS = "workspaces/<str:slug>/holiday-calendars/"
HOURS = "workspaces/<str:slug>/working-hours/"

urlpatterns = [
    path(CALENDARS, HolidayCalendarsEndpoint.as_view(), name="holiday-calendars"),
    path(f"{CALENDARS}countries/", HolidayCountriesEndpoint.as_view(), name="holiday-countries"),
    path(f"{CALENDARS}<uuid:pk>/", HolidayCalendarEndpoint.as_view(), name="holiday-calendar"),
    path(f"{CALENDARS}<uuid:pk>/days/", HolidaysEndpoint.as_view(), name="holidays"),
    path(f"{CALENDARS}<uuid:pk>/days/<uuid:day_id>/", HolidayEndpoint.as_view(), name="holiday"),
    path(HOURS, WorkingHoursEndpoint.as_view(), name="working-hours"),
    path(f"{HOURS}<uuid:pk>/", WorkingHoursDetailEndpoint.as_view(), name="working-hours-detail"),
    path(f"{HOURS}<uuid:pk>/confirm/", WorkingHoursConfirmEndpoint.as_view(), name="working-hours-confirm"),
]
