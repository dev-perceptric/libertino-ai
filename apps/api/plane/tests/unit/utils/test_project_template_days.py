# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Dates become days from the start, and people become roles."""

from datetime import date

import pytest

from plane.utils.project_templates import Roles, TemplatePart, distance, real_day

pytestmark = pytest.mark.unit

# A Monday
START = date(2027, 1, 4)


@pytest.mark.parametrize(
    "days, moves_weekends, day",
    [
        (0, True, date(2027, 1, 4)),
        (10, True, date(2027, 1, 14)),
        (5, True, date(2027, 1, 11)),
        (6, True, date(2027, 1, 11)),
        (5, False, date(2027, 1, 9)),
        (-3, True, date(2027, 1, 1)),
        (None, True, None),
    ],
)
def test_real_day(days, moves_weekends, day):
    assert real_day(START, days, moves_weekends) == day


def test_a_day_off_the_calendar_is_no_day():
    assert real_day(START, 10**9, True) is None


def test_distance():
    assert distance(START, date(2027, 1, 14)) == 10
    assert distance(START, date(2027, 1, 1)) == -3
    assert distance(START, None) is None


def test_a_part_follows_the_templates_weekend_rule():
    part = TemplatePart()
    assert part.day(START, 5) == date(2027, 1, 11)
    part.moves_weekends = False
    assert part.day(START, 5) == date(2027, 1, 9)


class TestRoles:
    def test_the_same_name_is_the_same_role(self):
        roles = Roles({"a": "Designer", "b": " designer  ", "c": "", "d": "Writer"})
        assert roles.of("a") == roles.of("b") == "r1"
        assert roles.of("c") is None and roles.of("unknown") is None and roles.of(None) is None
        assert roles.of("d") == "r2"
        assert roles.as_list() == [{"id": "r1", "name": "Designer"}, {"id": "r2", "name": "Writer"}]

    def test_only_roles_with_work_are_listed(self):
        roles = Roles({"a": "Designer", "b": "Writer"})
        roles.of("b")
        assert roles.as_list() == [{"id": "r1", "name": "Writer"}]

    def test_mentions_name_the_role(self):
        roles = Roles({"a": "Designer"})
        assert roles.mention("a", "Maya Cole") == "@Designer"
        assert roles.mention("b", "Omar Reyes") == "@Omar Reyes"
        # Someone from outside the workspace
        assert roles.mention("c", "") == ""

    def test_a_copy_keeps_its_people(self):
        roles = Roles.keeping(["a", "b"])
        assert roles.of("a") == "r1" and roles.of("b") == "r2" and roles.of("c") is None
        assert roles.as_list() == [{"id": "r1", "name": "a"}, {"id": "r2", "name": "b"}]
        assert roles.mention("a", "Maya Cole") is None and roles.mention("c", "Gina") == "@Gina"
