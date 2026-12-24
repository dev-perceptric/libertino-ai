# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Hours that are left to plan: while booking someone, for a project, and what was sold and has nobody on it yet."""

from datetime import date
from uuid import uuid4

import pytest
from django.db import connection
from django.test.utils import CaptureQueriesContext
from django.utils import timezone

from plane.db.models import (
    Booking,
    Budget,
    ClientCompanyProject,
    Holiday,
    HolidayCalendar,
    Placeholder,
    PlanSettings,
    RecordActivity,
    Service,
    TimeEntry,
)
from plane.tests.contract.app.reporting.conftest import HOUR
from plane.utils.modules import turn_off

pytestmark = [pytest.mark.contract, pytest.mark.django_db]

ONLY_OPEN = "Pick a line that's still open for this client."


@pytest.fixture(autouse=True)
def _today(clock):
    clock("2026-12-15T10:00")


def dec(day):
    return date(2026, 12, day)


@pytest.fixture
def ana(person, web):
    return person(name="Ana", projects=[web])


@pytest.fixture
def ben(person, web):
    return person(name="Ben", projects=[web])


@pytest.fixture
def website(admin, web, bakery):
    lines = [
        {"name": "Design", "quantity": "40", "price": "100"},
        {"name": "Building", "billing": "fixed", "price": "6000", "planned_minutes": 60 * HOUR},
    ]
    return admin.make_budget(lines, project_id=str(web.id), ends_on="2026-12-31")


def line_of(name, **fields):
    return Service.objects.get(name=name, **fields)


@pytest.fixture
def design(website):
    return line_of("Design")


@pytest.fixture
def book(ws, web):
    def add(who, first, last, hours=None, line=None, **fields):
        whom = {"placeholder": who} if isinstance(who, Placeholder) else {"user": who.user}
        values = {"workspace": ws, "project": web, "service": line, **whom, **fields}
        if hours:
            values.update(divide="per_day", minutes=round(hours * HOUR))
        row = Booking(first_day=first, last_day=last, **values)
        row.save(created_by_id=(fields.get("created_by") or ws.owner).id)
        return row

    return add


@pytest.fixture
def work(ws, web):
    """Time that's just there, on a line."""

    def add(who, line, hours, day=dec(10), **fields):
        minutes = round(hours * HOUR)
        values = {"minutes": minutes, "billable_minutes": minutes, "project": web, **fields}
        return TimeEntry.objects.create(workspace=ws, user=who.user, service=line, date=day, **values)

    return add


def lines(reader, project, **asked):
    query = "&".join(f"{key}={value}" for key, value in {"project": project.id, **asked}.items())
    return reader.ok("get", f"left-to-plan/lines/?{query}")


def room_of(reader, project, line, **asked):
    data = lines(reader, project, **asked)
    [found] = [row for row in data["lines"] if row["id"] == str(line.id)]
    return found["rooms"]


def bars(reader, *projects):
    return reader.ok("get", "left-to-plan/projects/?ids=" + ",".join(str(project.id) for project in projects))


def new_booking(reader, project, who, **fields):
    days = {"first_day": "2026-12-16", "last_day": "2026-12-18"}
    data = {"project_id": str(project.id), "user_ids": [str(who.user.id)], **days, "divide": "full", **fields}
    return reader.call("post", "bookings/", data)


def change(reader, booking, **fields):
    booking.refresh_from_db()
    return reader.call("patch", f"bookings/{booking.id}/", {"version": str(booking.stamp), **fields})


class TestTableE:
    @pytest.fixture
    def plan(self, ana, ben, design, book, work):
        work(ana, design, 10)
        return lambda: (
            book(ana, dec(14), dec(18), 4, design),
            book(ben, dec(21), dec(24), 2, design, is_firm=False),
        )

    def check(self, admin, web, design, booked, left, maybe=8):
        [room] = room_of(admin, web, design)
        assert room["planned_minutes"] == 40 * HOUR
        hours = (room["booked_minutes"], room["maybe_minutes"], room["left_minutes"])
        assert hours == (booked * HOUR, maybe * HOUR, left * HOUR)

    def test_nobody_logged_time_today(self, admin, web, design, plan):
        plan()
        self.check(admin, web, design, 16, 14)

    def test_they_logged_time_today(self, admin, web, ana, design, plan, work):
        plan()
        work(ana, design, 1, dec(15))
        self.check(admin, web, design, 12, 17)

    def test_someone_else_logged_time_today(self, admin, web, ben, design, plan, work):
        plan()
        work(ben, design, 1, dec(15))
        self.check(admin, web, design, 16, 13)

    def test_time_on_another_line_today(self, admin, web, ana, design, plan, work):
        plan()
        work(ana, line_of("Building"), 1, dec(15))
        self.check(admin, web, design, 16, 14)

    def test_a_holiday_takes_nothing(self, ws, admin, web, ana, design, book, work):
        calendar = HolidayCalendar.objects.create(workspace=ws, name="Home", is_default=True)
        Holiday.objects.create(calendar=calendar, workspace=ws, date=dec(25), name="Christmas")
        work(ana, design, 10)
        book(ana, dec(21), dec(25), 6, design)
        self.check(admin, web, design, 24, 6, maybe=0)

    def test_more_than_was_sold(self, admin, web, ana, design, book, work):
        work(ana, design, 10)
        book(ana, dec(16), dec(22), 8, design)
        self.check(admin, web, design, 40, -10, maybe=0)

    def test_a_retainer_goes_by_month(self, ws, admin, web, bakery, ana, book, work):
        calendar = HolidayCalendar.objects.create(workspace=ws, name="Home", is_default=True)
        Holiday.objects.create(calendar=calendar, workspace=ws, date=date(2027, 1, 1), name="New Year")
        admin.make_retainer(starts_on="2026-12-01", project_id=str(web.id))
        care = line_of("Design")
        work(ana, care, 25)
        book(ana, dec(28), date(2027, 1, 8), 4, care)
        december, january = room_of(admin, web, care, user=ana.user.id, first="2026-12-28", last="2027-01-08")
        assert (december["first"], december["last"]) == (dec(1), dec(31))
        assert (december["booked_minutes"], december["left_minutes"]) == (16 * HOUR, -1 * HOUR)
        assert (january["first"], january["last"]) == (date(2027, 1, 1), date(2027, 1, 31))
        assert (january["planned_minutes"], january["worked_minutes"]) == (40 * HOUR, 0)
        assert (january["booked_minutes"], january["left_minutes"]) == (20 * HOUR, 20 * HOUR)

    def test_the_bar_of_a_project(self, admin, web, ana, design, book, work):
        work(ana, design, 10)
        work(ana, line_of("Building"), 30)
        book(ana, dec(14), dec(18), 4, design)
        assert bars(admin, web) == {
            str(web.id): {
                "planned_minutes": 100 * HOUR,
                "worked_minutes": 40 * HOUR,
                "booked_minutes": 16 * HOUR,
                "maybe_minutes": 0,
                "left_minutes": 44 * HOUR,
                "without_line_minutes": 0,
                "has_hidden": False,
            }
        }


def test_a_booking_without_a_line_is_named(admin, web, ana, design, book):
    book(ana, dec(16), dec(17), 6)
    book(ana, dec(14), dec(15), 1, is_firm=False)
    [bar] = bars(admin, web).values()
    assert (bar["booked_minutes"], bar["without_line_minutes"], bar["left_minutes"]) == (0, 12 * HOUR, 100 * HOUR)
    # The line went to the trash, so nobody is booked on it anymore
    row = book(ana, dec(16), dec(16), 6, design)
    design.delete()
    [bar] = bars(admin, web).values()
    assert bar["without_line_minutes"] == 18 * HOUR
    [saved] = change(admin, row, note="Hi").data["bookings"]
    assert saved["service_id"] is None


def test_changing_a_booking_leaves_itself_out(admin, web, ana, design, book, work):
    work(ana, design, 10)
    booking = book(ana, dec(14), dec(18), 4, design)
    asked = {"first": "2026-12-14", "last": "2026-12-18", "divide": "per_day", "minutes": 240, "user": ana.user.id}
    [room] = room_of(admin, web, design, booking=booking.id, **asked)
    assert (room["left_minutes"], room["asked_minutes"]) == (30 * HOUR, 16 * HOUR)
    [room] = room_of(admin, web, design)
    assert room["left_minutes"] == 14 * HOUR
    # Without days nobody asked for anything
    assert room["asked_minutes"] == 0


def test_the_only_line_fills_in(admin, web, bakery, make_client, website, design):
    building = line_of("Building")
    data = lines(admin, web)
    assert data["picked_id"] is None
    assert [row["name"] for row in data["lines"]] == ["Design", "Building"]
    row = data["lines"][0]
    assert {key: row[key] for key in ("budget_id", "budget_name", "client_name", "is_outside", "ends_on")} == {
        "budget_id": website["id"],
        "budget_name": "Website",
        "client_name": "Bakery",
        "is_outside": False,
        "ends_on": dec(31),
    }
    Service.objects.filter(pk=building.pk).update(closed_at=timezone.now())
    data = lines(admin, web)
    assert (data["picked_id"], len(data["lines"])) == (str(design.id), 1)
    Budget.objects.update(state="finished")
    assert lines(admin, web) == {"picked_id": None, "lines": []}
    Budget.objects.update(state="proposed")
    assert lines(admin, web) == {"picked_id": None, "lines": []}


def test_the_lines_are_of_the_client_of_the_work(admin, web, bakery, make_client, make_item, website):
    lumen = make_client("Lumen", web)
    admin.make_budget([{"name": "Logo", "quantity": "5", "price": "80"}], client_id=str(lumen.id), name="Brand")
    # Nobody said for whom, so whoever books says it with the line
    assert {row["client_name"] for row in lines(admin, web)["lines"]} == {"Bakery", "Lumen"}
    item = make_item(web, lumen)
    data = lines(admin, web, issue=item.id)
    assert [row["name"] for row in data["lines"]] == ["Logo"]
    assert data["picked_id"] == data["lines"][0]["id"]
    assert [row["name"] for row in lines(admin, web, client=bakery.id)["lines"]] == ["Design", "Building"]
    assert lines(admin, web, issue=item.id, client=bakery.id)["lines"] == data["lines"]


def test_what_was_bought_takes_no_hours(admin, web, bakery):
    bought = [{"name": "Photos", "billing": "cost", "price": "300"}]
    admin.make_budget([*bought, {"name": "Design", "quantity": "4"}], project_id=str(web.id))
    data = lines(admin, web)
    assert [row["name"] for row in data["lines"]] == ["Design"]
    assert data["picked_id"] == data["lines"][0]["id"]


def test_left_out_and_null(admin, web, ana, design):
    Service.objects.exclude(pk=design.pk).update(closed_at=timezone.now())
    response = new_booking(admin, web, ana)
    assert response.status_code == 201, response.data
    assert response.data["bookings"][0]["service_id"] == str(design.id)
    assert new_booking(admin, web, ana, service_id=None).data["bookings"][0]["service_id"] is None
    plan = admin.ok("get", "plan/?first=2026-12-14&days=7")
    assert {row["service_id"] for row in plan["bookings"]} == {str(design.id), None}


def test_bad_lines(admin, web, bakery, ana, make_client, make_project, design, stranger, other_ws):
    lumen = make_client("Lumen", make_project("LUM"))
    admin.make_budget([{"name": "Logo", "quantity": "5"}], client_id=str(lumen.id), name="Brand")
    building = line_of("Building")
    Service.objects.filter(pk=building.pk).update(closed_at=timezone.now())
    for line in (building, line_of("Logo")):
        response = new_booking(admin, web, ana, service_id=str(line.id))
        assert (response.status_code, response.data) == (400, {"error": ONLY_OPEN})
    Budget.objects.filter(services=design).update(state="finished")
    assert new_booking(admin, web, ana, service_id=str(design.id)).status_code == 400
    Budget.objects.filter(services=design).update(state="active")

    from plane.db.models import ClientCompany

    theirs = ClientCompany.objects.create(workspace=other_ws, name="Elsewhere")
    stranger.make_budget([{"name": "Hidden", "quantity": "5"}], client_id=str(theirs.id))
    for line_id in (line_of("Hidden").id, uuid4()):
        response = new_booking(admin, web, ana, service_id=str(line_id))
        assert response.status_code == 404
        assert "budget line" in response.data["error"]
    assert not Booking.objects.exists()
    assert new_booking(admin, web, ana, service_id="nonsense").data == {"error": ONLY_OPEN}


def test_a_line_someone_cannot_open(ws, admin, web, bakery, person, make_client, make_project):
    """A member who runs a project books on its lines, and on none of a project they aren't in."""
    lead = person(projects=[web], project_role=20)
    hidden = admin.make_budget([{"name": "Strategy", "quantity": "5"}], client_id=str(bakery.id), name="All of it")
    line = line_of("Strategy", budget=hidden["id"])
    assert lines(lead, web) == {"picked_id": None, "lines": []}
    assert new_booking(lead, web, lead, service_id=str(line.id)).status_code == 404
    response = new_booking(lead, web, lead)
    assert (response.status_code, response.data["bookings"][0]["service_id"]) == (201, None)


def test_outside_the_dates_is_allowed(admin, web, ana, design):
    asked = {"first": "2026-12-30", "last": "2027-01-05"}
    [row] = [row for row in lines(admin, web, **asked)["lines"] if row["name"] == "Design"]
    assert row["is_outside"] is True
    days = {"first_day": "2026-12-30", "last_day": "2027-01-05"}
    assert new_booking(admin, web, ana, service_id=str(design.id), **days).status_code == 201


class TestChanging:
    @pytest.fixture
    def booking(self, ana, design, book):
        return book(ana, dec(16), dec(18), 4, design)

    def test_a_line_that_closed_can_stay(self, admin, booking, design):
        Service.objects.filter(pk=design.pk).update(closed_at=timezone.now())
        assert change(admin, booking, minutes=120).status_code == 200
        booking.refresh_from_db()
        assert booking.service_id == design.id
        response = change(admin, booking, service_id=str(line_of("Building").id))
        assert response.status_code == 200
        assert change(admin, booking, service_id=str(design.id)).status_code == 400

    def test_the_history_names_it(self, admin, booking):
        change(admin, booking, service_id=str(line_of("Building").id))
        row = RecordActivity.objects.get(field="line")
        assert (row.old_value["name"], row.new_value["name"]) == ("Design", "Building")

    def test_a_private_project_hides_it(self, ws, admin, web, booking, person):
        web.network = 0
        web.save()
        change(admin, booking, service_id=str(line_of("Building").id))
        row = RecordActivity.objects.get(field="line")
        assert (row.old_value, row.new_value) == (None, None)

    def test_moving_to_another_project_drops_the_line(self, admin, booking, make_project):
        shop = make_project("SHOP")
        response = change(admin, booking, project_id=str(shop.id), add_people=True)
        assert response.status_code == 200, response.data
        assert response.data["bookings"][0]["service_id"] is None

    def test_a_work_item_of_another_client(self, admin, web, booking, make_client, make_item):
        item = make_item(web, make_client("Lumen", web))
        response = change(admin, booking, issue_id=str(item.id), service_id=str(booking.service_id))
        assert (response.status_code, response.data) == (400, {"error": ONLY_OPEN})
        assert change(admin, booking, issue_id=str(item.id), service_id=None).status_code == 200

    def test_split_repeat_and_copy_keep_the_line(self, admin, ana, booking, design):
        picked = {"id": str(booking.id), "version": str(booking.stamp)}
        response = admin.call("post", "bookings/change/", {"action": "split", "bookings": [picked], "on": "2026-12-17"})
        assert response.status_code == 200, response.data
        week = {"action": "copy_week", "first_day": "2026-12-14", "user_id": str(ana.user.id)}
        assert admin.call("post", "bookings/change/", week).status_code == 200
        repeat = {"every": "week", "until": "2027-01-31"}
        assert new_booking(admin, booking.project, ana, service_id=str(design.id), repeat=repeat).status_code == 201
        assert Booking.objects.count() > 6
        assert set(Booking.objects.values_list("service_id", flat=True)) == {design.id}

    def test_the_rest_of_a_repeat_gets_the_line_too(self, admin, web, ana, design):
        made = new_booking(
            admin, web, ana, service_id=str(design.id), repeat={"every": "week", "until": "2027-01-31"}
        ).data["bookings"]
        building = line_of("Building")
        booking = Booking.objects.get(pk=made[0]["id"])
        response = change(admin, booking, service_id=str(building.id), scope="all")
        assert response.status_code == 200, response.data
        assert set(Booking.objects.values_list("service_id", flat=True)) == {building.id}

    def test_undo_after_the_line_closed(self, admin, booking, design):
        def undo(response):
            return admin.call("post", "plan/undo/", {"change_id": response.data["undo"]["id"]})

        # Still open: it comes back with its line
        assert undo(change(admin, booking, service_id=None)).status_code == 200
        booking.refresh_from_db()
        assert booking.service_id == design.id
        response = change(admin, booking, service_id=None)
        Service.objects.filter(pk=design.pk).update(closed_at=timezone.now())
        response = undo(response)
        assert response.status_code == 200, response.data
        booking.refresh_from_db()
        assert booking.service_id is None


class TestOtherWork:
    """A booking that gets other work, where nobody says which line: the form shows the one that's saved."""

    @pytest.fixture
    def booking(self, ana, design, book):
        return book(ana, dec(16), dec(18), 4, design)

    @pytest.fixture
    def lumen(self, web, make_client):
        return make_client("Lumen", web)

    def saved(self, admin, booking, project, issue=None):
        """What the form shows for this, which has to be what's saved."""
        asked = {"booking": booking.id, "first": "2026-12-16", "last": "2026-12-18"}
        shown = lines(admin, project, **asked, **({"issue": issue.id} if issue else {}))["picked_id"]
        fields = {"project_id": str(project.id), "issue_id": issue and str(issue.id), "add_people": True}
        response = change(admin, booking, **fields)
        assert response.status_code == 200, response.data
        assert response.data["bookings"][0]["service_id"] == shown
        return shown

    def test_nothing_new(self, admin, web, booking, design):
        assert self.saved(admin, booking, web) == str(design.id)

    def test_other_work_for_the_same_client(self, admin, web, bakery, booking, design, make_item):
        assert self.saved(admin, booking, web, make_item(web, bakery)) == str(design.id)
        # A closed line can stay too
        Service.objects.filter(pk=design.pk).update(closed_at=timezone.now())
        assert self.saved(admin, booking, web, make_item(web, bakery)) == str(design.id)

    @pytest.mark.parametrize("names, picked", [([], None), (["Logo"], "Logo"), (["Logo", "Cards"], None)])
    def test_work_for_another_client(self, admin, web, booking, lumen, make_item, names, picked):
        if names:
            sold = [{"name": name, "quantity": "5"} for name in names]
            admin.make_budget(sold, client_id=str(lumen.id), name="Brand")
        found = self.saved(admin, booking, web, make_item(web, lumen))
        assert found == (str(line_of(picked).id) if picked else None)

    def test_a_project_with_one_line(self, admin, booking, make_client, make_project):
        shop = make_project("SHOP")
        sold = [{"name": "Window", "quantity": "5"}]
        client_id = str(make_client("Lumen", shop).id)
        admin.make_budget(sold, client_id=client_id, project_id=str(shop.id), name="Shop")
        assert self.saved(admin, booking, shop) == str(line_of("Window").id)

    def test_a_line_for_all_projects_of_a_client(self, admin, web, bakery, ana, book, make_project):
        shop = make_project("SHOP")
        ClientCompanyProject.objects.create(company=bakery, project=shop)
        admin.make_budget([{"name": name, "quantity": "5"} for name in ("Care", "Other")], client_id=str(bakery.id))
        care = line_of("Care")
        booking = book(ana, dec(16), dec(18), 4, care)
        assert self.saved(admin, booking, shop) == str(care.id)
        # Sent on purpose, it isn't lost either
        booking = book(ana, dec(16), dec(18), 4, care)
        response = change(admin, booking, project_id=str(shop.id), service_id=str(care.id), add_people=True)
        assert response.status_code == 200, response.data
        assert response.data["bookings"][0]["service_id"] == str(care.id)

    def test_the_rest_of_a_repeat(self, admin, web, ana, design, lumen, make_item):
        admin.make_budget([{"name": "Logo", "quantity": "5"}], client_id=str(lumen.id), name="Brand")
        repeat = {"every": "week", "until": "2027-01-31"}
        made = new_booking(admin, web, ana, service_id=str(design.id), repeat=repeat).data["bookings"]
        booking = Booking.objects.get(pk=made[0]["id"])
        response = change(admin, booking, issue_id=str(make_item(web, lumen).id), scope="all")
        assert response.status_code == 200, response.data
        assert set(Booking.objects.values_list("service_id", flat=True)) == {line_of("Logo").id}


class TestNotPlannedYet:
    def rows(self, reader, query=""):
        return reader.ok("get", f"left-to-plan/{query}")

    def test_the_soonest_first(self, ws, admin, web, bakery, ana, website, design, book, work):
        lines_later = [
            {"name": "Texts", "quantity": "8"},
            {"name": "Free", "billing": "not_billed", "quantity": "5"},
            {"name": "Photos", "billing": "cost", "price": "300"},
            {"name": "Open", "price": "50"},
            {"name": "Closed", "quantity": "3"},
        ]
        admin.make_budget(lines_later, client_id=str(bakery.id), name="Blog")
        Service.objects.filter(name="Closed").update(closed_at=timezone.now())
        admin.make_budget(
            [{"name": "Launch", "quantity": "6"}], name="Shop", client_id=str(bakery.id), ends_on="2027-01-31"
        )
        done = admin.make_budget([{"name": "Done", "quantity": "6"}], name="Old", client_id=str(bakery.id))
        Budget.objects.filter(pk=done["id"]).update(state="finished")
        designer = Placeholder.objects.create(workspace=ws, name="Designer")
        book(ana, dec(16), dec(22), 8, design)
        # 60 hours, on nobody yet
        book(designer, dec(15), dec(24), 7.5, line_of("Building"))
        data = self.rows(admin)
        found = [(row["line_name"], row["last"], row["left_minutes"]) for row in data["results"]]
        assert found == [
            ("Building", dec(31), 0),
            ("Launch", date(2027, 1, 31), 6 * HOUR),
            ("Texts", None, 8 * HOUR),
        ]
        assert (data["total"], data["total_minutes"]) == (3, (60 + 6 + 8) * HOUR)
        building = data["results"][0]
        assert (building["placeholder_minutes"], building["placeholders"]) == (60 * HOUR, ["Designer"])
        names = ("budget_name", "client_name", "project_id", "project_name")
        assert [building[key] for key in names] == ["Website", "Bakery", str(web.id), web.name]
        assert self.rows(admin, "?limit=1&offset=1")["results"][0]["line_name"] == "Launch"

    def test_nothing_sold_yet(self, admin, web, website, person):
        """An empty list can mean that everything has people, or that there's nothing to plan at all."""
        assert self.rows(admin)["has_sold"] is True
        assert self.rows(person("Nina"))["has_sold"] is False
        Budget.objects.update(state="finished")
        assert self.rows(admin) == {"results": [], "total": 0, "total_minutes": 0, "has_sold": False}

    def test_filters(self, admin, web, website, make_client, make_project):
        shop = make_project("SHOP")
        lumen = make_client("Lumen", shop)
        admin.make_budget([{"name": "Logo", "quantity": "5"}], project_id=str(shop.id), name="Brand")
        logo = [("Logo", 1)]
        for query in (f"?client={lumen.id}", f"?project={shop.id}"):
            data = self.rows(admin, query)
            assert [(row["line_name"], data["total"]) for row in data["results"]] == logo
        assert self.rows(admin, f"?client={uuid4()}")["results"] == []

    def test_a_retainer_shows_the_month_and_the_next_one_in_time(self, admin, web, bakery, ana, book, clock):
        admin.make_retainer(starts_on="2026-12-01", project_id=str(web.id))
        assert [row["first"] for row in self.rows(admin)["results"]] == [dec(1)]
        clock("2026-12-20T10:00")
        assert [row["first"] for row in self.rows(admin)["results"]] == [dec(1), date(2027, 1, 1)]


class TestWhoSeesWhat:
    def test_hidden_maybe_bookings(self, ws, admin, web, ana, ben, design, book):
        PlanSettings.objects.create(workspace=ws, shows_maybe=False)
        book(ana, dec(16), dec(16), 4, design, is_firm=False)
        [mine] = room_of(ben, web, design)
        [theirs] = room_of(admin, web, design)
        assert "maybe_minutes" not in mine and "maybe_minutes" not in bars(ben, web)[str(web.id)]
        assert (theirs["maybe_minutes"], theirs["left_minutes"]) == (4 * HOUR, mine["left_minutes"])

    def test_a_private_booking_is_said(self, ws, admin, web, bakery, ana, ben, make_project, book):
        """Hours on a budget of the client can be booked from a project this person doesn't know about."""
        budget = admin.make_budget([{"name": "Care", "quantity": "20"}], client_id=str(bakery.id), name="Care")
        Budget.objects.filter(pk=budget["id"]).update(owner=ben.user)
        secret = make_project("HUSH")
        secret.network = 0
        secret.save()
        care = line_of("Care")
        book(ana, dec(16), dec(16), 4, care, project=secret)
        [mine], [theirs] = room_of(ben, web, care), room_of(admin, web, care)
        assert (mine["has_hidden"], mine["left_minutes"]) == (True, 16 * HOUR)
        assert (theirs["has_hidden"], theirs["left_minutes"]) == (False, 16 * HOUR)

    def test_no_access_to_money(self, admin, web, ana, website, make_client, make_project):
        shop = make_project("SHOP")
        make_client("Lumen", shop)
        admin.make_budget([{"name": "Logo", "quantity": "5"}], project_id=str(shop.id), name="Brand")
        rows = ana.ok("get", "left-to-plan/")["results"]
        assert {row["line_name"] for row in rows} == {"Design", "Building"}
        assert set(rows[0]) == {
            *("line_id", "line_name", "budget_id", "budget_name", "client_name", "project_id", "project_name"),
            *("first", "last", "left_minutes", "placeholder_minutes", "placeholders", "has_hidden"),
        }
        assert set(bars(ana, web, shop)) == {str(web.id), str(shop.id)}
        assert bars(ana, shop)[str(shop.id)]["planned_minutes"] is None
        assert lines(ana, shop)["lines"] == []

    def test_a_booking_for_several_people(self, admin, web, ana, ben, design):
        days = {"first": "2026-12-16", "last": "2026-12-18"}
        [one] = room_of(admin, web, design, user=ana.user.id, **days)
        [both] = room_of(admin, web, design, user=f"{ana.user.id}&user={ben.user.id}", **days)
        assert one["asked_minutes"] == 24 * HOUR
        assert both["asked_minutes"] == 48 * HOUR

    def test_a_private_project_is_left_out(self, admin, web, ana, make_project):
        secret = make_project("HUSH")
        secret.network = 0
        secret.save()
        assert set(bars(ana, web, secret)) == {str(web.id)}
        assert ana.call("get", f"left-to-plan/lines/?project={secret.id}").status_code == 404

    def test_guests(self, person, web, website):
        guest = person(role=5, projects=[web], money="all")
        for path in ("left-to-plan/", f"left-to-plan/lines/?project={web.id}", f"left-to-plan/projects/?ids={web.id}"):
            assert guest.call("get", path).status_code == 403

    def test_two_workspaces(self, admin, web, ana, website, design, stranger, other_ws, book):
        for path in ("left-to-plan/", f"left-to-plan/lines/?project={web.id}", f"left-to-plan/projects/?ids={web.id}"):
            assert stranger.call("get", path.replace("left", "../northside/left")).status_code in (403, 404)
        assert stranger.ok("get", "left-to-plan/")["results"] == []
        assert stranger.ok("get", f"left-to-plan/projects/?ids={web.id}") == {}
        assert stranger.call("get", f"left-to-plan/lines/?project={web.id}").status_code == 404
        # Their people and work items aren't here either
        for asked in (f"user={other_ws.owner_id}", f"placeholder={uuid4()}", f"issue={uuid4()}", f"client={uuid4()}"):
            days = "&first=2026-12-16&last=2026-12-18"
            assert admin.call("get", f"left-to-plan/lines/?project={web.id}&{asked}{days}").status_code == 404

    def test_wrong_questions(self, admin, web, website):
        asked = f"left-to-plan/lines/?project={web.id}&first=2026-12-18"
        for path, text in {
            "left-to-plan/lines/": "Pick a project.",
            f"{asked}&last=2026-12-16": "The last day is before the first one.",
            f"{asked}&last=2036-12-16": "A booking can be up to two years long.",
            "left-to-plan/projects/": "Ask for between 1 and 200 projects.",
            "left-to-plan/projects/?ids="
            + ",".join(str(uuid4()) for _ in range(201)): "Ask for between 1 and 200 projects.",
            "left-to-plan/projects/?ids=no": "Ask for between 1 and 200 projects.",
        }.items():
            response = admin.call("get", path)
            assert (response.status_code, response.data) == (400, {"error": text})


@pytest.mark.parametrize("module", ["planning", "budgets"])
def test_modules_off(ws, admin, web, ana, website, design, module):
    Service.objects.exclude(pk=design.pk).update(closed_at=timezone.now())
    turn_off(ws, module)
    for path in ("left-to-plan/", f"left-to-plan/lines/?project={web.id}", f"left-to-plan/projects/?ids={web.id}"):
        assert admin.call("get", path).status_code == 404
    if module == "budgets":
        assert new_booking(admin, web, ana).data["bookings"][0]["service_id"] is None
        assert new_booking(admin, web, ana, service_id=str(design.id)).status_code == 404


def test_two_hundred_lines_take_as_many_queries_as_two(admin, web, bakery, ana, website, design, book, work):
    def count(path):
        with CaptureQueriesContext(connection) as found:
            admin.ok("get", path)
        return len(found)

    paths = ["left-to-plan/", f"left-to-plan/lines/?project={web.id}", f"left-to-plan/projects/?ids={web.id}"]
    admin.make_retainer(starts_on="2026-12-01", project_id=str(web.id))
    book(ana, dec(16), dec(16), 1, design)
    before = [count(path) for path in paths]
    Service.objects.bulk_create(
        Service(budget=design.budget, name=f"Line {number}", quantity=5, price=10) for number in range(200)
    )
    for line in Service.objects.filter(name__startswith="Line")[:20]:
        book(ana, dec(16), dec(16), 1, line)
        work(ana, line, 1)
    assert [count(path) for path in paths] == before
