# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Everyone's days per year: given, carried over, taken, and what the new year does."""

from datetime import date
from threading import Barrier, Thread
from uuid import uuid4

import pytest
from django.db import connection

from plane.bgtasks.time_off_task import open_all_years
from plane.db.models import RecordActivity, TimeOffAllowance
from plane.tests.team import client_for, member_of
from plane.tests.time_off import TODAY, URL, january
from plane.utils.modules import turn_off
from plane.utils.time_off.balances import Balances
from plane.utils.time_off.count import Year
from plane.utils.time_off.kinds import open_years, set_up

pytestmark = [pytest.mark.contract, pytest.mark.django_db]

SUMS = f"{URL}allowances/"
LAST_YEAR = Year(date(2026, 1, 1), date(2026, 12, 31))
NEXT_YEAR = Year(date(2027, 1, 1), date(2027, 12, 31))


@pytest.fixture
def marco(off, person, ws):
    user = person()
    open_years(ws, TODAY)
    return user


def rows_of(user):
    return list(TimeOffAllowance.objects.filter(person=user).order_by("year_start"))


def correct(client, user, kind, **fields):
    data = {"person_id": str(user.id), "kind_id": str(kind.id), "year_start": "2026-01-01", "note": "As agreed"}
    return client.patch(SUMS, {**data, **fields}, format="json")


@pytest.fixture
def sums(ws, kind):
    """Someone's holidays in a year."""

    def get(user, year):
        return Balances(ws, [user]).of(user, kind("holiday"), year)

    return get


class TestNewYear:
    def test_running_it_twice_changes_nothing(self, ws, marco, clock):
        clock(2027, 1, 1, 1)
        open_all_years()
        before = list(TimeOffAllowance.objects.order_by("id").values())
        assert len(before) == 4
        clock(2027, 1, 1, 2)
        open_all_years()
        assert list(TimeOffAllowance.objects.order_by("id").values()) == before

    @pytest.mark.django_db(transaction=True)
    def test_two_runs_at_once_make_one_row(self, ws, marco):
        start = Barrier(2)

        def work():
            start.wait(timeout=30)
            open_years(ws, january(1))
            connection.close()

        threads = [Thread(target=work) for _ in range(2)]
        for thread in threads:
            thread.start()
        for thread in threads:
            thread.join(timeout=60)
        assert [row.year_start for row in rows_of(marco)] == [date(2026, 1, 1), january(1)]

    def test_two_missed_years_open_in_order(self, ws, marco):
        TimeOffAllowance.objects.filter(person=marco).update(own_per_year=28, amount=28)
        open_years(ws, date(2028, 6, 1))
        assert [(row.year_start.year, row.amount) for row in rows_of(marco)] == [(2026, 28), (2027, 28), (2028, 28)]

    def test_eight_unused_become_five_and_end_on_march_31(self, ws, marco, time_off, clock, sums):
        # 17 workdays of 25
        time_off(marco, date(2026, 6, 1), date(2026, 6, 23))
        clock(2027, 3, 31, 12)
        this_year = sums(marco, NEXT_YEAR)
        assert (this_year.given, this_year.carried_over, this_year.left, this_year.lapsed) == (25, 5, 30, 0)
        assert this_year.carried_until == date(2027, 3, 31)
        clock(2027, 4, 1, 12)
        this_year = sums(marco, NEXT_YEAR)
        assert (this_year.carried_over, this_year.left, this_year.lapsed) == (5, 25, 5)

    def test_three_unused_all_go_along_and_going_over_does_not(self, ws, marco, person, time_off, clock, sums):
        nora = person("Nora Lind")
        time_off(marco, date(2026, 6, 1), date(2026, 6, 30))
        time_off(nora, date(2026, 6, 1), date(2026, 7, 7))
        clock(2027, 1, 4, 12)
        assert [sums(user, NEXT_YEAR).carried_over for user in (marco, nora)] == [3, 0]
        assert sums(nora, NEXT_YEAR).left == 25

    def test_cancelling_december_in_january_carries_more(self, ws, marco, time_off, clock, sums):
        time_off(marco, date(2026, 6, 1), date(2026, 6, 30))
        december = time_off(marco, date(2026, 12, 28), date(2026, 12, 29))
        clock(2027, 1, 4, 12)
        assert sums(marco, NEXT_YEAR).carried_over == 1
        december.state = "cancelled"
        december.save()
        assert sums(marco, NEXT_YEAR).carried_over == 3

    def test_a_request_over_new_year_counts_in_both(self, ws, marco, time_off, holiday, sums):
        holiday(january(1), "New Year")
        time_off(marco, date(2026, 12, 28), january(5))
        assert (sums(marco, LAST_YEAR).planned, sums(marco, NEXT_YEAR).planned) == (4, 2)

    def test_days_before_and_after_the_carried_ones_end(self, ws, marco, time_off, clock, sums):
        """Two days in March come from the carried ones, three in April don't."""
        clock(2027, 5, 3, 12)
        time_off(marco, date(2027, 3, 30), date(2027, 4, 5))
        got = sums(marco, NEXT_YEAR)
        assert (got.carried_over, got.taken, got.lapsed, got.left) == (5, 5, 3, 22)

    def test_new_people_get_their_share(self, ws, marco, person, clock):
        clock(2027, 7, 1, 12)
        nora = person("Nora Lind")
        open_all_years()
        assert [(row.year_start, row.amount) for row in rows_of(nora)] == [(january(1), 12.5)]
        clock(2028, 1, 1, 12)
        open_all_years()
        assert rows_of(nora)[-1].amount == 25

    def test_people_from_before_get_everything(self, ws, marco, clock):
        """They joined in December, but time off wasn't set up then."""
        assert rows_of(marco)[0].amount == 25

    def test_guests_people_who_left_and_archived_kinds_get_none(self, ws, off, person, kind):
        guest, left = person("Gina Wolf", role=5), person("Lea Vance")
        member = member_of(ws, left)
        member.is_active = False
        member.save()
        open_years(ws, TODAY)
        assert rows_of(guest) == rows_of(left) == []
        kind("holiday", archived_at=off.created_at)
        nora = person("Nora Lind")
        open_years(ws, TODAY)
        assert rows_of(nora) == []

    def test_another_start_changes_no_number(self, ws, marco, admin, time_off, clock, sums):
        before = rows_of(marco)[0].amount
        admin.patch(f"{URL}settings/", {"year_starts": "04-01"}, format="json")
        clock(2027, 2, 10, 12)
        open_all_years()
        assert [(row.year_start, row.amount) for row in rows_of(marco)] == [(date(2026, 1, 1), before)]
        clock(2027, 4, 1, 12)
        open_all_years()
        assert [row.year_start for row in rows_of(marco)] == [date(2026, 1, 1), date(2027, 4, 1)]

    def test_a_new_rule_leaves_the_running_year_alone(self, ws, marco, admin, kind, clock, sums):
        clock(2027, 1, 2, 12)
        open_all_years()
        kind("holiday", carry_limit=0, carry_until="")
        assert (sums(marco, NEXT_YEAR).carried_over, sums(marco, NEXT_YEAR).carried_until) == (5, date(2027, 3, 31))

    def test_a_module_that_is_off_is_skipped(self, ws, marco, clock):
        turn_off(ws, "time_off")
        clock(2027, 1, 1, 12)
        open_all_years()
        assert len(rows_of(marco)) == 1

    def test_one_workspace_that_fails_does_not_stop_the_next(self, ws, other_ws, marco, clock):
        from plane.utils.modules import turn_on

        turn_on(other_ws, "time_off")
        row = set_up(other_ws)
        row.years = "broken"
        row.save()
        clock(2027, 1, 1, 12)
        open_all_years()
        assert len(rows_of(marco)) == 2


class TestOwnSums:
    def test_given_carried_taken_planned_waiting_left(self, ws, marco, time_off, clock):
        clock(2027, 1, 13, 12)
        time_off(marco, january(11), january(15))
        time_off(marco, january(18), january(21), state="waiting")
        for state in ("sent_back", "withdrawn", "cancelled"):
            time_off(marco, january(25), january(26), state=state)
        response = client_for(marco).get(SUMS)
        assert response.data["year"] == {"first_day": january(1), "last_day": date(2027, 12, 31)}
        [row] = response.data["sums"]
        assert row.pop("kind")["preset"] == "holiday"
        assert row == {
            "given": 25.0,
            "carried_over": 5.0,
            "carried_until": date(2027, 3, 31),
            "lapsed": 0.0,
            "taken": 3.0,
            "planned": 2.0,
            "waiting": 4.0,
            "left": 21.0,
            "over": 0.0,
            "note": "",
            "changed_by": None,
            "next_year": {
                "first_day": date(2028, 1, 1),
                "given": 25.0,
                "carried_over": 5.0,
                "planned": 0.0,
                "waiting": 0.0,
                "left": 30.0,
                "over": 0.0,
            },
        }

    def test_days_of_next_year_that_are_booked_or_asked_for(self, marco, time_off):
        time_off(marco, january(4), january(8))
        time_off(marco, january(11), january(12), state="waiting")
        [row] = client_for(marco).get(SUMS).data["sums"]
        assert (row["planned"], row["left"]) == (0, 25)
        following = row["next_year"]
        assert (following["planned"], following["waiting"], following["left"]) == (5, 2, 23)

    def test_only_your_own(self, ws, marco, person, time_off):
        nora = person("Nora Lind")
        time_off(marco, january(4), january(8))
        response = client_for(nora).get(f"{SUMS}?person_id={marco.id}")
        assert response.data["sums"][0]["next_year"]["given"] == 25
        assert client_for(nora).get(f"{SUMS}?scope=team").status_code == 403

    def test_who_says_yes_to_you(self, ws, off, person):
        nora = person("Nora Lind", manager=person("Lena Berg"))
        assert client_for(nora).get(SUMS).data["asks"] == ["Lena Berg"]
        assert client_for(ws.owner).get(SUMS).data["asks"] == []

    def test_a_kind_in_hours(self, ws, marco, kind, time_off, clock, sums):
        kind("holiday", unit="hours")
        time_off(marco, january(4), january(5))
        time_off(marco, january(6), january(6), minutes=90)
        assert sums(marco, NEXT_YEAR).planned == 17.5


class TestCorrections:
    def test_a_correction_needs_a_note_and_the_person_sees_it(self, ws, marco, admin, kind):
        for note in ("", "  ", None):
            response = correct(admin, marco, kind("holiday"), amount=12, note=note)
            assert (response.status_code, response.data["error"]) == (400, "Add a note, so they know why it changed.")
        response = correct(admin, marco, kind("holiday"), amount=12, note="Started in July")
        assert response.status_code == 200
        assert response.data["person"]["name"] == "Marco Ruiz"
        assert response.data["sums"][0]["is_by_hand"] is True
        [row] = client_for(marco).get(SUMS).data["sums"]
        assert (row["given"], row["note"], row["changed_by"]) == (12, "Started in July", "Tess Hill")
        history = RecordActivity.objects.get(record_type="time_off_allowance", field="amount")
        assert (history.old_value, history.new_value) == ("25.00", "12.00")

    def test_a_correction_lasts_one_year(self, ws, marco, admin, kind, clock):
        correct(admin, marco, kind("holiday"), amount=12)
        open_years(ws, january(1))
        assert [row.amount for row in rows_of(marco)] == [12, 25]

    def test_own_number_stays_next_year(self, ws, marco, admin, kind):
        assert correct(admin, marco, kind("holiday"), own_per_year=28).data["sums"][0]["given"] == 28
        open_years(ws, january(1))
        assert [row.amount for row in rows_of(marco)] == [28, 28]
        # Back to everyone's
        assert correct(admin, marco, kind("holiday"), own_per_year=None).data["sums"][0]["given"] == 25
        assert [row.amount for row in rows_of(marco)] == [25, 25]

    def test_an_own_number_keeps_the_share_of_who_joined_this_year(self, ws, off, admin, person, kind, clock):
        clock(2027, 7, 1, 12)
        nora = person("Nora Lind")
        open_years(ws, date(2027, 7, 1))
        year = {"year_start": "2027-01-01"}
        [row] = correct(admin, nora, kind("holiday"), own_per_year=20, **year).data["sums"]
        assert (row["given"], row["suggested"], row["own_per_year"]) == (10, 10, 20)
        [row] = correct(admin, nora, kind("holiday"), own_per_year=None, **year).data["sums"]
        assert (row["given"], row["suggested"]) == (12.5, 12.5)
        # The next year is a whole one
        correct(admin, nora, kind("holiday"), own_per_year=20, **year)
        open_years(ws, date(2028, 1, 1))
        assert [row.amount for row in rows_of(nora)] == [10, 20]

    def test_carried_days_can_be_corrected_and_put_back(self, ws, marco, admin, kind, sums):
        assert sums(marco, LAST_YEAR).carried_over == 0
        assert correct(admin, marco, kind("holiday"), carried_over=3.5).data["sums"][0]["carried_over"] == 3.5
        assert correct(admin, marco, kind("holiday"), carried_over=None).data["sums"][0]["carried_over"] == 0

    @pytest.mark.parametrize("fields", [{"amount": -1}, {"amount": 1000}, {"amount": None}, {"amount": "many"}])
    def test_numbers_that_do_not_work(self, marco, admin, kind, fields):
        response = correct(admin, marco, kind("holiday"), **fields)
        assert (response.status_code, response.data["error"]) == (400, "Fill in a number from 0 to 999.")

    def test_something_has_to_change(self, marco, admin, kind):
        response = correct(admin, marco, kind("holiday"))
        assert (response.status_code, response.data["error"]) == (400, "Fill in the number you want to change.")

    def test_ids_have_to_belong_here(self, ws, other_ws, marco, admin, kind, person):
        theirs = set_up(other_ws).workspace.time_off_kinds.get(preset="holiday")
        far = person("Zed Far", workspace=other_ws)
        for fields in (
            {"kind_id": str(theirs.id)},
            {"kind_id": str(uuid4())},
            {"kind_id": str(kind("sick").id)},
            {"person_id": str(far.id)},
            {"year_start": "2027-01-01"},
        ):
            assert correct(admin, marco, kind("holiday"), amount=12, **fields).status_code == 404
        assert correct(client_for(marco), marco, kind("holiday"), amount=99).status_code == 403
        assert rows_of(marco)[0].amount == 25


class TestTeam:
    def test_admins_see_everyone(self, ws, marco, admin, person, clock):
        clock(2027, 3, 15, 12)
        person("Nora Lind")
        response = admin.get(f"{SUMS}?scope=team&limit=2")
        assert response.data["total"] == 3
        assert [row["person"]["name"] for row in response.data["results"]] == ["Marco Ruiz", "Nora Lind"]
        marco_row, nora_row = response.data["results"]
        assert (nora_row["joined_on"], nora_row["sums"][0]["given"]) == (date(2027, 3, 15), 20)
        assert (nora_row["sums"][0]["suggested"], marco_row["sums"][0]["suggested"]) == (20, None)
        assert {"own_per_year", "is_by_hand"} < set(nora_row["sums"][0])
        assert len(admin.get(f"{SUMS}?scope=team&limit=2&offset=2").data["results"]) == 1

    def test_someone_who_joined_before_the_set_up_this_year_gets_a_suggestion(self, ws, off, admin, person):
        """Nobody knows if that's when they started, so it's only a hint."""
        user = person("Nora Lind")
        type(member_of(ws, user)).objects.filter(member=user).update(created_at="2026-07-01T09:00:00Z")
        row = next(
            row for row in admin.get(f"{SUMS}?scope=team").data["results"] if row["person"]["name"] == "Nora Lind"
        )
        assert (row["sums"][0]["given"], row["sums"][0]["suggested"]) == (25, 12.5)

    def test_the_share_for_any_start(self, marco, admin, kind, other_ws):
        address, holiday = f"{SUMS}share/", kind("holiday").id
        assert admin.get(f"{address}?kind_id={holiday}&starts_on=2027-07-01").data == {"amount": 12.5}
        # Of someone's own number
        own = admin.get(f"{address}?kind_id={holiday}&starts_on=2027-07-01&per_year=20")
        assert own.data == {"amount": 10}
        assert admin.get(f"{address}?kind_id={holiday}&starts_on=2027-07-01&per_year=-1").status_code == 400
        assert admin.get(f"{address}?kind_id={holiday}&starts_on=soon").status_code == 400
        assert admin.get(f"{address}?kind_id={kind('sick').id}&starts_on=2027-07-01").status_code == 404
        theirs = set_up(other_ws).workspace.time_off_kinds.get(preset="holiday").id
        assert admin.get(f"{address}?kind_id={theirs}&starts_on=2027-07-01").status_code == 404
        assert client_for(marco).get(f"{address}?kind_id={holiday}&starts_on=2027-07-01").status_code == 403

    def test_sums_of_sixty_people_in_fourteen_queries(
        self, ws, marco, admin, person, time_off, holiday, clock, django_assert_max_num_queries
    ):
        people = [person() for _ in range(60)]
        clock(2027, 1, 2, 12)
        open_years(ws, january(2))
        holiday()
        for user in people:
            time_off(user, january(4), january(8))
        with django_assert_max_num_queries(14):
            response = admin.get(f"{SUMS}?scope=team&limit=200")
        assert len(response.data["results"]) == 62
