# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Someone's own plan, day by day, with what they logged of it."""

# Python imports
from collections import Counter, defaultdict
from datetime import date, timedelta

# Django imports
from django.db.models import Sum

# Module imports
from plane.db.models import TimeEntry
from plane.utils.approvals import today_of
from plane.utils.modules import module_on
from plane.utils.planning.access import PlanAccess
from plane.utils.planning.board import work_item_data
from plane.utils.planning.days import booking_days, calendar_for, each_day

DAYS = 14


class LoggedTime:
    """The time this person logged from first to last, handed out to the bookings of each day."""

    def __init__(self, access, first, last):
        rows = (
            TimeEntry.objects.filter(workspace=access.workspace, user=access.user, date__gte=first, date__lte=last)
            .order_by()
            .values_list("date", "project_id", "issue_id")
            .annotate(minutes=Sum("minutes"))
        )
        self._left = defaultdict(Counter)
        for day, project_id, issue_id, minutes in rows:
            self._left[day, project_id][issue_id] += minutes

    def share(self, day, bookings) -> dict:
        """Minutes for each of these pairs of a booking and its minutes that day.

        A booking of a work item takes from that work item first. Then the others share the rest of their project,
        in the order they were made. Each takes no more than its own minutes.
        """
        taken = {}
        for of_an_item in (True, False):
            for booking, wanted in bookings:
                if bool(booking.issue_id) != of_an_item:
                    continue
                left, start = self._left[day, booking.project_id], wanted
                for key in [booking.issue_id] if of_an_item else list(left):
                    part = min(left[key], wanted)
                    left[key] -= part
                    wanted -= part
                taken[booking.id] = start - wanted
        return taken


def _booking_data(booking, minutes, access) -> dict:
    project = booking.project
    named = access.names(project)
    return {
        "id": str(booking.id),
        # A private project they aren't in anymore keeps its name to itself
        "project": {"id": str(project.id), "name": project.name, "logo_props": project.logo_props} if named else None,
        "work_item": work_item_data(booking, access) if named else None,
        "minutes": minutes,
        "is_firm": booking.is_firm,
        "note": booking.note if named else "",
    }


def own_plan_data(access: PlanAccess, first: date) -> dict:
    """Two weeks from ``first``. Always of the person who asks."""
    user, last = access.user, first + timedelta(days=DAYS - 1)
    bookings = list(
        access.all_bookings()
        .filter(user=user, first_day__lte=last, last_day__gte=first)
        .select_related("project", "issue__project")
        .order_by("created_at")
    )
    calendar = calendar_for(access.workspace, bookings, first, last, user_ids=[user.id])
    on_day = defaultdict(list)
    for booking in bookings:
        for day, minutes in booking_days(booking, calendar):
            on_day[day].append((booking, minutes))
    logged = LoggedTime(access, first, last) if module_on(access.workspace.slug, "time") else None
    days = []
    for day in each_day(first, last):
        shares = logged.share(day, on_day[day]) if logged else {}
        days.append(
            {
                "date": day,
                "room": calendar.room(user.id, day),
                "booked": sum(minutes for booking, minutes in on_day[day] if booking.is_firm),
                "off": calendar.off(user.id, day),
                "bookings": [
                    {**_booking_data(booking, minutes, access), "logged_minutes": shares.get(booking.id)}
                    for booking, minutes in on_day[day]
                ],
            }
        )
    return {"first": first, "today": today_of(user), "shows_maybe": access.settings.shows_maybe, "days": days}
