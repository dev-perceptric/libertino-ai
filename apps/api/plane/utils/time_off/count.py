# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""The sums of time off: years, shares, halves, and what's left. No queries here.

``years`` is the list of ``TimeOffSettings.years``, oldest first. ``on`` is the date from which a year starts on that
month and day. ``last`` is there once another start follows: the year that begins then runs until the next ``on``.
"""

# Python imports
import re
from datetime import date, timedelta
from decimal import ROUND_HALF_UP, Decimal
from typing import NamedTuple

NOTHING, HALF, WHOLE = Decimal(0), Decimal("0.5"), Decimal(1)


class Year(NamedTuple):
    first_day: date
    last_day: date


class Sum(NamedTuple):
    left: Decimal
    # Carried days that ended before anyone took them
    lapsed: Decimal
    # How far below zero the days of this year are, however many carried ones there still are
    over: Decimal


def _month_day(text) -> tuple[int, int]:
    """``04-01`` as numbers. Raises ``ValueError`` for anything that isn't a day of every year."""
    if not isinstance(text, str) or not re.fullmatch(r"[0-9]{2}-[0-9]{2}", text):
        raise ValueError(text)
    month, day = int(text[:2]), int(text[3:])
    # 2001 has no February 29
    date(2001, month, day)
    return month, day


def on_or_after(day: date, month_day: str) -> date:
    """The first date with this month and day, from ``day`` on."""
    month, number = _month_day(month_day)
    this_year = date(day.year, month, number)
    return this_year if this_year >= day else date(day.year + 1, month, number)


def _latest(day: date, start: date) -> date:
    """The last yearly return of ``start`` on or before ``day``."""
    this_year = date(day.year, start.month, start.day)
    return this_year if this_year <= day else date(day.year - 1, start.month, start.day)


def year_of(years: list[dict], day: date) -> Year:
    starts = [date.fromisoformat(row["on"]) for row in years]
    position = max((index for index, start in enumerate(starts) if start <= day), default=0)
    first_day = _latest(day, starts[position])
    last = years[position].get("last")
    if last and first_day >= date.fromisoformat(last):
        return Year(date.fromisoformat(last), starts[position + 1] - timedelta(days=1))
    return Year(first_day, date(first_day.year + 1, first_day.month, first_day.day) - timedelta(days=1))


def change_start(years: list[dict], month_day: str, today: date) -> list[dict]:
    """The list with another start of the year, from its next date on. The running year lasts until then.

    A change that hasn't happened yet is replaced.
    """
    _month_day(month_day)
    kept = [dict(row) for row in years if date.fromisoformat(row["on"]) <= today]
    running = kept[-1]
    running.pop("last", None)
    if running["on"][5:] == month_day:
        return kept
    running["last"] = year_of(years, today).first_day.isoformat()
    return [*kept, {"on": on_or_after(today + timedelta(days=1), month_day).isoformat()}]


def share(per_year: Decimal, starts_on: date, year: Year) -> Decimal:
    """The part of a year's days for someone who starts in it, to the nearest half day."""
    if starts_on <= year.first_day:
        return per_year
    days = (year.last_day - year.first_day).days + 1
    left = max(0, (year.last_day - starts_on).days + 1)
    halves = (per_year * left * 2 / days).quantize(Decimal(1), rounding=ROUND_HALF_UP)
    return halves / 2


def carried(limit: Decimal, left: Decimal) -> Decimal:
    """How many unused days go along to the next year. Going below zero doesn't."""
    return max(NOTHING, min(limit, left))


def sum_up(given: Decimal, carried: Decimal, before: Decimal, after: Decimal, has_passed: bool) -> Sum:
    """What's left of a year. ``before`` was taken while carried days still counted, ``after`` later.

    Carried days go first. ``has_passed`` says that the day they end on is over.
    """
    rest = given - after - max(NOTHING, before - carried)
    unused = max(NOTHING, carried - before)
    over = max(NOTHING, -rest)
    return Sum(rest, unused, over) if has_passed else Sum(rest + unused, NOTHING, over)


def part_of(first_day: date, last_day: date, first_is_half: bool, last_is_half: bool, day: date) -> Decimal:
    """How much of a day these days take: nothing, half or all of it."""
    if not first_day <= day <= last_day:
        return NOTHING
    is_half = (first_is_half and day == first_day) or (last_is_half and day == last_day)
    return HALF if is_half else WHOLE


def collide(a: tuple, b: tuple) -> date | None:
    """The first day that two requests both need more than half of.

    Both are ``(first_day, last_day, first_is_half, last_is_half)``.
    """
    first, last = max(a[0], b[0]), min(a[1], b[1])
    if first > last:
        return None
    # Halves are only at the ends, so a collision after the third shared day started earlier
    days = sorted({first, min(first + timedelta(days=1), last), last})
    return next((day for day in days if part_of(*a, day) + part_of(*b, day) > WHOLE), None)
