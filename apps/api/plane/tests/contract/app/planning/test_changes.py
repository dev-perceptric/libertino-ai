# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Changing several bookings together: move, hand over, delete, split, and copy a week."""

from datetime import date
from uuid import uuid4

import pytest

from plane.db.models import Booking, Placeholder, PlanSettings, ProjectMember, RecordActivity
from plane.tests.contract.app.planning.helper import CHANGE, change, jan
from plane.tests.factories import ProjectFactory
from plane.tests.team import client_for, while_open
from plane.utils.planning.days import booking_days, calendar_for

pytestmark = [pytest.mark.contract, pytest.mark.django_db]


@pytest.fixture
def designer(ws):
    return Placeholder.objects.create(workspace=ws, name="Designer", minutes_per_week=2400)


def values(*names):
    return list(Booking.objects.order_by("first_day", "created_at").values_list(*names))


def hours(booking):
    calendar = calendar_for(booking.workspace, [booking], booking.first_day, booking.last_day)
    return [minutes for _, minutes in booking_days(booking, calendar)]


class TestMove:
    def test_many(self, admin, ana, marco, book):
        rows = [book(ana, last=jan(4)), book(marco, last=jan(6)), book(ana, first=jan(8))]
        response = change(admin, "move", *rows, days=7)
        assert response.status_code == 200, response.data
        assert values("first_day", "last_day") == [(jan(11), jan(11)), (jan(11), jan(13)), (jan(15), jan(15))]
        assert [row["id"] for row in response.data["bookings"]] == [str(row.id) for row in rows]
        assert (response.data["undo"]["action"], response.data["undo"]["count"]) == ("move", 3)
        assert set(RecordActivity.objects.values_list("record_id", flat=True)) == {row.id for row in rows}
        assert RecordActivity.objects.values("event_id").distinct().count() == 3
        assert set(RecordActivity.objects.values_list("source", flat=True)) == {"bulk"}

    def test_back(self, admin, ana, book):
        change(admin, "move", book(ana, first=jan(11), last=jan(12)), days=-7)
        assert values("first_day", "last_day") == [(jan(4), jan(5))]

    @pytest.mark.parametrize("days", [None, 0, "far", 4000, -4000, 1.5])
    def test_bad_days(self, admin, ana, book, days):
        response = change(admin, "move", book(ana), days=days)
        assert (response.status_code, response.data) == (400, {"error": "Pick how many days to move them."})

    def test_not_out_of_this_century(self, admin, ana, book):
        """Ten years at a time, someone would get to a year that no calendar has."""
        booking = book(ana, first=date(2095, 1, 3), last=date(2095, 1, 4))
        response = change(admin, "move", booking, days=3654)
        assert (response.status_code, response.data) == (400, {"error": "Pick days between 2000 and 2099."})
        assert values("first_day") == [(date(2095, 1, 3),)]

    def test_picked_ones_leave_their_repeat(self, admin, ana, book):
        """Unless all of it moves."""
        one, two = uuid4(), uuid4()
        rows = [book(ana, first=jan(day), last=jan(day), series=one) for day in (4, 11, 18)]
        whole = [book(ana, first=jan(day), last=jan(day), series=two) for day in (5, 12)]
        change(admin, "move", *rows[:2], *whole, days=1)
        assert values("first_day", "series") == [
            (jan(5), None),
            (jan(6), two),
            (jan(12), None),
            (jan(13), two),
            (jan(18), one),
        ]


class TestAllOrNothing:
    def test_one_was_changed(self, admin, ana, book):
        rows = [book(ana), book(ana), book(ana)]
        rows[1].save()
        rows[1].stamp = uuid4()
        response = change(admin, "move", *rows, days=7)
        assert (response.status_code, response.data["code"]) == (409, "changed")
        assert set(values("first_day")) == {(jan(4),)}

    def test_one_is_not_theirs(self, ws, as_lead, ana, book):
        shop = ProjectFactory(workspace=ws, name="Shop", identifier="SHOP")
        rows = [book(ana), book(ana, project=shop)]
        for action, fields in (("move", {"days": 7}), ("delete", {}), ("hand_over", {"user_id": str(ana.id)})):
            assert change(as_lead, action, *rows, **fields).status_code == 403
        assert set(values("first_day")) == {(jan(4),)} and len(values("id")) == 2

    def test_one_has_no_working_day(self, admin, ana, book):
        rows = [book(ana, last=jan(4)), book(ana, first=jan(8))]
        response = change(admin, "move", *rows, days=1)
        assert (response.status_code, response.data) == (
            400,
            {"error": "Ana Berg doesn't work on these days. Pick other ones."},
        )

    def test_201_bookings(self, admin, ana, book):
        row = {"id": str(uuid4()), "version": str(uuid4())}
        data = {"action": "delete", "bookings": [row] * 201}
        response = admin.post(CHANGE, data, format="json")
        assert (response.status_code, response.data) == (400, {"error": "Pick up to 200 bookings at a time."})

    @pytest.mark.parametrize("bookings", [None, [], "x", [{}], [{"id": "x", "version": "y"}], [5]])
    def test_nothing_picked(self, admin, bookings):
        response = admin.post(CHANGE, {"action": "delete", "bookings": bookings}, format="json")
        assert (response.status_code, response.data) == (400, {"error": "Pick at least one booking."})

    def test_unknown_action(self, admin, ana, book):
        assert change(admin, "burn", book(ana)).status_code == 400

    @pytest.mark.django_db(transaction=True)
    def test_two_move_the_same_ones_at_once(self, ws, ana, lead, book):
        """Picked in another order, which would block both without a fixed order of locks."""
        rows = [book(ana), book(ana)]
        first, second = while_open(
            lambda: change(client_for(ws.owner), "move", *rows, days=7),
            lambda: change(client_for(lead), "move", *reversed(rows), days=14),
        )
        assert (first.status_code, second.status_code, second.data["code"]) == (200, 409, "changed")
        assert set(values("first_day")) == {(jan(11),)}


class TestHandOver:
    def test_days_stay_and_hours_follow(self, admin, ana, marco, book, away):
        away(marco, jan(5))
        response = change(admin, "hand_over", book(ana, divide="total", minutes=1200), user_id=str(marco.id))
        [row] = response.data["bookings"]
        assert (row["user_id"], row["first_day"], row["hours"]) == (str(marco.id), jan(4), [300, 0, 300, 300, 300])

    def test_not_on_the_project(self, ws, admin, ana, person, project, book):
        nora = person("Nora Lind")
        shop = ProjectFactory(workspace=ws, name="Shop", identifier="SHOP")
        rows = [book(ana), book(ana, project=shop)]
        response = change(admin, "hand_over", *rows, user_id=str(nora.id))
        assert (response.status_code, response.data["code"]) == (409, "adds_people")
        assert response.data["error"] == (
            "Nora Lind isn't on Shop and Website yet. Booking them adds them to the projects."
        )
        assert change(admin, "hand_over", *rows, user_id=str(nora.id), add_people=True).status_code == 200
        assert ProjectMember.objects.filter(member=nora, role=15).count() == 2

    def test_to_a_placeholder(self, admin, ana, designer, book):
        change(admin, "hand_over", book(ana), placeholder_id=str(designer.id))
        assert values("user", "placeholder") == [(None, designer.id)]

    def test_from_someone_who_left(self, ws, admin, ana, marco, book, leave):
        booking = book(ana)
        leave(ws, ana)
        assert change(admin, "hand_over", booking, user_id=str(marco.id)).status_code == 200
        assert values("user") == [(marco.id,)]

    def test_everything_of_a_placeholder(self, ws, admin, ana, designer, book, holiday):
        """Past ones too. What's on days Ana doesn't work stays, because she'd have no hours for it."""
        holiday(jan(6))
        old = book(placeholder=designer, first=jan(1), last=jan(1))
        rows = [old, book(placeholder=designer), book(placeholder=designer, first=jan(6), last=jan(6))]
        response = change(admin, "hand_over", from_placeholder_id=str(designer.id), user_id=str(ana.id))
        assert (response.status_code, response.data["left_out"]) == (200, 1)
        assert set(Booking.objects.filter(user=ana).values_list("id", flat=True)) == {rows[0].id, rows[1].id}
        assert response.data["undo"]["count"] == 2

    @pytest.mark.parametrize("given, alone", [([1], True), ([0, 1, 2], False)])
    def test_part_of_a_repeat_leaves_it(self, admin, ana, marco, book, given, alone):
        """Else a change of Ana's repeat would change what Marco has now."""
        series = uuid4()
        rows = [book(ana, first=jan(day), last=jan(day), series=series) for day in (4, 11, 18)]
        response = change(admin, "hand_over", *(rows[at] for at in given), user_id=str(marco.id))
        assert response.status_code == 200, response.data
        found = {row.user_id: row.series for row in Booking.objects.all()}
        assert found == ({ana.id: series, marco.id: None} if alone else {marco.id: series})

    def test_part_of_a_placeholders_repeat_leaves_it(self, admin, ana, designer, book, holiday):
        """What stays with the placeholder is still a repeat. A repeat that goes as a whole stays one."""
        holiday(jan(18))
        parted, whole = uuid4(), uuid4()
        for day in (4, 11, 18, 25):
            book(placeholder=designer, first=jan(day), last=jan(day), series=parted)
        for day in (5, 12):
            book(placeholder=designer, first=jan(day), last=jan(day), series=whole)
        response = change(admin, "hand_over", from_placeholder_id=str(designer.id), user_id=str(ana.id))
        assert (len(response.data["bookings"]), response.data["left_out"]) == (5, 1)
        assert {row.first_day.day: row.series for row in Booking.objects.all()} == {
            **{4: None, 11: None, 18: parted, 25: None},
            **{5: whole, 12: whole},
        }

    def test_nothing_of_a_placeholder(self, admin, ana, designer):
        response = change(admin, "hand_over", from_placeholder_id=str(designer.id), user_id=str(ana.id))
        assert (response.status_code, response.data) == (400, {"error": "Designer has no bookings to hand over."})

    def test_to_nobody(self, admin, ana, designer, book):
        for fields in ({}, {"user_id": None}, {"user_id": str(ana.id), "placeholder_id": str(designer.id)}):
            assert change(admin, "hand_over", book(ana), **fields).data == {"error": "Pick who you're booking."}


def test_delete_many(admin, ana, book):
    rows = [book(ana), book(ana)]
    response = change(admin, "delete", *rows)
    assert (response.status_code, response.data["removed"]) == (200, [str(row.id) for row in rows])
    assert not Booking.objects.exists()


class TestSplit:
    @pytest.mark.parametrize(
        "fields, minutes, parts",
        [
            ({"divide": "full"}, (None, None), ([480], [480, 480])),
            ({"divide": "per_day", "minutes": 100}, (100, 100), ([100], [100, 100])),
            ({"divide": "total", "minutes": 1000}, (334, 666), ([334], [333, 333])),
        ],
    )
    def test_changes_no_day(self, admin, ana, book, fields, minutes, parts):
        booking = book(ana, last=jan(6), series=uuid4(), note="Design", is_firm=False, **fields)
        response = change(admin, "split", booking, on="2027-01-05")
        assert response.status_code == 200, response.data
        first, second = Booking.objects.order_by("first_day")
        assert first.id == booking.id
        assert (first.first_day, first.last_day, second.first_day, second.last_day) == (jan(4), jan(4), jan(5), jan(6))
        assert (first.minutes, second.minutes) == minutes
        assert (hours(first), hours(second)) == parts
        assert (first.series, second.series, second.note, second.is_firm) == (None, None, "Design", False)
        assert [row["id"] for row in response.data["bookings"]] == [str(first.id), str(second.id)]

    @pytest.mark.parametrize("day", ["2027-01-04", "2027-01-09", None, "soon"])
    def test_outside(self, admin, ana, book, day):
        response = change(admin, "split", book(ana), on=day)
        assert (response.status_code, response.data) == (
            400,
            {"error": "Pick a day after the first one, up to the last."},
        )

    def test_a_part_without_working_days(self, admin, ana, book):
        response = change(admin, "split", book(ana, last=jan(10), divide="total", minutes=1000), on="2027-01-09")
        assert response.data == {"error": "Ana Berg doesn't work on these days. Pick other ones."}
        assert values("minutes") == [(1000,)]

    def test_only_one_at_a_time(self, admin, ana, book):
        response = change(admin, "split", book(ana), book(ana), on="2027-01-05")
        assert (response.status_code, response.data) == (400, {"error": "Split one booking at a time."})


class TestCopyWeek:
    def copy(self, client, **fields):
        return change(client, "copy_week", first_day="2027-01-04", **fields)

    def test_copy(self, admin, ana, marco, book):
        book(ana, last=jan(6), series=uuid4(), note="Design")
        book(ana, first=jan(8), last=jan(13))
        book(ana, first=jan(11), last=jan(12), note="Next week")
        book(marco)
        response = self.copy(admin, user_id=str(ana.id))
        assert (response.status_code, response.data["left_out"], response.data["already_there"]) == (200, 0, 1)
        [copied] = response.data["bookings"]
        assert (copied["first_day"], copied["last_day"], copied["note"]) == (jan(11), jan(13), "Design")
        assert copied["series_id"] is None
        assert Booking.objects.count() == 5

    def test_only_the_part_inside_the_week(self, ws, admin, ana, book):
        """Ten days of 100 minutes, five of them in this week."""
        book(ana, first=jan(4), last=jan(15), divide="total", minutes=1000)
        response = change(admin, "copy_week", first_day="2027-01-11", user_id=str(ana.id))
        [row] = response.data["bookings"]
        assert (row["first_day"], row["last_day"], row["all_minutes"]) == (jan(18), jan(22), 500)

    def test_onto_a_week_off(self, admin, ana, book, away):
        book(ana, last=jan(4))
        away(ana, jan(11))
        response = self.copy(admin, user_id=str(ana.id))
        assert (response.status_code, response.data["bookings"], response.data["left_out"]) == (200, [], 1)
        assert (response.data["already_there"], response.data["undo"]) == (0, None)

    def test_a_repeat_that_comes_back_next_week(self, admin, ana, book):
        """Its hours are there already, so a copy would count them twice. The last one has none after it."""
        series = uuid4()
        for day in (4, 11):
            book(ana, first=jan(day), last=jan(day), series=series)
        book(ana, first=jan(5), last=jan(5), note="Once")
        response = self.copy(admin, user_id=str(ana.id))
        assert (response.data["already_there"], response.data["left_out"]) == (1, 0)
        assert [row["note"] for row in response.data["bookings"]] == ["Once"]
        assert values("first_day") == [(jan(4),), (jan(5),), (jan(11),), (jan(12),)]
        response = change(admin, "copy_week", first_day="2027-01-11", user_id=str(ana.id))
        assert (response.data["already_there"], len(response.data["bookings"])) == (0, 2)

    def test_a_total_that_does_not_fit_next_week(self, admin, ana, book, away):
        """30 hours on two days would all fall on one."""
        book(ana, last=jan(5), divide="total", minutes=1800)
        book(ana, first=jan(6), last=jan(6))
        away(ana, jan(12))
        response = self.copy(admin, user_id=str(ana.id))
        assert (response.status_code, response.data["left_out"]) == (200, 1)
        assert [row["first_day"] for row in response.data["bookings"]] == [jan(13)]

    def test_of_a_placeholder(self, admin, designer, book):
        book(placeholder=designer)
        assert self.copy(admin, placeholder_id=str(designer.id)).status_code == 200
        assert values("placeholder", "first_day") == [(designer.id, jan(4)), (designer.id, jan(11))]

    def test_takes_only_what_they_may_change(self, ws, as_lead, ana, secret, project, book):
        shop = ProjectFactory(workspace=ws, name="Shop", identifier="SHOP")
        book(ana, last=jan(5))
        book(ana, project=shop)
        book(ana, project=secret, last=jan(12))
        response = self.copy(as_lead, user_id=str(ana.id))
        assert (response.status_code, response.data["left_out"]) == (200, 0)
        assert [row["project_id"] for row in response.data["bookings"]] == [str(project.id)]

    def test_yourself(self, ws, ana, marco, as_marco, book):
        book(marco)
        book(ana)
        assert self.copy(as_marco, user_id=str(marco.id)).data == {"error": "Ask an admin to turn on booking yourself."}
        PlanSettings.objects.create(workspace=ws, can_book_self=True)
        assert self.copy(as_marco, user_id=str(marco.id)).status_code == 200
        response = self.copy(as_marco, user_id=str(ana.id))
        assert (response.status_code, response.data) == (
            403,
            {"error": "You can only change bookings on projects you run."},
        )

    def test_nothing_to_copy(self, admin, ana):
        response = self.copy(admin, user_id=str(ana.id))
        assert (response.status_code, response.data) == (400, {"error": "There's nothing to copy in this week."})

    def test_not_on_the_project_anymore(self, admin, ana, book):
        book(ana)
        ProjectMember.objects.filter(member=ana).update(is_active=False)
        assert self.copy(admin, user_id=str(ana.id)).data["code"] == "adds_people"
        assert self.copy(admin, user_id=str(ana.id), add_people=True).status_code == 200

    def test_someone_who_left(self, ws, admin, ana, book, leave):
        book(ana)
        leave(ws, ana)
        assert self.copy(admin, user_id=str(ana.id)).data == {"error": "Pick someone from your team."}


def test_forty_bookings_ask_little(admin, ana, marco, book, django_assert_max_num_queries):
    """Saving a booking takes four: the row, and its line in the history with a savepoint around it."""
    rows = [book(user) for user in (ana, marco) for _ in range(20)]
    with django_assert_max_num_queries(4 * 40 + 35):
        assert change(admin, "move", *rows, days=7).status_code == 200
