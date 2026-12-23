# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""How the hours of a booking fall on its days. The names of the tables are those of the plan of this track."""

from datetime import date, timedelta

import pytest
from django.db import connection
from django.test.utils import CaptureQueriesContext

from plane.db.models import Placeholder, WorkingHours
from plane.tests.contract.app.planning.helper import jan
from plane.tests.factories import ProjectFactory
from plane.utils.planning.days import away_days, booking_days, calendar_for, load, spread

pytestmark = [pytest.mark.contract, pytest.mark.django_db]

WEEK = (jan(4), jan(10))


@pytest.fixture
def short_week(ana, holiday, away):
    """Ana's week: Wednesday is a holiday, and she's off on Friday."""
    holiday(jan(6))
    away(ana, jan(8))


def days_of(booking, first=jan(4), last=jan(8)):
    """The minutes of each day from first to last."""
    minutes = dict(booking_days(booking, calendar_for(booking.workspace, [booking], first, last)))
    return [minutes.get(first + timedelta(days=number), 0) for number in range((last - first).days + 1)]


@pytest.mark.parametrize(
    "fields, hours, booked, free",
    [
        ({"divide": "full"}, [480, 480, 0, 480, 0], 1440, 0),
        ({"divide": "per_day", "minutes": 600}, [600, 600, 0, 600, 0], 1800, -360),
        ({"divide": "total", "minutes": 1200}, [400, 400, 0, 400, 0], 1200, 240),
        ({"divide": "total", "minutes": 1000}, [334, 333, 0, 333, 0], 1000, 440),
    ],
)
def test_table_a(ws, ana, book, short_week, fields, hours, booked, free):
    assert days_of(book(ana, **fields)) == hours
    sums = load(ws, [ana.id], *WEEK)[ana.id]
    assert (sums.room, sums.booked, sums.maybe, sums.free) == (1440, booked, 0, free)


def test_table_a_maybe(ws, ana, book, short_week):
    assert days_of(book(ana, is_firm=False)) == [480, 480, 0, 480, 0]
    sums = load(ws, [ana.id], *WEEK)[ana.id]
    assert (sums.booked, sums.maybe, sums.free) == (0, 1440, 1440)


@pytest.mark.parametrize(
    "fields, hours, free",
    [
        ({"divide": "per_day", "minutes": 480}, [480, 480, 0, 480, 480], -240),
        ({"divide": "full"}, [480, 480, 0, 480, 240], 0),
    ],
)
def test_table_a_half_a_day_off(ws, ana, book, holiday, away, fields, hours, free):
    holiday(jan(6))
    away(ana, jan(8), 240)
    assert days_of(book(ana, **fields)) == hours
    sums = load(ws, [ana.id], *WEEK)[ana.id]
    assert (sums.room, sums.booked, sums.free) == (1680, sum(hours), free)


def test_small_totals(book):
    assert days_of(book(divide="total", minutes=3)) == [1, 1, 1, 0, 0]
    assert days_of(book(divide="total", minutes=1200)) == [240] * 5
    for total in range(1, 60):
        for count in range(1, 9):
            assert sum(spread(total, count)) == total
            assert max(spread(total, count)) - min(spread(total, count)) <= 1


@pytest.mark.parametrize("first", [jan(4), jan(5), jan(7)])
def test_a_total_shows_the_same_in_every_span(ana, book, short_week, first):
    booking = book(ana, last=jan(7), divide="total", minutes=1000)
    minutes = dict(booking_days(booking, calendar_for(booking.workspace, [booking], first, jan(10))))
    assert minutes == {jan(4): 334, jan(5): 333, jan(7): 333}


def test_placeholder_weeks(ws, book, holiday):
    """Monday to Friday, holidays too."""
    holiday(jan(6))

    def week(minutes_per_week, **fields):
        row = Placeholder.objects.create(workspace=ws, name="Designer", minutes_per_week=minutes_per_week)
        return days_of(book(placeholder=row, last=jan(10), **fields), *WEEK)

    assert week(2400) == [480] * 5 + [0, 0]
    assert week(1000) == [200] * 5 + [0, 0]
    assert week(None) == [480] * 5 + [0, 0]
    assert week(None, divide="total", minutes=600) == [120] * 5 + [0, 0]
    # What doesn't divide by five still adds up
    assert sum(week(1002)) == 1002


def test_team_of_two(ws, ana, marco, book, holiday, away):
    holiday(jan(6))
    away(ana, jan(8))
    book(ana, divide="per_day", minutes=600)
    book(marco, last=jan(4))
    book(placeholder=Placeholder.objects.create(workspace=ws, name="Designer"), divide="total", minutes=960)
    sums = load(ws, [ana.id, marco.id], *WEEK)
    assert set(sums) == {ana.id, marco.id}
    assert sum(row.room for row in sums.values()) == 3360
    assert sum(row.booked for row in sums.values()) == 2280
    assert sum(row.free for row in sums.values()) == 1080


def test_guest_and_someone_who_left_have_no_room(ws, ana, person, leave, book):
    guest = person("Gina Wolf", role=5)
    bookings = [book(ana), book(guest)]
    leave(ws, ana)
    assert [days_of(booking) for booking in bookings] == [[0] * 5] * 2
    assert [(row.room, row.booked) for row in load(ws, [ana.id, guest.id], *WEEK).values()] == [(0, 0)] * 2


def test_hours_change_in_the_middle(ws, ana, book):
    WorkingHours.objects.create(workspace=ws, user=ana, starts_on=jan(6), minutes=[240] * 5 + [0, 0])
    assert days_of(book(ana)) == [480, 480, 240, 240, 240]


def test_no_room_at_all(ana, book):
    booking = book(ana, first=jan(9), last=jan(9))
    assert booking_days(booking, calendar_for(booking.workspace, [booking], *WEEK)) == []


def test_booked_while_away(ana, book, short_week):
    """A holiday or a weekend isn't being away."""
    booking = book(ana, last=jan(10))
    assert away_days(booking, calendar_for(booking.workspace, [booking], *WEEK)) == 1


def test_what_is_off(ws, ana, short_week, away, holiday):
    away(ana, jan(9))
    away(ana, jan(7), 120)
    holiday(jan(5), half=True, name="Eve")
    away(ana, jan(5), 100)
    calendar = calendar_for(ws, [], *WEEK, user_ids=[ana.id])
    assert [calendar.off(ana.id, jan(day)) for day in range(4, 10)] == [
        None,
        # Half a holiday, and something on top
        {"kind": "holiday", "name": "Eve", "minutes": 340},
        {"kind": "holiday", "name": "Epiphany", "minutes": 480},
        {"kind": "time_off", "name": None, "minutes": 120},
        {"kind": "time_off", "name": None, "minutes": 480},
        # She never works on Saturday
        None,
    ]


def test_load_leaves_out_what_is_gone_or_elsewhere(ws, other_ws, ana, project, book):
    book(ana).delete()
    gone = ProjectFactory(workspace=ws, name="Gone", identifier="GONE")
    book(ana, project=gone)
    gone.deleted_at = gone.created_at
    gone.save()
    book(ana, workspace=other_ws, project=ProjectFactory(workspace=other_ws, name="Theirs", identifier="THR"))
    assert load(ws, [str(ana.id)], *WEEK)[ana.id].booked == 0


def test_load_counts_only_the_days_asked_for(ws, ana, book):
    book(ana, first=date(2026, 12, 28), last=jan(29))
    assert load(ws, [ana.id], *WEEK)[ana.id].booked == 2400


def test_load_asks_as_often_for_two_as_for_forty(ws, person, project, book):
    people = [person(f"Person {number}", projects=[project]) for number in range(40)]
    for user in people:
        book(user)

    def queries(users):
        with CaptureQueriesContext(connection) as seen:
            load(ws, [user.id for user in users], *WEEK)
        return len(seen)

    assert queries(people[:2]) == queries(people)
