# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Asking for time off, changing it, taking it back, and calling in sick.

Every function here locks the person's membership first, so two requests of one person can't pass each other. The
approval comes after that, always in this order. ``on_decided`` locks only the approval, so nobody waits in a circle.
"""

# Python imports
from collections.abc import Iterable
from datetime import date

# Django imports
from django.db import transaction

# Module imports
from plane.db.models import (
    Approval,
    ApprovalState,
    TimeOff,
    TimeOffApprovedAs,
    TimeOffKind,
    TimeOffState,
    TimeOffType,
    TimeOffUnit,
    User,
    WorkspaceMember,
)
from plane.utils import approvals
from plane.utils.activity import Change, changes_between, record_activity
from plane.utils.approvals import today_of
from plane.utils.client_portal import person_name
from plane.utils.time_off import messages
from plane.utils.time_off.away import (
    LONGEST,
    ONE_DAY,
    amount_of,
    between,
    calendar_for,
    counted_until,
    days_of,
    minutes_off,
    span,
    time_off_rows,
)
from plane.utils.time_off.count import WHOLE, part_of
from plane.utils.working_time import WorkCalendar

DAYS = ("first_day", "last_day", "first_is_half", "last_is_half", "minutes")
# Values the history leaves out. It only says that they changed
SECRET = ("note", "file")
NOT_WAITING = "It was already answered. Load it again."
NO_KIND = "Pick a kind of time off from the list."


class TimeOffError(Exception):
    """Something can't be done, in words for the person who tried."""

    def __init__(self, message: str, status: int = 400):
        super().__init__(message)
        self.message = message
        self.status = status


def _lock(workspace_id, person_id) -> None:
    """Whoever comes second waits here until the first is done."""
    rows = WorkspaceMember.objects.select_for_update(no_key=True).filter(workspace_id=workspace_id, member_id=person_id)
    list(rows.values_list("id"))


def _hold_answers(workspace, person) -> None:
    """Nobody can say yes to other days of theirs until we're done. Call it after ``_lock``."""
    rows = Approval.objects.select_for_update().filter(
        workspace=workspace, person=person, kind="time_off", state=ApprovalState.WAITING
    )
    list(rows.order_by("id").values_list("id"))


def _fresh(row: TimeOff) -> TimeOff:
    """Lock the person, and read the request as it is now."""
    _lock(row.workspace_id, row.person_id)
    return time_off_rows(row.workspace_id).get(pk=row.pk)


def tidy(row: TimeOff) -> None:
    """Half of a single day is always ``first_is_half``. Hours are for one day and have no halves."""
    if row.minutes is not None:
        row.first_is_half = row.last_is_half = False
    elif row.first_day == row.last_day:
        row.first_is_half, row.last_is_half = row.first_is_half or row.last_is_half, False


def others_of(row: TimeOff, states: Iterable[str]) -> list[TimeOff]:
    """Other absences of the same person that touch these days."""
    first, last = row.first_day, row.last_day or max(row.first_day, today_of(row.person))
    rows = time_off_rows(row.workspace_id).filter(
        between(first, last), person_id=row.person_id, state__in=states, kind__type=TimeOffType.AWAY
    )
    # An open sick day that began earlier makes room for these days
    rows = rows.exclude(last_day=None, first_day__lt=first)
    return list(rows.exclude(pk=row.pk).order_by("first_day"))


def _fit(rows: list[TimeOff], day: date, calendar: WorkCalendar, today: date) -> bool:
    """Whether these absences of one person fit in one day: by the minute once one is in hours, else by halves."""
    working = calendar.working(rows[0].person_id, day)
    if working and any(row.minutes is not None for row in rows):
        return sum(minutes_off(row, day, calendar, today) for row in rows) <= working
    return sum(part_of(*span(row, calendar, today), day) for row in rows) <= WHOLE


def in_the_way(row: TimeOff, states: Iterable[str]) -> TimeOff | None:
    """Another absence that needs the same time. Working elsewhere is never in the way."""
    others = others_of(row, states) if row.kind.type == TimeOffType.AWAY else []
    if not others:
        return None
    calendar, today = calendar_for(row.workspace, [row, *others]), today_of(row.person)
    for day in days_of(row, today):
        on_it = [other for other in others if other.first_day <= day <= counted_until(other, today)]
        if on_it and not _fit([row, *on_it], day, calendar, today):
            return on_it[0]
    return None


def _refuse_overlap(other: TimeOff, actor: User) -> None:
    if actor.id != other.person_id:
        raise TimeOffError(f"{person_name(other.person)} has time off on those days already.", 409)
    first, last = other.first_day, counted_until(other, today_of(other.person))
    raise TimeOffError(f"You have time off {messages.days_text(first, last)} already.", 409)


def check_days(row: TimeOff) -> None:
    """Refuse days nobody can count."""
    if row.first_day.year < 2000 or row.last_day.year >= 2100:
        raise TimeOffError("Pick days from this century.")
    if row.last_day < row.first_day:
        raise TimeOffError("The last day can't be before the first.")
    if row.last_day - row.first_day >= LONGEST:
        raise TimeOffError("Ask for up to a year at a time.")


def check(row: TimeOff, *, actor: User) -> None:
    """Raise ``TimeOffError`` if these days can't be asked for."""
    check_days(row)
    calendar, today = calendar_for(row.workspace, [row]), today_of(row.person)
    if row.minutes is not None:
        _check_hours(row, calendar.working(row.person_id, row.first_day))
    if row.kind.type == TimeOffType.AWAY and not amount_of(row, calendar, today):
        raise TimeOffError("There's no work on those days, so you don't need time off.")
    if other := in_the_way(row, (TimeOffState.WAITING, TimeOffState.APPROVED)):
        _refuse_overlap(other, actor)


def _check_hours(row: TimeOff, working: int) -> None:
    if row.kind.unit != TimeOffUnit.HOURS:
        raise TimeOffError("This kind of time off is counted in days.")
    if row.first_day != row.last_day:
        raise TimeOffError("Fill in hours for one day at a time.")
    # Without work on that day, the next check says so
    most = working or 24 * 60
    if not 1 <= row.minutes <= most:
        raise TimeOffError(f"Fill in between 1 minute and {round(most / 60, 2):g} hours.")


def history_values(row: TimeOff) -> dict:
    """What the history of a request shows."""
    kind = row.kind
    name = kind.name or kind.preset.capitalize()
    return {
        "kind": {"id": str(kind.id), "name": name, "preset": kind.preset},
        **{field: getattr(row, field) for field in DAYS},
    }


def remember(row: TimeOff, verb: str, *, actor: User, changes: Iterable[Change] = ()) -> None:
    """Write it in the history. Only what was approved is published, and never a place someone keeps to themselves.

    Automations and webhooks could tell the whole team, so changes after a yes only ever name the days.
    """
    changes = list(changes)
    is_hidden = row.kind.type == TimeOffType.REMOTE and row.kind.is_private
    names_days = verb == "updated" and all(change.field in DAYS for change in changes)
    is_news = verb in ("approved", "cancelled") or (names_days and row.state == TimeOffState.APPROVED)
    row.PUBLISHES_EVENTS = is_news and not is_hidden
    record_activity(row, verb, actor=actor, changes=changes)


def approve(row: TimeOff, how: str, *, by: User) -> None:
    row.state, row.approved_as = TimeOffState.APPROVED, how
    row.save(update_fields=["state", "approved_as", "updated_at"])
    remember(row, "approved", actor=by)
    if how != TimeOffApprovedAs.SICK:
        messages.tell_leads(row, actor=by)


def _ask_or_approve(row: TimeOff, *, actor: User) -> None:
    if actor.id != row.person_id:
        approve(row, TimeOffApprovedAs.ADDED, by=actor)
        messages.tell_added(row, actor)
    elif not row.kind.needs_approval:
        approve(row, TimeOffApprovedAs.NO_NEED, by=actor)
        messages.tell_no_need(row)
    else:
        approvals.ask("time_off", row, person=row.person, workspace=row.workspace)


@transaction.atomic
def send(row: TimeOff, *, actor: User) -> TimeOff:
    """Save a new request and ask for a yes. What an admin adds for someone is approved at once."""
    _lock(row.workspace_id, row.person_id)
    tidy(row)
    check(row, actor=actor)
    row.state = TimeOffState.WAITING
    row.save(created_by_id=actor.id)
    remember(row, "created", actor=actor)
    _ask_or_approve(row, actor=actor)
    return row


@transaction.atomic
def change(row: TimeOff, data: dict, *, actor: User) -> TimeOff:
    """Change a request while it waits, or send it again after it came back. Whoever decides is asked anew."""
    row = _fresh(row)
    if row.state not in (TimeOffState.WAITING, TimeOffState.SENT_BACK):
        raise TimeOffError(NOT_WAITING, 409)
    before, old_note = history_values(row), row.note
    for field, value in data.items():
        setattr(row, field, value)
    tidy(row)
    changes = changes_between(before, history_values(row))
    if row.note != old_note:
        changes.append(Change("note", None, None))
    if row.state == TimeOffState.WAITING:
        if not changes:
            return row
        approvals.close_waiting("time_off", row.id, by=actor)
    check(row, actor=actor)
    row.state = TimeOffState.WAITING
    # Not the file, which can change at the same moment
    row.save(update_fields=["kind", "note", "state", *DAYS, "updated_at"])
    remember(row, "updated", actor=actor, changes=changes)
    _ask_or_approve(row, actor=actor)
    return row


@transaction.atomic
def withdraw_request(row: TimeOff, *, by: User) -> TimeOff:
    """Take back what still waits, or what came back and isn't wanted anymore."""
    row = _fresh(row)
    if row.state == TimeOffState.SENT_BACK:
        row.state = TimeOffState.WITHDRAWN
        row.save(update_fields=["state", "updated_at"])
        remember(row, "withdrawn", actor=by)
        return row
    try:
        approvals.withdraw("time_off", row.id, by=by)
    except Approval.DoesNotExist:
        # It never needed a yes
        raise TimeOffError(NOT_WAITING, 409) from None
    return time_off_rows(row.workspace_id).get(pk=row.pk)


@transaction.atomic
def cancel(row: TimeOff, *, by: User, is_admin: bool, all_days=False) -> TimeOff:
    """Give approved days back. Days up to today stay, unless an admin cancels all of them or they're over."""
    row = _fresh(row)
    if row.state != TimeOffState.APPROVED:
        raise TimeOffError("It isn't approved, so there's nothing to cancel. Load it again.", 409)
    today = today_of(row.person)
    last_day = counted_until(row, today)
    if row.last_day and last_day <= today and not is_admin:
        raise TimeOffError("These days are over. Ask an admin if something's wrong.")
    is_running = row.first_day <= today and (row.last_day is None or last_day > today)
    if is_running and not all_days:
        _end_on(row, min(today, last_day), actor=by)
        if last_day > today:
            messages.tell_cancelled(row, today + ONE_DAY, last_day, by)
        return row
    row.state = TimeOffState.CANCELLED
    row.save(update_fields=["state", "updated_at"])
    remember(row, "cancelled", actor=by)
    messages.tell_cancelled(row, row.first_day, last_day, by)
    return row


def _end_on(row: TimeOff, last_day: date, *, actor: User, is_half=False) -> None:
    before = history_values(row)
    row.last_day, row.last_is_half = last_day, is_half
    tidy(row)
    row.save(update_fields=[*DAYS, "updated_at"])
    remember(row, "updated", actor=actor, changes=changes_between(before, history_values(row)))


def sick_now(person: User, workspace) -> TimeOff | None:
    """The sick days that run: open, or with an end that lies ahead. Other time off in between doesn't end them."""
    rows = time_off_rows(workspace.id).filter(
        person=person, state=TimeOffState.APPROVED, approved_as=TimeOffApprovedAs.SICK
    )
    today = today_of(person)
    return (
        rows.filter(last_day=None).order_by("-first_day").first()
        or rows.filter(first_day__lte=today, last_day__gt=today).first()
    )


@transaction.atomic
def call_in_sick(person: User, workspace) -> TimeOff:
    """Sick from today on, without a yes and without an end."""
    kind = TimeOffKind.objects.filter(workspace=workspace, preset="sick", archived_at=None).first()
    if kind is None:
        raise TimeOffError(NO_KIND, 404)
    _lock(workspace.id, person.id)
    _hold_answers(workspace, person)
    if sick_now(person, workspace):
        raise TimeOffError("You're marked as sick already.", 409)
    row = TimeOff(workspace=workspace, person=person, kind=kind, first_day=today_of(person))
    if in_the_way(row, (TimeOffState.APPROVED,)):
        text = "You have time off today already. If you're sick instead, ask an admin to change it."
        raise TimeOffError(text, 409)
    row.save(created_by_id=person.id)
    remember(row, "created", actor=person)
    approve(row, TimeOffApprovedAs.SICK, by=person)
    messages.tell_sick(row)
    return row


def _takes_all_of(row: TimeOff, day: date) -> TimeOff | None:
    """Other time off that leaves nothing of this day, so it can't be the last sick day."""
    calendar, today = calendar_for(row.workspace, [row]), today_of(row.person)
    on_it = [other for other in others_of(row, (TimeOffState.APPROVED,)) if other.first_day <= day <= other.last_day]
    if not on_it or not calendar.working(row.person_id, day) or minutes_off(row, day, calendar, today):
        return None
    return on_it[0]


@transaction.atomic
def end_sick(person: User, workspace, last_day: date, last_is_half: bool) -> TimeOff:
    """Their last sick day. It can lie ahead, as on a doctor's note. Before the first one, it was a mistake."""
    _lock(workspace.id, person.id)
    _hold_answers(workspace, person)
    row, today = sick_now(person, workspace), today_of(person)
    if row is None:
        raise TimeOffError("You aren't marked as sick right now.", 404)
    if last_day < row.first_day:
        row.last_day, row.state = today, TimeOffState.CANCELLED
        row.save(update_fields=["last_day", "state", "updated_at"])
        remember(row, "cancelled", actor=person)
        messages.tell_not_sick(row)
        return row
    if last_day - row.first_day >= LONGEST:
        raise TimeOffError("Pick a day within a year.")
    known_until = row.last_day or today
    _end_on(row, last_day, actor=person, is_half=last_is_half)
    if other := _takes_all_of(row, last_day):
        _refuse_overlap(other, person)
    if last_day > known_until:
        messages.tell_leads(row, actor=person, from_day=known_until + ONE_DAY)
    return row
