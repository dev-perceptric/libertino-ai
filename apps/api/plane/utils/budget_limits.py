# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""What happens when a line is nearly or completely used up.

Two things: messages at the two percentages of a budget, and the question before time goes past a line that
asks first or stops.
"""

# Django imports
from django.db import transaction
from django.utils import timezone

# Third party imports
from rest_framework import status
from rest_framework.exceptions import APIException

# Module imports
from plane.app.permissions import ROLE
from plane.db.models import (
    Billing,
    Budget,
    BudgetKind,
    BudgetState,
    BudgetWarning,
    ClientContact,
    PeriodState,
    Service,
    TimeEntry,
    WhenUsedUp,
    WorkspaceMember,
)
from plane.utils.budget import budget_sums
from plane.utils.budget_periods import left_on, period_name, retainer_periods, row_on, today_in
from plane.utils.modules import module_on
from plane.utils.notify import notify
from plane.utils.portal_budget import client_hours, client_periods, visible_budgets
from plane.utils.reporting.words import duration

WHAT_HAPPENS = {
    WhenUsedUp.TELL: "People can keep logging time on it.",
    WhenUsedUp.ASK: "People are asked before they go past it.",
    WhenUsedUp.STOP: "New time is refused once it's used up.",
}


def budget_changed(*budget_ids) -> None:
    """See whether someone should hear about these budgets, once the change is saved. None is ignored."""
    from plane.bgtasks.budget_task import check_budget

    for budget_id in {str(budget_id) for budget_id in budget_ids if budget_id}:
        transaction.on_commit(lambda budget_id=budget_id: check_budget.delay(budget_id), robust=True)


def level_of(used: int, available: int | None, first: int, second: int) -> int:
    """0, or the highest of the two percentages that's reached. Without planned hours there's nothing to reach."""
    if available is None or not used:
        return 0
    return sum(used * 100 >= percent * available for percent in (first, second))


def warn(budget_id) -> None:
    """Send the messages this budget is due. Each goes out once, until use has dropped below its percentage.

    Call it inside a transaction. The budget is locked, so two changes at the same moment send one message.
    """
    budgets = Budget.objects.select_for_update(of=("self",)).select_related("workspace", "client__workspace", "owner")
    budget = budgets.filter(pk=budget_id, state=BudgetState.ACTIVE, client__archived_at__isnull=True).first()
    if budget is None or not module_on(budget.workspace.slug, "budgets"):
        return
    today = today_in(budget.workspace)
    warnings = Warnings(budget)
    if budget.kind == BudgetKind.RETAINER:
        shown = [month for month in retainer_periods([budget], today)[budget.id] if takes_time(month.period, today)]
    else:
        shown = [budget_sums([budget], today)[budget.id]]
    for sums in shown:
        for line in sums.lines:
            if warnings.reaches(line.used_minutes, line.planned_minutes, sums.period, line.line.id):
                tell_owner(budget, line, sums.period, warnings.percent)
    if budget.tells_client and visible_budgets([budget.client]).filter(pk=budget.pk).exists():
        for sums in client_periods([budget], today)[budget.id]:
            if sums.period and not takes_time(sums.period, today):
                continue
            hours = client_hours(sums)
            if hours is None or hours["available_minutes"] is None:
                continue
            used, available = hours["used_minutes"], hours["available_minutes"]
            if used >= available:
                # Only then what's on top says that they're past their hours
                used += hours["extra_minutes"]
            if warnings.reaches(used, available, sums.period):
                tell_client(budget, used, available, sums.period, warnings.percent)


def takes_time(period, today) -> bool:
    return period.state == PeriodState.OPEN and period.starts_on <= today


class Warnings:
    """The percentages of a budget that were reached, per line and period."""

    def __init__(self, budget):
        self.budget = budget
        self.rows = {(row.service_id, row.period_id, row.level): row for row in budget.warnings.all()}
        # The one that was reached last
        self.percent = None

    def reaches(self, used, available, period=None, service_id=None) -> bool:
        """Remember what's reached now. Answers whether there's a new message. Both at once is only the higher one."""
        percentages = (self.budget.warn_first, self.budget.warn_second)
        level = level_of(used, available, *percentages)
        newest = None
        for number in (1, 2):
            key = (service_id, period.id if period else None, number)
            row = self.rows.get(key)
            is_reached = level >= number
            if is_reached == bool(row and row.is_reached):
                continue
            row = row or BudgetWarning(budget=self.budget, service_id=service_id, period=period, level=number)
            row.is_reached = is_reached
            self.rows[key] = row
            if is_reached:
                newest = row
            row.save()
        if newest is None:
            return False
        newest.sent_at = timezone.now()
        newest.save(update_fields=["sent_at", "updated_at"])
        self.percent = percentages[newest.level - 1]
        return True


def how_full(used, available, percent) -> int | None:
    """What a message says is used, in percent. None: all of it. ``percent`` is the one that was reached."""
    now = used * 100 // available if available else None
    return None if now is None or (now >= 100 and percent <= 100) else now


def tell_owner(budget, line, period, percent) -> None:
    """Also when they logged the hours themselves. Without an owner, the workspace admins hear it. No amounts,
    because the owner doesn't have to see money."""
    workspace, name = budget.workspace, line.line.name
    receivers = [budget.owner_id] if budget.owner_id else _admins(workspace)
    now = how_full(line.used_minutes, line.planned_minutes, percent)
    says = "used up" if now is None else f"{now}% used"
    month = f" for {period_name(period.starts_on, budget.every, with_year=True)}" if period else ""
    # Someone reads this in the next month too, so it names the one it's about and opens it
    text_key = f"budget_limits.notify.{'second' if now is None else 'first'}{'_in' if period else ''}"
    dates = (
        {"starts_on": str(period.starts_on), "ends_on": str(period.ends_on), "every": budget.every} if period else {}
    )
    hours = f"That's {duration(line.used_minutes)} of {duration(line.planned_minutes)}{month}."
    notify(
        receivers,
        workspace=workspace,
        module="budgets",
        record=budget,
        text_key=text_key,
        params={"line": name, "budget": budget.name, **({} if now is None else {"percent": now}), **dates},
        url=f"/{workspace.slug}/budgets/{budget.id}/" + (f"?period={period.id}" if period else ""),
        project_id=budget.project_id,
        email={
            "subject": f"{name} is {says}{month} ({budget.name})",
            "heading": f"{name} is {says}{month}",
            "body": f"{hours} {WHAT_HAPPENS[line.line.when_used_up]}",
            "button": "Open the budget",
        },
    )


def _admins(workspace):
    admins = WorkspaceMember.objects.filter(workspace=workspace, role=ROLE.ADMIN.value, is_active=True)
    return list(admins.values_list("member_id", flat=True))


def tell_client(budget, used, available, period, percent) -> None:
    """An email to everyone at the client who joined the portal, with the numbers they see there."""
    from plane.bgtasks.notify_task import send_record_emails

    contacts = ClientContact.objects.filter(
        company=budget.client, user__isnull=False, user__is_active=True, invited_at__isnull=False
    )
    user_ids = [str(user_id) for user_id in contacts.order_by().values_list("user_id", flat=True).distinct()]
    if not user_ids:
        return
    now = how_full(used, available, percent)
    about = f"for {period_name(period.starts_on, budget.every, with_year=True)}" if period else f"on {budget.name}"
    says = f"You've used {'all' if now is None else f'{now}% of'} your hours {about}"
    slug, workspace_id = budget.workspace.slug, str(budget.workspace_id)
    email = {
        "subject": says,
        "heading": says,
        "body": f"That's {duration(used)} of {duration(available)}. The portal shows what they went to.",
        "button": "See your hours",
    }
    url = f"/portal/{slug}/budget/{budget.id}/"
    transaction.on_commit(lambda: send_record_emails.delay(user_ids, workspace_id, url, **email), robust=True)


class UsedUp(APIException):
    """This time goes past the hours of its line. Answers 409, so a form can offer what to do."""

    status_code = status.HTTP_409_CONFLICT

    def __init__(self, line, minutes, left):
        # Not through the base class, which turns numbers and booleans into text
        self.detail = {
            "code": "used_up",
            "error": used_up_text(line, minutes, left),
            # Whether is_confirmed saves it anyway
            "can_go_on": line.when_used_up == WhenUsedUp.ASK,
            "line_name": line.name,
            "left_minutes": max(left, 0),
        }


def used_up_text(line, minutes, left) -> str:
    return f"{line.name} {_what_is_left(left)}, and this is {duration(minutes)}."


def _what_is_left(left):
    return f"has {duration(left)} left" if left > 0 else "is used up"


def counted(line, minutes, billed) -> int:
    """The minutes that use up a line: what's billed for hours, else what's worked."""
    return billed if line.billing == Billing.HOURS else minutes


def split_at(minutes: int, billed: int, left: int) -> tuple[tuple[int, int], tuple[int, int]]:
    """Two parts, each with its worked and billed minutes. The first has ``left`` billed minutes, and the worked
    ones go along in the same proportion. Both have at least a minute of work, so there have to be two."""
    worked = min(max(round(minutes * left / billed), 1), minutes - 1)
    return (worked, left), (minutes - worked, billed - left)


def check_room(entry, before, data) -> TimeEntry | None:
    """Whether this time still fits on its line, when that line asks first or stops.

    ``before`` is the time as it was: minutes, billed minutes, date and line. An entry that takes no more than it
    did always passes. With ``split`` in ``data``, what doesn't fit goes off the line: it's answered as a second entry
    to save, or the whole entry loses its line when nothing fits. Call it inside the transaction of the save: the line
    is locked, so two people can't both take the last hour.
    """
    line = entry.service
    if line is None or line.when_used_up == WhenUsedUp.TELL:
        return None
    if line.when_used_up == WhenUsedUp.STOP:
        # As it is once it's this one's turn: someone may have changed its hours meanwhile
        line = Service.objects.select_for_update(of=("self",)).select_related("budget__workspace").get(pk=line.pk)
    wanted = counted(line, entry.minutes, entry.billable_minutes)
    if wanted <= _took_before(line, entry.date, before):
        return None
    left = left_on(line, entry.date, without=entry)
    if left is None or wanted <= max(left, 0):
        return None
    if data.get("split"):
        return _split(entry, line, left)
    if line.when_used_up == WhenUsedUp.ASK and data.get("is_confirmed"):
        return None
    raise UsedUp(line, wanted, left)


def _took_before(line, day, before) -> int:
    """What the entry took from the same line in the same month."""
    minutes, billed, old_day, old_line_id = before
    if old_line_id != line.id:
        return 0
    if line.budget.kind == BudgetKind.RETAINER and old_day != day:
        rows = list(line.periods.select_related("period").order_by("period__starts_on"))
        old, new = row_on(rows, old_day), row_on(rows, day)
        if old is None or new is None or old.id != new.id:
            return 0
    return counted(line, minutes, billed)


def _split(entry, line, left) -> TimeEntry | None:
    if left <= 0 or entry.minutes < 2:
        entry.service = None
        return None
    if line.billing == Billing.HOURS:
        first, second = split_at(entry.minutes, entry.billable_minutes, left)
    else:
        # What's worked fills this line, and what's billed goes along
        billed = round(entry.billable_minutes * left / entry.minutes)
        first, second = (left, billed), (entry.minutes - left, entry.billable_minutes - billed)
    rest = TimeEntry(
        issue=entry.issue,
        project=entry.project,
        work_item=entry.work_item,
        user=entry.user,
        date=entry.date,
        note=entry.note,
        note_shared_with_id=entry.note_shared_with_id,
        source=entry.source,
        # It needs the same yes
        approval=entry.approval,
        approved_by=entry.approved_by,
        approved_at=entry.approved_at,
    )
    for part, (minutes, billed) in ((entry, first), (rest, second)):
        part.minutes, part.billable_minutes, part.is_billable = minutes, billed, billed > 0
    return rest


def room_to_place(line, entries) -> str | None:
    """Why these entries, which are on this line now, don't fit when it stops. None when they do.

    ``entries`` are their date, minutes and billed minutes. In a retainer each month has its own room.
    """
    if line.when_used_up != WhenUsedUp.STOP:
        return None
    if line.budget.kind == BudgetKind.RETAINER:
        rows = list(line.periods.select_related("period").order_by("period__starts_on"))
        places = [getattr(row_on(rows, day), "period_id", None) for day, _, _ in entries]
    else:
        places = [None] * len(entries)
    picked = {}
    for place, (day, minutes, billed) in zip(places, entries):
        _, so_far = picked.get(place, (day, 0))
        picked[place] = (day, so_far + counted(line, minutes, billed))
    for day, minutes in picked.values():
        left = left_on(line, day)
        if minutes and left is not None and left < 0:
            return (
                f"{line.name} {_what_is_left(left + minutes)}, and you picked {duration(minutes)}. "
                "Pick fewer entries, or add hours to the line first."
            )
    return None
