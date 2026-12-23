# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""The real dates of a report, and the dates they're compared with."""

# Python imports
import calendar
from dataclasses import dataclass
from datetime import date, timedelta

MAX_YEARS = 10

# How many months a period lasts, and how many it lies back. "this" and "last" move along with today.
MONTHS = {
    "this_month": (1, 0),
    "last_month": (1, 1),
    "this_quarter": (3, 0),
    "last_quarter": (3, 1),
    "this_year": (12, 0),
    "last_year": (12, 1),
}
WEEKS = {"this_week": 0, "last_week": 1}
DAYS = {"last_30_days": 30, "last_90_days": 90}
PERIODS = (*WEEKS, *MONTHS, *DAYS, "last_12_months", "custom")
COMPARES = ("previous", "last_year")


class ReportError(ValueError):
    """A report that can't be made. ``field`` names the setting it's about, when there is one."""

    def __init__(self, message, field=None, status=400):
        super().__init__(message)
        self.status = status
        self.payload = {"error": message, **({"field": field} if field else {})}


@dataclass(frozen=True)
class Period:
    start: date
    end: date


def add_months(day, months):
    """The same day of another month, or that month's last day when it's shorter."""
    years, month = divmod(day.year * 12 + day.month - 1 + months, 12)
    return date(years, month + 1, min(day.day, calendar.monthrange(years, month + 1)[1]))


def week_of(day, week_start):
    """The first day of the week a day is in. Sunday is 0."""
    return day - timedelta(days=(day.isoweekday() - week_start) % 7)


def _custom(period):
    try:
        start, end = date.fromisoformat(period["start"]), date.fromisoformat(period["end"])
    except (KeyError, TypeError, ValueError):
        raise ReportError("Pick a first and a last day.", "period")
    if end < start:
        raise ReportError("The last day comes before the first one. Swap them.", "period")
    if start.year < 1900 or end.year > 9000 or end >= add_months(start, MAX_YEARS * 12):
        raise ReportError(f"Pick a period of at most {MAX_YEARS} years.", "period")
    return Period(start, end)


def period_days(period, today, week_start):
    key = period.get("key") if isinstance(period, dict) else None
    if not isinstance(key, str) or key not in PERIODS:
        raise ReportError("Pick a period.", "period")
    if key == "custom":
        return _custom(period)
    if key in WEEKS:
        start = week_of(today, week_start) - timedelta(weeks=WEEKS[key])
        return Period(start, start + timedelta(days=6))
    if key in MONTHS:
        length, back = MONTHS[key]
        first_month = (today.month - 1) // length * length + 1
        start = add_months(date(today.year, first_month, 1), -length * back)
        return Period(start, add_months(start, length) - timedelta(days=1))
    if key == "last_12_months":
        return Period(add_months(today, -12) + timedelta(days=1), today)
    return Period(today - timedelta(days=DAYS[key] - 1), today)


def period_before(period, key, today, how, whole=False):
    """What a period is compared with: the one before, or the same one last year.

    A period that still runs is compared with the same days, unless ``whole`` is set.
    """
    until = today if period.start <= today < period.end and not whole else period.end
    if key in WEEKS:
        back = timedelta(weeks=52 if how == "last_year" else 1)
        return Period(period.start - back, until - back)
    if key in MONTHS:
        length, _ = MONTHS[key]
        back = 12 if how == "last_year" else length
        start = add_months(period.start, -back)
        last_day = add_months(start, length) - timedelta(days=1)
        return Period(start, last_day if until == period.end else min(add_months(until, -back), last_day))
    if how == "last_year":
        return Period(add_months(period.start, -12), add_months(until, -12))
    if key == "last_12_months":
        end = period.start - timedelta(days=1)
        return Period(add_months(end, -12) + timedelta(days=1), end)
    back = period.end - period.start + timedelta(days=1)
    return Period(period.start - back, until - back)
