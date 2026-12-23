# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""The dates of repeating work."""

from datetime import date as d
from itertools import islice

import pytest

from plane.db.models import RepeatRule
from plane.utils.repeating_work import dates_from, first_fit

pytestmark = pytest.mark.unit


def rule(**fields):
    return RepeatRule(**{"every": 1, "weekdays": [], **fields})


def first(count, since=None, **fields):
    made = rule(**fields)
    return list(islice(dates_from(made, since or made.starts_on), count))


@pytest.mark.parametrize(
    "fields, dates",
    [
        # The 31st is the last day in shorter months, and comes back after them
        (
            {"unit": "month", "month_day": 31, "starts_on": d(2027, 1, 31)},
            [d(2027, 1, 31), d(2027, 2, 28), d(2027, 3, 31), d(2027, 4, 30)],
        ),
        (
            {"unit": "month", "month_day": 30, "every": 5, "starts_on": d(2027, 9, 30)},
            [d(2027, 9, 30), d(2028, 2, 29), d(2028, 7, 30), d(2028, 12, 30)],
        ),
        (
            {"unit": "week", "every": 2, "weekdays": [3, 0], "starts_on": d(2027, 1, 4)},
            [d(2027, 1, 4), d(2027, 1, 7), d(2027, 1, 18), d(2027, 1, 21)],
        ),
        # Starts on a Thursday, so the Monday before it doesn't count
        (
            {"unit": "week", "every": 2, "weekdays": [0, 3], "starts_on": d(2027, 1, 7)},
            [d(2027, 1, 7), d(2027, 1, 18), d(2027, 1, 21), d(2027, 2, 1)],
        ),
        (
            {"unit": "day", "every": 3, "starts_on": d(2027, 1, 4)},
            [d(2027, 1, 4), d(2027, 1, 7), d(2027, 1, 10), d(2027, 1, 13)],
        ),
        (
            {"unit": "year", "month_day": 29, "starts_on": d(2028, 2, 29)},
            [d(2028, 2, 29), d(2029, 2, 28), d(2030, 2, 28), d(2031, 2, 28)],
        ),
    ],
)
def test_the_first_four(fields, dates):
    assert first(4, **fields) == dates


def test_up_to_the_end_date():
    ends = {"unit": "month", "month_day": 31, "starts_on": d(2027, 1, 31), "ends_on": d(2027, 2, 28)}
    assert first(9, **ends) == [d(2027, 1, 31), d(2027, 2, 28)]


@pytest.mark.parametrize(
    "fields, since, date",
    [
        ({"unit": "day", "every": 3, "starts_on": d(2020, 1, 1)}, d(2027, 1, 4), d(2027, 1, 6)),
        ({"unit": "week", "every": 2, "weekdays": [0], "starts_on": d(2027, 1, 4)}, d(2027, 1, 5), d(2027, 1, 18)),
        ({"unit": "month", "every": 2, "month_day": 5, "starts_on": d(2027, 1, 5)}, d(2027, 1, 6), d(2027, 3, 5)),
        ({"unit": "year", "every": 2, "month_day": 5, "starts_on": d(2027, 1, 5)}, d(2028, 1, 1), d(2029, 1, 5)),
        ({"unit": "month", "month_day": 5, "starts_on": d(2027, 3, 5)}, d(2020, 1, 1), d(2027, 3, 5)),
    ],
)
def test_later_dates_keep_the_rhythm(fields, since, date):
    assert first(1, since, **fields) == [date]


def test_the_calendar_ends():
    assert first(3, unit="year", month_day=1, every=99, starts_on=d(9950, 1, 1)) == [d(9950, 1, 1)]
    assert first(3, unit="day", every=99, starts_on=d(9999, 12, 1)) == [d(9999, 12, 1)]
    assert first(3, unit="week", every=99, weekdays=[2], starts_on=d(9999, 12, 1)) == [d(9999, 12, 1)]
    assert first(3, unit="month", every=2, month_day=1, starts_on=d(9999, 12, 1)) == [d(9999, 12, 1)]


@pytest.mark.parametrize(
    "fields, wish, date",
    [
        # A Tuesday, for "every 2 weeks on Monday"
        ({"unit": "week", "every": 2, "weekdays": [0]}, d(2027, 1, 5), d(2027, 1, 11)),
        ({"unit": "month", "every": 3, "month_day": 31}, d(2027, 1, 15), d(2027, 1, 31)),
        ({"unit": "month", "month_day": 10}, d(2027, 1, 15), d(2027, 2, 10)),
        ({"unit": "year", "every": 2, "month_day": 31}, d(2027, 2, 15), d(2027, 2, 28)),
        ({"unit": "day", "every": 9}, d(2027, 1, 15), d(2027, 1, 15)),
    ],
)
def test_a_wish_becomes_the_first_day_that_fits(fields, wish, date):
    assert first_fit(rule(**fields), wish) == date
