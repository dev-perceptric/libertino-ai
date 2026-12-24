# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Moves a line to another budget with everything on it, or only some of its time and expenses."""

# Django imports
from django.db.models import Max, Q, Sum
from django.utils import timezone

# Module imports
from plane.db.models import (
    Billing,
    Budget,
    BudgetKind,
    BudgetState,
    BudgetWarning,
    ClientSees,
    Expense,
    Payer,
    PeriodState,
    PriceUnit,
    TimeEntry,
)
from plane.utils.budget import live_time
from plane.utils.budget_history import record_deleted_line, record_moved_time, record_new_lines
from plane.utils.budget_limits import budget_changed, room_to_place
from plane.utils.budget_lines import forget_line, states
from plane.utils.budget_periods import at_the_start, day_name, period_name, row_on
from plane.utils.expenses import NEEDS_COST_LINE, ON_AN_INVOICE, on_a_draft
from plane.utils.invoiced import draft_with, drafts_with_expenses, invoiced_expenses, was_invoiced
from plane.utils.payment_plans import plan_moved
from plane.utils.planning.budgets import CantFollow, follow_line, follow_preview
from plane.utils.portal_budget import time_taken_off
from plane.utils.time_locks import locks_for

ON_INVOICE = "This line is on an invoice, so it stays here."
NOT_OPEN = "Both budgets need to be open."


class CantMove(Exception):
    """Why something stays where it is. ``is_gone``: someone else moved it first."""

    def __init__(self, text, field=None, is_gone=False):
        super().__init__(text)
        self.text = text
        self.field = field
        self.is_gone = is_gone


def check_budgets(source, target) -> None:
    """Whether anything can go from one to the other. Call it with both held."""
    if source.client_id != target.client_id:
        raise CantMove("Pick a budget of the same client.", "budget_id")
    if source.currency != target.currency:
        raise CantMove(
            f"This budget is in {target.currency} and the line is in {source.currency}, so it can't move there.",
            "budget_id",
        )
    if {source.state, target.state} != {BudgetState.ACTIVE}:
        raise CantMove(NOT_OPEN)


def check_line(line, target) -> None:
    source = line.budget
    if source.id == target.id:
        raise CantMove("This line is on that budget already. Pick another one.", "budget_id")
    check_budgets(source, target)
    if BudgetKind.RETAINER in (source.kind, target.kind):
        raise CantMove("Lines of a retainer stay where they are. You can move its time and expenses.")
    if line.unit == PriceUnit.DAY and source.hours_per_day != target.hours_per_day:
        raise CantMove(
            f"A day has {_hours(source)} hours on this budget and {_hours(target)} on the other one. "
            "Change the line to hours first."
        )
    if was_invoiced(line):
        raise CantMove(ON_INVOICE)
    if draft := draft_with(line=line):
        raise CantMove(f"This is on a draft invoice for {draft.client.name}. Take it off the draft first.")


def _hours(budget) -> str:
    return f"{budget.hours_per_day.normalize():f}"


def _work_items_left_behind(line, target):
    """The ones in a project the other budget isn't for."""
    rows = line.work_items.all()
    return rows.exclude(issue__project=target.project_id) if target.project_id else rows.none()


def _with_bookings(work, line, target, actor):
    """The bookings of a line go along, or the line stays too."""
    try:
        return work(line, target, actor=actor)
    except CantFollow as refusal:
        raise CantMove(refusal.text, "budget_id")


def preview_move(line, target, *, actor) -> dict:
    """What goes along. Nothing changes. Call it inside a transaction, like the move itself."""
    check_line(line, target)
    bookings = _with_bookings(follow_preview, line, target, actor)
    time = live_time().filter(service=line)
    outside = Q()
    if target.starts_on:
        outside |= Q(date__lt=target.starts_on)
    if target.ends_on:
        outside |= Q(date__gt=target.ends_on)
    return {
        "entries": time.count(),
        "minutes": time.aggregate(minutes=Sum("minutes", default=0))["minutes"],
        "expenses": line.expenses.count(),
        # They stay on the line, though the other budget starts later or ends earlier
        "outside_dates": time.filter(outside).count() if outside else 0,
        "unlinked_work_items": _work_items_left_behind(line, target).count(),
        **bookings,
    }


def move_line(line, target, *, actor) -> None:
    """Call it inside a transaction, with both budgets held and the line locked."""
    check_line(line, target)
    _with_bookings(follow_line, line, target, actor)
    source = line.budget
    record_deleted_line(line, actor=actor)
    forget_line(_work_items_left_behind(line, target))
    # Also the ones that were deleted, so a line and its expenses are always on one budget
    Expense.all_objects.filter(service=line).update(budget=target)
    BudgetWarning.objects.filter(service=line).update(budget=target)
    last = target.services.aggregate(last=Max("sort_order"))["last"]
    line.budget, line.section = target, None
    line.sort_order = 0 if last is None else last + 1
    line.version += 1
    line.save(update_fields=["budget", "section", "sort_order", "version", "updated_at", "updated_by"])
    plan_moved(line)
    close_notes(TimeEntry.objects.filter(service=line), line)
    record_new_lines(target, [line], actor=actor)
    # Both read something else now
    Budget.objects.filter(id__in=[source.id, target.id]).exclude(client_sees=ClientSees.NOTHING).update(
        updated_at=timezone.now()
    )
    budget_changed(source.id, target.id)


def close_notes(entries, line) -> None:
    """A note stays open to the client only where they read notes. A move never opens one up."""
    budget = line.budget
    if line.billing != Billing.HOURS or budget.client_sees == ClientSees.NOTHING or not budget.notes_shared_since:
        entries.filter(note_shared_with__isnull=False).update(note_shared_with=None)


def move_entries(source, line, entry_ids, expense_ids, *, actor, with_closed=False) -> None:
    """Put this time and these expenses of ``source`` on another line, of the same budget or of another one.

    ``with_closed`` is for admins: they can also change months of a retainer that closed. Call it inside a
    transaction, with both budgets held and the line locked. All of it moves, or nothing does.
    """
    target = line.budget
    check_budgets(source, target)
    if line.closed_at:
        raise CantMove("Pick a line that's open.", "service_id")
    entries = list(
        live_time()
        .select_for_update(of=("self",))
        .filter(service__budget=source, id__in=entry_ids)
        .select_related("workspace", "service__budget__workspace", "user", "approved_by")
        .order_by("date", "id")
    )
    expenses = list(
        Expense.objects.select_for_update(of=("self",)).filter(budget=source, id__in=expense_ids).order_by("date", "id")
    )
    if len(entries) != len(set(entry_ids)) or len(expenses) != len(set(expense_ids)):
        raise CantMove("Some of these aren't on this budget anymore. Load the page again.", is_gone=True)
    entries = [entry for entry in entries if entry.service_id != line.id]
    expense_ids = [expense.id for expense in expenses]
    if invoiced_expenses(expense_ids):
        raise CantMove(ON_AN_INVOICE, "expense_ids")
    drafts = drafts_with_expenses().filter(expense__in=expense_ids).select_related("line__invoice__client")
    if row := drafts.first():
        raise CantMove(on_a_draft(row.line.invoice), "expense_ids")
    for lock in locks_for(entries, actor).values():
        if "service_id" in lock.keeps:
            raise CantMove(lock.message, "entry_ids")
    if line.billing != Billing.COST and any(expense.payer == Payer.CLIENT for expense in expenses):
        raise CantMove(NEEDS_COST_LINE, "service_id")
    days = {row.date for row in [*entries, *expenses]}
    check_months_left(source, days, with_closed)
    check_months_reached(line, days, with_closed)

    now = timezone.now()
    moved = TimeEntry.objects.filter(id__in=[entry.id for entry in entries])
    moved.update(service=line, updated_at=now)
    Expense.objects.filter(id__in=[expense.id for expense in expenses]).update(
        budget=target, service=line, updated_at=now
    )
    if refusal := room_to_place(line, [(entry.date, entry.minutes, entry.billable_minutes) for entry in entries]):
        # Whoever called undoes it
        raise CantMove(refusal, "entry_ids")
    close_notes(moved, line)
    tell_client_page(source, entries)
    minutes = sum(entry.minutes for entry in entries)
    if entries or expenses:
        record_moved_time(source, line, (len(entries), minutes, len(expenses)), actor=actor)
    budget_changed(source.id, target.id)


def check_months_left(budget, days, with_closed) -> None:
    """What was agreed for a closed month of a retainer stays there. Only admins can still change it."""
    if budget.kind != BudgetKind.RETAINER or with_closed:
        return
    closed = list(budget.periods.filter(state=PeriodState.CLOSED).order_by("starts_on"))
    for month in closed:
        if any(month.starts_on <= day <= month.ends_on for day in days):
            name = at_the_start(period_name(month.starts_on, budget.every))
            raise CantMove(f"{name} is closed, so its hours stay as they are. Ask an admin to change them.")


def check_months_reached(line, days, with_closed) -> None:
    if line.budget.kind != BudgetKind.RETAINER:
        return
    rows = line.periods.filter(period__state__in=states(with_closed), period__deleted_at__isnull=True)
    rows = list(rows.select_related("period").order_by("period__starts_on"))
    for day in sorted(days):
        if row_on(rows, day) is None:
            raise CantMove(
                f"{line.name} has no open month for {day_name(day)}. Pick another line, or leave that day out.",
                "service_id",
            )


def tell_client_page(budget, entries) -> None:
    """Billed time that left moves "last updated" of the client's page. One day of each month says enough."""
    is_retainer = budget.kind == BudgetKind.RETAINER
    seen = {
        (entry.service_id, (entry.date.year, entry.date.month) if is_retainer else None): entry
        for entry in entries
        if entry.billable_minutes
    }
    time_taken_off([(entry.service, entry.date) for entry in seen.values()])
