# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Placeholders, saved views, the settings of the plan, and what happens to it when a project closes."""


import pytest

from plane.db.models import (
    Booking,
    ClientCompany,
    Issue,
    IssueAssignee,
    Placeholder,
    PlanSettings,
    PlanView,
    RecordActivity,
)
from plane.tests.contract.app.planning.helper import PLAN, SPAN, UNDO, change, jan
from plane.tests.factories import ProjectFactory
from plane.tests.team import BASE, client_for, while_open
from plane.utils.modules import MODULES, turn_on
from plane.utils.planning.closing import PlannedBookings
from plane.utils.planning.days import load
from plane.utils.planning.saver import end_bookings, remove_bookings
from plane.utils.registry import CLOSE_CHECKS
from plane.utils.registry import load as load_registry

pytestmark = [pytest.mark.contract, pytest.mark.django_db]

PLACEHOLDERS = f"{BASE}/placeholders/"
SETTINGS = f"{PLAN}settings/"
VIEWS = f"{PLAN}views/"
ONLY_ADMINS = {"error": "Only admins can change placeholders."}


@pytest.fixture
def designer(ws):
    return Placeholder.objects.create(workspace=ws, name="Designer", minutes_per_week=2400)


def one(row):
    return f"{PLACEHOLDERS}{row.id}/"


class TestPlaceholders:
    def test_make_change_delete(self, ws, admin):
        data = {"name": " Designer ", "role": "Design", "color": "#aabbcc", "minutes_per_week": 2400}
        made = admin.post(PLACEHOLDERS, data, format="json")
        row = Placeholder.objects.get()
        assert (made.status_code, made.data) == (201, {"id": str(row.id), **data, "name": "Designer"})
        changed = admin.patch(one(row), {"minutes_per_week": None}, format="json")
        assert (changed.status_code, changed.data["minutes_per_week"], changed.data["name"]) == (200, None, "Designer")
        assert admin.delete(one(row)).status_code == 204
        assert admin.get(f"{PLAN}{SPAN}").data["placeholders"] == []
        history = RecordActivity.objects.filter(record_type="placeholder").order_by("created_at")
        assert [(line.verb, line.field) for line in history] == [
            ("created", ""),
            ("updated", "minutes_per_week"),
            ("deleted", ""),
        ]

    def test_a_name_is_enough(self, admin):
        response = admin.post(PLACEHOLDERS, {"name": "Designer"}, format="json")
        assert (response.status_code, response.data["color"], response.data["role"]) == (201, "#6b7280", "")

    @pytest.mark.parametrize(
        "fields, message",
        [
            ({"name": ""}, "Give it a name."),
            ({"name": "  "}, "Give it a name."),
            ({"name": "x" * 101}, "Keep the name under 100 characters."),
            ({"role": "x" * 101}, "Keep the role under 100 characters."),
            ({"color": "red"}, "Pick a color."),
            ({"color": "#12345g"}, "Pick a color."),
            ({"minutes_per_week": 0}, "Fill in the hours, or leave them empty."),
            ({"minutes_per_week": "x"}, "Fill in the hours, or leave them empty."),
            ({"minutes_per_week": 168 * 60 + 1}, "A week has at most 168 hours."),
        ],
    )
    def test_bad_values(self, admin, designer, fields, message):
        made = admin.post(PLACEHOLDERS, {"name": "Writer", **fields}, format="json")
        changed = admin.patch(one(designer), fields, format="json")
        assert (made.status_code, made.data) == (changed.status_code, changed.data) == (400, {"error": message})
        assert list(Placeholder.objects.values_list("name", flat=True)) == ["Designer"]

    def test_only_admins(self, as_lead, as_marco, designer):
        for client in (as_lead, as_marco):
            answers = [
                client.post(PLACEHOLDERS, {"name": "Writer"}, format="json"),
                client.patch(one(designer), {"name": "Writer"}, format="json"),
                client.delete(one(designer)),
            ]
            assert [(answer.status_code, answer.data) for answer in answers] == [(403, ONLY_ADMINS)] * 3
        assert Placeholder.objects.get().name == "Designer"

    def test_delete_with_bookings(self, admin, designer, book):
        rows = [book(placeholder=designer), book(placeholder=designer, first=jan(1), last=jan(1))]
        response = admin.delete(one(designer))
        assert (response.status_code, response.data) == (
            409,
            {"error": "Designer has 2 bookings. Give them to someone first, or delete them too.", "bookings": 2},
        )
        assert admin.delete(f"{one(designer)}?with_bookings=true").status_code == 204
        assert not Placeholder.objects.exists() and not Booking.objects.exists()
        deleted = RecordActivity.objects.filter(record_type="booking", verb="deleted")
        assert set(deleted.values_list("record_id", flat=True)) == {row.id for row in rows}

    def test_delete_with_one_booking(self, admin, designer, book):
        book(placeholder=designer)
        assert admin.delete(one(designer)).data["error"].startswith("Designer has 1 booking. Give it to someone")

    def test_hand_over_all(self, ws, admin, ana, designer, book):
        """One step, and one to undo it."""
        rows = [book(placeholder=designer), book(placeholder=designer, first=jan(1), last=jan(1))]
        given = change(admin, "hand_over", from_placeholder_id=str(designer.id), user_id=str(ana.id))
        assert set(Booking.objects.values_list("user", flat=True)) == {ana.id}
        assert admin.post(UNDO, {"change_id": given.data["undo"]["id"]}, format="json").status_code == 200
        assert Booking.objects.filter(placeholder=designer, user=None).count() == len(rows)

    def test_placeholders_are_no_people(self, ws, admin, project, designer, book):
        book(placeholder=designer)
        plan = admin.get(f"{PLAN}{SPAN}").data
        assert str(designer.id) not in {row["id"] for row in plan["people"]}
        assert load(ws, [designer.id], jan(4), jan(8))[designer.id].room == 0
        item = Issue.objects.create(name="Homepage", project=project, workspace=ws)
        url = f"{BASE}/projects/{project.id}/issues/{item.id}/"
        admin.patch(url, {"assignee_ids": [str(designer.id)]}, format="json")
        assert not IssueAssignee.objects.exists()

    @pytest.mark.django_db(transaction=True)
    def test_booked_while_it_is_deleted(self, ws, designer, project, clock):
        """The booking waits, and then there's nobody to book. Nothing is left without its placeholder."""
        from plane.tests.contract.app.planning.helper import new, post

        data = new(project, user_ids=[], placeholder_ids=[str(designer.id)])
        first, second = while_open(
            lambda: client_for(ws.owner).delete(one(designer)), lambda: post(client_for(ws.owner), data)
        )
        assert (first.status_code, second.status_code) == (204, 404)
        assert not Booking.objects.exists()


class TestViews:
    SETTINGS = {"by": "project", "span": 182, "sort": "free", "person_ids": [], "project_ids": [], "client_ids": []}

    def make(self, client, name="Design team", **settings):
        return client.post(VIEWS, {"name": name, "settings": {**self.SETTINGS, **settings}}, format="json")

    def test_make_change_delete(self, as_marco, marco, project):
        made = self.make(as_marco, person_ids=[str(marco.id)], project_ids=[str(project.id)])
        assert made.status_code == 201, made.data
        [view] = made.data["views"]
        assert view["name"] == "Design team"
        assert view["settings"] == {
            **self.SETTINGS,
            "person_ids": [str(marco.id)],
            "project_ids": [str(project.id)],
        }
        url = f"{VIEWS}{view['id']}/"
        renamed = as_marco.patch(url, {"name": "Writers"}, format="json")
        assert renamed.data["views"] == [{**view, "name": "Writers"}]
        assert as_marco.get(VIEWS).data == renamed.data
        gone = as_marco.delete(url)
        assert (gone.status_code, gone.data) == (200, {"views": []})

    def test_views_are_personal(self, admin, as_marco):
        [view] = self.make(as_marco).data["views"]
        url = f"{VIEWS}{view['id']}/"
        assert admin.get(VIEWS).data == {"views": []}
        assert admin.patch(url, {"name": "x"}, format="json").status_code == 404
        assert admin.delete(url).status_code == 404
        assert PlanView.objects.get().name == "Design team"

    def test_unknown_keys_and_ids_are_dropped(self, admin, as_marco, ws, other_ws, project, secret):
        turn_on(ws, "clients")
        bakery = ClientCompany.objects.create(workspace=ws, name="Bakery")
        theirs = ClientCompany.objects.create(workspace=other_ws, name="Cafe")
        elsewhere = ProjectFactory(workspace=other_ws)
        [view] = self.make(
            as_marco,
            person_ids=[str(other_ws.owner.id)],
            project_ids=[str(project.id), str(elsewhere.id), str(secret.id)],
            client_ids=[str(bakery.id), str(theirs.id)],
            color="red",
        ).data["views"]
        assert view["settings"] == {
            **self.SETTINGS,
            "project_ids": [str(project.id)],
            "client_ids": [str(bakery.id)],
        }

    def test_thirty(self, ws, marco, as_marco):
        PlanView.objects.bulk_create(PlanView(workspace=ws, user=marco, name=str(number)) for number in range(30))
        response = self.make(as_marco)
        assert (response.status_code, response.data) == (
            400,
            {"error": "You can save up to 30 views. Delete one first."},
        )

    @pytest.mark.parametrize(
        "data, message",
        [
            ({"name": "", "settings": {}}, "Give it a name."),
            ({"settings": {}}, "Give it a name."),
            ({"name": "x"}, "We couldn't read this view. Reload the page, then save it again."),
            ({"name": "x", "settings": []}, "We couldn't read this view. Reload the page, then save it again."),
            (
                {"name": "x", "settings": {"by": "moon"}},
                "We couldn't read this view. Reload the page, then save it again.",
            ),
            (
                {"name": "x", "settings": {"person_ids": ["y"]}},
                "We couldn't read this view. Reload the page, then save it again.",
            ),
        ],
    )
    def test_bad_values(self, as_marco, data, message):
        response = as_marco.post(VIEWS, data, format="json")
        assert (response.status_code, response.data) == (400, {"error": message})


class TestSettings:
    def test_change(self, admin, as_marco, as_lead):
        assert as_marco.get(SETTINGS).data == {"can_book_self": False, "shows_maybe": True}
        response = admin.patch(SETTINGS, {"can_book_self": True}, format="json")
        assert (response.status_code, response.data) == (200, {"can_book_self": True, "shows_maybe": True})
        admin.patch(SETTINGS, {"shows_maybe": False}, format="json")
        assert as_marco.get(SETTINGS).data == {"can_book_self": True, "shows_maybe": False}
        for client in (as_marco, as_lead):
            response = client.patch(SETTINGS, {"can_book_self": False}, format="json")
            assert (response.status_code, response.data) == (403, {"error": "Only admins can change these settings."})
        assert admin.get(SETTINGS).data["can_book_self"] is True

    def test_bad_value(self, admin):
        assert admin.patch(SETTINGS, {"can_book_self": "maybe"}, format="json").status_code == 400

    @pytest.mark.django_db(transaction=True)
    def test_two_at_once(self, ws, clock):
        def send(**fields):
            return lambda: client_for(ws.owner).patch(SETTINGS, fields, format="json")

        first, second = while_open(send(can_book_self=True), send(shows_maybe=False))
        assert (first.status_code, second.status_code) == (200, 200)
        row = PlanSettings.objects.get()
        assert (row.can_book_self, row.shows_maybe) == (True, False)


class TestClosingAProject:
    def test_what_is_ahead(self, admin, ws, project, ana, book, secret):
        """The past stays, what's running ends today, and what's later goes."""
        book(ana, first=jan(1), last=jan(1))
        today = book(ana, last=jan(4))
        running = book(ana, first=jan(1), last=jan(8))
        later = book(ana, first=jan(5), last=jan(8))
        book(ana, project=secret, first=jan(5))
        check = PlannedBookings()
        assert check.count(project, ws.owner) == 2
        assert check.url(project) == f"/{ws.slug}/planning/?project={project.id}"
        check.resolve(project, ws.owner)
        assert check.count(project, ws.owner) == 0
        running.refresh_from_db()
        assert running.last_day == jan(4)
        assert not Booking.objects.filter(id=later.id).exists()
        assert Booking.objects.filter(id=today.id, stamp=today.stamp).exists()
        assert Booking.objects.count() == 4

    def test_nothing_while_the_module_is_off(self, ws, project, book):
        from plane.utils.modules import turn_off

        book()
        turn_off(ws, "planning")
        assert PlannedBookings().count(project, ws.owner) == 0

    def test_it_is_registered(self):
        assert "planning" in MODULES
        assert PlannedBookings in load_registry(CLOSE_CHECKS)


class TestForOtherModules:
    def test_a_total_keeps_the_hours_of_the_days_that_stay(self, ws, ana, book):
        """1,000 minutes over five days: 200 each."""
        booking = book(ana, divide="total", minutes=1000)
        assert end_bookings(Booking.objects.all(), jan(5), actor=ws.owner) == 1
        booking.refresh_from_db()
        assert (booking.last_day, booking.minutes) == (jan(5), 400)

    def test_nothing_left_of_it(self, ws, ana, book):
        """Saturday to Tuesday, ended on Sunday."""
        book(ana, first=jan(2), last=jan(5))
        assert end_bookings(Booking.objects.all(), jan(3), actor=ws.owner) == 1
        assert not Booking.objects.exists()

    def test_remove(self, ws, ana, book):
        for _ in range(3):
            book(ana)
        assert remove_bookings(Booking.objects.all(), actor=None, source="rule") == 3
        assert not Booking.objects.exists()
        assert set(RecordActivity.objects.values_list("actor", "source")) == {(None, "rule")}
        assert remove_bookings(Booking.objects.all(), actor=None) == 0
