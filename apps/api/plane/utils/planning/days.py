# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""The hours of the plan. This is the one place that turns a booking into minutes per day.

Hours fall on days with room only: the person's normal week, less public holidays, less approved time off. Everything
that shows, adds up or compares booked hours asks ``booking_days`` or ``load``.
"""

# Python imports
from collections import defaultdict
from collections.abc import Iterable
from dataclasses import dataclass
from datetime import date, timedelta
from uuid import UUID

# Module imports
from plane.app.permissions import ROLE
from plane.db.models import Booking, BookingDivide, Placeholder, WorkspaceMember
from plane.utils.working_time import WorkCalendar

# A full day of a placeholder whose hours nobody filled in
PLACEHOLDER_DAY = 8 * 60
WORKDAYS = 5


def each_day(first: date, last: date) -> list[date]:
    return [first + timedelta(days=number) for number in range((last - first).days + 1)]


def spread(total: int, count: int) -> list[int]:
    """Divide minutes evenly. What doesn't divide goes on the first ones."""
    each, rest = divmod(total, count)
    return [each + 1] * rest + [each] * (count - rest)


def team_members(workspace):
    """Who can be booked: active members and admins. No guests and no bots."""
    return WorkspaceMember.objects.filter(
        workspace=workspace,
        role__gte=ROLE.MEMBER.value,
        is_active=True,
        member__is_active=True,
        member__is_bot=False,
    )


class PlanCalendar:
    """The room of people and placeholders from ``first`` to ``last``.

    Making one loads everything. After that it asks nothing, and each day is worked out once. Guests and people who
    left have no room. Ask only about days between ``first`` and ``last``.
    """

    def __init__(self, workspace, first: date, last: date, *, user_ids=(), placeholders: Iterable[Placeholder] = ()):
        self.first, self.last = first, last
        team = set(team_members(workspace).filter(member_id__in=set(user_ids)).values_list("member_id", flat=True))
        self._work = WorkCalendar(workspace, team, first, last)
        self._placeholder_weeks = {
            row.id: spread(row.minutes_per_week, WORKDAYS) if row.minutes_per_week else [PLACEHOLDER_DAY] * WORKDAYS
            for row in placeholders
        }
        self._team = team
        self._rooms = {}

    def room(self, who: Booking | UUID, day: date) -> int:
        """Minutes to plan on a day, for the one a booking is for, or for the id of a person or placeholder."""
        key = (who.user_id or who.placeholder_id) if isinstance(who, Booking) else who
        if (key, day) not in self._rooms:
            self._rooms[key, day] = self._find_room(key, day)
        return self._rooms[key, day]

    def _find_room(self, key, day):
        if key in self._team:
            return self._work.room(key, day)
        week = self._placeholder_weeks.get(key, ())
        return week[day.weekday()] if day.weekday() < len(week) else 0

    def off(self, user_id: UUID, day: date) -> dict | None:
        """What takes room from a normal day. A holiday is named, time off never says why."""
        missing = self._work.normal(user_id, day) - self.room(user_id, day) if user_id in self._team else 0
        if not missing:
            return None
        holiday = self._work.holiday(user_id, day)
        return {"kind": "holiday" if holiday else "time_off", "name": holiday, "minutes": missing}

    def is_away(self, user_id: UUID | None, day: date) -> bool:
        """A day they'd work, if time off didn't take all of it."""
        return user_id in self._team and self._work.working(user_id, day) > 0 and self.room(user_id, day) == 0


def calendar_for(workspace, bookings, first: date, last: date, *, user_ids=(), placeholders=()) -> PlanCalendar:
    """The calendar to read these bookings with.

    It reaches from the first to the last day of all of them, also outside of what's asked for: a total falls on
    all of its days, and has to show the same hours in every span.
    """
    known = {row.id: row for row in placeholders}
    missing = {row.placeholder_id for row in bookings if row.placeholder_id} - set(known)
    if missing:
        known.update({row.id: row for row in Placeholder.objects.filter(workspace=workspace, id__in=missing)})
    return PlanCalendar(
        workspace,
        min([first, *(row.first_day for row in bookings)]),
        max([last, *(row.last_day for row in bookings)]),
        user_ids={*user_ids, *(row.user_id for row in bookings if row.user_id)},
        placeholders=known.values(),
    )


def booking_days(booking: Booking, calendar: PlanCalendar) -> list[tuple[date, int]]:
    """The whole booking, day by day. Days without room take no hours and aren't in it."""
    rooms = [(day, calendar.room(booking, day)) for day in each_day(booking.first_day, booking.last_day)]
    rooms = [(day, room) for day, room in rooms if room]
    if booking.divide == BookingDivide.FULL or not rooms:
        return rooms
    if booking.divide == BookingDivide.PER_DAY:
        return [(day, booking.minutes) for day, _ in rooms]
    parts = zip(rooms, spread(booking.minutes, len(rooms)))
    return [(day, minutes) for (day, _), minutes in parts if minutes]


def away_days(booking: Booking, calendar: PlanCalendar) -> int:
    """How many days of the booking its person is away for."""
    return sum(calendar.is_away(booking.user_id, day) for day in each_day(booking.first_day, booking.last_day))


@dataclass(frozen=True)
class Load:
    """How full someone is, in minutes. Maybe-bookings are counted apart."""

    room: int
    booked: int
    maybe: int

    @property
    def free(self) -> int:
        """Below zero is overbooked."""
        return self.room - self.booked


def load(workspace, user_ids, first: date, last: date) -> dict[UUID, Load]:
    """Room and booked time of these people from first to last, over all projects.

    For sums only. It doesn't look at who's asking, so don't show with it what the plan would hide.
    """
    ids = [UUID(str(user_id)) for user_id in user_ids]
    bookings = list(
        Booking.objects.filter(
            workspace=workspace,
            project__deleted_at__isnull=True,
            user_id__in=ids,
            first_day__lte=last,
            last_day__gte=first,
        )
    )
    calendar = calendar_for(workspace, bookings, first, last, user_ids=ids)
    sums = defaultdict(int)
    for booking in bookings:
        for day, minutes in booking_days(booking, calendar):
            if first <= day <= last:
                sums[booking.user_id, booking.is_firm] += minutes
    days = each_day(first, last)
    return {
        user_id: Load(
            room=sum(calendar.room(user_id, day) for day in days),
            booked=sums[user_id, True],
            maybe=sums[user_id, False],
        )
        for user_id in ids
    }
