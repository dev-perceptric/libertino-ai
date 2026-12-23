# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""The real dates behind "last month", and what they're compared with."""

from datetime import date

import pytest

from plane.utils.reporting.periods import Period, ReportError, period_before, period_days

pytestmark = pytest.mark.unit

# A Tuesday
TODAY = date(2026, 12, 22)


def _days(key, today=TODAY, week_start=1):
    return period_days({"key": key}, today, week_start)


def _span(start, end):
    return Period(date.fromisoformat(start), date.fromisoformat(end))


@pytest.mark.parametrize(
    "key,start,end",
    [
        ("this_week", "2026-12-21", "2026-12-27"),
        ("last_week", "2026-12-14", "2026-12-20"),
        ("this_month", "2026-12-01", "2026-12-31"),
        ("last_month", "2026-11-01", "2026-11-30"),
        ("this_quarter", "2026-10-01", "2026-12-31"),
        ("last_quarter", "2026-07-01", "2026-09-30"),
        ("this_year", "2026-01-01", "2026-12-31"),
        ("last_year", "2025-01-01", "2025-12-31"),
        ("last_30_days", "2026-11-23", "2026-12-22"),
        ("last_90_days", "2026-09-24", "2026-12-22"),
        ("last_12_months", "2025-12-23", "2026-12-22"),
    ],
)
def test_real_dates(key, start, end):
    assert _days(key) == _span(start, end)


def test_real_dates_around_new_year():
    january = date(2027, 1, 5)
    assert _days("last_month", january) == _span("2026-12-01", "2026-12-31")
    assert _days("last_quarter", january) == _span("2026-10-01", "2026-12-31")


def test_week_starts_on_the_readers_day():
    assert _days("this_week", week_start=0) == _span("2026-12-20", "2026-12-26")
    assert _days("this_week", week_start=6) == _span("2026-12-19", "2026-12-25")
    # A Sunday that starts the week
    assert _days("this_week", date(2026, 12, 20), week_start=0).start == date(2026, 12, 20)


def test_custom():
    custom = {"key": "custom", "start": "2026-01-15", "end": "2026-02-14"}
    assert period_days(custom, TODAY, 1) == _span("2026-01-15", "2026-02-14")


@pytest.mark.parametrize(
    "period",
    [
        {},
        {"key": "someday"},
        {"key": ["this_week"]},
        "this_week",
        None,
        {"key": "custom"},
        {"key": "custom", "start": "2026-01-15"},
        {"key": "custom", "start": "soon", "end": "later"},
        {"key": "custom", "start": 5, "end": 6},
        {"key": "custom", "start": "2026-02-01", "end": "2026-01-01"},
        {"key": "custom", "start": "2010-01-01", "end": "2026-01-01"},
    ],
)
def test_refuses_what_it_cannot_read(period):
    with pytest.raises(ReportError) as error:
        period_days(period, TODAY, 1)
    assert error.value.payload["field"] == "period" and error.value.payload["error"]


@pytest.mark.parametrize(
    "key,today,start,end",
    [
        # Still running: the same days, so a month that just started isn't compared with a whole one
        ("this_month", "2026-12-05", "2026-11-01", "2026-11-05"),
        ("this_month", "2027-03-31", "2027-02-01", "2027-02-28"),
        ("this_week", "2026-12-22", "2026-12-14", "2026-12-15"),
        ("this_quarter", "2026-11-10", "2026-07-01", "2026-08-10"),
        ("this_year", "2028-03-01", "2027-01-01", "2027-03-01"),
        # Finished
        ("last_month", "2026-12-22", "2026-10-01", "2026-10-31"),
        ("last_week", "2026-12-22", "2026-12-07", "2026-12-13"),
        ("last_quarter", "2026-12-22", "2026-04-01", "2026-06-30"),
        ("last_year", "2026-12-22", "2024-01-01", "2024-12-31"),
        ("last_30_days", "2026-12-22", "2026-10-24", "2026-11-22"),
        ("last_12_months", "2026-12-22", "2024-12-23", "2025-12-22"),
    ],
)
def test_the_period_before(key, today, start, end):
    today = date.fromisoformat(today)
    assert period_before(_days(key, today), key, today, "previous") == _span(start, end)


@pytest.mark.parametrize(
    "key,today,start,end",
    [
        ("this_month", "2026-12-05", "2025-12-01", "2025-12-05"),
        ("last_month", "2028-03-10", "2027-02-01", "2027-02-28"),
        ("last_month", "2029-03-10", "2028-02-01", "2028-02-29"),
        ("this_year", "2028-02-29", "2027-01-01", "2027-02-28"),
        # The same days of the week, so workdays meet workdays
        ("last_week", "2026-12-22", "2025-12-15", "2025-12-21"),
    ],
)
def test_the_same_period_last_year(key, today, start, end):
    today = date.fromisoformat(today)
    assert period_before(_days(key, today), key, today, "last_year") == _span(start, end)


def test_custom_periods_are_compared_with_as_many_days():
    ten_days = _span("2026-12-01", "2026-12-10")
    assert period_before(ten_days, "custom", TODAY, "previous") == _span("2026-11-21", "2026-11-30")
    assert period_before(ten_days, "custom", TODAY, "last_year") == _span("2025-12-01", "2025-12-10")
    # Still running on the 22nd
    december = _span("2026-12-01", "2026-12-31")
    assert period_before(december, "custom", TODAY, "previous") == _span("2026-10-31", "2026-11-21")
    assert period_before(_span("2024-02-01", "2024-02-29"), "custom", TODAY, "last_year").end == date(2023, 2, 28)


def test_dates_that_lie_ahead_are_compared_whole():
    """Due dates of this month reach past today, so all of last month's belong beside them."""
    period = _days("this_month")
    assert period_before(period, "this_month", TODAY, "previous", whole=True) == _span("2026-11-01", "2026-11-30")
