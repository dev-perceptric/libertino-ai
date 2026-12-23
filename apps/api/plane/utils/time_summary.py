# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""What an approver sees of a week: the totals, and what's worth a look."""

# Python imports
import hashlib
from collections import Counter, defaultdict
from datetime import timedelta
from functools import cached_property

# Django imports
from django.db.models import Q

# Module imports
from plane.db.models import Approval, ApprovalState, EntryApproval
from plane.utils.modules import module_on
from plane.utils.time_tracking import ProjectClients, billed_minutes, entries_with_client
from plane.utils.time_weeks import Days
from plane.utils.working_time import WorkCalendar

# More than this on one day is worth a look
LONG_DAY = 12 * 60


def clock_text(minutes: int, signed=False) -> str:
    """38:00, or with a sign −2:00."""
    sign = ("−" if minutes < 0 else "+" if minutes else "") if signed else ""
    return f"{sign}{abs(minutes) // 60}:{abs(minutes) % 60:02d}"


class Summary:
    """One week. ``marks`` are what's worth a look in it, and ``entry_marks`` the ones of each entry."""

    def __init__(self, week, entries, clients, days, has_lines):
        self.week, self.entries, self.clients = week, entries, clients
        self.days, self.has_lines = days, has_lines
        self.total = sum(entry.minutes for entry in entries)
        self.billed = sum(billed_minutes(entry, self.client_of(entry)) for entry in entries)
        self.share = round(self.billed * 100 / self.total) if self.total else None
        self.room = days.total
        self.waiting = [entry for entry in entries if entry.approval == EntryApproval.WAITING]

    def client_of(self, entry):
        return self.clients.companies.get(self.clients.client_id(entry.item_client_id, entry.project_id))

    @cached_property
    def entry_marks(self) -> dict:
        found = {}
        for entry in self.waiting:
            is_billed = self.client_of(entry) is not None and entry.billable_minutes > 0
            found[entry.id] = [
                *(["no_budget"] if self.has_lines and is_billed and entry.service_id is None else []),
                # A work item says enough by itself
                *(["no_note"] if not entry.work_item and not entry.note.strip() else []),
            ]
        return found

    @cached_property
    def marks(self) -> list[dict]:
        minutes = Counter()
        for entry in self.entries:
            minutes[entry.date] += entry.minutes
        long = [day for day in sorted({entry.date for entry in self.waiting}) if minutes[day] > LONG_DAY]
        counts = Counter(mark for marks in self.entry_marks.values() for mark in marks)
        return [
            *({"key": "long_day", "date": day, "minutes": minutes[day]} for day in long),
            *({"key": key, "count": counts[key]} for key in ("no_budget", "no_note") if counts[key]),
        ]

    @property
    def facts(self) -> list[dict]:
        waiting = sum(entry.minutes for entry in self.waiting)
        values = {
            "total": clock_text(self.total),
            # Only some of it needs an answer, such as time that was added to an approved week
            "waiting": clock_text(waiting) if waiting != self.total else None,
            "billed": None if self.share is None else f"{self.share}%",
            "difference": None if self.room is None else clock_text(self.total - self.room, signed=True),
        }
        return [{"label_key": f"time_weeks.card.{key}", "value": value} for key, value in values.items() if value]

    @property
    def warnings(self) -> list[dict]:
        """One per kind of mark, with how many there are."""
        long = [mark for mark in self.marks if mark["key"] == "long_day"]
        counts = {"long_day": len(long), **{mark["key"]: mark["count"] for mark in self.marks if "count" in mark}}
        return [
            {"text_key": f"time_weeks.card.{key}", "params": {"count": count}} for key, count in counts.items() if count
        ]


class Summaries:
    """Many weeks of one workspace. Reads everything on first use, in as many queries for fifty weeks as for five."""

    def __init__(self, weeks):
        self.weeks = weeks
        self.workspace = weeks[0].workspace if weeks else None
        self._made = {}

    @cached_property
    def entries(self) -> dict:
        picked, week_on = Q(), {}
        for week in self.weeks:
            last = week.first_day + timedelta(days=6)
            picked |= Q(user_id=week.user_id, date__range=(week.first_day, last))
            for number in range(7):
                week_on[week.user_id, week.first_day + timedelta(days=number)] = week.id
        rows = (
            entries_with_client(self.workspace.slug)
            .filter(picked)
            .select_related("issue__project", "project", "user", "created_by", "approved_by", "service__budget")
            .order_by("date", "created_at", "id")
        )
        found = defaultdict(list)
        for entry in rows:
            found[week_on[entry.user_id, entry.date]].append(entry)
        return found

    @cached_property
    def asked(self) -> dict:
        """The requests that wait, by week."""
        rows = Approval.objects.filter(
            kind="time", record_id__in=[week.id for week in self.weeks], state=ApprovalState.WAITING
        )
        return dict(rows.values_list("record_id", "id"))

    @cached_property
    def shared(self) -> tuple:
        first = min(week.first_day for week in self.weeks)
        last = max(week.first_day for week in self.weeks) + timedelta(days=6)
        calendar = WorkCalendar(self.workspace, {week.user_id for week in self.weeks}, first, last)
        return ProjectClients(self.workspace.slug), calendar, module_on(self.workspace.slug, "budgets")

    def of(self, week) -> Summary:
        if week.id not in self._made:
            clients, calendar, has_lines = self.shared
            days = Days(week.user_id, self.workspace, week.first_day, calendar)
            self._made[week.id] = Summary(week, self.entries[week.id], clients, days, has_lines)
        return self._made[week.id]

    def version(self, week) -> str:
        """Changes when anything that waits in this week does, so nobody approves hours they didn't see."""
        waiting = [entry for entry in self.entries[week.id] if entry.approval == EntryApproval.WAITING]
        rows = sorted(f"{entry.id} {entry.updated_at.timestamp()}" for entry in waiting)
        return hashlib.sha256("\n".join([str(self.asked.get(week.id, "")), *rows]).encode()).hexdigest()[:16]
