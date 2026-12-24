# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Hours that are left to plan on the lines of a budget: what was planned, less what's worked and what's booked.

Bookings count from today on. Today's doesn't count anymore once that person logged time on that line today. Hours
fall where the plan shows them, so holidays and days off take none. This is the one place that works it out.
"""

# Python imports
from collections import defaultdict
from collections.abc import Iterable
from dataclasses import dataclass, field
from datetime import date, timedelta
from types import SimpleNamespace
from uuid import UUID

# Django imports
from django.db.models import Q

# Module imports
from plane.db.models import Billing, Booking, BudgetState, Service
from plane.utils.budget import budget_sums, live_time, planned_minutes_of
from plane.utils.budget_periods import is_paused, retainer_periods, spans, terms_for, with_terms
from plane.utils.planning.access import PlanAccess
from plane.utils.planning.days import booking_days, calendar_for

# The next month of a retainer shows up under "Not planned yet" this long before it begins
AHEAD = timedelta(days=14)
FAR = date.max


def sees_every_maybe(access) -> bool:
    """An admin can hide bookings that aren't certain. A sum over some of them would be wrong, so it's left out."""
    return access.settings.shows_maybe or access.is_admin


@dataclass
class Booked:
    """What bookings take, in minutes. ``placeholders`` are the ones who still have to become a person."""

    firm: int = 0
    maybe: int = 0
    on_placeholders: int = 0
    placeholders: set[str] = field(default_factory=set)
    # Some of it is on a project this person doesn't know about
    has_hidden: bool = False


@dataclass(frozen=True)
class Room:
    """A line in one month of a retainer, or a line of another budget over all of its days."""

    line: Service
    first: date | None
    last: date | None
    # None when nobody said how many hours
    planned: int | None
    worked: int
    booked: Booked

    @property
    def left(self) -> int | None:
        """Below zero is more than was sold."""
        return None if self.planned is None else self.planned - self.worked - self.booked.firm

    @property
    def to_place(self) -> int:
        """Hours that no person has yet."""
        return max(self.left or 0, 0) + self.booked.on_placeholders


class Bookings:
    """The bookings on these lines from today on, day by day.

    ``without`` is a booking that's being changed, so it doesn't count against itself. With ``project_ids`` it also
    knows the hours in these projects that are on no line.
    """

    def __init__(self, access: PlanAccess, line_ids, today: date, *, project_ids=(), without: UUID | None = None):
        self.access, self.today = access, today
        no_line = Q(project__in=project_ids) & (Q(service__isnull=True) | Q(service__deleted_at__isnull=False))
        rows = Booking.objects.filter(
            Q(service__in=line_ids) | no_line,
            workspace=access.workspace,
            project__deleted_at__isnull=True,
            last_day__gte=today,
        )
        if without:
            rows = rows.exclude(id=without)
        self._logged = set(
            live_time().filter(service__in=line_ids, date=today).order_by().values_list("user_id", "service_id")
        )
        found = list(rows.select_related("project", "placeholder", "service"))
        self._days = defaultdict(list)
        for booking, days in self._with_days(found):
            on_line = booking.service_id if booking.service_id and not booking.service.deleted_at else None
            self._days[on_line or booking.project_id].append((booking, days))

    def _with_days(self, bookings):
        if bookings:
            calendar = calendar_for(self.access.workspace, bookings, self.today, self.today)
            for booking in bookings:
                yield (
                    booking,
                    [(day, minutes) for day, minutes in booking_days(booking, calendar) if self._counts(booking, day)],
                )

    def _counts(self, booking, day) -> bool:
        has_logged = day == self.today and (booking.user_id, booking.service_id) in self._logged
        return day >= self.today and not has_logged

    def between(self, key: UUID, first: date | None, last: date | None) -> Booked:
        """On a line, or for the id of a project what's on no line there."""
        booked = Booked()
        for booking, days in self._days.get(key, ()):
            minutes = _sum(days, first, last)
            if not minutes:
                continue
            booked.has_hidden |= not self.access.names(booking.project)
            if not booking.is_firm:
                booked.maybe += minutes
                continue
            booked.firm += minutes
            if booking.placeholder_id:
                booked.on_placeholders += minutes
                booked.placeholders.add(booking.placeholder.name)
        return booked

    def asked(self, bookings: list[Booking], first: date | None, last: date | None) -> int:
        """What bookings that aren't saved yet would take of these days."""
        return sum(_sum(days, first, last) for _, days in self._with_days(bookings))


def _sum(days, first, last) -> int:
    return sum(minutes for day, minutes in days if (first or date.min) <= day <= (last or FAR))


def rooms(budgets: Iterable, today: date, bookings: Bookings, *, since: date, through: date) -> dict[UUID, list[Room]]:
    """The room on each line of these budgets, by line. A retainer has one for each month between the two days.

    Budgets need their client and workspace.
    """
    budgets, found = list(budgets), defaultdict(list)
    retainers = [budget for budget in budgets if budget.has_months]
    for sums in budget_sums([budget for budget in budgets if not budget.has_months], today).values():
        budget = sums.budget
        for row in sums.lines:
            booked = bookings.between(row.line.id, None, None)
            found[row.line.id].append(
                Room(row.line, budget.starts_on, budget.ends_on, row.planned_minutes, row.worked, booked)
            )
    if not retainers:
        return found
    lines = defaultdict(list)
    for line in Service.objects.filter(budget__in=retainers, closed_at__isnull=True):
        lines[line.budget_id].append(line)
    for budget_id, months in retainer_periods(retainers, today).items():
        stored = {month.period.starts_on: month for month in months}
        budget = next(budget for budget in retainers if budget.id == budget_id)
        for first, last in spans(budget, through).items():
            if last < since:
                continue
            if month := stored.get(first):
                for row in month.lines:
                    booked = bookings.between(row.line.id, first, month.period.ends_on)
                    room = Room(row.line, first, month.period.ends_on, row.planned_minutes, row.worked, booked)
                    found[row.line.id].append(room)
            elif first > today and not is_paused(budget, first):
                # It isn't open yet, so nothing can be said about hours that are carried into it
                for line in lines[budget_id]:
                    line.budget = budget
                    planned = planned_minutes_of(with_terms(line, SimpleNamespace(**terms_for(line, first))))
                    booked = bookings.between(line.id, first, last)
                    found[line.id].append(Room(line, first, last, planned, 0, booked))
    return found


def _budgets_of(lines) -> list:
    return list({line.budget_id: line.budget for line in lines}.values())


def rooms_for_booking(lines, today: date, bookings: Bookings, first: date | None, last: date | None):
    """The room on the lines someone can pick, for the days they're booking."""
    budgets = _budgets_of(lines)
    if first and last:
        return rooms(budgets, today, bookings, since=first, through=last)
    found = rooms(budgets, today, bookings, since=today, through=_soon(budgets, today))
    return {line_id: line_rooms[:1] for line_id, line_rooms in found.items()}


def _soon(budgets, today: date) -> date:
    """Far enough for a retainer that hasn't started yet to show its first month."""
    return max([today, *(budget.starts_on for budget in budgets if budget.has_months and budget.starts_on)])


def project_bars(project_ids, budgets, today: date, access: PlanAccess) -> dict[UUID, dict]:
    """What's worked, booked and left on the budgets of each project, in lines that have planned hours."""
    budgets = [budget for budget in budgets if budget.state == BudgetState.ACTIVE]
    line_ids = Service.objects.filter(budget__in=budgets).values_list("id", flat=True)
    bookings = Bookings(access, list(line_ids), today, project_ids=project_ids)
    rows = defaultdict(list)
    for line_rooms in rooms(budgets, today, bookings, since=today, through=today).values():
        for room in line_rooms:
            if room.planned is not None and room.line.billing != Billing.COST:
                rows[room.line.budget_id].append(room)
    found = {}
    for project_id in project_ids:
        own = []
        for budget in budgets:
            if budget.project_id == project_id:
                sold = [room for room in rows[budget.id] if room.line.billing != Billing.NOT_BILLED]
                # Without anything to bill, the team's own hours are what the budget is about
                own += sold or rows[budget.id]
        loose = bookings.between(project_id, None, None)
        found[project_id] = {
            "planned_minutes": sum(room.planned for room in own) if own else None,
            "worked_minutes": sum(room.worked for room in own),
            "booked_minutes": sum(room.booked.firm for room in own),
            "maybe_minutes": sum(room.booked.maybe for room in own),
            "left_minutes": sum(room.left for room in own) if own else None,
            "without_line_minutes": loose.firm,
            "has_hidden": any(room.booked.has_hidden for room in own),
        }
    return found


def sold_lines(budgets):
    """The open lines that people can be booked for."""
    return Service.objects.filter(budget__in=budgets, closed_at__isnull=True).exclude(
        billing__in=[Billing.COST, Billing.NOT_BILLED]
    )


def not_planned(budgets, today: date, access: PlanAccess) -> list[Room]:
    """Sold hours that no person has yet, the soonest end first."""
    budgets = [budget for budget in budgets if budget.state == BudgetState.ACTIVE]
    ids = set(sold_lines(budgets).values_list("id", flat=True))
    found = rooms(budgets, today, Bookings(access, list(ids), today), since=today, through=today + AHEAD)
    rows = [room for line_id in ids for room in found.get(line_id, ()) if room.planned is not None and room.to_place]
    return sorted(
        rows, key=lambda room: (room.last or FAR, room.first or FAR, room.line.name.lower(), str(room.line.id))
    )
