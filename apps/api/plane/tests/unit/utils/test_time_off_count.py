# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""The sums of time off: years, shares, halves, and what's left."""

from datetime import date
from decimal import Decimal as D

import pytest

from plane.utils.time_off.count import (
    Year,
    carried,
    change_start,
    collide,
    on_or_after,
    part_of,
    share,
    sum_up,
    year_of,
)

pytestmark = pytest.mark.unit

FROM_JANUARY = [{"on": "2000-01-01"}]
FROM_APRIL = [{"on": "2000-01-01", "last": "2026-01-01"}, {"on": "2027-04-01"}]
YEAR = Year(date(2027, 1, 1), date(2027, 12, 31))


@pytest.mark.parametrize(
    "given, carried_over, before, after, has_passed, left, lapsed, over",
    [
        (25, 5, 3, 10, False, 17, 0, 0),
        (25, 5, 3, 10, True, 15, 2, 0),
        (25, 5, 0, 28, False, 2, 0, 3),
        (25, 5, 7, 0, True, 23, 0, 0),
        (25, 0, 0, 27, False, -2, 0, 2),
    ],
)
def test_what_is_left(given, carried_over, before, after, has_passed, left, lapsed, over):
    assert sum_up(D(given), D(carried_over), D(before), D(after), has_passed) == (D(left), D(lapsed), D(over))


@pytest.mark.parametrize("left, expected", [(8, 5), (3, 3), (-2, 0), (0, 0), (5, 5)])
def test_what_carries_over(left, expected):
    assert carried(D(5), D(left)) == D(expected)


@pytest.mark.parametrize(
    "starts_on, expected",
    [
        (date(2027, 7, 1), "12.5"),
        (date(2027, 3, 15), "20"),
        (date(2027, 12, 30), "0"),
        (date(2027, 1, 1), "25"),
        (date(2026, 5, 1), "25"),
        (date(2028, 1, 1), "0"),
    ],
)
def test_the_share_of_someone_who_starts_mid_year(starts_on, expected):
    assert share(D(25), starts_on, YEAR) == D(expected)


def test_a_quarter_day_rounds_up_to_half():
    # 0.25 is exactly between
    assert share(D("0.25"), date(2027, 1, 1), YEAR) == D("0.25")
    assert share(D(365) / 4, date(2027, 12, 31), YEAR) == D("0.5")


@pytest.mark.parametrize(
    "day, first_day, last_day",
    [
        (date(2026, 12, 23), date(2026, 1, 1), date(2027, 3, 31)),
        (date(2027, 2, 10), date(2026, 1, 1), date(2027, 3, 31)),
        (date(2027, 4, 1), date(2027, 4, 1), date(2028, 3, 31)),
        (date(2025, 12, 31), date(2025, 1, 1), date(2025, 12, 31)),
    ],
)
def test_the_year_of_a_day(day, first_day, last_day):
    assert year_of(FROM_APRIL, day) == (first_day, last_day)


def test_a_year_from_april_ends_in_march():
    assert year_of(FROM_APRIL, date(2029, 3, 31)) == (date(2028, 4, 1), date(2029, 3, 31))
    assert year_of(FROM_JANUARY, date(2028, 2, 29)) == (date(2028, 1, 1), date(2028, 12, 31))


def test_picking_another_start():
    assert change_start(FROM_JANUARY, "04-01", date(2026, 12, 23)) == FROM_APRIL
    # The list that went in stays as it was
    assert FROM_JANUARY == [{"on": "2000-01-01"}]


def test_a_start_later_this_year_makes_a_short_year():
    years = change_start(FROM_JANUARY, "07-01", date(2027, 2, 10))
    assert year_of(years, date(2027, 6, 30)) == (date(2027, 1, 1), date(2027, 6, 30))


def test_picking_a_start_twice_keeps_one_change():
    today = date(2027, 2, 10)
    assert change_start(FROM_APRIL, "07-01", today) == [
        {"on": "2000-01-01", "last": "2026-01-01"},
        {"on": "2027-07-01"},
    ]
    assert change_start(FROM_APRIL, "04-01", today) == FROM_APRIL


def test_picking_the_old_start_again_takes_the_change_back():
    assert change_start(FROM_APRIL, "01-01", date(2026, 12, 23)) == FROM_JANUARY
    assert change_start(FROM_JANUARY, "01-01", date(2026, 12, 23)) == FROM_JANUARY


def test_the_change_is_kept_once_it_happened():
    years = change_start(FROM_APRIL, "01-01", date(2027, 5, 1))
    assert years == [
        {"on": "2000-01-01", "last": "2026-01-01"},
        {"on": "2027-04-01", "last": "2027-04-01"},
        {"on": "2028-01-01"},
    ]
    assert year_of(years, date(2027, 12, 31)) == (date(2027, 4, 1), date(2027, 12, 31))


@pytest.mark.parametrize("month_day", ["02-29", "13-01", "04-31", "", "4-1", "2027-04-01", None, 401])
def test_a_start_that_is_not_a_day_of_every_year(month_day):
    with pytest.raises(ValueError):
        change_start(FROM_JANUARY, month_day, date(2026, 12, 23))


def test_the_end_of_carried_days():
    assert on_or_after(date(2027, 1, 1), "03-31") == date(2027, 3, 31)
    assert on_or_after(date(2027, 4, 1), "03-31") == date(2028, 3, 31)
    assert on_or_after(date(2027, 3, 31), "03-31") == date(2027, 3, 31)


@pytest.mark.parametrize(
    "first_half, last_half, day, expected",
    [
        (False, False, 4, "1"),
        (True, False, 4, "0.5"),
        (True, False, 5, "1"),
        (False, True, 8, "0.5"),
        (False, False, 9, "0"),
        (False, False, 3, "0"),
    ],
)
def test_the_part_of_a_day(first_half, last_half, day, expected):
    part = part_of(date(2027, 1, 4), date(2027, 1, 8), first_half, last_half, date(2027, 1, day))
    assert part == D(expected)


def test_half_of_one_day_is_half_however_it_is_marked():
    day = date(2027, 1, 4)
    for halves in ((True, False), (False, True), (True, True)):
        assert part_of(day, day, *halves, day) == D("0.5")


def days(first, last, first_half=False, last_half=False):
    return date(2027, 1, first), date(2027, 1, last), first_half, last_half


def test_two_halves_fit_on_one_day():
    assert collide(days(4, 4, True), days(4, 4, True)) is None
    assert collide(days(4, 6, False, True), days(6, 8, True)) is None


def test_a_half_and_a_whole_collide():
    assert collide(days(4, 4, True), days(4, 4)) == date(2027, 1, 4)
    assert collide(days(4, 6, False, True), days(6, 8)) == date(2027, 1, 6)
    assert collide(days(4, 8), days(6, 12)) == date(2027, 1, 6)
    assert collide(days(4, 6, False, True), days(5, 8, True)) == date(2027, 1, 5)


def test_days_apart_do_not_collide():
    assert collide(days(4, 5), days(6, 8)) is None
    assert collide(days(6, 8), days(4, 5)) is None
