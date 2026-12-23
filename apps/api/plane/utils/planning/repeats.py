# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""On which days a booking comes back."""

# Python imports
from datetime import date

# Third party imports
from dateutil.relativedelta import relativedelta

# Module imports
from plane.utils.planning.errors import BookingError

STEPS = {"week": "weeks", "month": "months"}
MOST = 104


def occurrences(first_day: date, last_day: date, every: str, until: date) -> list[tuple[date, date]]:
    """First and last day of each time, the booking itself first. None starts after ``until``.

    Months count from the first booking, so one on January 31 is on February 28 and on March 31 again.
    """

    def start(number):
        return first_day + relativedelta(**{STEPS[every]: number})

    if last_day >= start(1):
        raise BookingError(f"This booking is longer than a {every}, so it can't repeat every {every}.")
    if until <= last_day:
        raise BookingError("The end has to be after the booking.")
    if start(MOST) <= until:
        raise BookingError(f"That's more than {MOST} times. Pick an earlier end.")
    length = last_day - first_day
    starts = [start(number) for number in range(MOST)]
    return [(day, day + length) for day in starts if day <= until]
