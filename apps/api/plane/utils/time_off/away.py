# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""How much of each day time off takes, who is away, and what is due then."""

# Python imports
from collections import defaultdict
from collections.abc import Iterable, Iterator
from datetime import date, timedelta
from decimal import Decimal
from typing import NamedTuple
from uuid import UUID

# Django imports
from django.contrib.postgres.expressions import ArraySubquery
from django.db.models import OuterRef, Q, QuerySet
from django.db.models.functions import JSONObject

# Module imports
from plane.app.permissions import visible_issue_q
from plane.db.models import (
    Issue,
    StateGroup,
    TimeOff,
    TimeOffApprovedAs,
    TimeOffKind,
    TimeOffState,
    TimeOffType,
    TimeOffUnit,
    User,
    Workspace,
)
from plane.utils.api import person_data
from plane.utils.approvals import today_of
from plane.utils.client_portal import person_name
from plane.utils.modules import module_on
from plane.utils.time_off.access import Reader
from plane.utils.time_off.count import NOTHING, WHOLE, part_of
from plane.utils.working_time import WorkCalendar

ONE_DAY = timedelta(days=1)
# How far to look for the day someone is back, and for days that touch the ones asked for
LOOK_AROUND = timedelta(days=60)
# How long time off can be
LONGEST = timedelta(days=366)


class Days(NamedTuple):
    """The days of another absence, as they matter to a sick day around them."""

    first_day: date
    last_day: date
    first_is_half: bool
    last_is_half: bool
    minutes: int | None


def _later_absences(first_day, **whose):
    """The days of someone's approved absences that start after this day."""
    rows = TimeOff.objects.filter(
        **whose, state=TimeOffState.APPROVED, kind__type=TimeOffType.AWAY, first_day__gt=first_day
    )
    return rows.order_by("first_day").values(days=JSONObject(**{field: field for field in Days._fields}))


def time_off_rows(workspace_id=None):
    """Time off with what's needed to count it. Sick days go on around other time off that begins later.

    Without a workspace, filter by ids you know are from one.
    """
    later = _later_absences(
        OuterRef("first_day"), workspace_id=OuterRef("workspace_id"), person_id=OuterRef("person_id")
    )
    return (
        TimeOff.objects.filter(**({"workspace_id": workspace_id} if workspace_id else {}))
        .select_related("person__avatar_asset", "kind", "workspace", "file")
        .annotate(later_absences=ArraySubquery(later))
    )


def between(first: date, last: date) -> Q:
    """Time off that touches these days. An open sick day runs on."""
    return Q(first_day__lte=last) & (Q(last_day__gte=first) | Q(last_day=None))


def counted_until(row: TimeOff, today: date) -> date:
    """The last day that counts. For an open sick day that's today: only the person says when it ends."""
    return row.last_day or max(row.first_day, today)


def makes_room(row: TimeOff) -> bool:
    """Sick days from the button keep their own days, less what other time off takes that began later."""
    return row.last_day is None or row.approved_as == TimeOffApprovedAs.SICK


def _days(values: dict) -> Days:
    """From JSON, which has dates as text."""
    first, last = values["first_day"], values["last_day"]
    dates = {"first_day": date.fromisoformat(first), "last_day": date.fromisoformat(last) if last else date.max}
    return Days(**{**values, **dates})


def _later(row: TimeOff) -> list[Days]:
    if not hasattr(row, "_later_days"):
        found = getattr(row, "later_absences", None)
        if found is None:
            rows = _later_absences(row.first_day, workspace_id=row.workspace_id, person_id=row.person_id)
            found = rows.values_list("days", flat=True)
        row._later_days = [_days(values) for values in found]
    return row._later_days


def _minutes_of(days: TimeOff | Days, last_day: date, day: date, working: int) -> int:
    part = part_of(days.first_day, last_day, days.first_is_half, days.last_is_half, day)
    return min(days.minutes, working) if part and days.minutes is not None else int(working * part)


def days_of(row: TimeOff, today: date) -> Iterator[date]:
    day, last = row.first_day, counted_until(row, today)
    while day <= last:
        yield day
        day += ONE_DAY


def minutes_off(row: TimeOff, day: date, calendar: WorkCalendar, today: date) -> int:
    """How long someone would have worked on a day of their time off."""
    last_day = counted_until(row, today)
    working = calendar.working(row.person_id, day) if row.first_day <= day <= last_day else 0
    minutes = _minutes_of(row, last_day, day, working)
    if minutes and makes_room(row):
        others = sum(_minutes_of(later, later.last_day, day, working) for later in _later(row))
        return max(0, min(minutes, working - others))
    return minutes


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


def is_absence(row: TimeOff) -> bool:
    """Approved, and not somewhere else at work."""
    return row.state == TimeOffState.APPROVED and row.kind.type == TimeOffType.AWAY


def span(row: TimeOff, calendar: WorkCalendar, today: date) -> tuple[date, date, bool, bool]:
    """The days of a request in halves. A few hours count as half a day, and more as all of it."""
    first_is_half = row.first_is_half
    if row.minutes is not None:
        first_is_half = row.minutes * 2 <= calendar.working(row.person_id, row.first_day)
    return row.first_day, counted_until(row, today), first_is_half, row.last_is_half


def _in_one(spans: list[tuple], day: date) -> bool:
    """Whether these days together take all of a day."""
    return sum((part_of(*days, day) for days in spans), NOTHING) >= WHOLE


def _touch(calendar: WorkCalendar, user_id, until: date, first_day: date) -> bool:
    """Whether there's no working time between two absences."""
    day = until + ONE_DAY
    while day < first_day:
        if calendar.working(user_id, day):
            return False
        day += ONE_DAY
    return True


def _groups(rows: Iterable[TimeOff], calendar: WorkCalendar) -> Iterator[list[TimeOff]]:
    """Absences of one person that follow each other. Colleagues get them as one, so they can't see a seam."""
    group, until = [], date.min
    for row in sorted(rows, key=lambda row: row.first_day):
        if group and not _touch(calendar, row.person_id, until, row.first_day):
            yield group
            group = []
        until = max(until, counted_until(row, today_of(row.person)))
        group.append(row)
    if group:
        yield group


def back_on(calendar: WorkCalendar, taken: dict, user_id, day: date) -> date | None:
    """The first day after this one on which they work again."""
    for number in range(1, LOOK_AROUND.days + 1):
        following = day + timedelta(days=number)
        if calendar.working(user_id, following) > taken.get((user_id, following), 0):
            return following
    return None


def kind_ref(kind: TimeOffKind) -> dict[str, str]:
    """What a kind is called. A preset without a name is named by the app, in the reader's language."""
    return {"preset": kind.preset, "name": kind.name}


def is_shown_elsewhere(kind: TimeOffKind) -> bool:
    """Working somewhere else, and everyone may know where."""
    return kind.type == TimeOffType.REMOTE and not kind.is_private


def _line(group: list[TimeOff], calendar, taken: dict, first: date, last: date, *, unsure=None) -> dict | None:
    """What a calendar shows of absences that follow each other. None if they're outside these days.

    ``unsure`` is for who may read them in full: whether the person is sick without an end. Without it, days that
    last until today look the same to colleagues, sick or not, and name no day back.
    """
    person, kind = group[0].person, group[0].kind
    today = today_of(person)
    newest = max(group, key=lambda row: counted_until(row, today))
    first_day, until = group[0].first_day, counted_until(newest, today)
    if first_day > last or until < first:
        return None
    spans = [span(row, calendar, today) for row in group]
    is_away = kind.type == TimeOffType.AWAY
    in_full = unsure is not None
    knows_back = until != today or unsure is False
    return {
        "person": person_data(person),
        "first_day": first_day,
        "last_day": None if in_full and newest.last_day is None else until,
        "first_is_half": not _in_one(spans, first_day),
        "last_is_half": until != first_day and not _in_one(spans, until),
        "away": is_away,
        "back_on": back_on(calendar, taken, person.id, until) if is_away and knows_back else None,
        **({} if is_away else {"where": kind_ref(kind)}),
    }


def who_is_away(workspace, reader: Reader | None, first: date, last: date, user_ids=None) -> list[dict]:
    """Who isn't there or works elsewhere on these days. Without a reader, as any colleague may see it.

    Whoever decides for someone, and the person, also gets ``request_id``, ``state`` and ``kind``, each request on its
    own, and the ones that wait. An open sick day has no ``last_day`` for them. For colleagues it ends today. Nothing
    that ends today has a day back for them, so they never learn that it was sickness.
    """
    rows = time_off_rows(workspace.id).filter(
        # Later ones count too, since they can put off the day someone is back
        between(first - LOOK_AROUND, last + LONGEST + LOOK_AROUND),
        state__in=(TimeOffState.APPROVED, TimeOffState.WAITING),
        person__is_active=True,
        person__member_workspace__workspace=workspace,
        person__member_workspace__is_active=True,
        person__member_workspace__deleted_at__isnull=True,
    )
    if user_ids is not None:
        rows = rows.filter(person_id__in=user_ids)
    rows = list(rows)
    calendar = calendar_for(workspace, rows, extra_days=LOOK_AROUND.days)
    if calendar is None:
        return []
    taken = minutes_by_day(filter(is_absence, rows), calendar, date.min, date.max)
    by_person = defaultdict(list)
    for row in rows:
        by_person[row.person_id].append(row)

    found = []
    for own in by_person.values():
        known = [row for row in own if reader and reader.sees(row)]
        unsure = any(row.last_day is None for row in own if is_absence(row))
        for row in known:
            if line := _line([row], calendar, taken, first, last, unsure=unsure):
                found.append({**line, "request_id": str(row.id), "state": row.state, "kind": kind_data(row.kind)})
        rest = [row for row in own if row not in known and row.state == TimeOffState.APPROVED]
        elsewhere = [[row] for row in rest if is_shown_elsewhere(row.kind)]
        for group in (*_groups(filter(is_absence, rest), calendar), *elsewhere):
            if line := _line(group, calendar, taken, first, last):
                found.append(line)
    return sorted(found, key=lambda line: (line["first_day"], line["person"]["name"].lower()))


def kind_data(kind: TimeOffKind) -> dict[str, str]:
    """What everyone may know about a kind they can ask for."""
    return {
        "id": str(kind.id),
        **kind_ref(kind),
        "color": kind.color,
        "icon": kind.icon,
        "type": kind.type,
        "unit": kind.unit,
    }


def others_away(workspace, first: date, last: date) -> list[dict]:
    """Who isn't there on these days, as any colleague may see it."""
    lines = who_is_away(workspace, None, first, last)
    return [{key: line[key] for key in ("person", "first_day", "last_day")} for line in lines if line["away"]]


def open_work(workspace) -> QuerySet[Issue]:
    """Work items that aren't finished, in projects that are still there."""
    return Issue.issue_objects.filter(workspace=workspace, project__deleted_at__isnull=True).exclude(
        state__group__in=(StateGroup.COMPLETED, StateGroup.CANCELLED)
    )


def assigned_to(items: QuerySet[Issue], people) -> QuerySet[Issue]:
    return items.filter(issue_assignee__assignee__in=people, issue_assignee__deleted_at__isnull=True)


def work_due(person: User, workspace, first: date, last: date) -> QuerySet[Issue]:
    """Unfinished work of someone that is due on these days."""
    items = assigned_to(open_work(workspace), [person.id]).filter(target_date__range=(first, last))
    return items.select_related("project__project_lead").order_by("target_date", "created_at")


def work_data(items: QuerySet[Issue], reader: User) -> dict:
    """Work items as this reader may see them. Those in projects they can't open are only counted."""
    items = list(items)
    # One more query, since visible_issue_q can find an item twice
    visible = set(
        Issue.objects.filter(visible_issue_q(reader), id__in=[item.id for item in items]).values_list("id", flat=True)
    )
    shown = [item for item in items if item.id in visible]
    return {
        "items": [
            {
                "id": str(item.id),
                "project_id": str(item.project_id),
                "key": f"{item.project.identifier}-{item.sequence_id}",
                "name": item.name,
                "due": item.target_date,
                "lead": person_name(item.project.project_lead) or None,
            }
            for item in shown
        ],
        "hidden": len(items) - len(shown),
    }
