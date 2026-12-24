# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""The plan and budgets: finishing one ends its bookings, and a line that moves takes them along."""

from uuid import uuid4

import pytest

from plane.db.models import (
    Booking,
    Budget,
    ClientCompany,
    ClientCompanyProject,
    Issue,
    Placeholder,
    PlanSettings,
    Project,
    ProjectMember,
    RecordActivity,
    Service,
    WorkspaceMember,
)
from plane.tests.contract.app.budget.conftest import Person
from plane.tests.contract.app.planning.helper import jan
from plane.tests.contract.app.planning.test_messages import tell  # noqa: F401
from plane.tests.factories import ProjectFactory, ProjectMemberFactory
from plane.tests.northside import at_once
from plane.utils.modules import turn_off, turn_on

pytestmark = [pytest.mark.contract, pytest.mark.django_db]

WHAT_ABOUT = "Say what happens to the bookings after that day."
HOUR = 60


@pytest.fixture(autouse=True)
def wednesday(ws, other_ws, clock, monkeypatch):
    """January 6."""
    turn_on(ws, "budgets")
    turn_on(other_ws, "budgets")
    clock.move(days=2)
    monkeypatch.setattr(Person, "today", "2027-01-06")


@pytest.fixture
def boss(ws):
    return Person(ws.owner)


@pytest.fixture
def client(ws, project):
    company = ClientCompany.objects.create(workspace=ws, name="Bakery")
    ClientCompanyProject.objects.create(company=company, project=project)
    return company


@pytest.fixture
def shop(ws, client):
    """Another project of the same client. Only the owner is on it."""
    row = ProjectFactory(workspace=ws, name="Shop", identifier="SHOP")
    ProjectMemberFactory(project=row, workspace=ws, member=ws.owner, role=20)
    ClientCompanyProject.objects.create(company=client, project=row)
    return row


@pytest.fixture
def budget(boss, project, client):
    return _budget(boss, project, client, "Design", "Copy")


@pytest.fixture
def line(budget):
    return Service.objects.get(budget=budget["id"], name="Design")


@pytest.fixture
def target(boss, shop, client):
    return _budget(boss, shop, client, "Photos")


def _budget(someone, project, client, *lines):
    lines = [{"name": name, "quantity": "40", "price": "100"} for name in lines]
    fields = {"project_id": str(project.id)} if project else {}
    return someone.make_budget(lines, client_id=str(client.id), **fields)


def finish(who, budget, **data):
    return who.call("post", f"budgets/{budget['id']}/finish/", data)


def days_of(**where):
    rows = Booking.objects.filter(**where).order_by("first_day", "last_day")
    return [(row.first_day.day, row.last_day.day) for row in rows]


def move(who, line, target, **data):
    path = f"budgets/{line.budget_id}/lines/{line.id}/move/"
    return who.call("post", path, {"budget_id": target["id"], **data})


def preview(who, line, target):
    answer = move(who, line, target, preview=True)
    assert answer.status_code == 200, answer.data
    return tuple(answer.data[key] for key in ("bookings", "people_added", "others_added"))


def named(*users):
    return [{"id": str(user.id), "name": f"{user.first_name} {user.last_name}"} for user in users]


class TestFinishing:
    def test_it_asks_first(self, boss, budget, line, book, project):
        book(service=line, last=jan(13))
        answer = finish(boss, budget)
        assert (answer.status_code, answer.data["error"], answer.data["field"]) == (400, WHAT_ABOUT, "remove_bookings")
        assert [row for row in answer.data["open"] if row["key"] == "bookings"] == [
            {
                **{"key": "bookings", "text_key": "budget_actions.open.bookings", "blocks": False, "can_resolve": True},
                **{"count": 1, "amount": None, "url": f"/northside/planning/?project={project.id}", "items": []},
            }
        ]
        assert Budget.objects.get(pk=budget["id"]).state == "active"
        assert days_of() == [(4, 13)]

    def test_it_ends_them(self, boss, budget, line, book):
        for first, last in ((11, 15), (4, 13), (4, 5)):
            book(service=line, first=jan(first), last=jan(last))
        assert finish(boss, budget, remove_bookings=True).status_code == 200
        assert days_of() == [(4, 5), (4, 6)]

    def test_a_total_keeps_the_hours_of_the_days_that_stay(self, boss, budget, line, book):
        row = book(service=line, divide="total", minutes=40 * HOUR)
        assert finish(boss, budget, on="2027-01-05", remove_bookings=True).status_code == 200
        row.refresh_from_db()
        assert (row.last_day, row.minutes) == (jan(5), 16 * HOUR)

    def test_keeping_them(self, boss, budget, line, book):
        book(service=line, last=jan(13))
        assert finish(boss, budget, remove_bookings=False).status_code == 200
        assert days_of() == [(4, 13)]

    def test_nothing_after_that_day(self, boss, budget, line, book):
        book(service=line, last=jan(6))
        assert finish(boss, budget).status_code == 200

    def test_the_others_keep_theirs(self, boss, budget, line, target, book, project):
        other = Service.objects.get(budget=target["id"])
        book(service=line, last=jan(20))
        book(service=other, last=jan(21))
        book(last=jan(22))
        assert finish(boss, budget, remove_bookings=True).status_code == 200
        assert days_of() == [(4, 6), (4, 21), (4, 22)]

    def test_many_at_once(self, boss, budget, line, target, book):
        book(service=line, last=jan(13))
        answer = boss.ok("post", "budgets/finish/", {"ids": [budget["id"], target["id"]]})
        assert Budget.objects.get(pk=target["id"]).state == "finished"
        assert Budget.objects.get(pk=budget["id"]).state == "active"
        assert "budget_actions.refused.bookings" in str(answer)
        boss.ok("post", "budgets/finish/", {"ids": [budget["id"]], "remove_bookings": True})
        assert days_of() == [(4, 6)]

    def test_opening_it_again_does_not_bring_them_back(self, boss, budget, line, book):
        book(service=line, first=jan(11), last=jan(15))
        finish(boss, budget, remove_bookings=True)
        assert boss.ok("patch", f"budgets/{budget['id']}/", {"state": "active"})["state"] == "active"
        assert days_of() == []

    def test_planning_off(self, ws, boss, budget, line, book):
        book(service=line, last=jan(13))
        turn_off(ws, "planning")
        assert finish(boss, budget).status_code == 200
        assert days_of() == [(4, 13)]

    def test_another_workspace(self, other_ws, budget, line, book):
        book(service=line, last=jan(13))
        olga = Person(other_ws.owner, base="/api/workspaces/southside")
        assert finish(olga, budget, remove_bookings=True).status_code == 404
        assert finish(Person(other_ws.owner), budget, remove_bookings=True).status_code in (403, 404)
        assert days_of() == [(4, 13)]

    def test_who_is_booked_in_a_private_project_stays_there(self, ws, person, client, secret, boss, book, ana):
        """Someone who looks after the budget, and isn't on the project."""
        ClientCompanyProject.objects.create(company=client, project=secret)
        budget = _budget(boss, secret, client, "Design")
        omar = person("Omar Diaz")
        WorkspaceMember.objects.filter(member=omar).update(money_access="own")
        Budget.objects.filter(pk=budget["id"]).update(owner=omar)
        book(ana, project=secret, service=Service.objects.get(budget=budget["id"]), last=jan(13))
        answer = finish(Person(omar), budget)
        assert answer.status_code == 400
        assert "Ana" not in str(answer.data) and "Hush" not in str(answer.data)


class TestMoving:
    def test_the_bookings_go_along(self, boss, ana, project, shop, budget, line, target, book):
        issue = Issue.objects.create(name="Header", project=project, workspace=project.workspace)
        row = book(service=line, first=jan(11), last=jan(15), issue=issue, is_firm=False, note="Start early")
        assert preview(boss, line, target) == (1, named(ana), 0)
        assert days_of(project=shop) == []
        assert move(boss, line, target).status_code == 200
        moved = Booking.objects.get()
        assert (moved.id, moved.project_id, moved.issue_id, moved.service_id) == (row.id, shop.id, None, line.id)
        assert (moved.user, moved.first_day, moved.last_day, moved.divide) == (ana, jan(11), jan(15), "full")
        assert (moved.is_firm, moved.note) == (False, "Start early")

    def test_what_runs_is_cut_today(self, boss, project, shop, line, target, book):
        book(service=line, divide="total", minutes=40 * HOUR)
        assert preview(boss, line, target)[0] == 1
        assert Booking.objects.count() == 1
        assert move(boss, line, target).status_code == 200
        before, after = Booking.objects.order_by("first_day")
        assert (before.project, before.first_day, before.last_day) == (project, jan(4), jan(5))
        assert (after.project, after.first_day, after.last_day) == (shop, jan(6), jan(8))
        assert (before.minutes, after.minutes) == (16 * HOUR, 24 * HOUR)
        assert before.service_id == after.service_id == line.id

    def test_a_part_without_working_days_is_not_made(self, boss, shop, project, line, target, book, clock, monkeypatch):
        """On Saturday nothing is left of a week that ends on Sunday, and one that starts then goes whole."""
        clock.move(days=3)
        monkeypatch.setattr(Person, "today", "2027-01-09")
        book(service=line, last=jan(10))
        book(service=line, first=jan(9), last=jan(15))
        assert move(boss, line, target).status_code == 200
        assert (days_of(project=project), days_of(project=shop)) == ([(4, 10)], [(9, 15)])

    def test_the_past_stays(self, boss, project, line, target, book):
        book(service=line, last=jan(5))
        assert preview(boss, line, target) == (0, [], 0)
        assert move(boss, line, target).status_code == 200
        assert days_of(project=project) == [(4, 5)]

    def test_the_same_project_and_no_project(self, boss, project, client, line, book):
        book(service=line, last=jan(15))
        stamp = Booking.objects.get().stamp
        for where in (project, None):
            line.refresh_from_db()
            target = _budget(boss, where, client, "More")
            assert preview(boss, line, target) == (0, [], 0)
            assert move(boss, line, target).status_code == 200
            row = Booking.objects.get()
            assert (row.project, row.stamp, row.first_day, row.last_day) == (project, stamp, jan(4), jan(15))

    def test_people_are_added(self, boss, ana, marco, shop, line, target, book):
        ProjectMemberFactory(project=shop, workspace=shop.workspace, member=marco, role=15)
        for user in (marco, ana, ana):
            book(user, service=line, first=jan(11), last=jan(15))
        assert preview(boss, line, target) == (3, named(ana), 0)
        assert not ProjectMember.objects.filter(project=shop, member=ana).exists()
        assert move(boss, line, target).status_code == 200
        assert ProjectMember.objects.filter(project=shop, member=ana, is_active=True, role=15).exists()

    def test_people_the_mover_cannot_add(self, ana, person, project, shop, budget, line, target, book):
        omar = person("Omar Diaz", projects=[project, shop])
        WorkspaceMember.objects.filter(member=omar).update(money_access="own")
        Budget.objects.update(owner=omar)
        book(ana, service=line, first=jan(11), last=jan(15))
        text = (
            "Some of the people booked on this line aren't on Shop yet. "
            "Ask someone who runs that project to add them first."
        )
        for is_preview in (True, False):
            answer = move(Person(omar), line, target, preview=is_preview)
            assert (answer.status_code, answer.data) == (400, {"error": text, "field": "budget_id"})
        assert str(Service.objects.get(pk=line.id).budget_id) == budget["id"]
        assert days_of(project=project) == [(11, 15)]
        # Once she's there, nobody has to be added
        ProjectMemberFactory(project=shop, workspace=shop.workspace, member=ana, role=15)
        assert move(Person(omar), line, target).status_code == 200
        assert days_of(project=shop) == [(11, 15)]

    def test_a_closed_project(self, boss, project, shop, budget, line, target, book, clock):
        book(service=line, first=jan(11), last=jan(15))
        Project.objects.filter(pk=shop.id).update(archived_at=clock())
        text = (
            "Shop is closed, so the bookings of this line can't go there. "
            "Open it again first, or end the bookings."
        )
        for is_preview in (True, False):
            answer = move(boss, line, target, preview=is_preview)
            assert (answer.status_code, answer.data["error"], answer.data["field"]) == (400, text, "budget_id")
        assert str(Service.objects.get(pk=line.id).budget_id) == budget["id"]
        assert days_of(project=project) == [(11, 15)]

    def test_who_is_only_counted(self, ws, ana, marco, person, secret, shop, line, target, book):
        """The mover runs the new project. They can't open the private one, or what isn't certain."""
        lena = person("Lena Roth")
        WorkspaceMember.objects.filter(member=lena).update(money_access="own")
        ProjectMemberFactory(project=shop, workspace=ws, member=lena, role=20)
        Budget.objects.update(owner=lena)
        PlanSettings.objects.create(workspace=ws, shows_maybe=False)
        noor = person("Noor Haddad")
        book(ana, service=line, first=jan(11), last=jan(15))
        book(marco, service=line, first=jan(11), last=jan(15), is_firm=False)
        book(noor, service=line, first=jan(11), last=jan(15), project=secret)
        assert preview(Person(lena), line, target) == (3, named(ana), 2)
        assert move(Person(lena), line, target).status_code == 200
        added = ProjectMember.objects.filter(project=shop, member__in=[ana, marco, noor], is_active=True)
        assert added.count() == 3

    def test_placeholders_and_who_left(self, ws, boss, ana, shop, line, target, book, leave):
        placeholder = Placeholder.objects.create(workspace=ws, name="Designer")
        book(placeholder=placeholder, service=line, first=jan(11), last=jan(15))
        book(ana, service=line, first=jan(12), last=jan(15))
        leave(ws, ana)
        assert preview(boss, line, target) == (2, [], 0)
        assert move(boss, line, target).status_code == 200
        assert days_of(project=shop) == [(11, 15), (12, 15)]
        assert not ProjectMember.objects.filter(project=shop, member=ana).exists()

    def test_a_repeat(self, boss, project, shop, line, target, book):
        """A repeat that goes as a whole stays one. What leaves the others behind isn't part of it anymore."""
        whole, part = uuid4(), uuid4()
        for series, first, last in ((whole, 11, 12), (whole, 18, 19), (part, 4, 5), (part, 13, 14)):
            book(service=line, series=series, first=jan(first), last=jan(last))
        assert move(boss, line, target).status_code == 200
        series = {row.first_day.day: row.series for row in Booking.objects.all()}
        assert series == {11: whole, 18: whole, 4: part, 13: None}

    def test_history_and_messages(self, ws, boss, ana, shop, line, target, book, tell):  # noqa: F811
        rows = [book(ana, service=line, first=jan(day), last=jan(day + 1)) for day in (11, 13)]
        assert move(boss, line, target).status_code == 200
        for row in rows:
            told = RecordActivity.objects.get(record_id=row.id, field="project")
            assert (told.actor, told.old_value["name"], told.new_value["name"]) == (ws.owner, "Website", "Shop")
        [(who, _, _)] = tell()
        assert who == ana

    def test_planning_off(self, ws, boss, project, line, target, book):
        book(service=line, last=jan(15))
        turn_off(ws, "planning")
        assert preview(boss, line, target) == (0, [], 0)
        assert move(boss, line, target).status_code == 200
        assert days_of(project=project) == [(4, 15)]

    def test_another_workspace(self, other_ws, project, budget, line, target, book):
        book(service=line, last=jan(15))
        for who in (Person(other_ws.owner, base="/api/workspaces/southside"), Person(other_ws.owner)):
            for is_preview in (True, False):
                assert move(who, line, target, preview=is_preview).status_code in (403, 404)
        assert days_of(project=project) == [(4, 15)]

    def test_the_same_queries_for_many(self, boss, person, line, target, book, django_assert_max_num_queries):
        for number in range(3):
            book(person(f"One {number}"), service=line, last=jan(15))
        with django_assert_max_num_queries(200) as few:
            assert preview(boss, line, target)[0] == 3
        for number in range(12):
            book(person(f"Two {number}"), service=line, last=jan(15))
        with django_assert_max_num_queries(len(few) + 2):
            assert preview(boss, line, target)[0] == 15


@pytest.mark.django_db(transaction=True)
def test_two_moves_that_cross(ws, boss, ana, project, shop, budget, target, book):
    """Two people move a line to the budget the other one takes one from."""
    lines = [Service.objects.get(budget=budget["id"], name="Design"), Service.objects.get(budget=target["id"])]
    book(ana, service=lines[0], first=jan(11), last=jan(15))
    book(ana, service=lines[1], project=shop, first=jan(18), last=jan(20))
    answers = at_once(
        lambda: move(Person(ws.owner), lines[0], target),
        lambda: move(Person(ws.owner), lines[1], budget),
    )
    assert [answer.status_code for answer in answers] == [200, 200]
    assert (days_of(project=shop), days_of(project=project)) == ([(11, 15)], [(18, 20)])
