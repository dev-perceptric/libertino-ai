# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Hours that need a yes: a person sends a week, and an approver answers it.

Everything here takes turns in the same order: the approvals of a week, the week, a budget, a line, and entries by
id. The shared code in ``plane.utils.approvals`` starts with the approval, so nothing may hold a week and then wait
for one.
"""

# Python imports
from collections import Counter, defaultdict
from datetime import timedelta

# Django imports
from django.db import transaction
from django.db.models import Count, Q
from django.utils import timezone

# Module imports
from plane.db.models import (
    Approval,
    ApprovalState,
    EntryApproval,
    TimeEntry,
    TimeSettings,
    TimeWeek,
    WeekState,
)
from plane.utils.activity import record_activity
from plane.utils.approvals import ApprovalKind, ask, asks, withdraw
from plane.utils.budget import approved_time, first_day_of_week, live_time
from plane.utils.budget_limits import budget_changed
from plane.utils.budget_periods import today_in
from plane.utils.client_portal import person_name
from plane.utils.finishing import FinishCheck
from plane.utils.time_errors import Conflict, refuse
from plane.utils.time_locks import HOURS, approval_is_on
from plane.utils.time_summary import Summaries
from plane.utils.time_tracking import latest_date, team_project_ids, work_item_label
from plane.utils.time_weeks import days_of, item_of, settings_of, state_of, week_entries, week_of

# The key in ApprovalSetting, and the module
KIND = "time"
# How many entries a message names before it says "and 4 more"
NAMED = 10


def month_is_approved(period) -> bool:
    """Whether nothing in this month of a retainer still waits for a yes. Until then it takes changes."""
    days = (period.starts_on, period.ends_on)
    entries = live_time().filter(service__budget_id=period.budget_id, date__range=days)
    return not entries.filter(~approved_time()).exists()


class HoursToApprove(FinishCheck):
    """Time on a budget that still waits for a yes. Finishing it would lock that time as it is."""

    key = "hours_to_approve"
    blocks = True

    def count(self, budget, on):
        return live_time().filter(service__budget=budget, date__lte=on).filter(~approved_time()).count()

    def url(self, budget):
        return f"{super().url(budget)}?tab=time"


class TimeWeekKind(ApprovalKind):
    key = KIND
    module = "time"
    # An admin who is alone has nobody else to ask
    alone_is_yes = True
    # Weeks come in by the dozen on Monday. Approvers hear about them once, see plane.utils.time_reminders
    tells_approvers = False
    what = "this week"

    def get_records(self, ids):
        weeks = TimeWeek.objects.filter(id__in=ids).select_related("user", "workspace")
        weeks = {week.id: week for week in weeks}
        # Read when a card needs it, for all of them at once
        summaries = Summaries(list(weeks.values()))
        for week in weeks.values():
            week.summaries = summaries
        return weeks

    def card(self, record, reader):
        slug, summary = record.workspace.slug, record.summaries.of(record)
        is_own = reader.id == record.user_id
        return {
            "title_key": "time_weeks.card.title",
            "params": {
                "name": person_name(record.user),
                "first": record.first_day.isoformat(),
                "last": (record.first_day + timedelta(days=6)).isoformat(),
            },
            "url": f"/{slug}/time/?week={record.first_day}" if is_own else f"/{slug}/time/weeks/{record.id}/",
            "facts": summary.facts,
            "warnings": summary.warnings,
        }

    def version(self, record):
        return record.summaries.version(record)

    def on_decided(self, record, state, by, note):
        week = TimeWeek.objects.select_for_update(of=("self",)).select_related("workspace", "user").get(pk=record.pk)
        waiting = entries_of(week).filter(approval=EntryApproval.WAITING)
        touched = budget_ids(waiting)
        if state == ApprovalState.APPROVED.value:
            approve(waiting, by)
        elif state == ApprovalState.SENT_BACK.value:
            send_back({entry: note for entry in waiting.select_related("issue__project", "service")})
        else:
            # Taken back. What was sent back before still needs a change
            take_back_entries(waiting)
        if state != "withdrawn":
            week.decided_at, week.decided_by = timezone.now(), by
            record_activity(week, state, actor=by)
        elif week.decided_at is None:
            week.sent_at = None
        save_state(week)
        budget_changed(*touched)

    def on_switched(self, workspace, is_on, by):
        """Weeks that began before today's week count as approved: nobody has to go through all of last year."""
        if is_on:
            TimeSettings.objects.get_or_create(workspace=workspace)
            settings = TimeSettings.objects.select_for_update().get(workspace=workspace)
            settings.approval_from = first_day_of_week(today_in(workspace), settings.week_starts_on)
            settings.save(update_fields=["approval_from", "updated_at"])
            before = TimeEntry.objects.filter(
                workspace=workspace, approval=EntryApproval.OPEN, date__lt=settings.approval_from
            )
            approve(before, None)
            # An open week has nothing that waits or that was sent back
            TimeWeek.objects.filter(
                workspace=workspace, state=WeekState.OPEN, first_day__lt=settings.approval_from
            ).update(state=WeekState.APPROVED, updated_at=timezone.now())
            send_late_time(workspace, settings.approval_from, by)
        # What's left is what counts differently from now on
        rest = TimeEntry.objects.filter(workspace=workspace).exclude(approval=EntryApproval.APPROVED)
        budget_changed(*budget_ids(rest))


def send_late_time(workspace, since, by) -> None:
    """Hours that were added while nothing needed a yes, to a week that was sent before that. They wait too."""
    late = TimeEntry.objects.filter(
        workspace=workspace, approval=EntryApproval.OPEN, date__gte=since, project__deleted_at__isnull=True
    )
    days = set(late.order_by().values_list("user_id", "date").distinct())
    sent = TimeWeek.objects.filter(workspace=workspace, first_day__gte=since).exclude(state=WeekState.OPEN)
    starts = {(week.user_id, week.first_day) for week in sent}
    weeks = lock_weeks(workspace, {key for key in starts if any((key[0], day) in days for day in days_of(key[1]))})
    for week in weeks.values():
        entries_of(week).filter(approval=EntryApproval.OPEN).update(
            approval=EntryApproval.WAITING, updated_at=timezone.now()
        )
    settle_all(weeks.values(), by)


# Weeks and their locks


class Moved(Exception):
    """Someone asked while we waited for the week."""


def approvals_of(week_ids):
    return Approval.objects.filter(kind=KIND, record_id__in=week_ids).order_by("created_at", "id")


def latest_approval(week) -> Approval | None:
    return approvals_of([week.id]).last()


def lock_weeks(workspace, days) -> dict:
    """Hold the weeks these ``(user id, date)`` are in, by user id and first day. Makes the ones that aren't there.

    Call it before anything else is locked. Several weeks are always taken in the same order.
    """
    settings = settings_of(workspace)
    keys = {(user_id, first_day_of_week(day, settings.week_starts_on)) for user_id, day in days}
    if not keys:
        return {}
    found = Q()
    for user_id, first_day in keys:
        found |= Q(user_id=user_id, first_day=first_day)
    weeks = TimeWeek.objects.filter(found, workspace=workspace)
    there = set(weeks.values_list("user_id", "first_day"))
    if missing := sorted(keys - there, key=str):
        TimeWeek.objects.bulk_create(
            [
                TimeWeek(
                    workspace=workspace,
                    user_id=user_id,
                    first_day=first_day,
                    # Nobody has to look at what was there before they started
                    state=WeekState.APPROVED
                    if settings.approval_from and first_day < settings.approval_from
                    else WeekState.OPEN,
                )
                for user_id, first_day in missing
            ],
            ignore_conflicts=True,
        )
    ids = list(weeks.values_list("id", flat=True))
    for _ in range(3):
        try:
            # Going back to the start of this block lets go of every lock it took
            with transaction.atomic():
                asked = {row.id for row in approvals_of(ids).select_for_update(of=("self",))}
                held = list(
                    TimeWeek.objects.filter(id__in=ids)
                    .select_for_update(of=("self",))
                    .select_related("workspace", "user")
                    .order_by("id")
                )
                if set(approvals_of(ids).values_list("id", flat=True)) != asked:
                    raise Moved
                return {(week.user_id, week.first_day): week for week in held}
        except Moved:
            continue
    raise Conflict("Someone else is changing this week. Try again in a moment.", code="busy")


def lock_week(workspace, user_id, day) -> TimeWeek:
    [week] = lock_weeks(workspace, [(user_id, day)]).values()
    return week


class Held:
    """The weeks of entries that are about to change.

    Make one first in the transaction of the change, then ``mark`` each entry before it's saved, and ``settle`` at
    the end. While hours need no yes, this holds nothing.
    """

    def __init__(self, workspace, entries, days, *, by):
        """``entries`` are there already, and ``days`` are the ``(user id, date)`` they go to."""
        self.workspace, self.by = workspace, by
        self.is_on = approval_is_on(workspace.id)
        self.weeks = {}
        entries = list(entries)
        # What waited when it was turned off is still in the inbox
        if self.is_on or any(entry.approval != EntryApproval.OPEN for entry in entries):
            self.weeks = lock_weeks(workspace, {*days, *((entry.user_id, entry.date) for entry in entries)})

    def __bool__(self):
        return bool(self.weeks)

    def week(self, entry) -> TimeWeek | None:
        if not hasattr(self, "_starts_on"):
            self._starts_on = settings_of(self.workspace).week_starts_on
        return self.weeks.get((entry.user_id, first_day_of_week(entry.date, self._starts_on)))

    def mark(self, entry, changed: set[str]) -> None:
        """Say whether an entry needs a yes now. ``changed`` are its fields that did."""
        if entry.approval == EntryApproval.APPROVED and not changed & HOURS:
            # Another line or work item, for the same hours
            return
        week = self.week(entry) if self.is_on else None
        if week is None or week.state == WeekState.OPEN:
            entry.approval, entry.sent_back_note, entry.sent_back_was = EntryApproval.OPEN, "", None
        else:
            # Saving what was sent back sends it again, also when nothing changed: that says it was right
            entry.approval = EntryApproval.WAITING
        entry.approved_by = entry.approved_at = None

    def settle(self) -> None:
        settle_all(self.weeks.values(), self.by)


# Entries


def entries_of(week):
    return week_entries(week.user_id, week.workspace, week.first_day)


def budget_ids(entries) -> list:
    return list(
        entries.filter(service__isnull=False).order_by().values_list("service__budget_id", flat=True).distinct()
    )


def approve(entries, by) -> None:
    """``by`` is None for hours from before the workspace started approving them."""
    now = timezone.now()
    entries.update(
        approval=EntryApproval.APPROVED,
        approved_by=by,
        approved_at=now,
        sent_back_note="",
        sent_back_was=None,
        updated_at=now,
    )


def take_back_entries(entries) -> None:
    now = timezone.now()
    came_back = Q(sent_back_was__isnull=False)
    entries.filter(came_back).update(approval=EntryApproval.SENT_BACK, updated_at=now)
    entries.filter(~came_back).update(approval=EntryApproval.OPEN, updated_at=now)


def send_back(notes: dict) -> None:
    """Ask for a change to these entries. ``notes`` are what has to change, by entry."""
    now = timezone.now()
    for entry, note in notes.items():
        entry.sent_back_was = {
            "date": entry.date.isoformat(),
            "minutes": entry.minutes,
            "billable_minutes": entry.billable_minutes,
            "note": entry.note,
            "work_item": name_of(entry),
            "line_name": entry.service.name if entry.service else None,
        }
        entry.approval, entry.sent_back_note, entry.updated_at = EntryApproval.SENT_BACK, note[:500], now
        entry.approved_by = entry.approved_at = None
    fields = ["approval", "sent_back_note", "sent_back_was", "approved_by", "approved_at", "updated_at"]
    TimeEntry.objects.bulk_update(notes, fields, batch_size=500)


def name_of(entry) -> str:
    item = item_of(entry)
    return work_item_label(item) if item else entry.work_item


def notes_text(notes: dict) -> str:
    """What has to change, one line per entry. For the person whose hours they are."""
    projects = {
        entry.user_id: team_project_ids(entry.user, entry.workspace.slug)
        for entry in {entry.user_id: entry for entry in notes}.values()
    }

    def name(entry):
        # Work in a project they left is called what it was back then
        known = name_of(entry) if entry.project_id in projects[entry.user_id] else entry.work_item
        return known or entry.note or entry.project.name

    lines = [f"{name(entry)}: {note}" for entry, note in notes.items()]
    more = len(lines) - NAMED
    return "\n".join([*lines[:NAMED], *([f"and {more} more"] if more > 0 else [])])


# How far a week is


def counts_of(weeks) -> dict:
    """How many entries each of these weeks has in each state, by week id. One query, however many there are."""
    found, picked, week_on = defaultdict(Counter), Q(), {}
    for week in weeks:
        days = days_of(week.first_day)
        picked |= Q(user_id=week.user_id, date__range=(days[0], days[-1]))
        week_on.update({(week.user_id, day): week.id for day in days})
    if not week_on:
        return found
    rows = TimeEntry.objects.filter(picked, workspace=weeks[0].workspace, project__deleted_at__isnull=True)
    rows = rows.order_by().values_list("user_id", "date", "approval").annotate(count=Count("id"))
    for user_id, day, approval, count in rows:
        found[week_on[user_id, day]][approval] += count
    return found


def asked_for(week_ids) -> set:
    """The ids of the weeks that wait for an answer."""
    return set(approvals_of(week_ids).filter(state=ApprovalState.WAITING).values_list("record_id", flat=True))


def save_state(week) -> None:
    """Copy what the entries say to the week."""
    _copy_state(week, counts_of([week])[week.id], is_asked=bool(asked_for([week.id])))
    week.save(update_fields=["state", "sent_at", "decided_at", "decided_by", "updated_at"])


def _copy_state(week, counts, *, is_asked):
    was_yes = not counts.total() and not is_asked and was_approved(week)
    week.state = str(state_of(counts, is_asked=is_asked, was_approved=was_yes))


def was_approved(week) -> bool:
    """Whether the last answer was a yes. That's all an empty week has."""
    if week.decided_at is None:
        since = settings_of(week.workspace).approval_from
        return since is not None and week.first_day < since
    last = approvals_of([week.id]).filter(state__in=[ApprovalState.APPROVED, ApprovalState.SENT_BACK]).last()
    return last is not None and last.state == ApprovalState.APPROVED


def settle(week, by) -> None:
    settle_all([week], by)


def settle_all(weeks, by) -> None:
    """After entries changed: ask for the ones that wait, or take the request back when none do. The weeks are held.

    A week that is as far as it was takes no queries of its own.
    """
    weeks = sorted(weeks, key=lambda week: week.id)
    counts, asked = counts_of(weeks), asked_for([week.id for week in weeks])
    for week in weeks:
        states, is_asked = counts[week.id], week.id in asked
        if states[EntryApproval.WAITING] and not is_asked:
            ask_for(week, by)
        elif is_asked and not states[EntryApproval.WAITING] and (states.total() or week.decided_at):
            # Someone answered before, and nothing new is left to answer. A week that was sent empty keeps waiting
            withdraw(KIND, week.id, by=week.user)
        else:
            old_state = week.state
            _copy_state(week, states, is_asked=is_asked)
            if week.state != old_state:
                week.save(update_fields=["state", "updated_at"])
            continue
        week.refresh_from_db(fields=["state", "sent_at", "decided_at", "decided_by"])


def ask_for(week, by) -> None:
    week.sent_at = timezone.now()
    week.save(update_fields=["sent_at", "updated_at"])
    record_activity(week, "sent", actor=by)
    approval = ask(KIND, week, person=week.user, workspace=week.workspace)
    if approval is None or approval.state == ApprovalState.WAITING:
        # Otherwise there was nobody else to ask, and it's approved already
        save_state(week)


# What people do


def send(user, workspace, day) -> TimeWeek:
    """Send a week, also before it ends and also an empty one. Sending twice is the same as once."""
    if not asks(TimeWeekKind(), workspace):
        raise Conflict("Your workspace doesn't approve hours.")
    if week_of(day, workspace)[0] > latest_date():
        refuse("This week hasn't started yet.", field="first_day")
    with transaction.atomic():
        week = lock_week(workspace, user.id, day)
        waiting = entries_of(week).filter(approval=EntryApproval.OPEN)
        is_new = waiting.update(approval=EntryApproval.WAITING, updated_at=timezone.now())
        if not is_new and week.state == WeekState.SENT:
            return week
        if not is_new and week.state == WeekState.APPROVED:
            raise Conflict("This week is approved already.")
        if not is_new and week.state == WeekState.SENT_BACK:
            raise Conflict("Look at the hours that came back first. Saving them sends them again.")
        ask_for(week, user)
        week.refresh_from_db(fields=["state", "sent_at", "decided_at", "decided_by"])
    return week


def take_back(user, workspace, day) -> TimeWeek:
    """Take a week back while nobody has answered it."""
    with transaction.atomic():
        week = lock_week(workspace, user.id, day)
        if latest_approval(week) is None:
            raise Conflict("This week hasn't been sent.")
        withdraw(KIND, week.id, by=user)
        week.refresh_from_db(fields=["state", "sent_at", "decided_at", "decided_by"])
        record_activity(week, "withdrawn", actor=user)
    return week


def version_of(week) -> str:
    """See ``Summaries.version``."""
    return Summaries([week]).version(week)
