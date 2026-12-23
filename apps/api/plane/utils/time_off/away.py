# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""How much of each day time off takes, and who is away."""

# Python imports
from collections import defaultdict
from collections.abc import Iterable, Iterator
from datetime import date, timedelta
from decimal import Decimal
from uuid import UUID

# Django imports
from django.db.models import OuterRef, Q, Subquery

# Module imports
from plane.db.models import TimeOff, TimeOffState, TimeOffType, TimeOffUnit, Workspace
from plane.utils.approvals import today_of
from plane.utils.modules import module_on
from plane.utils.time_off.count import NOTHING, part_of
from plane.utils.working_time import WorkCalendar

ONE_DAY = timedelta(days=1)


def _later_absences(first_day, **whose):
    """Approved absences of someone that start after this day, the next one first."""
    rows = TimeOff.objects.filter(
        **whose, state=TimeOffState.APPROVED, kind__type=TimeOffType.AWAY, first_day__gt=first_day
    )
    return rows.order_by("first_day").values("first_day")[:1]


def time_off_rows(workspace_id):
    """Time off with what's needed to count it. An open sick day stops where other time off begins."""
    later = _later_absences(
        OuterRef("first_day"), workspace_id=OuterRef("workspace_id"), person_id=OuterRef("person_id")
    )
    return (
        TimeOff.objects.filter(workspace_id=workspace_id)
        .select_related("person__avatar_asset", "kind")
        .annotate(next_absence=Subquery(later))
    )


def between(first: date, last: date) -> Q:
    """Time off that touches these days. An open sick day runs on."""
    return Q(first_day__lte=last) & (Q(last_day__gte=first) | Q(last_day=None))


def counted_until(row: TimeOff, today: date) -> date:
    """The last day that counts. For an open sick day that's today, or the day before other time off begins."""
    if row.last_day:
        return row.last_day
    if not hasattr(row, "next_absence"):
        found = _later_absences(row.first_day, workspace_id=row.workspace_id, person_id=row.person_id).first()
        row.next_absence = found and found["first_day"]
    until = min(today, row.next_absence - ONE_DAY) if row.next_absence else today
    return max(row.first_day, until)


def days_of(row: TimeOff, today: date) -> Iterator[date]:
    day, last = row.first_day, counted_until(row, today)
    while day <= last:
        yield day
        day += ONE_DAY


def minutes_off(row: TimeOff, day: date, calendar: WorkCalendar, today: date) -> int:
    """How long someone would have worked on a day of their time off."""
    part = part_of(row.first_day, counted_until(row, today), row.first_is_half, row.last_is_half, day)
    working = calendar.working(row.person_id, day) if part else 0
    if row.minutes is not None:
        return min(row.minutes, working)
    return int(working * part)


def amount_on(row: TimeOff, day: date, calendar: WorkCalendar, today: date) -> Decimal:
    """What one day costs, in days or hours, as the kind counts. A half public holiday leaves half a day."""
    minutes = minutes_off(row, day, calendar, today)
    if not minutes:
        return NOTHING
    if row.kind.unit == TimeOffUnit.HOURS:
        return Decimal(minutes) / 60
    # Rounded, so half of an odd number of minutes is still half a day
    return (Decimal(minutes) / calendar.normal(row.person_id, day)).quantize(Decimal("0.01"))


def amount_of(row: TimeOff, calendar: WorkCalendar, today: date) -> Decimal:
    return sum((amount_on(row, day, calendar, today) for day in days_of(row, today)), NOTHING)


def calendar_for(workspace, rows: Iterable[TimeOff], user_ids=(), extra_days=0) -> WorkCalendar | None:
    """The working time around these requests, without what other time off takes from it. None without any."""
    rows = list(rows)
    if not rows:
        return None
    # An open one can run until today, wherever that is
    last = max(row.last_day or max(row.first_day, today_of(row.person)) for row in rows)
    ids = {row.person_id for row in rows} | set(user_ids)
    first = min(row.first_day for row in rows)
    return WorkCalendar(workspace, ids, first, last + timedelta(days=extra_days), absences=False)


def minutes_by_day(rows: Iterable[TimeOff], calendar: WorkCalendar, first: date, last: date) -> dict:
    """What these requests take from each day, by person and day. Days without work are left out."""
    taken = defaultdict(int)
    for row in rows:
        today = today_of(row.person)
        for day in days_of(row, today):
            if first <= day <= last and (minutes := minutes_off(row, day, calendar, today)):
                taken[row.person_id, day] += minutes
    return dict(taken)


def absences(workspace_id, user_ids, first: date, last: date) -> dict[tuple[UUID, date], int]:
    """What approved time off takes from the plan. ``WorkCalendar`` asks this through ``registry.ABSENCES``."""
    slug = Workspace.objects.filter(pk=workspace_id).values_list("slug", flat=True).first()
    if slug is None or not module_on(slug, "time_off"):
        return {}
    rows = list(
        time_off_rows(workspace_id).filter(
            between(first, last), person_id__in=user_ids, state=TimeOffState.APPROVED, kind__type=TimeOffType.AWAY
        )
    )
    if not rows:
        return {}
    calendar = WorkCalendar(workspace_id, {row.person_id for row in rows}, first, last, absences=False)
    return minutes_by_day(rows, calendar, first, last)
