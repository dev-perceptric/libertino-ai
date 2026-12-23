# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Small things the plan's tests share."""

from datetime import date

from plane.tests.team import BASE

SPAN = "?first=2027-01-04&days=5"
PLAN = f"{BASE}/plan/"
BOOKINGS = f"{BASE}/bookings/"
CHANGE = f"{BASE}/bookings/change/{SPAN}"
UNDO = f"{BASE}/plan/undo/{SPAN}"
# Who is away, filled by the fixture ``away``
AWAY = {}


def jan(day):
    return date(2027, 1, day)


def absences(workspace_id, user_ids, first, last):
    """Stands in for time off."""
    return {key: minutes for key, minutes in AWAY.items() if key[0] in user_ids and first <= key[1] <= last}


def post(client, data, url=BOOKINGS, span=SPAN):
    return client.post(f"{url}{span}", data, format="json")


def new(project, *users, **fields):
    """The body for booking these people on full days, January 4 to 8."""
    return {
        "user_ids": [str(user.id) for user in users],
        "project_id": str(project.id),
        "first_day": "2027-01-04",
        "last_day": "2027-01-08",
        "divide": "full",
        **fields,
    }


def patch(client, booking, span=SPAN, version=None, **fields):
    data = {"version": str(version or booking.stamp), **fields}
    return client.patch(f"{BOOKINGS}{booking.id}/{span}", data, format="json")


def remove(client, booking, scope="one", version=None):
    return client.delete(f"{BOOKINGS}{booking.id}/{SPAN}&version={version or booking.stamp}&scope={scope}")


def picked(*bookings):
    return [{"id": str(row.id), "version": str(row.stamp)} for row in bookings]


def change(client, action, *bookings, **fields):
    data = {"action": action, **fields}
    if bookings:
        data["bookings"] = picked(*bookings)
    return client.post(CHANGE, data, format="json")
