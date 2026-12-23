# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Every message about time off. None says what kind it is, except "sick" to whoever decides for that person."""

# Python imports
from collections import Counter
from datetime import date

# Django imports
from django.db.models import Q

# Module imports
from plane.db.models import Approval, ApprovalState, TimeOff, TimeOffType, User
from plane.utils.approvals import approvers_for, today_of
from plane.utils.client_portal import person_name
from plane.utils.notify import notify
from plane.utils.time_off.access import Reader
from plane.utils.time_off.away import assigned_to, counted_until, open_work, work_due
from plane.utils.time_off.bookings import certain_bookings


def day_text(day: date) -> str:
    return f"{day:%B} {day.day}, {day.year}"


def days_text(first_day: date, last_day: date) -> str:
    if first_day == last_day:
        return f"on {day_text(first_day)}"
    return f"from {day_text(first_day)} until {day_text(last_day)}"


def _tell(receivers, row: TimeOff, text: str, params: dict, *, actor: User, subject: str, body: str, opens=True):
    """``opens`` is for people who may read the request itself."""
    page = f"/{row.workspace.slug}/time-off/"
    notify(
        receivers,
        workspace=row.workspace,
        module="time_off",
        record=row,
        text_key=f"time_off.notify.{text}",
        params=params,
        url=f"{page}?request={row.id}" if opens else page,
        actor=actor,
        email={"subject": subject, "heading": subject, "body": body, "button": "Open time off"},
    )


def _about(name: str, first_day: date, last_day: date) -> dict[str, str]:
    """``span`` lets the texts say "on January 4" for one day."""
    span = "day" if first_day == last_day else "days"
    return {"name": name, "first_day": first_day.isoformat(), "last_day": last_day.isoformat(), "span": span}


def tell_added(row: TimeOff, actor: User) -> None:
    """An admin added days for someone."""
    name, until = person_name(actor), counted_until(row, today_of(row.person))
    _tell(
        [row.person],
        row,
        "added",
        _about(name, row.first_day, until),
        actor=actor,
        subject=f"{name} added time off for you",
        body=f"It's {days_text(row.first_day, until)}, and it's approved already.",
    )


def _deciders(row: TimeOff) -> tuple[list[User], list[User]]:
    """Who decides for this person today: those who may read everything, and those who only stand in."""
    knowing, standing_in = [], []
    for user in approvers_for(row.person, row.workspace):
        knows = Reader(user, row.workspace.slug).knows_all_of(row.person_id)
        (knowing if knows else standing_in).append(user)
    return knowing, standing_in


def tell_cancelled(row: TimeOff, first_day: date, last_day: date, actor: User) -> None:
    """These days came back. The person hears it from an admin, and whoever decided hears it from the person."""
    knowing, others = [row.person], []
    if actor.id == row.person_id:
        decided = Approval.objects.filter(kind="time_off", record_id=row.id, state=ApprovalState.APPROVED)
        knowing, others = _deciders(row)
        others = {*others, *User.objects.filter(id__in=decided.values("decided_by"))} - {*knowing}
    name, days = person_name(actor), days_text(first_day, last_day)
    for receivers, opens in ((knowing, True), (others, False)):
        _tell(
            receivers,
            row,
            "cancelled",
            _about(name, first_day, last_day),
            actor=actor,
            subject=f"{name} canceled time off {days}",
            body=f"Those days are working days again in {row.workspace.name}.",
            opens=opens,
        )


def tell_no_need(row: TimeOff) -> None:
    """Something that needed no yes. Whoever would decide gets to know."""
    name, days = person_name(row.person), days_text(row.first_day, row.last_day)
    is_remote = row.kind.type == TimeOffType.REMOTE
    knowing, standing_in = _deciders(row)
    if is_remote and row.kind.is_private:
        standing_in = []
    for receivers, opens in ((knowing, True), (standing_in, False)):
        _tell(
            receivers,
            row,
            "elsewhere" if is_remote else "no_need",
            _about(name, row.first_day, row.last_day),
            actor=row.person,
            subject=f"{name} {'works elsewhere' if is_remote else 'is away'} {days}",
            body="It didn't need a yes." + (" You can look at it any time." if opens else ""),
            opens=opens,
        )


def tell_sick(row: TimeOff) -> None:
    """Whoever decides for them reads that they're sick. The leads of today's work only read that they're away.

    So does whoever stands in for the manager or an admin.
    """
    person, today = row.person, row.first_day
    name, (deciders, standing_in) = person_name(person), _deciders(row)
    _tell(
        deciders,
        row,
        "sick",
        {"name": name},
        actor=person,
        subject=f"{name} is sick today",
        body="It stays open until they say they're back.",
    )
    is_todays = Q(target_date=today) | Q(start_date__lte=today, target_date__gte=today)
    work = assigned_to(open_work(row.workspace), [person.id]).filter(is_todays, project__project_lead__isnull=False)
    booked = certain_bookings(row.workspace, [person.id], today, today).filter(project__project_lead__isnull=False)
    leads = {
        lead_id for rows in (work, booked) for lead_id in rows.values_list("project__project_lead_id", flat=True)
    } - {user.id for user in deciders}
    row.told = sorted(str(user_id) for user_id in leads | {user.id for user in (*deciders, *standing_in)})
    row.save(update_fields=["told"])
    for receivers, body in (
        (leads, "They have work for today in a project of yours. Have a look if it can wait."),
        ({user.id for user in standing_in} - leads, "You answer for their manager today, so it's good to know."),
    ):
        _tell(
            receivers,
            row,
            "away_today",
            {"name": name},
            actor=person,
            subject=f"{name} is away today",
            body=body,
            opens=False,
        )


def tell_not_sick(row: TimeOff) -> None:
    """The sick day was a mistake. Everyone who was told about it hears that too."""
    name, (deciders, _) = person_name(row.person), _deciders(row)
    told, knowing = set(row.told), {str(user.id) for user in deciders}
    for receivers, word, opens in ((told & knowing, "sick", True), (told - knowing, "away", False)):
        _tell(
            receivers,
            row,
            f"{word}_undone",
            {"name": name},
            actor=row.person,
            subject=f"{name} isn't {word} after all",
            body="They took it back, so you can plan with them again.",
            opens=opens,
        )


def tell_leads(row: TimeOff, *, actor: User, from_day: date | None = None) -> None:
    """Remind the leads of work that is due while someone is away. Nothing is moved by itself."""
    if row.kind.type != TimeOffType.AWAY:
        return
    today = today_of(row.person)
    first_day, last_day = max(from_day or row.first_day, today), counted_until(row, today)
    if last_day < first_day:
        return
    due = work_due(row.person, row.workspace, first_day, last_day)
    counts = Counter(due.order_by().values_list("project__project_lead_id", flat=True))
    name = person_name(row.person)
    for lead_id in sorted(set(counts) - {None, row.person_id, actor.id}):
        count = counts[lead_id]
        items = "1 work item of yours is due then" if count == 1 else f"{count} work items of yours are due then"
        _tell(
            [lead_id],
            row,
            "work_due",
            {**_about(name, row.first_day, last_day), "count": count},
            actor=actor,
            subject=f"{name} is away {days_text(row.first_day, last_day)}",
            body=f"{items[0].upper()}{items[1:]}. Nothing was moved, so have a look at what to do.",
            opens=False,
        )
