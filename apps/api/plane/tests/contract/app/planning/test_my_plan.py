# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Someone's own next two weeks, and what they logged of it."""

import pytest

from plane.db.models import Issue, PlanSettings, ProjectMember, TimeEntry
from plane.tests.contract.app.planning.helper import jan
from plane.tests.factories import ProjectFactory
from plane.tests.team import BASE
from plane.utils.modules import turn_off

pytestmark = [pytest.mark.contract, pytest.mark.django_db]

URL = f"{BASE}/my-plan/?first=2027-01-04"


@pytest.fixture
def item(ws, project):
    return Issue.objects.create(name="Homepage design", project=project, workspace=ws)


@pytest.fixture
def log(ws, project):
    def add(user, minutes, day=None, issue=None, on=project):
        return TimeEntry.objects.create(
            workspace=ws, project=on, user=user, issue=issue, work_item="WEB-1", date=day or jan(4), minutes=minutes
        )

    return add


def day_of(client, number=4):
    [found] = [day for day in client.get(URL).data["days"] if day["date"] == jan(number)]
    return found


def logged(client, number=4):
    return [row["logged_minutes"] for row in day_of(client, number)["bookings"]]


def test_the_example(as_ana, ana, project, item, book, holiday, clock):
    holiday(jan(6))
    booking = book(ana, last=jan(6), issue=item, note="Start with the header")
    data = as_ana.get(URL).data
    assert (data["first"], data["today"], data["shows_maybe"]) == (jan(4), jan(4), True)
    assert [day["date"] for day in data["days"]] == [jan(number) for number in range(4, 18)]
    assert data["days"][0] == {
        "date": jan(4),
        "room": 480,
        "booked": 480,
        "off": None,
        "bookings": [
            {
                "id": str(booking.id),
                "project": {"id": str(project.id), "name": "Website", "logo_props": {}},
                "work_item": {"id": str(item.id), "label": f"WEB-{item.sequence_id} Homepage design"},
                "minutes": 480,
                "is_firm": True,
                "note": "Start with the header",
                "logged_minutes": 0,
            }
        ],
    }
    assert data["days"][2] == {
        "date": jan(6),
        "room": 0,
        "booked": 0,
        "off": {"kind": "holiday", "name": "Epiphany", "minutes": 480},
        "bookings": [],
    }


def test_only_your_own(as_ana, admin, ana, marco, book):
    book(marco)
    assert day_of(as_ana)["bookings"] == []
    # Whatever is sent along
    assert as_ana.get(f"{URL}&user_id={marco.id}").data["days"][0]["bookings"] == []
    book(ana)
    assert day_of(admin)["bookings"] == []


def test_logged_on_the_work_item(as_ana, ana, marco, item, project, ws, book, log):
    other = Issue.objects.create(name="Footer", project=project, workspace=ws)
    book(ana, issue=item, divide="per_day", minutes=240)
    log(ana, 60, issue=item)
    log(ana, 90, issue=item)
    log(ana, 30, issue=other)
    log(marco, 240, issue=item)
    log(ana, 45, issue=item, day=jan(5))
    assert (logged(as_ana), logged(as_ana, 5), logged(as_ana, 7)) == ([150], [45], [0])


def test_shared_logged_time(as_ana, ana, item, book, log):
    """Two bookings of half a day, and 300 minutes logged. The first made takes 240."""
    for _ in range(2):
        book(ana, divide="per_day", minutes=240)
    log(ana, 300, issue=item)
    assert logged(as_ana) == [240, 60]


def test_the_work_item_comes_first(as_ana, ana, item, book, log):
    """The booking of the whole project gets what's left, also when it was made before."""
    book(ana, divide="per_day", minutes=240)
    book(ana, divide="per_day", minutes=240, issue=item)
    log(ana, 300, issue=item)
    assert logged(as_ana) == [60, 240]


def test_the_other_project_does_not_count(ws, as_ana, ana, item, book, log):
    shop = ProjectFactory(workspace=ws, name="Shop", identifier="SHOP")
    book(ana)
    log(ana, 300, on=shop)
    assert logged(as_ana) == [0]


def test_deleted_time_does_not_count(as_ana, ana, book, log):
    book(ana)
    log(ana, 300).delete()
    assert logged(as_ana) == [0]


def test_time_module_off(ws, as_ana, ana, book, log):
    book(ana)
    log(ana, 300)
    turn_off(ws, "time")
    assert logged(as_ana) == [None]


def test_time_off_and_holidays(as_ana, ana, book, away, holiday):
    holiday(jan(5), half=True)
    away(ana, jan(6))
    book(ana)
    assert (day_of(as_ana, 5)["room"], day_of(as_ana, 5)["off"]) == (
        240,
        {"kind": "holiday", "name": "Epiphany", "minutes": 240},
    )
    assert day_of(as_ana, 6) == {
        "date": jan(6),
        "room": 0,
        "booked": 0,
        "off": {"kind": "time_off", "name": None, "minutes": 480},
        "bookings": [],
    }


def test_maybe_is_not_booked(as_ana, ana, book):
    book(ana, is_firm=False)
    assert (day_of(as_ana)["booked"], day_of(as_ana)["bookings"][0]["is_firm"]) == (0, False)


def test_hidden_maybe(ws, as_ana, ana, book):
    PlanSettings.objects.create(workspace=ws, shows_maybe=False)
    book(ana, is_firm=False)
    mine = book(ana, is_firm=False, by=ana)
    assert as_ana.get(URL).data["shows_maybe"] is False
    assert [row["id"] for row in day_of(as_ana)["bookings"]] == [str(mine.id)]


def test_a_private_project_they_left(as_ana, ana, secret, book, ws):
    """They still know they're busy, and nothing more."""
    item = Issue.objects.create(name="Term sheet", project=secret, workspace=ws)
    booking = book(ana, project=secret, issue=item, note="Quiet")
    [row] = day_of(as_ana)["bookings"]
    assert row == {
        "id": str(booking.id),
        "project": None,
        "work_item": None,
        "minutes": 480,
        "is_firm": True,
        "note": "",
        "logged_minutes": 0,
    }


def test_not_in_the_project_anymore(as_ana, ana, project, item, book):
    book(ana, issue=item)
    ProjectMember.objects.filter(member=ana).update(is_active=False)
    [row] = day_of(as_ana)["bookings"]
    assert (row["project"]["name"], row["work_item"]) == ("Website", None)


@pytest.mark.parametrize("first", ["", "soon", "2027-02-30", "0001-01-01"])
def test_bad_days(as_ana, first):
    response = as_ana.get(f"{BASE}/my-plan/?first={first}")
    assert (response.status_code, response.data) == (400, {"error": "Pick a first day."})


def test_many_bookings_take_as_many_queries(as_ana, ana, item, book, log, django_assert_max_num_queries):
    for number in range(12):
        book(ana, issue=item if number % 2 else None)
        log(ana, 30, issue=item)
    with django_assert_max_num_queries(20):
        assert len(day_of(as_ana)["bookings"]) == 12
