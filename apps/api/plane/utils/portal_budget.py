# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""What a client reads of their budgets: what was agreed, what was used, and what the hours went to.

Everything a client gets is named here, field by field. Hours are what's billed, never what was worked. Hours that
were given away aren't in any of it, and nothing says that they're there.
"""

# Python imports
from collections import defaultdict

# Django imports
from django.db import transaction
from django.db.models import Q
from django.utils import timezone

# Module imports
from plane.db.models import (
    Billing,
    Budget,
    BudgetKind,
    BudgetState,
    ClientSees,
    Expense,
    ExtraHours,
    Payer,
    Service,
    TimeEntry,
)
from plane.utils.budget import ZERO, BudgetSums, add_up, approved_time, budget_sums, live_time, round_money
from plane.utils.budget_periods import MonthSums, is_paused, retainer_periods, shown_period, today_in
from plane.utils.client_portal import closings, person_name
from plane.utils.modules import module_on
from plane.utils.planned_hours import line_id_of, tree_hours

# How many months the page of a retainer shows
MAX_MONTHS = 12


def visible_budgets(companies):
    """The budgets these clients can open. One of a closed project goes when their access to it does."""
    return Budget.objects.filter(~closings(client_keeps_access=False), client__in=companies).exclude(
        Q(client_sees=ClientSees.NOTHING) | Q(state=BudgetState.PROPOSED)
    )


def handles_money(budget, contacts, is_preview) -> bool:
    """Whether this reader gets amounts. A preview shows what someone who handles invoices sees."""
    if budget.client_sees != ClientSees.MONEY:
        return False
    return is_preview or any(contact.handles_invoices for contact in contacts if contact.company_id == budget.client_id)


def client_periods(budgets, today) -> dict:
    """The months of each budget a client can look at, the oldest first. Only approved time counts.

    A one-off budget has one entry, without a ``period``. A month that was opened early stays with the team, unless
    it's the first one.
    """
    budgets = list(budgets)
    retainers = [budget for budget in budgets if budget.kind == BudgetKind.RETAINER]
    one_off = [budget for budget in budgets if budget.kind != BudgetKind.RETAINER]
    found = {budget_id: [sums] for budget_id, sums in budget_sums(one_off, today, approved_time()).items()}
    if retainers:
        for budget_id, months in retainer_periods(retainers, today, approved_time()).items():
            found[budget_id] = [month for month in months if month.period.starts_on <= today] or months[:1]
    return found


def shown_month(budget, months, today) -> BudgetSums:
    """The one with today in it, else the last one. A retainer without any comes to nothing."""
    if budget.kind != BudgetKind.RETAINER:
        return months[0]
    return shown_period(months, today) or MonthSums(budget, [], today)


def shown_minutes(minutes: list[int], limit: int | None) -> list[int]:
    """What a client reads of these entries, which are in order of date. The one at the limit is cut, the rest is 0."""
    left, shown = limit, []
    for own in minutes:
        part = own if left is None else min(own, left)
        shown.append(part)
        left = None if left is None else left - part
    return shown


def limit_of(line) -> int | None:
    """Past this many minutes a client reads nothing: their extra hours are given away, or there's a ceiling."""
    is_free = line.line.extra == ExtraHours.GIVEN_AWAY if line.budget.every else line.line.has_ceiling
    if not is_free or line.planned_minutes is None:
        return None
    # Hours past it that were invoiced anyway do show
    return line.planned_minutes + line.billed_over_minutes


class ClientLine:
    """The numbers of an hours line as a client reads them."""

    def __init__(self, line):
        self.line = line
        self.limit = limit_of(line)
        self.available = line.planned_minutes
        [self.used] = shown_minutes([line.used_minutes], self.limit)
        self.left = None if self.available is None else max(0, self.available - self.used)
        self.extra_minutes = 0 if self.available is None else max(0, self.used - self.available)
        self.used_inside = self.used - self.extra_minutes
        # In a one-off budget every hour is billed
        self.extra = (line.line.extra if line.budget.every else ExtraHours.BILLED) if self.extra_minutes else None


def hours_lines(sums) -> list[ClientLine]:
    return [ClientLine(line) for line in sums.lines if line.line.billing == Billing.HOURS]


def client_hours(sums) -> dict | None:
    """Used and left make up what's available. Extra hours of one line never take from another, so they're apart, and
    so is what's used on lines without a number of hours."""
    lines = hours_lines(sums)
    if not lines:
        return None
    rules = {line.extra for line in lines if line.extra}
    return {
        "agreed_minutes": add_up(line.line.own_minutes if sums.period else line.available for line in lines),
        "rolled_minutes": sum(line.line.rolled_minutes for line in lines) if sums.period else 0,
        "available_minutes": add_up(line.available for line in lines),
        "used_minutes": sum(line.used_inside for line in lines if line.available is not None),
        "used_open_minutes": sum(line.used for line in lines if line.available is None),
        "left_minutes": add_up(line.left for line in lines),
        "extra_minutes": sum(line.extra_minutes for line in lines),
        # Empty with extra hours: not every line does the same with them
        "extra": str(next(iter(rules))) if len(rules) == 1 else None,
    }


def client_line_data(line, with_money) -> dict:
    data = {"name": line.line.name, "billing": line.line.billing}
    is_hours = line.line.billing == Billing.HOURS
    if is_hours:
        hours = ClientLine(line)
        data |= {
            "available_minutes": hours.available,
            "used_minutes": hours.used_inside,
            "left_minutes": hours.left,
            "extra_minutes": hours.extra_minutes,
        }
    if with_money:
        data["money"] = {"agreed": _amount(agreed_of(line), line.currency)}
        # Only once something was, because not everyone sends their invoices from here
        if line.line.billing == Billing.FIXED and line.was_invoiced:
            data["money"]["invoiced"] = _amount(line.invoiced, line.currency)
        if is_hours and not line.budget.every:
            left = None if line.total is None else max(ZERO, line.total - line.earned)
            data["money"] |= {"used": _amount(line.earned, line.currency), "left": _amount(left, line.currency)}
        elif line.is_cost:
            # What they pay for it, with the markup in it. What it cost us stays with the team
            data["money"]["used"] = _amount(line.earned, line.currency)
    return data


def agreed_of(line):
    """In a retainer the fee, without extra hours."""
    return line.fee if line.budget.every else line.total


def extra_of(line):
    """What a client pays on top of what was agreed."""
    if line.is_cost:
        return ZERO if agreed_of(line) is None else max(ZERO, line.earned - agreed_of(line))
    if line.budget.every:
        return line.extra
    if line.line.billing != Billing.HOURS or line.total is None:
        return ZERO
    return max(ZERO, line.earned - line.total)


def total_of(line):
    """What a client pays for it. Without a number of hours that's what it came to so far."""
    agreed = agreed_of(line)
    if agreed is None:
        return line.earned if line.line.billing in (Billing.HOURS, Billing.COST) else None
    return agreed + extra_of(line)


def _amount(value, currency):
    return None if value is None else str(round_money(value, currency))


def client_budget_data(budget, sums, with_money, months=(), updated_at=None) -> dict:
    """One budget. ``sums`` are of the month that's shown, which is one of ``months``. ``updated_at`` is that of the
    newest entry in it."""
    lines = [line for line in sums.lines if line.line.billing != Billing.NOT_BILLED]
    rows = [row for line in lines if (row := getattr(line, "row", None))]
    changes = [
        *(budget.updated_at, updated_at),
        *(service_of(line).updated_at for line in lines),
        # Its terms and its corrections for this month
        *(row.updated_at for row in rows),
    ]
    paused = budget.state == BudgetState.ACTIVE and is_paused(budget, sums.today)
    return {
        "id": str(budget.id),
        "name": budget.name,
        "company_name": budget.client.name,
        "kind": budget.kind,
        "every": budget.every,
        "starts_on": budget.starts_on,
        "ends_on": budget.ends_on,
        "is_finished": budget.state == BudgetState.FINISHED,
        # Today. A pause that's still to come stays with the team
        "is_paused": paused,
        "paused_until": budget.paused_until if paused else None,
        "updated_at": max(change for change in changes if change),
        "period": client_period_data(sums, months),
        "hours": client_hours(sums),
        "lines": [client_line_data(line, with_money) for line in lines],
        **(
            {
                "currency": budget.currency,
                "money": {
                    "agreed": _amount(add_up(agreed_of(line) for line in lines), budget.currency),
                    "extra": _amount(
                        sum((extra_of(line) for line in lines if not line.is_cost), ZERO), budget.currency
                    ),
                    # What was bought past the agreed amount of a line, or is on none of the lines
                    "expenses": _amount(
                        sum((extra_of(line) for line in lines if line.is_cost), sums.off_lines.billed), budget.currency
                    ),
                    "total": _amount(
                        add_up([*(total_of(line) for line in lines), sums.off_lines.billed or None]), budget.currency
                    ),
                },
            }
            if with_money
            else {}
        ),
    }


def client_receipts(budget, months):
    """The expenses of these months whose receipt was opened up to the client, the newest first.

    Ask ``handles_money`` first. Only what the client pays for has one.
    """
    expenses = Expense.objects.filter(
        budget=budget, payer=Payer.CLIENT, show_client=True, receipt__isnull=False, receipt__is_uploaded=True
    )
    if budget.kind == BudgetKind.RETAINER:
        days = Q(pk__in=[])
        for month in months:
            if month.period:
                days |= Q(date__range=(month.period.starts_on, month.period.ends_on))
        expenses = expenses.filter(days)
    return expenses.order_by("-date", "-created_at", "id")


def client_receipt_data(expense) -> dict:
    """What it cost, where it was bought and what was added on top stay with the team."""
    return {"id": str(expense.id), "date": expense.date, "text": expense.text}


def client_planned_data(item, slug) -> dict:
    """``planned_minutes`` of a work item with its sub-items, only where its own client's budget shows them."""
    if not module_on(slug, "budgets"):
        return {}
    budgets = visible_budgets([item.company_id]).filter(client_sees_planned_hours=True)
    if not budgets.exists():
        return {}
    line_id = line_id_of(item.issue, slug, item.company_id)
    if not Service.objects.filter(pk=line_id, billing=Billing.HOURS, budget__in=budgets).exists():
        return {}
    minutes = tree_hours([item.issue_id], item.company_id)[item.issue_id].planned_total
    return {"planned_minutes": minutes} if minutes else {}


def service_of(line):
    """The line as it is now. In a retainer the sums hold a copy with the terms of the month."""
    row = getattr(line, "row", None)
    return row.service if row else line.line


def client_period_data(sums, months) -> dict | None:
    if sums.period is None:
        return None
    place = next(place for place, month in enumerate(months) if month.period.id == sums.period.id)
    return {
        "id": str(sums.period.id),
        "starts_on": sums.period.starts_on,
        "ends_on": sums.period.ends_on,
        "previous_id": str(months[place - 1].period.id) if place else None,
        "next_id": str(months[place + 1].period.id) if place + 1 < len(months) else None,
    }


def client_chart(sums, months) -> list[dict]:
    """The twelve months until the newest one, or until the one that's shown."""
    if sums.period is None:
        return []
    place = next(place for place, month in enumerate(months) if month.period.id == sums.period.id)
    last = len(months) if place >= len(months) - MAX_MONTHS else place + 1
    rows = []
    for month in months[max(0, last - MAX_MONTHS) : last]:
        hours = client_hours(month) or {}
        rows.append(
            {
                "id": str(month.period.id),
                "starts_on": month.period.starts_on,
                "ends_on": month.period.ends_on,
                "available_minutes": hours.get("available_minutes", 0),
                # All of it, so a month that went over shows
                "used_minutes": sum(line.used for line in hours_lines(month)),
            }
        )
    return rows


def client_entries(sums_of: list[BudgetSums]) -> dict:
    """The time behind the bars of these budgets, by budget id: ``(entry id, minutes, updated at)``, newest first.

    Adds up to ``used_minutes`` of each. An entry without anything to show isn't in it. Takes one query.
    """
    limits, wanted = {}, Q(pk__in=[])
    for sums in sums_of:
        lines = {line.line.line.id: line.limit for line in hours_lines(sums)}
        limits.update({line_id: (sums.budget.id, limit) for line_id, limit in lines.items()})
        dates = {"date__range": (sums.period.starts_on, sums.period.ends_on)} if sums.period else {}
        wanted |= Q(service__in=lines, **dates)
    found = {sums.budget.id: [] for sums in sums_of}
    if not limits:
        return found
    by_line = defaultdict(list)
    entries = live_time().filter(approved_time()).filter(wanted).order_by("date", "created_at", "id")
    for place, (line_id, *row) in enumerate(entries.values_list("service_id", "id", "billable_minutes", "updated_at")):
        by_line[line_id].append((place, *row))
    for line_id, rows in by_line.items():
        budget_id, limit = limits[line_id]
        shown = shown_minutes([minutes for _, _, minutes, _ in rows], limit)
        found[budget_id] += [
            (place, entry_id, minutes, updated_at)
            for (place, entry_id, _, updated_at), minutes in zip(rows, shown)
            if minutes
        ]
    return {budget_id: [row[1:] for row in sorted(rows, key=lambda row: -row[0])] for budget_id, rows in found.items()}


def newest_change(rows):
    return max((updated_at for _, _, updated_at in rows), default=None)


def client_time_data(entry: TimeEntry, minutes, budget, shared_items) -> dict:
    """One entry. ``shared_items`` are the client's own work items by work item id. The label that's saved on the
    entry is never read, because it also names work that isn't shared."""
    item = shared_items.get(entry.issue_id)
    is_shared_note = (
        budget.notes_shared_since
        and entry.created_at >= budget.notes_shared_since
        and entry.note_shared_with_id == budget.client_id
    )
    return {
        "id": str(entry.id),
        "date": entry.date,
        "line_name": entry.service.name,
        "minutes": minutes,
        # Empty: work that isn't shared with this client
        "work_item": item.issue.name if item else None,
        "item_id": str(item.id) if item else None,
        **({"person": person_name(entry.user)} if budget.client_sees_names else {}),
        # Only one whose writer knew that this client reads it
        **({"note": entry.note if is_shared_note else ""} if budget.notes_shared_since else {}),
    }


def time_taken_off(places) -> None:
    """Move "last updated" of the client's pages along once time on these lines and days is gone or no longer billed.

    What's still there says itself when it changed. Past the hours a client reads nothing changed for them, so
    then it stays as it was.
    """
    days = defaultdict(set)
    for line, day in places:
        if line is not None:
            days[line.budget_id].add((line.id, day))
    if days:
        transaction.on_commit(lambda: _touch_if_seen(days), robust=True)


def _touch_if_seen(days):
    budgets = Budget.objects.select_related("workspace", "client__workspace").filter(pk__in=days)
    for budget in budgets.exclude(client_sees=ClientSees.NOTHING):
        periods = client_periods([budget], today_in(budget.workspace))[budget.id]
        if any(_is_seen(sums, days[budget.id]) for sums in periods):
            Budget.objects.filter(pk=budget.pk).update(updated_at=timezone.now())


def _is_seen(sums, places) -> bool:
    period = sums.period
    line_ids = {line_id for line_id, day in places if not period or period.starts_on <= day <= period.ends_on}
    return any(
        own.line.line.id in line_ids and (own.limit is None or own.used < own.limit) for own in hours_lines(sums)
    )


def budget_section(companies, contacts):
    """The portal's menu has Budget once there's one to read."""
    if not companies or not module_on(companies[0].workspace.slug, "budgets"):
        return None
    return "budget" if visible_budgets(companies).exists() else None
