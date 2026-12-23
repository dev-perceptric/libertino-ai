# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""What the database keeps in order by itself, and the module's switch."""

import pytest
from django.db import IntegrityError, transaction

from plane.db.models import Placeholder
from plane.tests.contract.app.planning.helper import jan
from plane.tests.team import BASE
from plane.utils.modules import module_on, turn_off

pytestmark = [pytest.mark.contract, pytest.mark.django_db]


def refused(make):
    with pytest.raises(IntegrityError), transaction.atomic():
        make()


def test_a_booking_is_for_one_person_or_placeholder(ws, ana, book):
    designer = Placeholder.objects.create(workspace=ws, name="Designer")
    book(ana)
    book(placeholder=designer)
    refused(lambda: book(ana, placeholder=designer))
    refused(lambda: book(None, placeholder=None))


def test_days_in_order(book):
    book(first=jan(4), last=jan(4))
    refused(lambda: book(first=jan(5), last=jan(4)))


@pytest.mark.parametrize("fields", [{"divide": "full", "minutes": 60}, {"divide": "total"}, {"divide": "per_day"}])
def test_minutes_go_with_the_way_to_divide(book, fields):
    refused(lambda: book(**fields))


def test_no_booking_of_zero_minutes(book):
    refused(lambda: book(divide="per_day", minutes=0))


def test_every_save_gives_a_new_stamp(book):
    booking = book()
    first = booking.stamp
    booking.save()
    assert booking.stamp != first
    second = booking.stamp
    booking.save(keep_stamp=True)
    booking.refresh_from_db()
    assert booking.stamp == second


def test_planning_can_be_turned_on(ws, admin):
    turn_off(ws, "planning")
    rows = {row["key"]: row["is_on"] for row in admin.get(f"{BASE}/module-switches/").data["modules"]}
    assert rows["planning"] is False
    response = admin.patch(f"{BASE}/module-switches/", {"key": "planning", "is_on": True}, format="json")
    assert response.status_code == 200
    assert module_on(ws.slug, "planning")


def test_planning_is_off_until_someone_turns_it_on(other_ws):
    from plane.db.models import WorkspaceModule

    WorkspaceModule.objects.filter(workspace=other_ws).delete()
    assert not module_on(other_ws.slug, "planning")
