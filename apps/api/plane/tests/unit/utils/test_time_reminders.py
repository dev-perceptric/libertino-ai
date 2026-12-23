# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Which days a reminder is about, and when hours are missing."""

from datetime import date

import pytest

from plane.utils.time_reminders import days_asked_about, is_missing, span

HOUR = 60
SUNDAY, MONDAY = 0, 1


@pytest.mark.unit
@pytest.mark.parametrize(
    "room, logged, expected",
    [
        (40 * HOUR, 32 * HOUR - 1, True),
        (40 * HOUR, 32 * HOUR, False),
        (24 * HOUR, 19 * HOUR + 11, True),
        (24 * HOUR, 19 * HOUR + 12, False),
        # One public holiday
        (32 * HOUR, 25 * HOUR + 35, True),
        (32 * HOUR, 25 * HOUR + 36, False),
        # Off all week
        (0, 0, False),
    ],
)
def test_below_eighty_percent(room, logged, expected):
    assert is_missing(logged, room) is expected


@pytest.mark.unit
@pytest.mark.parametrize(
    "day, starts_on, first, last",
    [
        ("2026-12-21", MONDAY, "2026-12-14", "2026-12-20"),
        ("2026-12-24", MONDAY, "2026-12-14", "2026-12-20"),
        ("2026-12-25", MONDAY, "2026-12-21", "2026-12-25"),
        ("2026-12-18", SUNDAY, "2026-12-13", "2026-12-18"),
        ("2026-12-20", SUNDAY, "2026-12-13", "2026-12-19"),
    ],
)
def test_which_days(day, starts_on, first, last):
    asked = days_asked_about(date.fromisoformat(day), starts_on)
    assert asked == (date.fromisoformat(first), date.fromisoformat(last))


@pytest.mark.unit
def test_how_a_sentence_says_it():
    assert span(date(2026, 12, 14), date(2026, 12, 20)) == "December 14 to 20"
    assert span(date(2026, 12, 28), date(2027, 1, 3)) == "December 28 to January 3"
