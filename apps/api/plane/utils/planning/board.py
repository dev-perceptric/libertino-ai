# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""The plan as one answer: rows of people with small lists of minutes, and the bookings in them.

Everything is asked for once, whatever the number of people. The adding up per week is left to the browser.
"""

# Python imports
from collections import defaultdict
from datetime import date, timedelta

# Django imports
from django.db.models import Q

# Module imports
from plane.app.permissions import ROLE
from plane.db.models import Placeholder, Project, ProjectMember, User
from plane.utils.api import person_data
from plane.utils.approvals import today_of
from plane.utils.modules import module_on
from plane.utils.planning.access import PlanAccess
from plane.utils.planning.days import away_days, booking_days, calendar_for, each_day, team_members
from plane.utils.planning.undo import undo_data
from plane.utils.time_tracking import ProjectClients, work_item_label

# What the board needs of a booking. The rest would only cost time, with thousands of them
BOOKING_FIELDS = (
    *("project", "user", "placeholder", "created_by", "first_day", "last_day", "divide", "minutes"),
    *("is_firm", "note", "series", "stamp"),
    *("service", "service__deleted_at"),
    *("issue__name", "issue__sequence_id", "issue__project", "issue__deleted_at"),
)


def work_item_data(booking, access) -> dict | None:
    """Only for people who can open the project's work items."""
    issue = booking.issue
    if issue is None or issue.deleted_at or not access.sees_work_items(issue.project_id):
        return None
    return {"id": str(issue.id), "label": work_item_label(issue)}


def booking_data(booking, access, calendar, first: date, days: int) -> dict:
    minutes = booking_days(booking, calendar)
    start = max(booking.first_day, first)
    length = max(0, (min(booking.last_day, first + timedelta(days=days - 1)) - start).days + 1)
    hours = [0] * length
    for day, amount in minutes:
        if 0 <= (place := (day - start).days) < length:
            hours[place] = amount
    return {
        "id": str(booking.id),
        "version": str(booking.stamp),
        "user_id": str(booking.user_id) if booking.user_id else None,
        "placeholder_id": str(booking.placeholder_id) if booking.placeholder_id else None,
        "project_id": str(booking.project_id),
        "work_item": work_item_data(booking, access),
        "service_id": str(booking.service_id) if booking.service and not booking.service.deleted_at else None,
        "first_day": booking.first_day,
        "last_day": booking.last_day,
        "divide": booking.divide,
        "minutes": booking.minutes,
        "all_minutes": sum(amount for _, amount in minutes),
        "is_firm": booking.is_firm,
        "note": booking.note,
        "series_id": str(booking.series) if booking.series else None,
        "can_change": access.can_change(booking),
        # Where ``hours`` starts, counted in days from the first one of the span
        "from": (start - first).days if length else 0,
        "hours": hours,
        "away_days": away_days(booking, calendar),
    }


def bookings_data(bookings, access: PlanAccess, first: date, days: int) -> list[dict]:
    """Bookings this person may see by name, with their hours in the span."""
    calendar = calendar_for(access.workspace, bookings, first, first + timedelta(days=days - 1))
    return [booking_data(booking, access, calendar, first, days) for booking in bookings]


def placeholder_data(row) -> dict:
    return {
        "id": str(row.id),
        "name": row.name,
        "role": row.role,
        "color": row.color,
        "minutes_per_week": row.minutes_per_week,
    }


def _busy_rows(bookings, calendar, first, days):
    """Minutes per day of the bookings this person may not know more about, firm and maybe apart."""
    rows = defaultdict(lambda: [0] * days)
    for booking in bookings:
        row = rows[booking.user_id or booking.placeholder_id, booking.is_firm]
        for day, minutes in booking_days(booking, calendar):
            if 0 <= (place := (day - first).days) < days:
                row[place] += minutes
    return rows


def _team(access, today):
    """The team by name, then who left and still has work ahead that this person can see."""
    team = set(team_members(access.workspace).values_list("member_id", flat=True))
    left = set(
        access.bookings()
        .filter(last_day__gte=today, user_id__isnull=False)
        .exclude(user_id__in=team)
        .order_by()
        .values_list("user_id", flat=True)
        .distinct()
    )
    users = User.objects.filter(id__in=team | left).select_related("avatar_asset")
    rows = [{**person_data(user), "has_left": user.id in left} for user in users]
    return team, left, sorted(rows, key=lambda row: (row["has_left"], row["name"].lower(), row["id"]))


def _projects_data(access, projects, team, booked_on, clients):
    team_of = defaultdict(list)
    members = ProjectMember.objects.filter(
        workspace=access.workspace, is_active=True, role__gte=ROLE.MEMBER.value, member_id__in=team
    )
    for project_id, user_id in members.values_list("project_id", "member_id"):
        team_of[project_id].append(str(user_id))
    clients_of = defaultdict(list)
    for company_id, project_ids in clients.projects_of.items() if clients else ():
        for project_id in project_ids:
            clients_of[project_id].append(str(company_id))
    data = []
    for project in projects:
        is_open = project.archived_at is None
        if not access.names(project) or not (is_open or project.id in booked_on):
            continue
        books_anyone = is_open and access.can_add_to(project.id)
        can_book = books_anyone or (is_open and access.can_book(project.id, access.user.id))
        data.append(
            {
                "id": str(project.id),
                "name": project.name,
                "identifier": project.identifier,
                "logo_props": project.logo_props,
                "client_ids": sorted(clients_of[project.id]),
                "first_day": project.start_date,
                "last_day": project.target_date,
                "is_open": is_open,
                # An admin can plan on a private project without being in it
                "can_open": project.network != 0 or project.id in access.project_roles,
                "can_book": can_book,
                "only_self": can_book and not books_anyone,
                "team_ids": sorted(team_of[project.id]) if can_book else [],
            }
        )
    return data


def _projects(workspace) -> dict:
    """Every project once, by name, with only what the plan shows. The bookings share them."""
    fields = ("name", "identifier", "logo_props", "network", "start_date", "target_date", "archived_at")
    return {row.id: row for row in Project.objects.filter(workspace=workspace).order_by("name").only(*fields)}


def _found_bookings(access, projects, people, placeholders, first, last) -> list:
    """The bookings of these people and placeholders in the span, private ones too."""
    rows = list(
        access.all_bookings()
        .filter(first_day__lte=last, last_day__gte=first)
        .filter(Q(user_id__in=people) | Q(placeholder__in=placeholders))
        .select_related("issue", "service")
        .only(*BOOKING_FIELDS)
        .order_by("first_day", "created_at")
    )
    for booking in rows:
        booking.project = projects[booking.project_id]
        if booking.issue:
            booking.issue.project = projects.get(booking.issue.project_id) or booking.project
    return rows


def settings_data(settings) -> dict:
    return {"can_book_self": settings.can_book_self, "shows_maybe": settings.shows_maybe}


def plan_data(access: PlanAccess, first: date, days: int) -> dict:
    workspace, last = access.workspace, first + timedelta(days=days - 1)
    team, left, people = _team(access, today_of(access.user))
    placeholders = list(Placeholder.objects.filter(workspace=workspace))
    projects = _projects(workspace)
    found = _found_bookings(access, projects, team | left, placeholders, first, last)
    named, private = [], []
    for booking in found:
        (named if access.names(booking.project) else private).append(booking)
    calendar = calendar_for(workspace, [*named, *private], first, last, user_ids=team, placeholders=placeholders)
    busy, dates = _busy_rows(private, calendar, first, days), each_day(first, last)
    nothing = [0] * days

    def busy_data(key):
        return {"busy": busy.get((key, True), nothing), "busy_maybe": busy.get((key, False), nothing)}

    ids = {str(user_id): user_id for user_id in team | left}
    for person in people:
        user_id = ids[person["id"]]
        off = ((place, calendar.off(user_id, day)) for place, day in enumerate(dates))
        person.update(
            room=[calendar.room(user_id, day) for day in dates],
            **busy_data(user_id),
            off=[{"at": place, **day} for place, day in off if day],
        )
    clients = ProjectClients(workspace.slug) if module_on(workspace.slug, "clients") else None
    projects_data = _projects_data(access, projects.values(), team, {booking.project_id for booking in named}, clients)
    return {
        "first": first,
        "days": days,
        "can": {
            "book": any(project["can_book"] for project in projects_data),
            "book_self": access.settings.can_book_self and any(map(access.books_self_on, access.project_roles)),
            "manage": access.is_admin,
        },
        "settings": settings_data(access.settings),
        "people": people,
        "placeholders": [
            {
                **placeholder_data(row),
                # Nothing to compare with while nobody filled in their hours
                "room": [calendar.room(row.id, day) for day in dates] if row.minutes_per_week else None,
                **busy_data(row.id),
            }
            for row in placeholders
        ],
        "projects": projects_data,
        "clients": sorted(
            ({"id": str(row.id), "name": row.name} for row in clients.companies.values()) if clients else [],
            key=lambda row: row["name"].lower(),
        ),
        "bookings": [booking_data(booking, access, calendar, first, days) for booking in named],
        "undo": undo_data(access.user, workspace),
    }
