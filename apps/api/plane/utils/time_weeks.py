# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""The weeks of a workspace: when they start, what's in one, and how far it is."""

# Python imports
from collections import Counter
from datetime import date, timedelta

# Django imports
from django.db.models import Q

# Module imports
from plane.db.models import BudgetState, EntryApproval, TimeEntry, TimeSettings, TimeWeek, WeekState
from plane.utils.approvals import Approvers, today_of
from plane.utils.budget import first_day_of_week
from plane.utils.client_portal import person_name
from plane.utils.modules import module_on
from plane.utils.time_locks import approval_is_on, lock_data, locks_for
from plane.utils.time_tracking import (
    admin_project_ids,
    running_timers,
    team_project_ids,
    unfinished_timers,
    work_item_label,
)
from plane.utils.working_time import WorkCalendar

# What needs attention most comes first
BY_ATTENTION = (EntryApproval.SENT_BACK, EntryApproval.WAITING, EntryApproval.OPEN, EntryApproval.APPROVED)


def settings_of(workspace) -> TimeSettings:
    """How this workspace deals with weeks. Not saved yet when nobody changed anything."""
    return TimeSettings.objects.filter(workspace=workspace).first() or TimeSettings(workspace=workspace)


def week_of(day: date, workspace) -> tuple[date, date]:
    """The first and last day of the week ``day`` is in."""
    first = first_day_of_week(day, settings_of(workspace).week_starts_on)
    return first, first + timedelta(days=6)


def days_of(first_day: date) -> list[date]:
    return [first_day + timedelta(days=number) for number in range(7)]


def hours_are_set(workspace, user_ids) -> dict:
    """Whether someone filled in the working hours that count for each of these people. Without them there's nothing
    to compare their time with."""
    today = date.today()
    calendar = WorkCalendar(workspace, user_ids, today, today)
    return {user_id: calendar.row(user_id, today) is not None for user_id in user_ids}


def short_days(days, today: date) -> list[date]:
    """The days with little time: less than half of that day's working hours.

    ``days`` are a date, its minutes and its working minutes. Without working hours that's None, and then only a
    Monday to Friday with nothing is short. Days still to come never are.
    """
    return [
        day
        for day, minutes, room in days
        if day <= today and (minutes * 2 < room if room is not None else not minutes and day.weekday() < 5)
    ]


def state_of(approvals: Counter, *, is_asked: bool, was_approved: bool) -> str:
    """How far a week is, from how many entries it has in each state. The first that fits wins.

    ``is_asked``: a request waits. ``was_approved``: the last answer was a yes, which is all an empty week has.
    """
    if is_asked or approvals[EntryApproval.WAITING]:
        return WeekState.SENT
    if approvals[EntryApproval.SENT_BACK]:
        return WeekState.SENT_BACK
    if approvals[EntryApproval.OPEN] or (not approvals.total() and not was_approved):
        return WeekState.OPEN
    return WeekState.APPROVED


def week_entries(user_id, workspace, first_day: date):
    """Everything someone logged in this week, also in projects they left."""
    return TimeEntry.objects.filter(
        workspace=workspace,
        user_id=user_id,
        date__range=(first_day, first_day + timedelta(days=6)),
        project__deleted_at__isnull=True,
    )


def item_of(entry):
    """The work item, unless it was deleted. Its name stays on the entry."""
    return entry.issue if entry.issue and entry.issue.deleted_at is None else None


class Days:
    """The working time of one person per day of a week. None where nobody filled in their hours."""

    def __init__(self, user_id, workspace, first_day, calendar=None):
        self.user_id = user_id
        self.dates = days_of(first_day)
        self.calendar = calendar or WorkCalendar(workspace, [user_id], self.dates[0], self.dates[-1])

    def room(self, day) -> int | None:
        return self.calendar.room(self.user_id, day) if self.calendar.row(self.user_id, day) else None

    @property
    def total(self) -> int | None:
        rooms = [room for day in self.dates if (room := self.room(day)) is not None]
        return sum(rooms) if rooms else None

    def data(self, minutes: Counter) -> list[dict]:
        """``minutes`` are what's logged by date."""
        return [
            {
                "date": day,
                "minutes": minutes[day],
                "room_minutes": self.room(day),
                "holiday": self.calendar.holiday(self.user_id, day),
                "away_minutes": self.calendar.away(self.user_id, day),
            }
            for day in self.dates
        ]


class Grid:
    """One person's week as a table of work and days, for ``reader``.

    ``is_admin``: the reader runs the workspace. Whether they may read it at all is up to the caller.
    """

    def __init__(self, user, workspace, first_day: date, reader, *, is_admin: bool):
        self.user, self.workspace, self.first_day, self.reader = user, workspace, first_day, reader
        self.is_admin = is_admin
        self.is_own = user == reader
        self.has_lines = module_on(workspace.slug, "budgets")

    def data(self) -> dict:
        user, workspace, first_day = self.user, self.workspace, self.first_day
        entries = list(
            week_entries(user.id, workspace, first_day)
            .select_related("issue__project", "project", "workspace", "user", "approved_by", "service__budget")
            .order_by("created_at", "id")
        )
        days, today = Days(user.id, workspace, first_day), today_of(user)
        minutes = Counter()
        for entry in entries:
            minutes[entry.date] += entry.minutes
        shown = days.data(minutes)
        # Without working hours there's no room to say so, but a holiday or a day off is still free
        to_check = [
            (day["date"], day["minutes"], day["room_minutes"])
            for day in shown
            if day["room_minutes"] is not None or not (day["holiday"] or day["away_minutes"])
        ]
        asks_approval = approval_is_on(workspace.id)
        week = (
            TimeWeek.objects.filter(workspace=workspace, user=user, first_day=first_day)
            .select_related("decided_by")
            .first()
        )
        can_edit = self.is_own or self.is_admin
        return {
            "user_id": str(user.id),
            "first_day": first_day,
            "last_day": first_day + timedelta(days=6),
            "today": today,
            "state": self.state(week, entries, asks_approval),
            "week_id": str(week.id) if week else None,
            "asks_approval": asks_approval,
            "can_edit": can_edit,
            "decided_by": person_name(week.decided_by) if week and week.decided_by else None,
            "decided_at": week.decided_at if week else None,
            "sent_at": week.sent_at if week else None,
            # Who looks at it once it's sent
            "waits_for": [person_name(approver) for approver in Approvers(workspace).of(user)]
            if asks_approval and self.is_own
            else [],
            "total_minutes": minutes.total(),
            "room_minutes": days.total,
            "days": shown,
            "rows": self.rows(entries),
            "suggested_rows": self.suggested_rows() if can_edit and not entries else [],
            "check": {
                "short_days": short_days(to_check, today),
                # What isn't saved yet is only for its owner
                "timer_is_running": self.is_own
                and running_timers(user, workspace.slug).filter(running_since__isnull=False).exists(),
                "unfinished": unfinished_timers(user, workspace.slug)
                .filter(day__range=(days.dates[0], days.dates[-1]))
                .count()
                if self.is_own
                else 0,
            },
        }

    def state(self, week, entries, asks_approval) -> str:
        if week:
            return week.state
        if asks_approval and is_from_before(self.workspace, self.first_day):
            return WeekState.APPROVED
        return WeekState.OPEN

    def rows(self, entries) -> list[dict]:
        locks = locks_for(entries, self.reader)
        reachable = None if self.is_admin else team_project_ids(self.reader, self.workspace.slug)
        editable = None if self.is_admin else admin_project_ids(self.reader, self.workspace.slug)
        rows = {}
        for entry in entries:
            row = self.row(entry, knows_name=not self.is_own or reachable is None or entry.project_id in reachable)
            row = rows.setdefault(row["key"], {**row, "minutes": 0, "cells": {}})
            # An approver also reads hours in projects they aren't in, and can't open those
            row["can_open"] = reachable is None or entry.project_id in reachable
            row["minutes"] += entry.minutes
            cell = row["cells"].setdefault(entry.date.isoformat(), {"minutes": 0, "approval": "", "entries": []})
            cell["minutes"] += entry.minutes
            cell["entries"].append(
                {
                    "id": str(entry.id),
                    "minutes": entry.minutes,
                    "billable_minutes": entry.billable_minutes,
                    "is_billable": entry.is_billable,
                    "note": entry.note,
                    "approval": entry.approval,
                    "sent_back_note": entry.sent_back_note,
                    "locked": lock_data(locks.get(entry.id)),
                    # Hours in a project someone left stay as they are
                    "can_edit": self.is_admin
                    or entry.project_id in editable
                    or (self.is_own and entry.project_id in reachable),
                }
            )
        for row in rows.values():
            for cell in row["cells"].values():
                states = {entry["approval"] for entry in cell["entries"]}
                cell["approval"] = next(state.value for state in BY_ATTENTION if state in states)
        return sorted(rows.values(), key=in_order)

    def row(self, entry, knows_name=True) -> dict:
        """What a row is about: a project, a work item and a line. Someone who left the project reads what the work
        was called when they logged their time."""
        item, line = item_of(entry), entry.service if self.has_lines else None
        label = work_item_label(item) if item and knows_name else entry.work_item
        return {
            "key": f"{entry.project_id}:{item.id if item else label}:{line.id if line else ''}",
            "project_id": str(entry.project_id),
            "project_name": entry.project.name,
            "issue_id": str(item.id) if item else None,
            "work_item": label,
            "service_id": str(line.id) if line else None,
            "line_name": line.name if line else None,
        }

    def suggested_rows(self) -> list[dict]:
        """The rows of the week before, for a week with no time yet."""
        entries = (
            week_entries(self.user.id, self.workspace, self.first_day - timedelta(days=7))
            .filter(
                Q(issue__isnull=False, issue__deleted_at__isnull=True) | Q(work_item=""),
                project__archived_at__isnull=True,
                project_id__in=team_project_ids(self.user, self.workspace.slug),
            )
            .select_related("issue__project", "project", "service__budget")
        )
        rows = {}
        for entry in entries:
            line = entry.service
            if line and (line.closed_at or line.budget.state != BudgetState.ACTIVE):
                # The app picks another one when they fill in time
                entry.service = None
            row = self.row(entry)
            rows[row["key"]] = row
        return sorted(rows.values(), key=in_order)


def in_order(row):
    return row["project_name"].casefold(), row["work_item"].casefold(), row["line_name"] or "", row["key"]


def is_from_before(workspace, first_day: date) -> bool:
    """Whether this week began before the workspace started approving hours. Then nobody has to look at it."""
    since = settings_of(workspace).approval_from
    return since is not None and first_day < since


def grid(user, workspace, first_day: date, reader, *, is_admin=False) -> dict:
    return Grid(user, workspace, first_day, reader, is_admin=is_admin).data()


def was_sent(workspace) -> bool:
    """Whether someone sent a week here. From then on weeks start on the same day, or hours that were approved would
    move into another week."""
    return (
        TimeWeek.objects.filter(workspace=workspace)
        .filter(Q(sent_at__isnull=False) | Q(decided_at__isnull=False))
        .exists()
    )


def start_weeks_on(settings, week_starts_on: int) -> None:
    """Move the first day of the week, while nobody has sent one. ``settings`` still has to be saved."""
    # These only said that nothing happened yet
    TimeWeek.objects.filter(workspace=settings.workspace).delete()
    settings.week_starts_on = week_starts_on
    if settings.approval_from:
        settings.approval_from = first_day_of_week(settings.approval_from, week_starts_on)
