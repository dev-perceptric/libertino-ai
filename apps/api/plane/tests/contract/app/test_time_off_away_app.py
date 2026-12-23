# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""What time off does to the plan, who sees that someone's away, and the work that is due then."""

from datetime import date, timedelta

import pytest
from django.db import transaction

from plane.db.models import (
    Issue,
    IssueAssignee,
    Notification,
    Project,
    State,
    TimeOff,
    TimeOffKind,
    TimeOffSettings,
    Workspace,
)
from plane.tests.factories import ProjectFactory
from plane.tests.team import BASE, client_for, member_of, while_open
from plane.tests.time_off import TODAY, URL, january
from plane.utils.approvals import decide
from plane.utils.modules import turn_off
from plane.utils.time_off.away import absences
from plane.utils.time_off.kinds import set_up
from plane.utils.working_time import WorkCalendar

pytestmark = [pytest.mark.contract, pytest.mark.django_db]


def calendar_of(ws, user, first=TODAY, last=january(31)):
    return WorkCalendar(ws, [user.id], first, last)


class TestSetUp:
    def test_the_four_kinds(self, ws, off):
        fields = ("preset", "name", "type", "is_paid", "unit", "has_limit", "needs_approval", "is_private")
        assert list(TimeOffKind.objects.filter(workspace=ws).values_list(*fields)) == [
            ("holiday", "", "away", True, "days", True, True, True),
            ("sick", "", "away", True, "days", False, False, True),
            ("unpaid", "", "away", False, "days", False, True, True),
            ("elsewhere", "", "remote", True, "days", False, False, False),
        ]
        holiday = TimeOffKind.objects.get(workspace=ws, preset="holiday")
        assert (holiday.per_year, holiday.carry_limit, holiday.carry_until) == (25, 5, "03-31")
        assert (off.years, off.is_set_up) == ([{"on": "2000-01-01"}], False)

    def test_a_second_time_changes_nothing(self, ws, off, kind):
        kind("sick").delete()
        assert set_up(ws) == off
        assert TimeOffKind.objects.filter(workspace=ws).count() == 3

    @pytest.mark.django_db(transaction=True)
    def test_first_use_makes_four_kinds_once(self, ws):
        one, two = while_open(lambda: set_up(ws), lambda: set_up(ws))
        assert one == two == TimeOffSettings.objects.get()
        assert TimeOffKind.objects.count() == 4

    def test_a_workspace_can_be_deleted_for_good(self, ws, person, time_off):
        time_off(person(), january(4), january(8))
        with transaction.atomic():
            Workspace.objects.filter(pk=ws.pk).delete(soft=False)
        assert not TimeOff.all_objects.exists() and not TimeOffKind.all_objects.exists()

    def test_time_off_is_in_the_list_of_modules(self, ws, admin):
        rows = {row["key"]: row["is_on"] for row in admin.get(f"{BASE}/module-switches/").data["modules"]}
        assert rows["time_off"] is False
        response = admin.patch(f"{BASE}/module-switches/", {"key": "time_off", "is_on": True}, format="json")
        assert response.data["changed"] == ["time_off"]
        switches = admin.get(f"{BASE}/notification-switches/").data["switches"]
        assert "time_off" in [row["module"] for row in switches]


class TestPlan:
    """What ``WorkCalendar`` hears about time off."""

    def test_approved_days_take_the_room_of_that_day(self, ws, person, time_off):
        marco = person()
        time_off(marco, january(4), january(5))
        team = calendar_of(ws, marco)
        assert [team.room(marco.id, january(day)) for day in (4, 5, 6)] == [0, 0, 480]
        assert (team.working(marco.id, january(4)), team.away(marco.id, january(4))) == (480, 480)

    def test_half_a_day_takes_half(self, ws, person, time_off, week):
        marco = person()
        week(marco, [360] * 5 + [0] * 2)
        time_off(marco, january(4), january(4), first_is_half=True)
        time_off(marco, january(6), january(8), first_is_half=True, last_is_half=True)
        assert [calendar_of(ws, marco).away(marco.id, january(day)) for day in range(4, 9)] == [180, 0, 180, 360, 180]

    def test_hours_take_as_much_as_they_say(self, ws, person, time_off):
        marco = person()
        time_off(marco, january(4), january(4), minutes=90)
        assert calendar_of(ws, marco).room(marco.id, january(4)) == 390

    def test_holidays_and_weekends_take_nothing(self, ws, person, time_off, holiday):
        marco = person()
        holiday()
        time_off(marco, january(4), january(10))
        team = calendar_of(ws, marco)
        assert [team.away(marco.id, january(day)) for day in (6, 9, 10)] == [0, 0, 0]

    def test_waiting_cancelled_and_remote_take_nothing(self, ws, person, time_off):
        marco = person()
        for day, state in enumerate(("waiting", "sent_back", "withdrawn", "cancelled"), start=4):
            time_off(marco, january(day), january(day), state=state)
        time_off(marco, january(8), january(8), preset="elsewhere")
        assert [calendar_of(ws, marco).away(marco.id, january(day)) for day in range(4, 9)] == [0] * 5

    def test_nothing_is_away_while_the_module_is_off(self, ws, person, time_off):
        marco = person()
        time_off(marco, january(4), january(4))
        turn_off(ws, "time_off")
        assert calendar_of(ws, marco).away(marco.id, january(4)) == 0

    def test_an_open_sick_day_counts_until_today(self, ws, person, time_off):
        marco = person()
        time_off(marco, date(2026, 12, 21), preset="sick")
        team = calendar_of(ws, marco, date(2026, 12, 21))
        assert [team.away(marco.id, date(2026, 12, day)) for day in (21, 22, 23, 24)] == [480, 480, 480, 0]

    def test_it_goes_on_around_a_holiday(self, ws, person, time_off):
        """Also when only the days after the holiday are asked for. No day counts twice."""
        marco = person()
        time_off(marco, date(2026, 12, 14), preset="sick")
        time_off(marco, date(2026, 12, 17), date(2026, 12, 18))
        team = calendar_of(ws, marco, date(2026, 12, 14))
        taken = [team.away(marco.id, date(2026, 12, day)) for day in (14, 15, 16, 17, 18, 21, 22, 23)]
        assert taken == [480] * 8
        assert calendar_of(ws, marco, date(2026, 12, 21)).away(marco.id, date(2026, 12, 21)) == 480

    def test_other_people_and_workspaces_stay_apart(self, ws, other_ws, person, time_off):
        marco, nora = person(), person("Nora Lind")
        person_there = person("Zed Far", workspace=other_ws)
        time_off(marco, january(4), january(4))
        time_off(person_there, january(4), january(4))
        found = absences(ws.id, [marco.id, nora.id, person_there.id], january(1), january(31))
        assert found == {(marco.id, january(4)): 480}

    def test_counting_does_not_call_itself(self, ws, person, time_off, django_assert_max_num_queries):
        people = [person() for _ in range(5)]
        for user in people:
            time_off(user, january(4), january(8))
            time_off(user, date(2026, 12, 21), preset="sick")
        with django_assert_max_num_queries(11):
            team = WorkCalendar(ws, [user.id for user in people], TODAY, january(31))
        assert (
            sum(team.away(user.id, TODAY + timedelta(days=day)) for user in people for day in range(30)) == 5 * 6 * 480
        )


def away(user, first=None, last=None):
    query = f"?first={first}&last={last}" if first else ""
    return client_for(user).get(f"{URL}away/{query}")


def people(user, first=january(1), last=january(31)):
    return away(user, first, last).data["people"]


class TestWhoIsAway:
    @pytest.fixture
    def lena(self, off, person):
        return person("Lena Berg")

    @pytest.fixture
    def marco(self, person, lena):
        return person("Marco Ruiz", manager=lena)

    @pytest.fixture
    def nora(self, off, person):
        """A colleague of Marco."""
        return person("Nora Lind")

    def test_colleagues_get_dates_and_nothing_else(self, marco, nora, time_off):
        time_off(marco, january(7), january(8), preset="sick", note="Flu", last_is_half=True)
        response = away(nora, january(1), january(31))
        assert response.data == {
            "today": TODAY,
            "people": [
                {
                    "person": {"id": str(marco.id), "name": "Marco Ruiz", "avatar_url": None},
                    "first_day": january(7),
                    "last_day": january(8),
                    "first_is_half": False,
                    "last_is_half": True,
                    "away": True,
                    "back_on": january(11),
                }
            ],
        }

    def test_deciders_also_get_waiting_ones_and_the_kind(self, ws, marco, lena, time_off):
        row = time_off(marco, january(7), january(8), state="waiting")
        for user in (marco, lena, ws.owner):
            [entry] = people(user)
            assert (entry["request_id"], entry["state"]) == (str(row.id), "waiting")
            assert entry["kind"]["preset"] == "holiday"

    def test_waiting_requests_stay_hidden(self, marco, nora, time_off):
        for state in ("waiting", "sent_back", "withdrawn", "cancelled"):
            time_off(marco, january(7), january(8), state=state)
        assert people(nora) == []
        # What came to nothing isn't on anyone's calendar
        assert [entry["state"] for entry in people(marco)] == ["waiting"]

    def test_an_open_sick_day_ends_today_for_colleagues(self, marco, nora, lena, time_off):
        time_off(marco, date(2026, 12, 21), preset="sick")
        [entry] = people(nora, TODAY, january(6))
        assert (entry["first_day"], entry["last_day"], entry["back_on"]) == (date(2026, 12, 21), TODAY, None)
        [entry] = people(lena, TODAY, january(6))
        assert (entry["last_day"], entry["kind"]["preset"]) == (None, "sick")

    def test_an_open_sick_day_looks_like_any_other_day_off(self, marco, nora, person, time_off):
        ivo = person("Ivo Kern")
        time_off(marco, TODAY, preset="sick")
        time_off(ivo, TODAY, TODAY)
        one, two = people(nora, TODAY, january(6))
        assert [entry.pop("person")["name"] for entry in (one, two)] == ["Ivo Kern", "Marco Ruiz"]
        assert one == two and one["last_day"] == TODAY
        # The person still reads when they're back
        assert people(ivo, TODAY, january(6))[0]["back_on"] == date(2026, 12, 24)

    def test_half_a_day_in_open_sick_days_brings_nobody_back(self, marco, nora, lena, time_off):
        time_off(marco, date(2026, 12, 21), preset="sick")
        time_off(marco, TODAY, TODAY, first_is_half=True)
        [entry] = people(nora, TODAY, january(6))
        assert (entry["first_day"], entry["last_day"], entry["back_on"]) == (date(2026, 12, 21), TODAY, None)
        assert [entry["back_on"] for entry in people(lena, TODAY, january(6))] == [None, None]

    def test_an_open_sick_day_is_not_there_tomorrow(self, marco, nora, lena, time_off):
        time_off(marco, date(2026, 12, 21), preset="sick")
        assert people(nora, january(1), january(6)) == people(lena, january(1), january(6)) == []

    def test_touching_days_are_one_row_for_colleagues(self, marco, nora, lena, time_off):
        """A holiday until Friday and sick from Monday would show that something else began."""
        time_off(marco, january(4), january(8), first_is_half=True)
        time_off(marco, january(11), january(12), preset="sick")
        time_off(marco, january(14), january(14))
        first, second = people(nora)
        assert (first["first_day"], first["last_day"]) == (january(4), january(12))
        assert (first["first_is_half"], first["last_is_half"], first["back_on"]) == (True, False, january(13))
        assert second["first_day"] == january(14)
        assert len(people(lena)) == 3

    def test_days_that_touch_one_outside_the_range(self, marco, nora, time_off):
        time_off(marco, january(4), january(8))
        time_off(marco, january(11), january(12))
        [entry] = people(nora, january(6), january(8))
        assert (entry["last_day"], entry["back_on"]) == (january(12), january(13))

    def test_two_halves_of_one_day_are_a_whole(self, marco, nora, time_off):
        for preset in ("holiday", "sick"):
            time_off(marco, january(4), january(4), preset=preset, first_is_half=True)
        [entry] = people(nora)
        assert (entry["first_is_half"], entry["last_is_half"]) == (False, False)

    def test_back_on_skips_weekends_and_holidays(self, marco, nora, time_off, holiday, week):
        holiday()
        week(marco, [0, 480, 480, 480, 480, 0, 0])
        time_off(marco, january(5), january(5))
        assert people(nora)[0]["back_on"] == january(7)
        time_off(marco, january(7), january(8))
        assert people(nora)[0]["back_on"] == january(12)

    def test_working_elsewhere_is_not_away(self, marco, nora, time_off):
        time_off(marco, january(7), january(8), preset="elsewhere", note="Lisbon")
        [entry] = people(nora)
        assert entry["away"] is False and entry["back_on"] is None
        assert entry["where"] == {"preset": "elsewhere", "name": ""}
        assert "Lisbon" not in str(entry) and "kind" not in entry

    def test_a_private_place_is_not_shown(self, marco, nora, lena, time_off, kind):
        time_off(marco, january(7), january(8), preset="elsewhere")
        kind("elsewhere", is_private=True)
        assert people(nora) == []
        assert [len(people(user)) for user in (marco, lena)] == [1, 1]

    def test_people_who_left_are_not_there(self, ws, marco, nora, time_off):
        time_off(marco, january(7), january(8))
        member = member_of(ws, marco)
        member.is_active = False
        member.save()
        assert people(nora) == []

    def test_other_workspaces_stay_apart(self, other_ws, nora, person, time_off):
        time_off(person("Zed Far", workspace=other_ws), january(4), january(5), workspace=other_ws)
        assert people(nora) == []

    def test_today_and_two_weeks_unless_asked(self, marco, nora, time_off):
        time_off(marco, january(5), january(5))
        time_off(marco, january(7), january(7))
        assert [entry["first_day"] for entry in away(nora).data["people"]] == [january(5)]

    def test_two_hundred_days_at_most(self, nora):
        assert away(nora, "2027-01-01", "2027-07-19").status_code == 200
        response = away(nora, "2027-01-01", "2027-07-20")
        assert (response.status_code, response.data["error"]) == (400, "Ask for up to 200 days at a time.")
        assert away(nora, "2027-01-05", "2027-01-01").status_code == 400
        assert away(nora, "soon", "2027-01-01").status_code == 400

    def test_sixty_people_and_half_a_year_in_ten_queries(
        self, nora, person, time_off, holiday, django_assert_max_num_queries
    ):
        holiday()
        for _ in range(60):
            user = person()
            time_off(user, january(4), january(8))
            time_off(user, date(2027, 3, 1), date(2027, 3, 5))
        client = client_for(nora)
        with django_assert_max_num_queries(10):
            assert len(client.get(f"{URL}away/?first=2027-01-01&last=2027-06-30").data["people"]) == 120


class TestWorkInThoseDays:
    @pytest.fixture
    def lena(self, off, person):
        return person("Lena Berg")

    @pytest.fixture
    def marco(self, person, lena, project):
        return person("Marco Ruiz", manager=lena, projects=[project])

    @pytest.fixture
    def item(self, marco):
        """A work item of Marco."""

        def add(project, name="Homepage", group="started", target_date=january(6), **fields):
            state, _ = State.objects.get_or_create(
                name=group, project=project, defaults={"group": group, "color": "#000"}
            )
            row = Issue.objects.create(name=name, project=project, state=state, target_date=target_date, **fields)
            IssueAssignee.objects.create(issue=row, assignee=marco, project=project)
            return row

        return add

    @pytest.fixture
    def ask(self, marco, kind):
        def post(user=None, **fields):
            data = {"kind_id": str(kind("holiday").id), "first_day": "2027-01-04", "last_day": "2027-01-08"}
            return client_for(user or marco).post(f"{URL}requests/", {**data, **fields}, format="json")

        return post

    @pytest.fixture
    def yes(self, lena):
        return lambda response: decide("time_off", response.data["id"], by=lena, state="approved")

    def test_unfinished_work_that_is_due_then(self, ws, marco, project, item, ask):
        due = item(project)
        item(project, "Done", group="completed")
        item(project, "Dropped", group="cancelled")
        item(project, "Before", target_date=january(3))
        item(project, "After", target_date=january(9))
        item(project, "No date", target_date=None)
        item(project, "Archived", archived_at=january(1))
        row_id = ask().data["id"]
        assert client_for(marco).get(f"{URL}requests/{row_id}/").data["work"] == {
            "items": [
                {
                    "id": str(due.id),
                    "project_id": str(project.id),
                    "key": f"WEB-{due.sequence_id}",
                    "name": "Homepage",
                    "due": january(6),
                    "lead": None,
                }
            ],
            "hidden": 0,
        }

    def test_items_in_private_projects_are_only_counted(self, ws, marco, lena, project, item, ask):
        item(project)
        secret = ProjectFactory(workspace=ws, name="Secret", identifier="SEC", network=0)
        item(secret, "Merger")
        row_id = ask().data["id"]
        for user, names, hidden in ((lena, [], 2), (ws.owner, ["Homepage"], 1), (marco, ["Homepage"], 1)):
            work = client_for(user).get(f"{URL}requests/{row_id}/").data["work"]
            assert ([row["name"] for row in work["items"]], work["hidden"]) == (names, hidden)

    def test_work_that_left_someone_is_not_theirs(self, project, item, ask, marco):
        IssueAssignee.objects.filter(issue=item(project)).delete()
        assert client_for(marco).get(f"{URL}requests/{ask().data['id']}/").data["work"]["items"] == []

    def test_the_lead_hears_about_due_work_without_the_kind(self, ws, marco, person, project, item, ask, yes):
        nora = person("Nora Lind", projects=[project])
        Project.objects.filter(pk=project.pk).update(project_lead=nora)
        item(project)
        item(project, "Colors")
        yes(ask())
        [row] = Notification.objects.filter(receiver=nora)
        assert row.data == {
            "text_key": "time_off.notify.work_due",
            "params": {
                "name": "Marco Ruiz",
                "first_day": "2027-01-04",
                "last_day": "2027-01-08",
                "span": "days",
                "count": 2,
            },
            "url": "/northside/time-off/",
        }

    def test_the_lead_hears_nothing_without_due_work_or_for_their_own(
        self, ws, marco, lena, person, project, item, ask, yes
    ):
        """Neither do the person themselves and whoever just said yes."""
        nora = person("Nora Lind", projects=[project])
        Project.objects.filter(pk=project.pk).update(project_lead=nora)
        yes(ask())
        for lead, days in ((marco, 11), (lena, 18)):
            Project.objects.filter(pk=project.pk).update(project_lead=lead)
            item(project, target_date=january(days))
            yes(ask(first_day=str(january(days)), last_day=str(january(days))))
        assert not Notification.objects.filter(data__text_key="time_off.notify.work_due").exists()

    def test_days_that_are_over_remind_nobody(self, marco, person, project, item, ask, yes):
        nora = person("Nora Lind", projects=[project])
        Project.objects.filter(pk=project.pk).update(project_lead=nora)
        item(project, target_date=date(2026, 12, 22))
        yes(ask(first_day="2026-12-21", last_day="2026-12-22"))
        assert not Notification.objects.filter(receiver=nora).exists()

    def test_nothing_is_changed_on_the_work_items(self, marco, project, item, ask, yes):
        item(project)
        before = list(Issue.objects.values()), list(IssueAssignee.objects.values())
        yes(ask())
        assert (list(Issue.objects.values()), list(IssueAssignee.objects.values())) == before
