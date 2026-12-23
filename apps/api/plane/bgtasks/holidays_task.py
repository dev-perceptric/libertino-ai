# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Keeps holiday calendars a year ahead."""

# Third party imports
from celery import shared_task

# Module imports
from plane.db.models import HolidayCalendar
from plane.utils.exception_logger import log_exception
from plane.utils.public_holidays import fill
from plane.utils.time_tracking import latest_date


@shared_task
def fill_holidays() -> None:
    """Once a day. Fills in this year and the next wherever they're missing."""
    this_year = latest_date().year
    for calendar in HolidayCalendar.objects.filter(filled_to__lte=this_year):
        try:
            for year in range(max(calendar.filled_to + 1, this_year), this_year + 2):
                fill(calendar, year)
        except Exception as e:
            log_exception(e)
