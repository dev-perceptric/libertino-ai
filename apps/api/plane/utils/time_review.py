# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""What an approver does with a week: approve it, send single hours back, or open it again."""

# Python imports
from datetime import timedelta

# Django imports
from django.db import transaction
from django.utils import timezone

# Module imports
from plane.db.models import (
    Approval,
    ApprovalState,
    EntryApproval,
    TimeEntry,
    TimeWeek,
)
from plane.utils import registry
from plane.utils.activity import record_activity
from plane.utils.approvals import ApprovalError, ChangedMeanwhile, NotAllowed, decide_row, withdraw
from plane.utils.budget_limits import budget_changed
from plane.utils.client_portal import person_name
from plane.utils.notify import notify
from plane.utils.time_approval import (
    KIND,
    approvals_of,
    approve,
    budget_ids,
    entries_of,
    latest_approval,
    lock_week,
    lock_weeks,
    notes_text,
    save_state,
    send_back,
    settle,
)
from plane.utils.time_errors import Conflict, refuse
from plane.utils.time_locks import approval_is_on
from plane.utils.time_summary import Summaries

NOTE_NEEDED = "Add a note, so they know what to change."


def can_answer(team, by, person) -> bool:
    """Whether they decide about this person's hours: who manages them, or an admin. Nobody decides their own, unless
    they're alone."""
    return team.can_decide(by, Approval(person=person))


def hold(week) -> TimeWeek:
    return lock_week(week.workspace, week.user_id, week.first_day)


def with_work(entries):
    return entries.select_related("issue__project", "project", "service").order_by("date", "created_at", "id")


def latest_request(week, by, team):
    """The request of a week that is held, if this person may answer it and nobody did."""
    approval = latest_approval(week)
    if approval is None:
        raise Conflict("This week hasn't been sent.")
    if not team.can_decide(by, approval):
        raise NotAllowed("Someone else decides this one.")
    rows = Approval.objects.filter(pk=approval.pk)
    if approval.state != ApprovalState.WAITING:
        # Says who was first
        decide_row(KIND, rows, by=by, state=ApprovalState.APPROVED, team=team)
    return rows


def decide_week(week, *, by, version, notes: dict, team) -> None:
    """Approve what waits in a week, and send back the entries in ``notes``: what has to change, by entry id.

    ``version`` is what the approver looked at. Raises when it changed since, when someone was first, or when it
    isn't theirs to decide.
    """
    with transaction.atomic():
        week = hold(week)
        rows = latest_request(week, by, team)
        if version != Summaries([week]).version(week):
            name = week.user.first_name or person_name(week.user)
            raise ChangedMeanwhile(f"{name} changed this week while you were looking. Take another look.")
        if any(not note.strip() for note in notes.values()):
            refuse(NOTE_NEEDED, field="note")
        if not notes:
            decide_row(KIND, rows, by=by, state=ApprovalState.APPROVED, team=team)
            return
        waiting = entries_of(week).filter(approval=EntryApproval.WAITING)
        picked = {entry: notes[entry.id].strip() for entry in with_work(waiting.filter(id__in=notes))}
        if len(picked) < len(notes):
            raise TimeEntry.DoesNotExist
        # Before the answer: that one is about the whole week, and would send back everything that still waits
        touched = budget_ids(waiting)
        send_back(picked)
        approve(waiting, by)
        decide_row(KIND, rows, by=by, state=ApprovalState.SENT_BACK, note=notes_text(picked), team=team)
        budget_changed(*touched)


def approve_unmarked(weeks, *, by, team) -> tuple[int, list[dict]]:
    """Approve the weeks that have nothing to look at. Looks again first, because something may have come up.

    Answers how many, and what was left out with the reason. Each one is decided on its own.
    """
    approved, left_out = 0, []
    for week in weeks:
        try:
            with transaction.atomic():
                week = hold(week)
                rows = latest_request(week, by, team)
                if Summaries([week]).of(week).marks:
                    raise Conflict("There's something to look at in this week.")
                decide_row(KIND, rows, by=by, state=ApprovalState.APPROVED, team=team)
            approved += 1
        except ApprovalError as error:
            left_out.append({"week_id": str(week.id), "text": error.message})
        except Conflict as error:
            left_out.append({"week_id": str(week.id), "text": error.detail["error"]})
    return approved, left_out


# Opening hours again


def needed(note) -> str:
    if not note.strip():
        refuse(NOTE_NEEDED, field="note")
    return note.strip()


def on_an_invoice(entries, user) -> dict:
    """What a module like billing holds on to. Those hours stay approved, and the others can't be billed meanwhile."""
    entries, found = list(entries), {}
    held = TimeEntry.objects.select_for_update(no_key=True, of=("self",)).filter(id__in=[one.id for one in entries])
    # Reading them is what takes the locks
    list(held.order_by("id").values_list("id", flat=True))
    for find in registry.load(registry.TIME_LOCKS):
        found = {**find(entries, user), **found}
    return found


def reopen_week(week, *, by, note, team) -> dict:
    """Open an approved week again, except hours that are on an invoice."""
    if not can_answer(team, by, week.user):
        raise NotAllowed("Someone else decides this one.")
    note = needed(note)
    with transaction.atomic():
        week = hold(week)
        rows = entries_of(week).exclude(approval=EntryApproval.OPEN).select_related("workspace", "service__budget")
        entries = list(rows)
        if not entries and week.decided_at is None:
            raise Conflict("This week isn't approved, so there's nothing to open again.")
        kept = on_an_invoice([entry for entry in entries if entry.approval == EntryApproval.APPROVED], by)
        if entries and len(kept) == len(entries):
            raise Conflict(next(iter(kept.values())).message)
        if approvals_of([week.id]).filter(state=ApprovalState.WAITING).exists():
            # Time that was added later. It's open again along with the rest
            withdraw(KIND, week.id, by=week.user)
        opened = entries_of(week).filter(id__in=[entry.id for entry in entries if entry.id not in kept])
        touched = budget_ids(opened)
        count = opened.update(
            approval=EntryApproval.OPEN,
            approved_by=None,
            approved_at=None,
            sent_back_note="",
            sent_back_was=None,
            updated_at=timezone.now(),
        )
        week.sent_at = week.decided_at = week.decided_by = None
        save_state(week)
        record_activity(week, "reopened", actor=by)
        tell(week, "reopened", by=by, note=note)
        budget_changed(*touched)
    return {"reopened": count, "left": len(kept)}


def reopen_entry(entry, *, by, note, team) -> None:
    """Send one approved entry back, with what has to change."""
    if not can_answer(team, by, entry.user):
        raise NotAllowed("Someone else decides this one.")
    note = needed(note)
    if not approval_is_on(entry.workspace_id):
        raise Conflict("Your workspace doesn't approve hours.")
    with transaction.atomic():
        week = lock_week(entry.workspace, entry.user_id, entry.date)
        entry = with_work(entries_of(week)).select_related("workspace", "service__budget").get(pk=entry.pk)
        if entry.approval != EntryApproval.APPROVED:
            raise Conflict("These hours aren't approved, so there's nothing to open again.")
        if kept := on_an_invoice([entry], by):
            raise Conflict(next(iter(kept.values())).message)
        send_back({entry: note})
        settle(week, by)
        record_activity(week, "reopened", actor=by)
        tell(week, "sent_back", by=by, note=notes_text({entry: note}))
        budget_changed(entry.service and entry.service.budget_id)


def send_back_from_budget(entry_ids, *, by, slug, is_admin, note) -> int:
    """Send hours back that wait, by the owner of the budget they're on. Answers how many."""
    waiting = TimeEntry.objects.filter(
        workspace__slug=slug,
        id__in=entry_ids,
        approval=EntryApproval.WAITING,
        service__budget__deleted_at__isnull=True,
        service__isnull=False,
    )
    if not is_admin:
        waiting = waiting.filter(service__budget__owner=by)
    note, wanted = needed(note), len(set(entry_ids))
    found = list(waiting.select_related("workspace"))
    if len(found) < wanted:
        raise TimeEntry.DoesNotExist
    with transaction.atomic():
        weeks = lock_weeks(found[0].workspace, {(entry.user_id, entry.date) for entry in found})
        # As they are now that nobody else can change them
        entries = list(with_work(waiting))
        if len(entries) < wanted:
            raise Conflict("Someone changed these hours while you were looking. Take another look.", code="changed")
        send_back({entry: note for entry in entries})
        for week in sorted(weeks.values(), key=lambda week: week.id):
            settle(week, by)
            record_activity(week, "sent_back", actor=by)
        # One message per person, that opens the first of their weeks
        firsts = {week.user_id: week for week in sorted(weeks.values(), key=lambda week: week.first_day, reverse=True)}
        for user_id, week in firsts.items():
            own = {entry: note for entry in entries if entry.user_id == user_id}
            tell(week, "sent_back", by=by, note=notes_text(own))
        budget_changed(*{entry.service.budget_id for entry in entries})
    return len(entries)


def tell(week, what, *, by, note) -> None:
    """Tell someone their hours need another look. It needs an answer, so it goes out by email too."""
    name, slug = person_name(by), week.workspace.slug
    subject = f"{name} opened your week again" if what == "reopened" else f"{name} sent some hours back"
    notify(
        [week.user],
        workspace=week.workspace,
        module="time",
        record=week,
        text_key=f"time_weeks.notify.{what}",
        params={
            "name": name,
            "note": note,
            "first": week.first_day.isoformat(),
            "last": (week.first_day + timedelta(days=6)).isoformat(),
        },
        url=f"/{slug}/time/?week={week.first_day}",
        actor=by,
        email={"subject": subject, "heading": subject, "body": note, "button": "Open my week"},
    )
