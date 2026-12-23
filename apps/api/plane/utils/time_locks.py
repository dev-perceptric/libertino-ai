# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""What keeps logged time as it is: an invoice, a finished budget, a closed month or someone's yes."""

# Python imports
from collections import defaultdict
from dataclasses import dataclass, field, replace

# Django imports
from django.db.models import Q
from django.utils import timezone

# Module imports
from plane.db.models import (
    Approval,
    ApprovalSetting,
    BudgetKind,
    BudgetPeriod,
    BudgetState,
    EntryApproval,
    PeriodState,
)
from plane.utils import registry
from plane.utils.approvals import Approvers
from plane.utils.budget_periods import at_the_start, day_name, period_name
from plane.utils.client_portal import person_name
from plane.utils.money import Money
from plane.utils.time_errors import refuse
from plane.utils.time_tracking import is_workspace_admin

# What a budget or an invoice counts. A note can still change
COUNTS = frozenset({"date", "minutes", "billable_minutes", "user_id", "service_id", "delete"})
# What someone said yes to. The line can still change until the hours are on an invoice
HOURS = COUNTS - {"service_id"} | {"note"}
# Where the app has these texts
KEYS = "time_weeks.lock"


@dataclass(frozen=True)
class Lock:
    # invoiced, finished, closed_month or approved
    reason: str
    # Why, and what this person can do about it
    text: str
    opens: str
    # The fields it holds on to
    keeps: frozenset[str]
    # The same two sentences for the app, which has them in every language. Without keys it shows the ones above
    text_key: str = ""
    opens_key: str = ""
    # What the keys fill in. Dates as 2026-12-22
    params: dict = field(default_factory=dict)

    @property
    def message(self) -> str:
        return f"{self.text} {self.opens}"


def all_locks(entries, user) -> dict:
    """The locks on each of these entries, the strongest first. Leaves out entries without one.

    ``entries`` are of one workspace, with their ``service__budget``, ``user`` and ``approved_by`` loaded.
    """
    entries = list(entries)
    if not entries:
        return {}
    locks = defaultdict(list)
    for find in registry.load(registry.TIME_LOCKS):
        for entry_id, lock in find(entries, user).items():
            locks[entry_id].append(lock)
    closed = _closed_months(entries, user)
    team, money = Approvers(entries[0].workspace.slug), None
    for entry in entries:
        budget = entry.service.budget if entry.service else None
        if budget and budget.state == BudgetState.FINISHED:
            money = money or Money(user, entry.workspace.slug)
            locks[entry.id].append(_finished(money.sees(budget)))
        if entry.id in closed:
            locks[entry.id].append(closed[entry.id])
    approved = [entry for entry in entries if entry.approval == EntryApproval.APPROVED]
    if approved and approval_is_on(entries[0].workspace_id):
        for entry in approved:
            locks[entry.id].append(_approved(entry, team.can_decide(user, Approval(person=entry.user))))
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
    if lock is None:
        return None
    names = ("reason", "text", "opens", "text_key", "opens_key", "params")
    return {name: getattr(lock, name) for name in names}


def approval_is_on(workspace_id) -> bool:
    return ApprovalSetting.objects.filter(workspace_id=workspace_id, kind="time", is_on=True).exists()


def _finished(can_reopen) -> Lock:
    text = "This budget is finished, so its hours stay as they are."
    opens, key = (
        ("Reopen the budget to change them.", "reopen_budget")
        if can_reopen
        else ("Ask an admin to reopen the budget if they're wrong.", "ask_to_reopen_budget")
    )
    return Lock("finished", text, opens, COUNTS, f"{KEYS}.finished", f"{KEYS}.{key}")


def _approved(entry, can_reopen) -> Lock:
    text, opens = "This was approved when your workspace started approving hours.", "Reopen it to change the hours."
    text_key, opens_key, params = "approved_before", "reopen", {}
    is_known = entry.approved_by is not None and entry.approved_at is not None
    if is_known:
        name, day = person_name(entry.approved_by), timezone.localtime(entry.approved_at).date()
        text, text_key = f"{name} approved this on {day_name(day)}.", "approved"
        params = {"name": name, "date": day.isoformat()}
    if not can_reopen:
        who, opens_key = (params["name"], "ask_to_reopen") if is_known else ("an admin", "ask_admin_to_reopen")
        opens = f"Ask {who} to reopen it if the hours are wrong."
    return Lock("approved", text, opens, HOURS, f"{KEYS}.{text_key}", f"{KEYS}.{opens_key}", params)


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
            text, opens = f"{name} is closed, so its hours stay as they are.", "Ask an admin to change them."
            dates = {"first": month.starts_on.isoformat(), "last": month.ends_on.isoformat(), "every": budget.every}
            keys = f"{KEYS}.closed_month", f"{KEYS}.ask_to_change"
            found[entry.id] = Lock("closed_month", text, opens, COUNTS, *keys, dates)
    return {} if found and is_workspace_admin(user, entries[0].workspace.slug) else found
