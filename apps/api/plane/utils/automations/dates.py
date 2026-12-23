# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Days in a rule: relative ones, working days, and when a rule on the clock is due."""

# Python imports
from calendar import monthrange
from datetime import UTC, datetime, time, timedelta

# Module imports
from plane.utils.working_time import WorkCalendar

MAX_DAYS = 365
ONE_DAY = timedelta(days=1)


def as_day(day):
    """2026-12-22, for the app to write out in its reader's language."""
    return day.isoformat() if day else ""


def add_working_days(day, count, ctx):
    """The day that is ``count`` of the owner's working days away, before ``day`` when ``count`` is negative."""
    if not count:
        return day
    # Enough for someone who works one day every two weeks. After that Monday to Friday counts, so it always ends
    step = ONE_DAY if count > 0 else -ONE_DAY
    days = [day + step * distance for distance in range(1, abs(count) * 14 + 31)]
    calendar = WorkCalendar(ctx.workspace, [ctx.owner.id], min(days), max(days))
    own = [one for one in days if calendar.working(ctx.owner.id, one) > 0]
    weekdays = [one for one in days if one.weekday() < 5]
    return (own if len(own) >= abs(count) else weekdays)[abs(count) - 1]


def day_after(rule, due_date, ctx):
    """The day a rule means by ``{days, unit, from}``. None when it counts from a due date that isn't there."""
    start = due_date if rule["from"] == "due_date" else ctx.today
    if start is None:
        return None
    if rule["unit"] == "working":
        return add_working_days(start, rule["days"], ctx)
    return start + timedelta(days=rule["days"])


def last_slot(clock, now, tz):
    """The last moment before ``now`` that a rule on the clock was due, in the workspace's timezone."""
    at = time.fromisoformat(clock["time"])
    day = now.astimezone(tz).date()

    def moment(day):
        return datetime.combine(day, at, tz)

    if clock["every"] == "month":

        def in_month(year, month):
            # A month without a 31st uses its last day
            return moment(day.replace(year=year, month=month, day=min(clock["day"], monthrange(year, month)[1])))

        slot = in_month(day.year, day.month)
        before = in_month(day.year - (day.month == 1), day.month - 1 or 12)
    elif clock["every"] == "week":
        slot = moment(day - timedelta(days=(day.weekday() - clock["weekday"]) % 7))
        before = moment(slot.date() - timedelta(days=7))
    else:
        slot, before = moment(day), moment(day - ONE_DAY)
    # Compared in UTC: twice a year an hour is skipped or comes twice
    return slot if slot.astimezone(UTC) <= now.astimezone(UTC) else before
