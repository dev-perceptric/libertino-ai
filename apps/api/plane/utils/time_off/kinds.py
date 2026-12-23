# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""The kinds of time off, and opening each year."""

# Python imports
from datetime import date, timedelta
from decimal import Decimal

# Django imports
from django.db import transaction

# Module imports
from plane.app.permissions import ROLE
from plane.db.models import (
    TimeOff,
    TimeOffAllowance,
    TimeOffKind,
    TimeOffSettings,
    TimeOffType,
    User,
    WorkspaceMember,
)
from plane.utils.activity import changes_between, record_activity
from plane.utils.approvals import today_of
from plane.utils.time_off.count import Year, change_start, on_or_after, share, year_of

ONE_DAY = timedelta(days=1)
COLORS = ("green", "blue", "purple", "pink", "orange", "yellow", "red", "gray")
ICONS = ("globe", "callout", "calendar", "home", "gift", "moon", "book_closed", "briefs", "rocket", "star")

# The app names these in the reader's language until someone renames them
PRESETS = (
    {
        "preset": "holiday",
        "icon": "globe",
        "color": "green",
        "has_limit": True,
        "per_year": Decimal(25),
        "carry_limit": Decimal(5),
        "carry_until": "03-31",
    },
    {"preset": "sick", "icon": "callout", "color": "red", "needs_approval": False},
    {"preset": "unpaid", "icon": "calendar", "color": "gray", "is_paid": False},
    {
        "preset": "elsewhere",
        "icon": "home",
        "color": "blue",
        "type": TimeOffType.REMOTE,
        "needs_approval": False,
        "is_private": False,
    },
)


def set_up(workspace) -> TimeOffSettings:
    """The settings of time off here. The first time, they're made together with the four kinds."""
    if found := TimeOffSettings.objects.filter(workspace=workspace).first():
        return found
    with transaction.atomic():
        row, is_new = TimeOffSettings.objects.get_or_create(workspace=workspace)
        if is_new:
            TimeOffKind.objects.bulk_create(
                TimeOffKind(workspace=workspace, sort_order=(position + 1) * 1000, **values)
                for position, values in enumerate(PRESETS)
            )
    return row


def limited_kinds(workspace):
    """The kinds with a number of days per year. Only for these there's something left."""
    return TimeOffKind.objects.filter(workspace=workspace, type=TimeOffType.AWAY, has_limit=True)


def per_year_on(kind: TimeOffKind, year: Year) -> Decimal:
    if kind.next_from and year.first_day >= kind.next_from:
        return kind.next_per_year
    return kind.per_year


def year_after(years: list[dict], year: Year) -> Year:
    return year_of(years, year.last_day + ONE_DAY)


def joined_on(member: WorkspaceMember) -> date:
    return member.created_at.date()


def first_amount(kind: TimeOffKind, year: Year, member: WorkspaceMember, set_up_at, own_per_year=None) -> Decimal:
    """What someone gets in a year nobody corrected: their own number, or everyone's. A share, if they joined in it.

    Not for people who were here before time off was set up: that day says nothing about when they started.
    """
    whole = per_year_on(kind, year) if own_per_year is None else own_per_year
    return share(whole, joined_on(member), year) if member.created_at > set_up_at else whole


def carried_until(kind: TimeOffKind, year_start: date) -> date | None:
    return on_or_after(year_start, kind.carry_until) if kind.carry_until else None


def row_of(kind: TimeOffKind, year: Year, person_id, amount: Decimal, own_per_year=None) -> TimeOffAllowance:
    """Someone's row of a year, not saved, with the rule for carried days as it is now."""
    return TimeOffAllowance(
        workspace_id=kind.workspace_id,
        person_id=person_id,
        kind=kind,
        year_start=year.first_day,
        amount=amount,
        own_per_year=own_per_year,
        carry_limit=kind.carry_limit,
        carried_until=carried_until(kind, year.first_day),
    )


def row_after(last: TimeOffAllowance, kind: TimeOffKind, year: Year) -> TimeOffAllowance:
    """The row of a year that follows ``last``. Someone's own number stays, a correction doesn't."""
    own = last.own_per_year
    return row_of(kind, year, last.person_id, per_year_on(kind, year) if own is None else own, own)


def open_years(workspace, today: date, user_ids=None) -> None:
    """Give everyone their days for the running year, and for years that were missed, in order.

    What exists stays as it is, so running it twice or twice at once changes nothing.
    """
    settings = set_up(workspace)
    running = year_of(settings.years, today)
    kinds = list(limited_kinds(workspace).filter(archived_at=None))
    if not kinds:
        return
    members = WorkspaceMember.objects.filter(
        workspace=workspace,
        role__gte=ROLE.MEMBER.value,
        is_active=True,
        member__is_active=True,
        member__is_bot=False,
    )
    if user_ids is not None:
        members = members.filter(member_id__in=user_ids)
    latest = {
        (row.person_id, row.kind_id): row
        for row in TimeOffAllowance.objects.filter(workspace=workspace)
        .order_by("person_id", "kind_id", "-year_start")
        .distinct("person_id", "kind_id")
    }
    rows = []
    for member in members:
        for kind in kinds:
            last = latest.get((member.member_id, kind.id))
            if last is None:
                amount = first_amount(kind, running, member, settings.created_at)
                rows.append(row_of(kind, running, member.member_id, amount))
                continue
            year = year_of(settings.years, last.year_start)
            while year.last_day < running.first_day:
                year = year_after(settings.years, year)
                last = row_after(last, kind, year)
                rows.append(last)
    TimeOffAllowance.objects.bulk_create(rows, batch_size=500, ignore_conflicts=True)


def is_used(kind: TimeOffKind) -> bool:
    return TimeOff.all_objects.filter(kind=kind).exists()


def running_year(settings: TimeOffSettings, user: User) -> Year:
    """The year that runs where this person is."""
    return year_of(settings.years, today_of(user))


def kind_values(kind: TimeOffKind) -> dict:
    """A kind as its history shows it."""
    fields = ("name", "color", "icon", "type", "is_paid", "unit", "has_limit", "per_year", "next_per_year", "next_from")
    more = ("carry_limit", "carry_until", "needs_approval", "is_private")
    return {**{field: getattr(kind, field) for field in (*fields, *more)}, "is_archived": kind.archived_at is not None}


def _use_from(kind: TimeOffKind, year: Year, settings: TimeOffSettings) -> None:
    """Give a new number to everyone whose number wasn't corrected and who has no own one.

    Also for the next year: its rows are there as soon as it's that day anywhere.
    """
    rows = list(
        TimeOffAllowance.objects.select_for_update().filter(
            kind=kind, year_start__gte=year.first_day, is_by_hand=False, own_per_year=None
        )
    )
    members = {
        row.member_id: row
        for row in WorkspaceMember.objects.filter(
            workspace_id=kind.workspace_id, member_id__in={row.person_id for row in rows}
        )
    }
    for row in rows:
        its_year = year_of(settings.years, row.year_start)
        row.amount = first_amount(kind, its_year, members[row.person_id], settings.created_at)
    TimeOffAllowance.objects.bulk_update(rows, ["amount"], batch_size=500)


def _carry_from(kind: TimeOffKind, year: Year) -> None:
    """Use the rule for carried days in years that are open already and haven't started here."""
    rows = TimeOffAllowance.objects.filter(kind=kind, year_start__gte=year.first_day)
    for start in set(rows.values_list("year_start", flat=True)):
        rows.filter(year_start=start).update(carry_limit=kind.carry_limit, carried_until=carried_until(kind, start))


@transaction.atomic
def change_kind(kind: TimeOffKind, data: dict, *, per_year_from: str | None, actor) -> TimeOffKind:
    """Save changes to a kind. ``per_year_from`` is ``this_year`` or ``next_year`` for another number of days."""
    settings = set_up(kind.workspace)
    year, before = running_year(settings, actor), kind_values(kind)
    if kind.next_from and kind.next_from <= year.first_day:
        # The planned number has started since
        kind.per_year, kind.next_per_year, kind.next_from = kind.next_per_year, None, None
    following = year_after(settings.years, year)
    is_sent, per_year = "per_year" in data, data.pop("per_year", kind.per_year)
    for field, value in data.items():
        setattr(kind, field, value)
    if kind.type == TimeOffType.REMOTE:
        kind.has_limit = False
    if is_sent and per_year_from == "next_year":
        is_other = per_year != kind.per_year
        kind.next_per_year = per_year if is_other else None
        kind.next_from = following.first_day if is_other else None
        _use_from(kind, following, settings)
    elif per_year != kind.per_year:
        kind.per_year, kind.next_per_year, kind.next_from = per_year, None, None
        _use_from(kind, year, settings)
    if {"carry_limit", "carry_until"} & set(data):
        _carry_from(kind, following)
    kind.save()
    record_activity(kind, "updated", actor=actor, changes=changes_between(before, kind_values(kind)))
    return kind


def start_years_on(settings: TimeOffSettings, month_day: str, today: date) -> None:
    """Let the year start on another day, from its next date on. Numbers planned for the next year move along."""
    settings.years = change_start(settings.years, month_day, today)
    following = year_after(settings.years, year_of(settings.years, today))
    TimeOffKind.objects.filter(workspace_id=settings.workspace_id, next_from__gt=today).update(
        next_from=following.first_day
    )
