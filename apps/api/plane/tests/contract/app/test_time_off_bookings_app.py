# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""What someone was planned on, shown when they ask for time off and when someone answers."""

import pytest

from plane.db.models import Booking, Notification, TimeOff
from plane.tests.factories import ProjectFactory, ProjectMemberFactory
from plane.tests.team import BASE, client_for
from plane.tests.time_off import URL, january
from plane.utils.modules import turn_off, turn_on
from plane.utils.planning.days import load

pytestmark = [pytest.mark.contract, pytest.mark.django_db]

NOTHING = {"items": [], "hidden": False}


@pytest.fixture
def lena(off, person):
    return person("Lena Berg")


@pytest.fixture
def marco(person, lena):
    """Lena is his manager."""
    return person("Marco Ruiz", manager=lena)


@pytest.fixture
def planned(ws, off):
    turn_on(ws, "planning")


@pytest.fixture
def web(ws):
    return ProjectFactory(workspace=ws, name="Website", identifier="SITE", network=2)


@pytest.fixture
def secret(ws):
    """A private project that only the owner is in."""
    row = ProjectFactory(workspace=ws, name="Hush merger", identifier="HUSH", network=0)
    ProjectMemberFactory(project=row, workspace=ws, member=ws.owner, role=20)
    return row


@pytest.fixture
def book(ws, web, planned):
    def add(person, first=4, last=8, project=None, **fields):
        row = Booking(
            workspace=ws, project=project or web, user=person, first_day=january(first), last_day=january(last),
            **{"divide": "full", **fields},
        )  # fmt: skip
        row.save(created_by_id=ws.owner_id)
        return row

    return add


@pytest.fixture
def values(kind):
    def make(first, last, preset="holiday"):
        return {"kind_id": str(kind(preset).id), "first_day": str(january(first)), "last_day": str(january(last))}

    return make


@pytest.fixture
def preview(values):
    """What the form shows before sending."""

    def get(user, preset="holiday"):
        response = client_for(user).get(f"{URL}requests/preview/", values(4, 8, preset))
        assert response.status_code == 200, response.data
        return response.data

    return get


@pytest.fixture
def ask(values):
    def post(user, first=4, last=8):
        response = client_for(user).post(f"{URL}requests/", values(first, last), format="json")
        assert response.status_code == 201, response.data
        return response.data["id"]

    return post


def line(row, project):
    return {
        "id": str(row.id),
        "project": {"id": str(project.id), "name": project.name},
        "first_day": row.first_day,
        "last_day": row.last_day,
        "is_firm": row.is_firm,
    }


def test_the_form_shows_what_you_were_planned_on(marco, book, preview, web, person):
    first, late = book(marco, 1, 4), book(marco, 8, 12, is_firm=False)
    book(marco, 11, 12)
    book(person("Nora Lind"))
    assert preview(marco)["booked"] == {"items": [line(first, web), line(late, web)], "hidden": False}


def test_working_elsewhere_changes_nothing_about_the_plan(marco, book, preview):
    book(marco)
    assert preview(marco, "elsewhere")["booked"] == NOTHING


def test_nothing_without_planning(ws, marco, book, preview):
    book(marco)
    turn_off(ws, "planning")
    assert preview(marco)["booked"] == NOTHING


def test_whoever_answers_sees_the_plan_as_they_always_do(ws, marco, lena, book, ask, web, secret):
    """Lena runs neither project, and can't know about the private one."""
    row = book(marco)
    row_id = ask(marco)
    detail = f"{URL}requests/{row_id}/"
    assert client_for(lena).get(detail).data["booked"] == {"items": [line(row, web)], "hidden": False}
    hush = book(marco, 5, 6, project=secret)
    response = client_for(lena).get(detail)
    assert response.data["booked"] == {"items": [line(row, web)], "hidden": True}
    assert "Hush" not in response.content.decode()
    seen = client_for(ws.owner).get(detail).data["booked"]
    assert seen == {"items": [line(row, web), line(hush, secret)], "hidden": False}


def test_the_card_warns_about_bookings(marco, lena, book, ask):
    """Only when they're certain. A maybe can be hidden from whoever reads this."""
    maybe = book(marco, is_firm=False)
    ask(marco)

    def warnings():
        [row] = client_for(lena).get(f"{BASE}/approvals/").data["results"]
        return row["card"]["warnings"]

    assert warnings() == []
    maybe.is_firm = True
    maybe.save()
    assert warnings() == [{"text_key": "time_off.card.booked", "params": {}}]


def test_a_yes_takes_the_room_and_leaves_the_booking(ws, marco, lena, book, ask):
    row = book(marco)
    ask(marco, 4, 5)
    days = january(4), january(8)
    assert load(ws, [marco.id], *days)[marco.id].room == 5 * 480
    [approval] = client_for(lena).get(f"{BASE}/approvals/").data["results"]
    answer = {"ids": [approval["id"]], "state": "approved"}
    assert client_for(lena).post(f"{BASE}/approvals/decide/", answer, format="json").status_code == 200
    assert load(ws, [marco.id], *days)[marco.id].room == 3 * 480
    row.refresh_from_db()
    assert (row.first_day, row.last_day) == days


def test_the_board_shows_someone_who_is_away(ws, marco, planned, time_off):
    time_off(marco, january(4), january(5))
    response = client_for(ws.owner).get(f"{BASE}/plan/", {"first": "2027-01-04", "days": 7})
    assert response.status_code == 200, response.data
    [found] = [row for row in response.data["people"] if row["id"] == str(marco.id)]
    assert [(day["at"], day["kind"], day["name"], day["minutes"]) for day in found["off"]] == [
        (0, "time_off", None, 480),
        (1, "time_off", None, 480),
    ]


def test_leads_of_todays_bookings_hear_that_someone_is_away(ws, marco, person, web, book, clock, off, secret):
    kim, noa = person("Kim Lead"), person("Noa Later")
    web.project_lead, secret.project_lead = kim, noa
    web.save()
    secret.save()
    clock(2027, 1, 4, 9)
    book(marco, 4, 8)
    book(marco, 5, 8, project=secret)
    assert client_for(marco).post(f"{URL}sick/", {}, format="json").status_code in (200, 201)
    assert TimeOff.objects.get().told.count(str(kim.id)) == 1
    keys = set(Notification.objects.filter(receiver=kim).values_list("data__text_key", flat=True))
    assert keys == {"time_off.notify.away_today"}
    assert not Notification.objects.filter(receiver=noa).exists()
