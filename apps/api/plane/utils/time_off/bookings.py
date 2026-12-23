# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""What people were planned on while they're away. Nothing here changes the plan."""

# Python imports
from collections.abc import Iterable
from datetime import date
from uuid import UUID

# Django imports
from django.db.models import QuerySet

# Module imports
from plane.db.models import Booking, TimeOff, TimeOffType, User
from plane.utils.modules import module_on
from plane.utils.planning.access import PlanAccess


def _during(rows: QuerySet[Booking], people: Iterable[UUID], first: date, last: date) -> QuerySet[Booking]:
    return rows.filter(user_id__in=people, first_day__lte=last, last_day__gte=first)


def certain_bookings(workspace, people: Iterable[UUID], first: date, last: date) -> QuerySet[Booking]:
    """Without the ones that are only a maybe, which not everyone may know about."""
    if not module_on(workspace.slug, "planning"):
        return Booking.objects.none()
    rows = Booking.objects.filter(workspace=workspace, project__deleted_at__isnull=True, is_firm=True)
    return _during(rows, people, first, last)


def booked_data(row: TimeOff, first: date, last: date, reader: User) -> dict:
    """Their bookings on these days, as this reader sees the plan. ``hidden`` is for projects they can't know about."""
    if row.kind.type != TimeOffType.AWAY or not module_on(row.workspace.slug, "planning"):
        return {"items": [], "hidden": False}
    access = PlanAccess(reader, row.workspace)
    bookings = _during(access.all_bookings(), [row.person_id], first, last)
    bookings = list(bookings.select_related("project").order_by("first_day", "created_at"))
    named = [booking for booking in bookings if access.names(booking.project)]
    return {
        "items": [
            {
                "id": str(booking.id),
                "project": {"id": str(booking.project_id), "name": booking.project.name},
                "first_day": booking.first_day,
                "last_day": booking.last_day,
                "is_firm": booking.is_firm,
            }
            for booking in named
        ],
        "hidden": len(named) < len(bookings),
    }
