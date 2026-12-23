# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Days in a rule: relative ones, working days, and when a rule on the clock is due."""

# Python imports
from calendar import monthrange
from datetime import datetime, time, timedelta

# Module imports
from plane.utils.working_time import WorkCalendar

MAX_DAYS = 365
ONE_DAY = timedelta(days=1)


def short_date(day):
    """22 Dec 2026"""
    return f"{day.day} {day:%b %Y}" if day else ""
