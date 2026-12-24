# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""The plan as each person sees it: names, private projects, maybe-bookings, days off, and how fast it is."""

import time


import pytest
from django.db import connection
from django.test.utils import CaptureQueriesContext

from plane.db.models import ClientCompany, ClientCompanyProject, Issue, Placeholder, PlanSettings, ProjectMember
from plane.tests.contract.app.planning.helper import PLAN, SPAN, jan
from plane.tests.factories import ProjectFactory, ProjectMemberFactory
from plane.tests.plan_data import fill_plan
from plane.tests.team import client_for
from plane.utils.modules import turn_off

pytestmark = [pytest.mark.contract, pytest.mark.django_db]


@pytest.fixture
def hide_maybe(ws):
    PlanSettings.objects.create(workspace=ws, shows_maybe=False)


def plan(client, span=SPAN):
    response = client.get(f"{PLAN}{span}")
    assert response.status_code == 200, response.data
    return response.data


def row_of(data, record, kind="people"):
    return next((row for row in data[kind] if row["id"] == str(record.id)), None)


def test_the_example(ws, admin, ana, project, secret, book, holiday, away):
    holiday(jan(6))
    away(ana, jan(8))
    project.start_date = jan(4)
    project.save()
    bakery = ClientCompany.objects.create(workspace=ws, name="Bakery")
    ClientCompanyProject.objects.create(company=bakery, project=project)
    item = Issue.objects.create(name="Homepage design", project=project, workspace=ws)
    designer = Placeholder.objects.create(workspace=ws, name="Designer", role="Design", minutes_per_week=2400)
    booking = book(ana, divide="per_day", minutes=600, issue=item)
    data = plan(admin)
    assert set(data) == {
        "first",
        "days",
        "can",
        "settings",
        "people",
        "placeholders",
        "projects",
        "clients",
        "bookings",
        "undo",
    }
    assert (data["first"], data["days"], data["undo"]) == (jan(4), 5, None)
    assert data["can"] == {"book": True, "book_self": False, "manage": True}
    assert data["settings"] == {"can_book_self": False, "shows_maybe": True}
    assert [row["name"] for row in data["people"]] == ["Ana Berg", "Tess Hill"]
    assert data["people"][0] == {
        "id": str(ana.id),
        "name": "Ana Berg",
        "avatar_url": ana.avatar_url,
        "has_left": False,
        "room": [480, 480, 0, 480, 0],
        "busy": [0] * 5,
        "busy_maybe": [0] * 5,
        "off": [
            {"at": 2, "kind": "holiday", "name": "Epiphany", "minutes": 480},
            {"at": 4, "kind": "time_off", "name": None, "minutes": 480},
        ],
    }
    assert data["placeholders"] == [
        {
            "id": str(designer.id),
            "name": "Designer",
            "role": "Design",
            "color": "#6b7280",
            "minutes_per_week": 2400,
            "room": [480] * 5,
            "busy": [0] * 5,
            "busy_maybe": [0] * 5,
        }
    ]
    assert row_of(data, project, "projects") == {
        "id": str(project.id),
        "name": "Website",
        "identifier": "WEB",
        "logo_props": {},
        "client_ids": [str(bakery.id)],
        "first_day": jan(4),
        "last_day": None,
        "is_open": True,
        "can_open": True,
        "can_book": True,
        "only_self": False,
        "team_ids": sorted([str(ana.id), str(ws.owner.id)]),
    }
    assert data["clients"] == [{"id": str(bakery.id), "name": "Bakery"}]
    assert data["bookings"] == [
        {
            "id": str(booking.id),
            "version": str(booking.stamp),
            "user_id": str(ana.id),
            "placeholder_id": None,
            "project_id": str(project.id),
            "work_item": {"id": str(item.id), "label": "WEB-1 Homepage design"},
            "service_id": None,
            "first_day": jan(4),
            "last_day": jan(8),
            "divide": "per_day",
            "minutes": 600,
            "all_minutes": 1800,
            "is_firm": True,
            "note": "",
            "series_id": None,
            "can_change": True,
            "from": 0,
            "hours": [600, 600, 0, 600, 0],
            "away_days": 1,
        }
    ]


def test_a_booking_that_reaches_past_the_span(admin, ana, book):
    book(ana, first=jan(5), last=jan(20), divide="total", minutes=1200)
    [row] = plan(admin, "?first=2027-01-04&days=3")["bookings"]
    # Twelve working days of 100 minutes
    assert (row["from"], row["hours"], row["all_minutes"]) == (1, [100, 100], 1200)
    [row] = plan(admin, "?first=2027-01-19&days=7")["bookings"]
    assert (row["from"], row["hours"], row["all_minutes"]) == (0, [100, 100], 1200)
    assert plan(admin, "?first=2027-01-21&days=7")["bookings"] == []


class TestPrivateProjects:
    @pytest.fixture
    def private(self, ana, secret, book):
        return [
            book(ana, project=secret, first=jan(7), last=jan(7), divide="total", minutes=180, note="Hush"),
            book(ana, project=secret, first=jan(7), last=jan(7), divide="total", minutes=60),
            book(ana, project=secret, first=jan(5), last=jan(5), divide="total", minutes=30, is_firm=False),
        ]

    def test_are_only_busy(self, as_marco, ana, secret, private):
        data = plan(as_marco)
        person = row_of(data, ana)
        assert person["busy"] == [0, 0, 0, 240, 0]
        assert person["busy_maybe"] == [0, 30, 0, 0, 0]
        assert data["bookings"] == []
        for hidden in ("Hush", "HUSH", secret.id, *(row.id for row in private), *(row.stamp for row in private)):
            assert str(hidden) not in str(data)

    def test_of_a_placeholder_too(self, ws, as_marco, secret, book):
        designer = Placeholder.objects.create(workspace=ws, name="Designer")
        book(placeholder=designer, project=secret, first=jan(4), last=jan(4))
        row = row_of(plan(as_marco), designer, "placeholders")
        assert (row["busy"], row["room"]) == ([480, 0, 0, 0, 0], None)

    def test_have_a_name_for_admins(self, person, secret, private):
        data = plan(client_for(person("Mia Diaz", role=20)))
        row = row_of(data, secret, "projects")
        assert (row["name"], row["can_open"], row["can_book"]) == ("Hush merger", False, True)
        assert len(data["bookings"]) == 3

    def test_have_a_name_for_who_is_in_them(self, ws, marco, as_marco, secret, private):
        ProjectMemberFactory(project=secret, workspace=ws, member=marco, role=15)
        assert len(plan(as_marco)["bookings"]) == 3
        ProjectMember.objects.filter(member=marco, project=secret).update(is_active=False)
        assert plan(as_marco)["bookings"] == []


class TestMaybe:
    def test_is_apart(self, admin, ana, book):
        book(ana, is_firm=False)
        data = plan(admin)
        assert row_of(data, ana)["busy_maybe"] == [0] * 5
        assert (data["bookings"][0]["is_firm"], data["bookings"][0]["hours"]) == (False, [480] * 5)

    def test_hidden(self, ws, admin, ana, as_ana, marco, as_marco, as_lead, secret, book, hide_maybe):
        shop = ProjectFactory(workspace=ws, name="Shop", identifier="SHOP")
        maybe = book(ana, is_firm=False, by=marco)
        book(ana, project=shop, is_firm=False)
        book(ana, project=secret, is_firm=False)
        assert len(plan(admin)["bookings"]) == 3
        # Runs one of the projects
        assert [row["id"] for row in plan(as_lead)["bookings"]] == [str(maybe.id)]
        # Made one of them
        assert [row["id"] for row in plan(as_marco)["bookings"]] == [str(maybe.id)]
        data = plan(as_ana)
        assert data["bookings"] == []
        assert row_of(data, ana)["busy_maybe"] == [0] * 5


def test_time_off_has_no_reason(as_marco, ana, away):
    away(ana, jan(4), 200)
    [day] = row_of(plan(as_marco), ana)["off"]
    assert day == {"at": 0, "kind": "time_off", "name": None, "minutes": 200}


def test_someone_who_left_with_bookings_ahead(ws, admin, ana, marco, book, leave):
    late = book(ana, first=jan(6), last=jan(6))
    past = book(marco, first=jan(1), last=jan(1))
    leave(ws, ana)
    leave(ws, marco)
    data = plan(admin, "?first=2027-01-01&days=8")
    assert [(row["name"], row["has_left"]) for row in data["people"]] == [("Tess Hill", False), ("Ana Berg", True)]
    assert row_of(data, ana)["room"] == [0] * 8
    assert [row["id"] for row in data["bookings"]] == [str(late.id)]
    assert str(past.id) not in str(data)


def test_someone_who_left_is_not_named_for_a_private_booking(ws, ana, as_marco, secret, book, leave):
    book(ana, project=secret, first=jan(6), last=jan(6))
    leave(ws, ana)
    assert row_of(plan(as_marco), ana) is None


def test_guests_and_bots_are_not_listed(admin, person):
    person("Gina Wolf", role=5)
    person("Robo Bot", is_bot=True)
    assert [row["name"] for row in plan(admin)["people"]] == ["Tess Hill"]


def test_closed_and_deleted_projects(ws, admin, ana, book, clock):
    closed = ProjectFactory(workspace=ws, name="Closed", identifier="CLO", archived_at=clock())
    ProjectFactory(workspace=ws, name="Closed before", identifier="OLD", archived_at=clock())
    deleted = ProjectFactory(workspace=ws, name="Deleted", identifier="DEL")
    book(ana, project=closed)
    book(ana, project=deleted)
    deleted.deleted_at = clock()
    deleted.save()
    data = plan(admin)
    assert [(row["name"], row["is_open"], row["can_book"]) for row in data["projects"]] == [
        ("Closed", False, False),
        ("Website", True, True),
    ]
    assert [row["project_id"] for row in data["bookings"]] == [str(closed.id)]


def test_projects_someone_is_not_in(ws, as_marco):
    """Public ones have a name for everyone, but nobody can book there."""
    shop = ProjectFactory(workspace=ws, name="Shop", identifier="SHOP")
    data = plan(as_marco)
    row = row_of(data, shop, "projects")
    assert (row["name"], row["can_open"], row["can_book"], row["team_ids"]) == ("Shop", True, False, [])
    assert data["can"] == {"book": False, "book_self": False, "manage": False}


def test_work_items_only_for_the_project_team(ws, ana, as_ana, person, project, book):
    """Someone outside the project, or a guest in it, can't open its work items either."""
    item = Issue.objects.create(name="Homepage design", project=project, workspace=ws)
    book(ana, issue=item)
    assert plan(as_ana)["bookings"][0]["work_item"]["label"] == "WEB-1 Homepage design"
    outside, guest = person("Nora Lind"), person("Omar Sy")
    ProjectMemberFactory(project=project, workspace=ws, member=guest, role=5)
    for user in (outside, guest):
        assert plan(client_for(user))["bookings"][0]["work_item"] is None
    item.delete()
    assert plan(as_ana)["bookings"][0]["work_item"] is None


def test_who_can_book_where(ws, ana, as_ana, as_lead, project):
    ProjectFactory(workspace=ws, name="Shop", identifier="SHOP")
    data = plan(as_lead)
    assert data["can"] == {"book": True, "book_self": False, "manage": False}
    assert [(row["name"], row["can_book"]) for row in data["projects"]] == [("Shop", False), ("Website", True)]
    PlanSettings.objects.create(workspace=ws, can_book_self=True)
    data = plan(as_ana)
    assert data["can"] == {"book": True, "book_self": True, "manage": False}
    row = row_of(data, project, "projects")
    assert (row["can_book"], row["only_self"]) == (True, True)


def test_clients_off(ws, admin, project, ana, book):
    company = ClientCompany.objects.create(workspace=ws, name="Bakery")
    ClientCompanyProject.objects.create(company=company, project=project)
    turn_off(ws, "clients")
    data = plan(admin)
    assert (data["clients"], data["projects"][0]["client_ids"]) == ([], [])
    assert "Bakery" not in str(data)


def test_nothing_of_another_workspace(ws, other_ws, admin, ana, book):
    theirs = ProjectFactory(workspace=other_ws, name="Theirs", identifier="THR")
    Placeholder.objects.create(workspace=other_ws, name="Theirs")
    ClientCompany.objects.create(workspace=other_ws, name="Theirs")
    ProjectMemberFactory(project=theirs, workspace=other_ws, member=other_ws.owner, role=20)
    book(ana, workspace=other_ws, project=theirs)
    book(other_ws.owner, workspace=other_ws, project=theirs)
    data = plan(admin)
    assert data["bookings"] == []
    assert "Theirs" not in str(data) and "Olga" not in str(data)


@pytest.mark.parametrize(
    "span",
    [
        "",
        "?first=2027-01-04",
        "?first=2027-01-04&days=0",
        "?first=2027-01-04&days=190",
        "?days=5",
        "?first=soon&days=5",
        "?first=9999-12-30&days=5",
    ],
)
def test_bad_spans(admin, span):
    response = admin.get(f"{PLAN}{span}")
    assert response.status_code == 400
    assert isinstance(response.data["error"], str)


def counted(client, span):
    with CaptureQueriesContext(connection) as seen:
        data = plan(client, span)
    return data, len(seen)


def test_forty_people_take_as_many_queries_as_four(ws, other_ws, admin):
    fill_plan(ws, people=4, weeks=2, projects=10)
    fill_plan(other_ws, people=40, weeks=12, projects=20)
    few, asked = counted(admin, "?first=2027-01-04&days=84")
    response = client_for(other_ws.owner).get("/api/workspaces/southside/plan/?first=2027-01-04&days=84")
    assert (len(few["people"]), len(response.data["people"])) == (5, 41)
    with CaptureQueriesContext(connection) as seen:
        client_for(other_ws.owner).get("/api/workspaces/southside/plan/?first=2027-01-04&days=84")
    assert len(seen) == asked


def test_sixty_people_and_26_weeks(ws, admin):
    fill_plan(ws)
    started = time.monotonic()
    response = admin.get(f"{PLAN}?first=2027-01-04&days=182")
    took = time.monotonic() - started
    assert len(response.data["bookings"]) > 2500
    assert len(response.content) < 1_500_000
    assert took < 2


def test_today_is_the_readers_today(ws, admin, ana, book, leave, clock):
    """Someone who left with a booking on the 4th: over in Tokyo it's the 5th already."""
    book(ana, first=jan(4), last=jan(4))
    leave(ws, ana)
    assert row_of(plan(admin), ana)
    clock.move(hours=6)
    ws.owner.user_timezone = "Asia/Tokyo"
    ws.owner.save()
    assert row_of(plan(client_for(ws.owner)), ana) is None
