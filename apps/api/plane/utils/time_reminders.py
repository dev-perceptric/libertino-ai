# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Who hears about missing hours, weeks that wait for a yes, and a timer that still runs.

Each function looks at what became due in the last four days and wasn't sent yet, so a run that fails is made up
for by the next one.
"""

# Python imports
from collections import Counter
from datetime import date, datetime, timedelta
from zoneinfo import ZoneInfo

# Django imports
from django.db import transaction
from django.db.models import Q, Sum
from django.utils import timezone

# Module imports
from plane.db.models import (
    ApprovalSetting,
    ReminderKind,
    TimeEntry,
    Timer,
    TimeReminder,
    TimeSettings,
    TimeWeek,
    Workspace,
)
from plane.utils.approvals import Approvers, is_late, today_of, waiting
from plane.utils.budget import first_day_of_week
from plane.utils.budget_periods import day_name
from plane.utils.exception_logger import log_exception
from plane.utils.modules import module_on
from plane.utils.notify import notify
from plane.utils.reporting.words import duration
from plane.utils.time_approval import KIND
from plane.utils.time_summary import clock_text
from plane.utils.time_weeks import settings_of
from plane.utils.working_time import WorkCalendar

# Below this share of someone's working hours, some are probably missing
ENOUGH = 80
# How long a message that is due can still go out. The first day counts
DAYS_TO_TELL = 4
MONDAY = 1
LONG_TIMER = timedelta(hours=10)


def days_asked_about(day: date, week_starts_on: int) -> tuple[date, date]:
    """In the first four days of a week it's about the last one. After that, about this week so far. The day itself
    has only just begun, so it doesn't count yet."""
    first = first_day_of_week(day, week_starts_on)
    if (day - first).days < 4:
        return first - timedelta(days=7), first - timedelta(days=1)
    return first, day - timedelta(days=1)


def is_missing(logged: int, room: int) -> bool:
    return logged * 100 < room * ENOUGH


def span(first: date, last: date) -> str:
    """December 14 to 20."""
    return f"{day_name(first)} to {last.day if first.month == last.month else day_name(last)}"


class Due:
    """The last time a weekly message was due in a workspace, on this weekday. Sunday is 0."""

    def __init__(self, settings, weekday: int):
        zone = ZoneInfo(settings.workspace.timezone)
        now = timezone.now().astimezone(zone)
        self.today = now.date()
        self.day = first_day_of_week(self.today, weekday)
        self.moment = datetime.combine(self.day, settings.reminder_time, tzinfo=zone)
        # At the same time on the days after, for people who were off or a run that failed
        is_time = now.time() >= settings.reminder_time
        self.is_now = is_time and (self.today - self.day).days < DAYS_TO_TELL


def each(rows, tell) -> int:
    """Add up what ``tell`` answers for each row. One that fails doesn't stop the others."""
    count = 0
    for row in rows:
        try:
            count += tell(row)
        except Exception as error:
            log_exception(error)
    return count


def missing_hours() -> int:
    """Tell people that their hours look incomplete. Answers how many heard it, as the others do."""
    rows = TimeSettings.objects.filter(reminder_weekday__isnull=False, workspace__deleted_at__isnull=True)
    return each(rows.select_related("workspace").order_by("created_at"), _missing_hours_in)


def _missing_hours_in(settings) -> int:
    workspace, due = settings.workspace, Due(settings, settings.reminder_weekday)
    if not due.is_now or not module_on(workspace.slug, "time"):
        return 0
    first, last = days_asked_about(due.day, settings.week_starts_on)
    told = _told(workspace, ReminderKind.MISSING_HOURS, first)
    members = {key: row for key, row in Approvers(workspace).members.items() if key not in told}
    if not members:
        return 0
    calendar, logged = (
        WorkCalendar(workspace, members, first, due.today),
        logged_minutes(workspace, members, first, last),
    )
    days = [first + timedelta(days=number) for number in range((last - first).days + 1)]
    zone, people = ZoneInfo(workspace.timezone), []
    for user_id, member in members.items():
        # On a day off it waits for their next working day
        if not calendar.row(user_id, due.today) or not calendar.room(user_id, due.today):
            continue
        since = member.created_at.astimezone(zone).date()
        rooms = [calendar.room(user_id, day) for day in days if day >= since and calendar.row(user_id, day)]
        if is_missing(logged[user_id], sum(rooms)):
            people.append((member.member, logged[user_id], sum(rooms)))

    def tell(row):
        person, minutes, room = row
        week = TimeWeek(workspace=workspace, user=person, first_day=first)
        return _tell_once(
            person,
            settings,
            ReminderKind.MISSING_HOURS,
            first,
            record=week,
            text_key="time_weeks.notify.missing",
            params={
                "hours": clock_text(minutes),
                "room": clock_text(room),
                "first": first.isoformat(),
                "last": last.isoformat(),
            },
            url=f"/{workspace.slug}/time/?week={first}",
            email={
                "subject": "Your week is missing some hours",
                "heading": "Your week is missing some hours",
                "body": f"You logged {duration(minutes)} of {duration(room)} for {span(first, last)}. "
                "Add the rest while you still remember it.",
                "button": "Open my week",
            },
        )

    return each(people, tell)


def logged_minutes(workspace, user_ids, first, last) -> Counter:
    """Minutes per person, with what still waits under To finish."""
    days = (first, last)
    entries = TimeEntry.objects.filter(
        workspace=workspace, user_id__in=user_ids, date__range=days, project__deleted_at__isnull=True
    )
    found = Counter(dict(entries.order_by().values_list("user_id").annotate(total=Sum("minutes"))))
    unfinished = Timer.objects.filter(
        workspace=workspace, user_id__in=user_ids, stopped_at__isnull=False, day__range=days
    )
    for user_id, seconds in unfinished.values_list("user_id", "seconds"):
        found[user_id] += seconds // 60
    return found


def weeks_to_approve() -> int:
    """On Mondays, tell approvers how many weeks wait for them, and admins about those that have waited too long."""
    on = ApprovalSetting.objects.filter(kind=KIND, is_on=True)
    rows = Workspace.objects.filter(id__in=on.values("workspace_id")).order_by("created_at")
    return each(rows, _weeks_to_approve_in)


def _weeks_to_approve_in(workspace) -> int:
    settings = settings_of(workspace)
    due = Due(settings, MONDAY)
    if not due.is_now or not module_on(workspace.slug, "time"):
        return 0
    # What came in later is for next Monday
    rows = waiting(workspace.slug, lambda approval: approval.kind == KIND and approval.created_at < due.moment)
    team, counts, people = Approvers(workspace), Counter(), {}
    for _, approval, _ in rows:
        receivers = [*team.of(approval.person), *(team.admins if is_late(approval) else [])]
        for person in {person.id: person for person in receivers}.values():
            if person.id != approval.person_id:
                people[person.id] = person
                counts[person.id] += 1
    told = _told(workspace, ReminderKind.TO_APPROVE, due.day)
    calendar = WorkCalendar(workspace, people, due.today, due.today)

    def tell(person):
        if person.id in told or (calendar.row(person.id, due.today) and not calendar.room(person.id, due.today)):
            return 0
        count = counts[person.id]
        subject = "A week is waiting for you" if count == 1 else f"{count} weeks are waiting for you"
        return _tell_once(
            person,
            settings,
            ReminderKind.TO_APPROVE,
            due.day,
            record=TimeWeek(workspace=workspace, user=person, first_day=due.day),
            text_key="time_weeks.notify.to_approve",
            params={"count": count},
            url=f"/{workspace.slug}/approvals/",
            email={
                "subject": subject,
                "heading": subject,
                "body": f"Approve {'it' if count == 1 else 'them'}, or send single entries back with a note.",
                "button": "Open approvals",
            },
        )

    return each(people.values(), tell)


def running_timers_to_check() -> int:
    """Ask people whose timer has run for ten hours whether they forgot it. Once for each stretch."""
    long = Timer.objects.filter(
        Q(issue__isnull=True) | Q(issue__deleted_at__isnull=True),
        Q(project__isnull=True) | Q(project__deleted_at__isnull=True),
        stopped_at__isnull=True,
        reminded_at__isnull=True,
        running_since__lte=timezone.now() - LONG_TIMER,
        workspace__deleted_at__isnull=True,
    )
    return each(long.select_related("user", "workspace").order_by("running_since"), _check_timer)


def _check_timer(timer) -> int:
    person, workspace = timer.user, timer.workspace
    if not module_on(workspace.slug, "time"):
        return 0
    today = today_of(person)
    calendar = WorkCalendar(workspace, [person.id], today, today)
    if calendar.row(person.id, today) and not calendar.room(person.id, today):
        return 0
    with transaction.atomic():
        # Also stops a second run at the same moment, and leaves one alone that was paused just now
        same = Timer.objects.filter(pk=timer.pk, running_since=timer.running_since, reminded_at__isnull=True)
        if not same.update(reminded_at=timezone.now()):
            return 0
        started = f"{timer.running_since.astimezone(_zone_of(person)):%H:%M}"
        notify(
            [person],
            workspace=workspace,
            module="time",
            record=timer,
            text_key="time_weeks.notify.timer",
            params={"time": started},
            url=f"/{workspace.slug}/time/?stop=1",
            email={
                "subject": "Your timer is still running",
                "heading": "Your timer is still running",
                "body": f"It started at {started}. Stop it, and pick the time you really finished.",
                "button": "Stop the timer",
            },
        )
    return 1


def _zone_of(person) -> ZoneInfo:
    try:
        return ZoneInfo(person.user_timezone)
    except (ValueError, KeyError):
        return ZoneInfo("UTC")


def _told(workspace, kind, first_day) -> set:
    rows = TimeReminder.objects.filter(workspace=workspace, kind=kind, first_day=first_day)
    return set(rows.values_list("user_id", flat=True))


def _tell_once(person, settings, kind, first_day, *, record, **message) -> int:
    """Send it, and write down that it went out in the same transaction."""
    with transaction.atomic():
        _, is_new = TimeReminder.objects.get_or_create(
            workspace=settings.workspace, user=person, kind=kind, first_day=first_day
        )
        if not is_new:
            return 0
        notify([person], workspace=settings.workspace, module="time", record=record, **message)
    return 1
