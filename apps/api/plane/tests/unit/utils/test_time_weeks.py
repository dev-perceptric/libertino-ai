# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

from collections import Counter
from datetime import date

import pytest

from plane.utils.time_weeks import short_days, state_of

MONDAY, TUESDAY, SATURDAY = date(2026, 12, 21), date(2026, 12, 22), date(2026, 12, 26)


@pytest.mark.parametrize(
    "day, minutes, room, is_short",
    [
        (MONDAY, 4 * 60, 8 * 60, False),
        (MONDAY, 4 * 60 - 1, 8 * 60, True),
        # A public holiday, or a day off
        (MONDAY, 0, 0, False),
        # Nobody filled in working hours
        (MONDAY, 0, None, True),
        (MONDAY, 1, None, False),
        (SATURDAY, 0, None, False),
    ],
)
def test_short_days(day, minutes, room, is_short):
    assert short_days([(day, minutes, room)], today=SATURDAY) == ([day] if is_short else [])


def test_days_still_to_come_are_never_short():
    assert short_days([(MONDAY, 0, 480), (TUESDAY, 0, 480), (SATURDAY, 0, 480)], today=TUESDAY) == [MONDAY, TUESDAY]


@pytest.mark.parametrize(
    "entries, is_asked, was_approved, state",
    [
        ({"open": 1, "sent_back": 1}, True, False, "sent"),
        ({}, True, False, "sent"),
        ({"waiting": 1, "sent_back": 2, "approved": 3}, False, False, "sent"),
        ({"sent_back": 1, "open": 1, "approved": 3}, False, True, "sent_back"),
        ({"open": 1, "approved": 3}, False, True, "open"),
        ({}, False, False, "open"),
        ({"approved": 3}, False, False, "approved"),
        ({}, False, True, "approved"),
    ],
)
def test_the_state_of_a_week(entries, is_asked, was_approved, state):
    assert state_of(Counter(entries), is_asked=is_asked, was_approved=was_approved) == state
