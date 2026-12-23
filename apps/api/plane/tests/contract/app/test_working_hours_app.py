# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Working hours: which week counts on a day, what's left after holidays and time off, and who may change them."""

from datetime import date, timedelta
from uuid import uuid4

import pytest
from django.core import mail

from plane.bgtasks.notify_task import send_record_emails
from plane.db.models import Holiday, HolidayCalendar, Notification, RecordActivity, WorkingHours, WorkspaceMember
from plane.tests.team import BASE, client_for, while_open
from plane.utils import registry
from plane.utils.working_time import WorkCalendar, minutes_on

pytestmark = [pytest.mark.contract, pytest.mark.django_db]

URL = f"{BASE}/working-hours/"
TODAY = date(2026, 12, 22)
FULL = [480] * 5 + [0] * 2
FOUR = [480] * 4 + [0] * 3
AWAY = {}


def absences(workspace_id, user_ids, first, last):
    """Stands in for time off."""
    return {key: minutes for key, minutes in AWAY.items() if key[0] in user_ids and first <= key[1] <= last}


@pytest.fixture(autouse=True)
def today(monkeypatch):
    monkeypatch.setattr("plane.app.views.working_hours.today_of", lambda user: TODAY)
    monkeypatch.setattr("plane.app.views.holidays.today_of", lambda user: TODAY)


@pytest.fixture
def marco(person):
    return person()


@pytest.fixture
def hours(ws):
    def add(user, minutes=FULL, starts_on=date(2026, 1, 1), workspace=ws, **fields):
        return WorkingHours.objects.create(
            workspace=workspace, user=user, minutes=minutes, starts_on=starts_on, **fields
        )

    return add


@pytest.fixture
def calendar(ws):
    def add(days=(), workspace=ws, **fields):
        row = HolidayCalendar.objects.create(workspace=workspace, name="Poland", country="PL", **fields)
        for day, half in days:
            Holiday.objects.create(calendar=row, workspace=workspace, date=day, name="Holiday", is_half_day=half)
        return row

    return add


def week_of(workspace, user, first, last, what="working"):
    team = WorkCalendar(workspace, [user.id], first, last)
    days = [first + timedelta(days=number) for number in range((last - first).days + 1)]
    return [getattr(team, what)(user.id, day) for day in days]


class TestWorkCalendar:
    def test_nothing_filled_in_is_monday_to_friday(self, ws, marco):
        assert week_of(ws, marco, date(2026, 12, 21), date(2026, 12, 27)) == FULL
        assert minutes_on(marco, ws, date(2026, 12, 21)) == 480
        assert minutes_on(marco, ws, date(2026, 12, 26)) == 0

    def test_the_workspace_has_a_week_and_a_person_their_own(self, ws, marco, person, hours):
        nora = person("Nora Lind")
        hours(None, [420] * 5 + [0] * 2)
        hours(nora, FOUR)
        day = date(2026, 12, 25)
        assert (minutes_on(marco, ws, day), minutes_on(nora, ws, day)) == (420, 0)
        assert minutes_on(marco, ws, date(2025, 12, 25)) == 480

    def test_a_change_counts_from_its_start_date(self, ws, marco, hours):
        hours(marco)
        hours(marco, [360] * 5 + [0] * 2, date(2027, 2, 1))
        assert minutes_on(marco, ws, date(2027, 1, 29)) == 480
        assert minutes_on(marco, ws, date(2027, 2, 1)) == 360
        # Also in one calendar
        assert week_of(ws, marco, date(2027, 1, 29), date(2027, 2, 1)) == [480, 0, 0, 360]

    def test_a_suggestion_never_counts(self, ws, marco, hours):
        hours(marco, FOUR, state="suggested")
        assert minutes_on(marco, ws, date(2026, 12, 25)) == 480

    def test_same_as_everyone_from_a_day_on(self, ws, marco, hours, calendar):
        """Their row without hours follows the workspace again, also when that changes later."""
        epiphany = date(2027, 1, 6)
        hours(marco, FOUR)
        hours(marco, None, date(2027, 1, 4))
        hours(None, [360] * 5 + [0] * 2, date(2027, 2, 1))
        assert minutes_on(marco, ws, date(2026, 12, 25)) == 0
        assert minutes_on(marco, ws, date(2027, 1, 8)) == 480
        assert minutes_on(marco, ws, date(2027, 2, 5)) == 360
        # The holidays are the workspace's too, unless they have their own calendar
        shared, own = calendar([(epiphany, False)]), calendar([(date(2027, 1, 7), False)])
        hours(None, FULL, date(2027, 1, 1), calendar=shared)
        assert (minutes_on(marco, ws, epiphany), minutes_on(marco, ws, date(2027, 1, 7))) == (0, 480)
        WorkingHours.objects.filter(minutes__isnull=True).update(calendar=own)
        assert (minutes_on(marco, ws, epiphany), minutes_on(marco, ws, date(2027, 1, 7))) == (480, 0)

    def test_two_week_pattern_across_new_year(self, ws, marco, hours):
        hours(marco, FULL + FOUR, date(2026, 12, 14))
        fridays = [date(2026, 12, 18), date(2026, 12, 25), date(2027, 1, 1), date(2027, 1, 8)]
        assert [minutes_on(marco, ws, day) for day in fridays] == [480, 0, 480, 0]

    def test_the_pattern_starts_with_the_week_of_the_start_date(self, ws, marco, hours):
        """Starts on a Wednesday."""
        hours(marco, FULL + FOUR, date(2026, 12, 16))
        assert [minutes_on(marco, ws, day) for day in (date(2026, 12, 18), date(2026, 12, 25))] == [480, 0]

    def test_the_example_of_the_spec(self, ws, marco, calendar, monkeypatch):
        """Five days of eight hours, one holiday and one day off are 24 hours."""
        monkeypatch.setattr(registry, "ABSENCES", [f"{__name__}.absences"])
        monkeypatch.setitem(AWAY, (marco.id, date(2027, 1, 7)), 480)
        calendar([(date(2027, 1, 6), False)], is_default=True)
        week = (date(2027, 1, 4), date(2027, 1, 10))
        assert week_of(ws, marco, *week, "normal") == FULL
        assert week_of(ws, marco, *week, "away") == [0, 0, 0, 480, 0, 0, 0]
        assert sum(week_of(ws, marco, *week, "room")) == 24 * 60

    def test_half_holiday_is_half_of_that_persons_day(self, ws, marco, hours, calendar):
        calendar([(date(2026, 12, 24), True)], is_default=True)
        hours(marco, [360] * 5 + [0] * 2)
        assert minutes_on(marco, ws, date(2026, 12, 24)) == 180

    def test_absences_add_up_and_room_is_never_below_zero(self, ws, marco, monkeypatch):
        monkeypatch.setattr(registry, "ABSENCES", [f"{__name__}.absences", f"{__name__}.absences"])
        monkeypatch.setitem(AWAY, (marco.id, TODAY), 300)
        team = WorkCalendar(ws, [marco.id], TODAY, TODAY)
        assert (team.away(marco.id, TODAY), team.room(marco.id, TODAY)) == (600, 0)

    def test_own_calendar_beats_the_default(self, ws, marco, person, hours, calendar):
        day = date(2027, 1, 6)
        calendar([(day, False)], is_default=True)
        hours(marco, calendar=calendar([(date(2027, 1, 7), False)]))
        nora = person("Nora Lind")
        assert (minutes_on(marco, ws, day), minutes_on(nora, ws, day)) == (480, 0)
        team = WorkCalendar(ws, [marco.id, nora.id], day, day + timedelta(days=1))
        assert (team.holiday(marco.id, day), team.holiday(nora.id, day)) == (None, "Holiday")

    def test_removed_holidays_and_deleted_calendars_do_not_count(self, ws, marco, hours, calendar):
        day = date(2027, 1, 6)
        own = calendar([(day, False)])
        hours(marco, calendar=own)
        Holiday.objects.update(is_removed=True)
        assert minutes_on(marco, ws, day) == 480
        Holiday.objects.update(is_removed=False)
        assert minutes_on(marco, ws, day) == 0
        HolidayCalendar.objects.filter(pk=own.pk).delete()
        assert minutes_on(marco, ws, day) == 480

    def test_guests_and_strangers_have_none(self, ws, other_ws, person, hours):
        guest = person(role=5)
        hours(guest)
        for user in (guest, other_ws.owner):
            team = WorkCalendar(ws, [user.id], TODAY, TODAY)
            assert [getattr(team, name)(user.id, TODAY) for name in ("normal", "working", "room")] == [0, 0, 0]

    def test_someone_who_left_keeps_their_hours(self, ws, marco, hours):
        hours(marco, [360] * 7)
        WorkspaceMember.objects.filter(member=marco).update(is_active=False)
        assert minutes_on(marco, ws, TODAY) == 360

    def test_hours_of_another_workspace_do_not_count(self, ws, other_ws, marco, hours, calendar):
        hours(marco, [60] * 7, workspace=other_ws)
        hours(None, [60] * 7, workspace=other_ws)
        calendar([(TODAY, False)], workspace=other_ws, is_default=True)
        assert minutes_on(marco, ws, TODAY) == 480

    def test_ids_may_be_text(self, ws, marco):
        team = WorkCalendar(ws, [str(marco.id)], TODAY, TODAY)
        assert team.room(str(marco.id), TODAY) == team.room(marco.id, TODAY) == 480

    def test_a_hundred_people_a_year_in_four_queries(
        self, ws, person, hours, calendar, django_assert_max_num_queries, monkeypatch
    ):
        monkeypatch.setattr(registry, "ABSENCES", [])
        own = calendar([(date(2026, 5, 3), False)])
        calendar([(date(2026, 5, 1), False)], is_default=True)
        people = [person() for _ in range(100)]
        for user in people[:50]:
            hours(user, FOUR, calendar=own)
        first, last = date(2026, 1, 1), date(2026, 12, 31)
        with django_assert_max_num_queries(4):
            team = WorkCalendar(ws, [user.id for user in people], first, last)
            total = sum(team.room(user.id, first + timedelta(days=number)) for user in people for number in range(365))
        assert total > 0


def suggest(client, **fields):
    return client.post(URL, {"starts_on": "2027-01-04", "minutes": FOUR, "calendar_id": None, **fields}, format="json")


class TestEndpoints:
    def test_list(self, ws, admin, marco, person, hours, calendar):
        poland = calendar([(date(2027, 1, 6), False)], is_default=True)
        person(role=5)
        row = hours(marco, FOUR, date(2026, 3, 2), confirmed_by=ws.owner)
        later = hours(marco, FULL, date(2027, 3, 1), confirmed_by=ws.owner)
        response = admin.get(URL)
        assert response.data["can_edit"] is True
        assert response.data["calendars"] == [{"id": str(poland.id), "name": "Poland", "is_default": True}]
        assert response.data["workspace"] == {"minutes": FULL, "calendar_id": None, "changes": []}
        assert [entry["name"] for entry in response.data["people"]] == ["Marco Ruiz", "Tess Hill"]
        change = {
            "minutes": FOUR,
            "calendar_id": None,
            "state": "confirmed",
            "by": "Tess Hill",
            "is_corrected": False,
        }
        assert response.data["people"][0] == {
            "user_id": str(marco.id),
            "name": "Marco Ruiz",
            "avatar_url": marco.avatar_url,
            "minutes": FOUR,
            "is_own": True,
            "calendar_id": None,
            "next_holiday": {"date": date(2027, 1, 6), "name": "Holiday", "is_half_day": False},
            "changes": [
                {**change, "id": str(later.id), "starts_on": date(2027, 3, 1), "minutes": FULL},
                {**change, "id": str(row.id), "starts_on": date(2026, 3, 2)},
            ],
            "suggestion": None,
        }
        assert response.data["people"][1]["is_own"] is False

    def test_list_costs_the_same_for_a_large_team(self, admin, person, hours, django_assert_max_num_queries):
        for _ in range(20):
            hours(person())
        with django_assert_max_num_queries(11):
            assert len(admin.get(URL).data["people"]) == 21

    def test_member_sees_only_themselves(self, ws, marco, person, hours):
        nora = person("Nora Lind")
        hours(nora, FOUR)
        response = client_for(marco).get(URL)
        assert response.data["can_edit"] is False
        assert [row["user_id"] for row in response.data["people"]] == [str(marco.id)]
        for user_id in (str(nora.id), None):
            assert suggest(client_for(marco), user_id=user_id).status_code == 403
        assert WorkingHours.objects.count() == 1

    def test_member_suggests_and_admin_confirms(
        self, ws, admin, marco, monkeypatch, django_capture_on_commit_callbacks
    ):
        monkeypatch.setattr(send_record_emails, "delay", send_record_emails)
        client = client_for(marco)
        with django_capture_on_commit_callbacks(execute=True):
            response = suggest(client, user_id=str(marco.id))
        assert (response.status_code, response.data["state"], response.data["by"]) == (201, "suggested", None)
        assert minutes_on(marco, ws, date(2027, 1, 8)) == 480
        assert client.get(URL).data["people"][0]["suggestion"]["id"] == response.data["id"]
        row = Notification.objects.get()
        assert (row.receiver, row.sender) == (ws.owner, "module:workspace")
        assert row.data == {
            "text_key": "working_hours.notify.suggested",
            "params": {"name": "Marco Ruiz", "date": "2027-01-04"},
            "url": "/northside/settings/working-hours/",
        }
        # They can't say yes themselves
        url = f"{URL}{response.data['id']}/"
        assert client.post(f"{url}confirm/").status_code == 403

        with django_capture_on_commit_callbacks(execute=True):
            response = admin.post(f"{url}confirm/")
        assert (response.status_code, response.data["state"], response.data["by"]) == (200, "confirmed", "Tess Hill")
        assert minutes_on(marco, ws, date(2027, 1, 8)) == 0
        row = Notification.objects.get(receiver=marco)
        assert row.data["text_key"] == "working_hours.notify.confirmed"
        assert [message.subject for message in mail.outbox] == [
            "Marco Ruiz suggested new working hours",
            "Your working hours are confirmed",
        ]

    def test_second_confirm_is_409_with_the_name(self, admin, marco, person):
        url = f"{URL}{suggest(client_for(marco)).data['id']}/confirm/"
        assert admin.post(url).status_code == 200
        response = client_for(person("Ada Boss", role=20)).post(url)
        assert (response.status_code, response.data) == (409, {"error": "Tess Hill already confirmed these hours."})
        assert Notification.objects.filter(receiver=marco).count() == 1

    @pytest.mark.django_db(transaction=True)
    def test_the_second_of_two_at_once_is_told_who_confirmed(self, admin, marco, person):
        url = f"{URL}{suggest(client_for(marco)).data['id']}/confirm/"
        ada = client_for(person("Ada Boss", role=20))
        first, second = while_open(lambda: admin.post(url), lambda: ada.post(url))
        assert first.status_code == 200
        assert (second.status_code, second.data) == (409, {"error": "Tess Hill already confirmed these hours."})

    def test_an_admin_confirms_only_what_they_saw(self, admin, marco):
        """The person suggested other hours in the meantime."""
        client = client_for(marco)
        seen = suggest(client).data["id"]
        suggest(client, minutes=[60] * 7)
        assert admin.post(f"{URL}{seen}/confirm/").status_code == 404
        assert WorkingHours.objects.get().state == "suggested"

    @pytest.mark.django_db(transaction=True)
    def test_suggesting_twice_at_once_leaves_one(self, marco):
        first, second = while_open(
            lambda: suggest(client_for(marco)), lambda: suggest(client_for(marco), starts_on="2027-02-01")
        )
        assert (first.status_code, second.status_code) == (201, 201)
        assert str(WorkingHours.objects.get().starts_on) == "2027-02-01"

    def test_a_new_suggestion_replaces_the_open_one(self, marco):
        client = client_for(marco)
        suggest(client)
        assert suggest(client, starts_on="2027-02-01").status_code == 201
        assert [str(row.starts_on) for row in WorkingHours.objects.all()] == ["2027-02-01"]

    def test_confirming_replaces_hours_of_the_same_day(self, ws, admin, marco, hours):
        hours(marco, FULL, date(2027, 1, 4), confirmed_by=ws.owner)
        row = suggest(client_for(marco)).data
        assert admin.post(f"{URL}{row['id']}/confirm/").status_code == 200
        assert WorkingHours.objects.get().minutes == FOUR

    def test_admin_declines_or_the_person_takes_it_back(self, admin, marco):
        client = client_for(marco)
        url = f"{URL}{suggest(client).data['id']}/"
        assert admin.delete(url).status_code == 204
        assert Notification.objects.get(receiver=marco).data["text_key"] == "working_hours.notify.declined"
        assert admin.post(f"{url}confirm/").status_code == 404
        url = f"{URL}{suggest(client).data['id']}/"
        assert client.delete(url).status_code == 204
        assert Notification.objects.filter(receiver=marco).count() == 1
        assert not WorkingHours.objects.exists()

    def test_admin_sets_hours_at_once(self, ws, admin, marco):
        assert suggest(admin, user_id=str(marco.id)).data["state"] == "confirmed"
        assert suggest(admin, user_id=str(marco.id), minutes=FULL).status_code == 201
        assert WorkingHours.objects.get(user=marco).minutes == FULL
        for minutes in (FOUR, FULL):
            assert suggest(admin, user_id=None, minutes=minutes, starts_on="2026-12-01").status_code == 201
        data = admin.get(URL).data["workspace"]
        assert (data["minutes"], len(data["changes"])) == (FULL, 1)
        # Without a name it's their own
        suggest(admin)
        assert WorkingHours.objects.get(user=ws.owner).confirmed_by == ws.owner

    def test_back_to_the_hours_of_everyone(self, ws, admin, marco, hours, calendar):
        calendar(is_default=True)
        own = calendar()
        hours(marco, FOUR)
        saved = suggest(admin, user_id=str(marco.id), minutes=None, starts_on=str(TODAY), calendar_id=str(own.id))
        assert (saved.status_code, saved.data["minutes"]) == (201, None)
        entry = admin.get(URL).data["people"][0]
        assert (entry["is_own"], entry["minutes"], entry["calendar_id"]) == (False, FULL, str(own.id))
        # What everyone works changes, and so does his week
        suggest(admin, user_id=None, minutes=[360] * 7, starts_on=str(TODAY))
        assert admin.get(URL).data["people"][0]["minutes"] == [360] * 7
        # A calendar someone follows this way counts as followed
        assert admin.delete(f"{BASE}/holiday-calendars/{own.id}/").data["error"].startswith("1 person follows")
        # People can suggest it for themselves as well
        assert suggest(client_for(marco), minutes=None).data["state"] == "suggested"

    def test_a_correction_is_in_the_history(self, ws, admin, marco, hours, calendar, events):
        """The same start date again overwrites the row, so the history has to say what it was."""
        poland = calendar()
        hours_of = {"user_id": str(marco.id), "starts_on": "2026-01-05"}
        row = suggest(admin, **hours_of, minutes=FULL).data
        assert events(lambda: suggest(admin, **hours_of, minutes=FOUR, calendar_id=str(poland.id))) == []
        # The same again is no change
        suggest(admin, **hours_of, minutes=FOUR, calendar_id=str(poland.id))
        url = f"{BASE}/activity/working_hours/{row['id']}/"
        [hours_changed, calendar_changed, made] = admin.get(url).data["results"]
        assert (hours_changed["field"], hours_changed["old"], hours_changed["new"]) == ("minutes", FULL, FOUR)
        assert hours_changed["actor"]["name"] == "Tess Hill"
        assert (calendar_changed["field"], calendar_changed["old"], calendar_changed["new"]) == (
            "calendar",
            None,
            {"id": str(poland.id), "name": "Poland"},
        )
        assert (made["verb"], made["field"]) == ("created", "")
        assert client_for(marco).get(url).data["total"] == 3
        [change] = admin.get(URL).data["people"][0]["changes"]
        assert change["is_corrected"] is True

    def test_confirming_and_deleting_are_in_the_history(self, ws, admin, marco, hours):
        replaced = hours(marco, FULL, date(2027, 1, 4), confirmed_by=ws.owner)
        row = suggest(client_for(marco)).data
        admin.post(f"{URL}{row['id']}/confirm/")
        rows = admin.get(f"{BASE}/activity/working_hours/{row['id']}/").data["results"]
        assert [(entry["verb"], entry["old"], entry["new"], entry["actor"]["name"]) for entry in rows] == [
            ("approved", FULL, FOUR, "Tess Hill"),
            ("created", None, None, "Marco Ruiz"),
        ]
        admin.delete(f"{URL}{row['id']}/")
        history = RecordActivity.objects.filter(record_type="working_hours", verb="deleted")
        assert {str(entry.record_id) for entry in history} == {str(replaced.id), row["id"]}

    def test_ids_from_another_workspace_are_refused(self, admin, other_ws, person, hours, calendar):
        foreign, guest = calendar(workspace=other_ws), person(role=5)
        for wrong in (str(foreign.id), str(uuid4()), "x"):
            response = suggest(admin, calendar_id=wrong)
            assert (response.status_code, response.data) == (400, {"error": "Pick a calendar from this workspace."})
        for wrong in (str(other_ws.owner.id), str(guest.id), str(uuid4()), "x"):
            response = suggest(admin, user_id=wrong)
            assert (response.status_code, response.data) == (400, {"error": "Pick someone from your team."})
        row = hours(other_ws.owner, workspace=other_ws, state="suggested", starts_on=date(2027, 5, 1))
        assert admin.post(f"{URL}{row.id}/confirm/").status_code == 404
        assert admin.delete(f"{URL}{row.id}/").status_code == 404
        row.refresh_from_db()
        assert (row.state, row.deleted_at) == ("suggested", None)
        assert WorkingHours.objects.count() == 1

    def test_started_hours_cannot_be_deleted(self, admin, marco, hours):
        text = "These hours are already in use. Add new ones with their own start date."
        for row in (hours(marco, starts_on=TODAY), hours(None)):
            response = admin.delete(f"{URL}{row.id}/")
            assert (response.status_code, response.data) == (400, {"error": text})
        later = hours(marco, starts_on=TODAY + timedelta(days=1))
        # A client that claims another day changes nothing
        assert admin.delete(f"{URL}{WorkingHours.objects.first().id}/?today=2020-01-01").status_code in (204, 400)
        assert WorkingHours.objects.filter(starts_on=TODAY).exists()
        admin.delete(f"{URL}{later.id}/")
        assert not WorkingHours.objects.filter(pk=later.id).exists()

    def test_member_deletes_no_confirmed_hours_and_nothing_of_others(self, marco, person, hours):
        client, nora = client_for(marco), person("Nora Lind")
        own = hours(marco, starts_on=date(2027, 5, 1))
        other = hours(nora, starts_on=date(2027, 5, 1), state="suggested")
        assert client.delete(f"{URL}{own.id}/").status_code == 403
        assert client.delete(f"{URL}{other.id}/").status_code == 404
        assert WorkingHours.objects.count() == 2

    @pytest.mark.parametrize(
        "minutes, text",
        [
            ([480] * 6, "Fill in 7 days, or 14 for a two-week pattern."),
            ([480] * 8, "Fill in 7 days, or 14 for a two-week pattern."),
            ("4804804", "Fill in 7 days, or 14 for a two-week pattern."),
            ([-1] + [480] * 6, "A day has at most 24 hours."),
            ([1441] + [480] * 6, "A day has at most 24 hours."),
            (["480"] * 7, "A day has at most 24 hours."),
            ([True] * 7, "A day has at most 24 hours."),
            ([7.5] * 7, "A day has at most 24 hours."),
        ],
    )
    def test_bad_minutes(self, admin, minutes, text):
        response = suggest(admin, minutes=minutes)
        assert (response.status_code, response.data) == (400, {"error": text})
        assert not WorkingHours.objects.exists()

    def test_the_workspace_needs_hours(self, admin):
        """Nobody else's to follow. Leaving them out is an oversight for a person too."""
        text = "Fill in 7 days, or 14 for a two-week pattern."
        for data in ({"user_id": None, "minutes": None}, {}):
            response = admin.post(URL, {"starts_on": "2027-01-04", **data}, format="json")
            assert (response.status_code, response.data) == (400, {"error": text})
        assert not WorkingHours.objects.exists()

    def test_the_start_has_to_be_a_day(self, admin):
        for wrong in (None, "x", "1800-01-01", "9999-12-31"):
            assert suggest(admin, starts_on=wrong).data == {"error": "Pick the day these hours start."}

    def test_whose_rows_someone_may_open(self, admin, ws, marco, person, hours):
        row, shared = hours(marco), hours(None)
        assert set(WorkingHours.readable_by(ws.owner, "northside")) == {row, shared}
        assert list(WorkingHours.readable_by(marco, "northside")) == [row]
        for user in (person("Nora Lind"), person(role=5)):
            assert not WorkingHours.readable_by(user, "northside").exists()

    def test_guest_gets_403_and_is_not_listed(self, ws, other_ws, admin, person):
        guest = person(role=5)
        for user in (guest, other_ws.owner):
            assert client_for(user).get(URL).status_code == 403
            assert suggest(client_for(user)).status_code == 403
        assert [row["user_id"] for row in admin.get(URL).data["people"]] == [str(ws.owner.id)]
