# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Bookings that repeat: which days they fall on, and changing one, the later ones or all of them."""

from datetime import date

import pytest

from plane.db.models import Booking, PlanChange
from plane.tests.contract.app.planning.helper import jan, new, patch, post, remove
from plane.utils.planning.repeats import occurrences

pytestmark = [pytest.mark.contract, pytest.mark.django_db]

WEEKLY = {"every": "week", "until": "2027-02-01"}


def rows():
    return list(Booking.objects.order_by("first_day"))


@pytest.fixture
def series(admin, ana, project):
    """Five Mondays: January 4, 11, 18 and 25, and February 1."""
    response = post(admin, new(project, ana, last_day="2027-01-04", repeat=WEEKLY))
    assert response.status_code == 201, response.data
    return rows()


class TestTableE:
    def test_the_last_day_of_the_month(self):
        day = date(2027, 1, 31)
        days = [first for first, _ in occurrences(day, day, "month", date(2027, 4, 30))]
        assert days == [day, date(2027, 2, 28), date(2027, 3, 31), date(2027, 4, 30)]

    def test_bookings_keep_their_length(self):
        assert occurrences(jan(4), jan(6), "week", jan(18)) == [
            (jan(4), jan(6)),
            (jan(11), jan(13)),
            (jan(18), jan(20)),
        ]

    def test_days_off_are_left_out(self, admin, ana, project):
        """April 4 is a Sunday."""
        repeat = {"every": "month", "until": "2027-06-04"}
        response = post(admin, new(project, ana, last_day="2027-01-04", repeat=repeat))
        assert (response.status_code, response.data["left_out"]) == (201, 1)
        assert [row.first_day.month for row in rows()] == [1, 2, 3, 5, 6]
        assert response.data["undo"] == {"id": str(PlanChange.objects.get().id), "action": "repeat", "count": 5}

    def test_no_day_gets_more_than_24_hours(self, admin, ana, project, holiday):
        """30 hours on two days. A holiday on one of them would leave them all on the other."""
        holiday(jan(12))
        fields = {"last_day": "2027-01-05", "divide": "total", "minutes": 1800}
        response = post(admin, new(project, ana, **fields, repeat=WEEKLY))
        assert (response.status_code, response.data["left_out"]) == (201, 1)
        assert [row.first_day for row in rows()] == [jan(4), jan(18), jan(25), date(2027, 2, 1)]
        assert patch(admin, rows()[0], scope="all", minutes=1860).status_code == 200

    def test_the_last_one_can_be_on_the_last_day(self, series):
        assert [row.first_day for row in series] == [jan(4), jan(11), jan(18), jan(25), date(2027, 2, 1)]
        assert len({row.series for row in series}) == 1 and series[0].series

    def test_the_first_one_needs_a_working_day(self, admin, ana, project):
        data = new(project, ana, first_day="2027-01-09", last_day="2027-01-09", repeat={**WEEKLY, "every": "month"})
        response = post(admin, data)
        assert response.data == {"error": "Ana Berg doesn't work on these days. Pick other ones."}


def test_each_person_has_their_own_series(admin, ana, marco, project):
    post(admin, new(project, ana, marco, last_day="2027-01-04", repeat=WEEKLY))
    assert {row.series for row in rows() if row.user == ana}.isdisjoint(
        {row.series for row in rows() if row.user == marco}
    )


@pytest.mark.parametrize(
    "fields, message",
    [
        (
            {"last_day": "2027-01-11", "repeat": WEEKLY},
            "This booking is longer than a week, so it can't repeat every week.",
        ),
        (
            {"last_day": "2027-02-04", "repeat": {"every": "month", "until": "2027-06-01"}},
            "This booking is longer than a month, so it can't repeat every month.",
        ),
        ({"repeat": {"every": "week", "until": "2029-02-01"}}, "That's more than 104 times. Pick an earlier end."),
        ({"repeat": {"every": "week", "until": "2027-01-08"}}, "The end has to be after the booking."),
        ({"repeat": {"every": "week"}}, "Pick when it stops repeating."),
        ({"repeat": {"every": "day", "until": "2027-02-01"}}, "Repeat it every week or every month."),
        ({"repeat": "week"}, "Repeat it every week or every month."),
    ],
)
def test_too_many_or_too_long(admin, ana, project, fields, message):
    response = post(admin, new(project, ana, **fields))
    assert (response.status_code, response.data) == (400, {"error": message})
    assert not Booking.objects.exists()


def test_no_more_than_200_at_once(admin, ana, marco, lead, project):
    repeat = {"every": "week", "until": "2028-12-01"}
    response = post(admin, new(project, ana, marco, lead, last_day="2027-01-04", repeat=repeat))
    assert response.data == {"error": "Pick up to 200 bookings at a time."}


def test_repeat_one_that_is_there(admin, ana, book):
    booking = book(ana, last=jan(4), note="Standup")
    response = patch(admin, booking, repeat=WEEKLY)
    assert response.status_code == 200
    assert (len(response.data["bookings"]), response.data["undo"]["action"]) == (5, "repeat")
    assert [(row.note, row.series == rows()[0].series) for row in rows()] == [("Standup", True)] * 5
    assert rows()[0].id == booking.id
    assert patch(admin, rows()[1], repeat=WEEKLY).data == {"error": "This booking repeats already."}


class TestOneLaterAll:
    """The third one gets a day longer."""

    @pytest.mark.parametrize("scope, changed", [("one", {2}), ("later", {2, 3, 4}), ("all", {0, 1, 2, 3, 4})])
    def test_change(self, admin, series, scope, changed):
        response = patch(admin, series[2], scope=scope, last_day="2027-01-19")
        assert response.status_code == 200
        assert len(response.data["bookings"]) == len(changed)
        after = rows()
        assert {place for place, row in enumerate(after) if row.last_day != row.first_day} == changed
        old, now = series[0].series, [row.series for row in after]
        if scope == "one":
            assert now == [old, old, None, old, old]
        elif scope == "later":
            assert now[:2] == [old, old]
            assert len(set(now[2:])) == 1 and now[2] not in (None, old)
        else:
            assert now == [old] * 5

    def test_only_what_changed_goes_to_the_others(self, admin, series):
        """The first has its own note. The dialog sends the whole form, with the note of the one that's open."""
        Booking.objects.filter(pk=series[0].pk).update(note="Kick-off")
        patch(admin, series[2], scope="all", note="", divide="per_day", minutes=60, first_day="2027-01-18")
        assert [(row.note, row.minutes) for row in rows()] == [("Kick-off", 60)] + [("", 60)] * 4

    def test_move_all_by_a_day(self, admin, series):
        response = patch(admin, series[2], scope="all", first_day="2027-01-19", last_day="2027-01-19")
        assert [row.first_day for row in rows()] == [jan(5), jan(12), jan(19), jan(26), date(2027, 2, 2)]
        assert response.data["left_out"] == 0

    def test_moved_onto_a_day_off(self, admin, series, holiday):
        """The others move, and that one goes. Undo brings it back."""
        holiday(jan(12))
        response = patch(admin, series[2], scope="all", first_day="2027-01-19", last_day="2027-01-19")
        assert (response.data["left_out"], response.data["removed"]) == (1, [str(series[1].id)])
        assert [row.first_day for row in rows()] == [jan(5), jan(19), jan(26), date(2027, 2, 2)]

    def test_a_series_that_nobody_is_there_for_anymore(self, admin, series, holiday):
        """Changing only the note checks no days."""
        holiday(jan(11))
        response = patch(admin, series[2], scope="all", note="Standup")
        assert (response.data["left_out"], len(rows())) == (0, 5)

    @pytest.mark.parametrize("scope, left", [("one", 4), ("later", 2), ("all", 0)])
    def test_delete(self, admin, series, scope, left):
        response = remove(admin, series[2], scope=scope)
        assert (response.status_code, len(response.data["removed"]), len(rows())) == (200, 5 - left, left)

    def test_without_a_series_it_is_just_this_one(self, admin, ana, book):
        booking = book(ana)
        book(ana)
        assert len(remove(admin, booking, scope="all").data["removed"]) == 1

    def test_unknown_scope(self, admin, series):
        assert patch(admin, series[0], scope="some", note="x").status_code == 400
        assert remove(admin, series[0], scope="some").status_code == 400
