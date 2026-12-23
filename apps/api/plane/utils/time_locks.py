# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""What keeps logged time as it is: an invoice, a finished budget, a closed month or someone's yes."""

# Python imports
from collections import defaultdict
from dataclasses import dataclass, replace

# Django imports
from django.db.models import Q
from django.utils import timezone

# Module imports
from plane.db.models import (
    ApprovalSetting,
    BudgetKind,
    BudgetPeriod,
    BudgetState,
    EntryApproval,
    PeriodState,
)
from plane.utils import registry
from plane.utils.budget_periods import at_the_start, day_name, period_name
from plane.utils.client_portal import person_name
from plane.utils.time_errors import refuse
from plane.utils.time_tracking import is_workspace_admin

# What a budget or an invoice counts. A note can still change
COUNTS = frozenset({"date", "minutes", "billable_minutes", "user_id", "service_id", "delete"})
# What someone said yes to. The line can still change until the hours are on an invoice
HOURS = COUNTS - {"service_id"} | {"note"}


@dataclass(frozen=True)
class Lock:
    # invoiced, finished, closed_month or approved
    reason: str
    # Why, and what someone can do about it
    text: str
    opens: str
    # The fields it holds on to
    keeps: frozenset[str]

    @property
    def message(self) -> str:
        return f"{self.text} {self.opens}"


def all_locks(entries, user) -> dict:
    """The locks on each of these entries, the strongest first. Leaves out entries without one.

    ``entries`` are of one workspace, with their ``service__budget`` and ``approved_by`` loaded.
    """
    entries = list(entries)
    if not entries:
        return {}
    locks = defaultdict(list)
    for find in registry.load(registry.TIME_LOCKS):
        for entry_id, lock in find(entries, user).items():
            locks[entry_id].append(lock)
    closed = _closed_months(entries, user)
    for entry in entries:
        budget = entry.service.budget if entry.service else None
        if budget and budget.state == BudgetState.FINISHED:
            text = "This budget is finished, so its hours stay as they are."
            locks[entry.id].append(Lock("finished", text, "Reopen the budget to change them.", COUNTS))
        if entry.id in closed:
            locks[entry.id].append(closed[entry.id])
    approved = [entry for entry in entries if entry.approval == EntryApproval.APPROVED]
    if approved and approval_is_on(entries[0].workspace_id):
        for entry in approved:
            locks[entry.id].append(Lock("approved", _who_approved(entry), "Reopen it to change the hours.", HOURS))
    return dict(locks)


def locks_for(entries, user) -> dict:
    """One lock per entry: the fields of all of them, with the text of the first."""
    return {
        entry_id: replace(locks[0], keeps=frozenset().union(*(lock.keeps for lock in locks)))
        for entry_id, locks in all_locks(entries, user).items()
    }


def check_locks(locks: list[Lock], fields: set[str]) -> None:
    """Refuse a change to these fields, with the text of the lock that's in the way."""
    for lock in locks:
        if lock.keeps & fields:
            refuse(lock.message)


def check_unlocked(entry, fields: set[str], user) -> None:
    """Refuse a change to these fields of an entry. Ask it about how the entry was before."""
    check_locks(all_locks([entry], user).get(entry.id, []), fields)


def lock_data(lock) -> dict | None:
    return {"reason": lock.reason, "text": lock.text, "opens": lock.opens} if lock else None


def approval_is_on(workspace_id) -> bool:
    return ApprovalSetting.objects.filter(workspace_id=workspace_id, kind="time", is_on=True).exists()


def _who_approved(entry) -> str:
    if entry.approved_by is None or entry.approved_at is None:
        return "This was approved when your workspace started approving hours."
    return (
        f"{person_name(entry.approved_by)} approved this on {day_name(timezone.localtime(entry.approved_at).date())}."
    )


def _closed_months(entries, user) -> dict:
    """The entries in a month of a retainer that's closed. Admins can still change those."""
    placed = [entry for entry in entries if entry.service and entry.service.budget.kind == BudgetKind.RETAINER]
    if not placed:
        return {}
    months = defaultdict(list)
    first, last = min(entry.date for entry in placed), max(entry.date for entry in placed)
    for month in BudgetPeriod.objects.filter(
        Q(starts_on__lte=last, ends_on__gte=first),
        budget_id__in={entry.service.budget_id for entry in placed},
        state=PeriodState.CLOSED,
    ):
        months[month.budget_id].append(month)
    found = {}
    for entry in placed:
        budget = entry.service.budget
        month = next((one for one in months[budget.id] if one.starts_on <= entry.date <= one.ends_on), None)
        if month:
            name = at_the_start(period_name(month.starts_on, budget.every))
            text = f"{name} is closed, so its hours stay as they are."
            found[entry.id] = Lock("closed_month", text, "Ask an admin to change them.", COUNTS)
    return {} if found and is_workspace_admin(user, entries[0].workspace.slug) else found
