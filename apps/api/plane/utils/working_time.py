# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""How long people work on a day: their normal week, less public holidays, less time off. All in minutes."""

# Python imports
from collections import defaultdict
from datetime import date, timedelta
from uuid import UUID

# Django imports
from django.db.models import Q

# Module imports
from plane.app.permissions import ROLE
from plane.db.models import Holiday, HolidayCalendar, WorkingHours, WorkingHoursState, WorkspaceMember
from plane.utils import registry

# Monday to Friday, eight hours each, until someone fills in something else
NORMAL_WEEK = [480] * 5 + [0] * 2


def _key(user_id) -> UUID:
    return user_id if isinstance(user_id, UUID) else UUID(str(user_id))


def _monday(day):
    return day - timedelta(days=day.weekday())


def minutes_of(row: WorkingHours | None, day: date) -> int:
    """What this row says about a day. A list of 14 repeats every two weeks, from the week it starts in."""
    if row is None:
        return NORMAL_WEEK[day.weekday()]
    second = len(row.minutes) == 14 and (_monday(day) - _monday(row.starts_on)).days // 7 % 2
    return row.minutes[day.weekday() + (7 if second else 0)]


class WorkCalendar:
    """The time of these people from ``first`` to ``last``.

    Making one loads everything, in four queries and one more per entry of ``registry.ABSENCES``. After that the
    methods ask nothing, so call them as often as you like. Guests and people who were never in the workspace have
    0 everywhere. Ask only about days between ``first`` and ``last``.

    ``absences=False`` leaves time off out. Whoever counts time off needs that, or they'd ask themselves.
    """

    def __init__(self, workspace, user_ids, first: date, last: date, *, absences=True):
        ids = {_key(user_id) for user_id in user_ids}
        # Someone who left keeps the hours they had
        self._team = set(
            WorkspaceMember.objects.filter(
                workspace=workspace, member_id__in=ids, role__gte=ROLE.MEMBER.value
            ).values_list("member_id", flat=True)
        )
        # Newest first. The key None has the workspace's own hours
        self._rows = defaultdict(list)
        rows = WorkingHours.objects.filter(
            Q(user_id__in=self._team) | Q(user=None),
            workspace=workspace,
            state=WorkingHoursState.CONFIRMED,
            starts_on__lte=last,
        )
        for row in rows.select_related("calendar").order_by("-starts_on"):
            self._rows[row.user_id].append(row)
        self._default = (
            HolidayCalendar.objects.filter(workspace=workspace, is_default=True).values_list("id", flat=True).first()
        )
        used = {row.calendar_id for rows in self._rows.values() for row in rows if row.calendar_id}
        self._holidays = {
            (day.calendar_id, day.date): day
            for day in Holiday.objects.filter(
                calendar_id__in=used | {self._default}, date__range=(first, last), is_removed=False
            )
        }
        # Every date that is a holiday for someone here, in order
        self.holiday_dates = sorted({day for _, day in self._holidays})
        self._away = defaultdict(int)
        for absences_of in registry.load(registry.ABSENCES) if absences else ():
            for (user_id, day), minutes in absences_of(workspace.id, list(self._team), first, last).items():
                self._away[user_id, day] += minutes

    def _latest(self, key, day) -> WorkingHours | None:
        return next((row for row in self._rows.get(key, ()) if row.starts_on <= day), None)

    def row(self, user_id, day: date) -> WorkingHours | None:
        """The hours that count for someone on a day: their own, or else the workspace's."""
        own = self._latest(_key(user_id), day)
        return own if own and own.minutes is not None else self._latest(None, day)

    def calendar_row(self, user_id, day: date) -> WorkingHours | None:
        """The row that says which holidays they have. With everyone's hours they can still have an own one."""
        own = self._latest(_key(user_id), day)
        return own if own and (own.minutes is not None or own.calendar_id) else self._latest(None, day)

    def calendar_id(self, user_id, day: date) -> UUID | None:
        """The holiday calendar they follow."""
        row = self.calendar_row(user_id, day)
        if row and row.calendar and row.calendar.deleted_at is None:
            return row.calendar_id
        return self._default

    def holiday_row(self, user_id, day: date) -> Holiday | None:
        if _key(user_id) not in self._team:
            return None
        return self._holidays.get((self.calendar_id(user_id, day), day))

    def holiday(self, user_id, day: date) -> str | None:
        """The name of the public holiday, a half one included."""
        row = self.holiday_row(user_id, day)
        return row.name if row else None

    def normal(self, user_id, day: date) -> int:
        """Their normal week, whatever else is on that day."""
        return minutes_of(self.row(user_id, day), day) if _key(user_id) in self._team else 0

    def working(self, user_id, day: date) -> int:
        """Their normal day less public holidays. A half holiday takes half of it."""
        normal = self.normal(user_id, day)
        holiday = self.holiday_row(user_id, day) if normal else None
        if holiday is None:
            return normal
        return normal // 2 if holiday.is_half_day else 0

    def away(self, user_id, day: date) -> int:
        """Their approved time off."""
        return self._away.get((_key(user_id), day), 0)

    def room(self, user_id, day: date) -> int:
        """What's left to plan: working less away, never below 0."""
        return max(0, self.working(user_id, day) - self.away(user_id, day))


def minutes_on(user, workspace, day: date) -> int:
    """How long someone works on one day, less public holidays. For many days or people, make a ``WorkCalendar``."""
    return WorkCalendar(workspace, [user.id], day, day, absences=False).working(user.id, day)
