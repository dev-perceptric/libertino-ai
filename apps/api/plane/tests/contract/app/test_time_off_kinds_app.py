# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""The kinds of time off, and the settings around them."""

from datetime import date

import pytest

from plane.bgtasks.time_off_task import open_all_years
from plane.db.models import RecordActivity, TimeOffAllowance, TimeOffKind
from plane.tests.team import client_for
from plane.tests.time_off import URL, january
from plane.utils.modules import turn_on
from plane.utils.time_off.kinds import open_years, set_up

pytestmark = [pytest.mark.contract, pytest.mark.django_db]

KINDS = f"{URL}kinds/"
BASIC = {"id", "preset", "name", "color", "icon", "type", "unit"}


def change(client, row, **fields):
    return client.patch(f"{KINDS}{row.id}/", fields, format="json")


@pytest.fixture
def new_kind():
    return {"name": "Parental leave", "color": "pink", "icon": "gift", "type": "away", "unit": "days"}


class TestReading:
    def test_members_read_the_list_without_numbers(self, off, person):
        rows = client_for(person()).get(KINDS).data
        assert [row["preset"] for row in rows["kinds"]] == ["holiday", "sick", "unpaid", "elsewhere"]
        assert all(set(row) == BASIC for row in rows["kinds"])
        assert client_for(person()).get(f"{KINDS}?all=1").status_code == 403

    def test_the_first_look_makes_the_kinds(self, ws, admin, clock):
        turn_on(ws, "time_off")
        assert len(admin.get(KINDS).data["kinds"]) == 4

    def test_admins_also_get_the_numbers(self, off, admin, kind, person, time_off):
        time_off(person(), january(4), january(4))
        kind("unpaid", archived_at=off.created_at)
        rows = {row["preset"]: row for row in admin.get(f"{KINDS}?all=1").data["kinds"]}
        assert rows["holiday"] == {
            "id": str(kind("holiday").id),
            "preset": "holiday",
            "name": "",
            "color": "green",
            "icon": "globe",
            "type": "away",
            "unit": "days",
            "is_paid": True,
            "has_limit": True,
            "per_year": 25.0,
            "next_per_year": None,
            "next_from": None,
            "carry_limit": 5.0,
            "carry_until": "03-31",
            "needs_approval": True,
            "is_private": True,
            "is_archived": False,
            "is_used": True,
        }
        assert (rows["unpaid"]["is_archived"], rows["unpaid"]["is_used"]) == (True, False)
        assert rows["sick"]["per_year"] is None


class TestChanging:
    def test_only_admins_change_kinds(self, off, person, new_kind, kind):
        marco = client_for(person())
        row = kind("holiday")
        assert marco.post(KINDS, new_kind, format="json").status_code == 403
        assert change(marco, row, name="Mine").status_code == 403
        assert marco.delete(f"{KINDS}{row.id}/").status_code == 403

    def test_add_one(self, ws, off, admin, new_kind):
        response = admin.post(KINDS, {**new_kind, "has_limit": True, "per_year": 10}, format="json")
        assert response.status_code == 201
        assert (response.data["name"], response.data["per_year"], response.data["preset"]) == ("Parental leave", 10, "")
        assert admin.get(KINDS).data["kinds"][-1]["name"] == "Parental leave"
        row = TimeOffKind.objects.get(name="Parental leave")
        assert (row.workspace, row.needs_approval) == (ws, True)
        assert RecordActivity.objects.get(record_id=row.id).verb == "created"

    @pytest.mark.parametrize(
        "fields, text",
        [
            ({"name": " "}, "Give it a name."),
            ({"name": "x" * 81}, "Use up to 80 characters."),
            ({"color": "mauve"}, "Pick a color from the list."),
            ({"icon": "skull"}, "Pick an icon from the list."),
            ({"type": "sleep"}, "Say if they're away or working somewhere else."),
            ({"unit": "weeks"}, "Count it in days or in hours."),
            ({"has_limit": True}, "Fill in how much everyone gets per year."),
            ({"has_limit": True, "per_year": -1}, "Fill in a number from 0 to 999."),
            ({"has_limit": True, "per_year": 1000}, "Fill in a number from 0 to 999."),
            ({"carry_limit": "lots"}, "Fill in a number from 0 to 999."),
            ({"carry_until": "02-29"}, "Pick a day that every year has."),
            ({"carry_until": "soon"}, "Pick a day that every year has."),
        ],
    )
    def test_what_does_not_work(self, off, admin, new_kind, fields, text):
        response = admin.post(KINDS, {**new_kind, **fields}, format="json")
        assert (response.status_code, response.data) == (400, {"error": text})
        assert TimeOffKind.objects.count() == 4

    def test_a_kind_from_the_start_can_keep_its_empty_name(self, off, admin, kind):
        assert change(admin, kind("holiday"), name="", color="pink").status_code == 200
        assert change(admin, kind("holiday"), name="Vacation").data["name"] == "Vacation"
        assert change(admin, kind("holiday"), name="").data["name"] == ""

    def test_working_elsewhere_has_no_limit(self, off, admin, new_kind):
        data = {**new_kind, "type": "remote", "has_limit": True, "per_year": 10}
        assert admin.post(KINDS, data, format="json").data["has_limit"] is False

    def test_archived_kinds_leave_the_form_and_stay_in_the_history(self, off, admin, kind, person, time_off):
        row = time_off(person(), january(4), january(4))
        assert change(admin, row.kind, is_archived=True).data["is_archived"] is True
        assert "holiday" not in [entry["preset"] for entry in admin.get(KINDS).data["kinds"]]
        row.refresh_from_db()
        assert (row.state, row.kind.preset) == ("approved", "holiday")
        assert change(admin, row.kind, is_archived=False).data["is_archived"] is False

    def test_the_unit_of_a_used_kind_stays(self, off, admin, kind, person, time_off):
        assert change(admin, kind("holiday"), unit="hours").status_code == 200
        assert change(admin, kind("holiday"), unit="days").status_code == 200
        time_off(person(), january(4), january(4))
        for fields in ({"unit": "hours"}, {"type": "remote"}):
            response = change(admin, kind("holiday"), **fields)
            assert (response.status_code, response.data["error"]) == (
                400,
                "People have used this kind already. Archive it and add a new one.",
            )
        # Sending what it is already is fine
        assert change(admin, kind("holiday"), unit="days", type="away", color="pink").status_code == 200

    def test_a_used_kind_cannot_be_deleted(self, off, admin, kind, person, time_off):
        time_off(person(), january(4), january(4), state="withdrawn")
        response = admin.delete(f"{KINDS}{kind('holiday').id}/")
        assert (response.status_code, response.data["error"]) == (
            400,
            "This kind is in use. Archive it, and earlier time off stays as it is.",
        )
        assert admin.delete(f"{KINDS}{kind('unpaid').id}/").status_code == 204
        assert not TimeOffKind.objects.filter(preset="unpaid").exists()
        assert len(admin.get(KINDS).data["kinds"]) == 3

    def test_every_change_is_in_the_history(self, off, admin, kind):
        change(admin, kind("sick"), is_paid=False, needs_approval=False)
        [row] = RecordActivity.objects.filter(record_type="time_off_kind")
        assert (row.verb, row.field, row.old_value, row.new_value) == ("updated", "is_paid", True, False)


class TestNumbers:
    @pytest.fixture
    def marco(self, off, person, ws):
        user = person()
        open_years(ws, date(2026, 12, 23))
        return user

    def of(self, user, **fields):
        return TimeOffAllowance.objects.get(person=user, **fields)

    def test_a_new_number_asks_from_when(self, marco, admin, kind):
        for fields in ({}, {"from": "someday"}, {"from": None}):
            response = change(admin, kind("holiday"), per_year=28, **fields)
            assert (response.status_code, response.data["error"]) == (400, "Say from when the new number counts.")
        # The number it has already is no change
        assert change(admin, kind("holiday"), per_year=25, color="blue").status_code == 200

    def test_from_this_year(self, marco, admin, kind):
        response = change(admin, kind("holiday"), per_year=28, **{"from": "this_year"})
        assert (response.data["per_year"], response.data["next_per_year"]) == (28, None)
        assert self.of(marco).amount == 28

    def test_from_next_year(self, ws, marco, admin, kind, clock):
        response = change(admin, kind("holiday"), per_year=28, **{"from": "next_year"})
        assert (response.data["per_year"], response.data["next_per_year"]) == (25, 28)
        assert response.data["next_from"] == january(1)
        assert self.of(marco).amount == 25
        clock(2027, 1, 1, 12)
        open_years(ws, january(1))
        assert self.of(marco, year_start=january(1)).amount == 28
        row = next(row for row in admin.get(f"{KINDS}?all=1").data["kinds"] if row["preset"] == "holiday")
        assert (row["per_year"], row["next_per_year"], row["next_from"]) == (28, None, None)

    def test_from_next_year_reaches_years_that_are_open_already(self, ws, marco, person, admin, kind, clock):
        """It's January 1 in Kiribati, and still December for the admin."""
        nora, ivo = person("Nora Lind"), person("Ivo Kern")
        clock(2026, 12, 31, 11)
        open_all_years()
        following = {"year_start": january(1)}
        TimeOffAllowance.objects.filter(person=nora, **following).update(amount=20, is_by_hand=True)
        TimeOffAllowance.objects.filter(person=ivo, **following).update(amount=28, own_per_year=28)
        change(admin, kind("holiday"), per_year=30, carry_limit=10, carry_until="06-30", **{"from": "next_year"})
        assert [self.of(user, **following).amount for user in (marco, nora, ivo)] == [30, 20, 28]
        for user in (marco, nora, ivo):
            row = self.of(user, **following)
            assert (row.carry_limit, row.carried_until) == (10, date(2027, 6, 30))
        this_year = self.of(marco, year_start=date(2026, 1, 1))
        assert (this_year.amount, this_year.carry_limit) == (25, 5)
        # Thought better of it
        change(admin, kind("holiday"), per_year=25, **{"from": "next_year"})
        assert self.of(marco, **following).amount == 25

    def test_a_number_that_started_is_not_lost_by_the_next(self, ws, marco, admin, kind, clock):
        change(admin, kind("holiday"), per_year=28, **{"from": "next_year"})
        clock(2027, 5, 1, 12)
        response = change(admin, kind("holiday"), per_year=30, **{"from": "next_year"})
        assert (response.data["per_year"], response.data["next_per_year"]) == (28, 30)
        assert response.data["next_from"] == date(2028, 1, 1)

    def test_this_year_leaves_corrected_people_alone(self, ws, marco, person, admin, kind):
        nora, ivo = person("Nora Lind"), person("Ivo Kern")
        open_years(ws, date(2026, 12, 23))
        TimeOffAllowance.objects.filter(person=nora).update(amount=20, is_by_hand=True)
        TimeOffAllowance.objects.filter(person=ivo).update(amount=30, own_per_year=30)
        change(admin, kind("holiday"), per_year=28, **{"from": "this_year"})
        assert [self.of(user).amount for user in (marco, nora, ivo)] == [28, 20, 30]

    def test_a_limit_that_is_turned_on_counts_at_once(self, ws, marco, admin, kind):
        assert change(admin, kind("sick"), has_limit=True, per_year=10).status_code == 200
        open_years(ws, date(2026, 12, 23))
        assert self.of(marco, kind=kind("sick")).amount == 10


class TestSettings:
    SETTINGS = f"{URL}settings/"

    def test_read_and_finish(self, off, admin, person):
        year = {"first_day": date(2026, 1, 1), "last_day": date(2026, 12, 31)}
        assert admin.get(self.SETTINGS).data == {"year_starts": "01-01", "is_set_up": False, "year": year}
        response = admin.patch(self.SETTINGS, {"is_set_up": True}, format="json")
        assert response.data == {"year_starts": "01-01", "is_set_up": True, "year": year}
        for method in ("get", "patch"):
            assert getattr(client_for(person()), method)(self.SETTINGS).status_code == 403

    def test_another_start(self, ws, off, admin, kind):
        change(admin, kind("holiday"), per_year=28, **{"from": "next_year"})
        response = admin.patch(self.SETTINGS, {"year_starts": "04-01"}, format="json")
        assert response.data["year_starts"] == "04-01"
        assert response.data["year"] == {"first_day": date(2026, 1, 1), "last_day": date(2027, 3, 31)}
        assert set_up(ws).years == [{"on": "2000-01-01", "last": "2026-01-01"}, {"on": "2027-04-01"}]
        # What was planned for the next year moves along with it
        assert kind("holiday").next_from == date(2027, 4, 1)
        history = RecordActivity.objects.get(record_type="time_off_settings")
        assert (history.field, history.old_value, history.new_value) == ("year_starts", "01-01", "04-01")

    @pytest.mark.parametrize("value", ["02-29", "13-01", "April", None, 4])
    def test_not_every_day_can_start_a_year(self, off, admin, value):
        response = admin.patch(self.SETTINGS, {"year_starts": value}, format="json")
        assert (response.status_code, response.data["error"]) == (400, "Pick a day that every year has.")
