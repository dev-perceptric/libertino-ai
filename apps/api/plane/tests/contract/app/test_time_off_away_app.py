# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""What time off does to the plan, who sees that someone's away, and the work that is due then."""

from datetime import date, timedelta

import pytest
from django.db import transaction

from plane.db.models import TimeOff, TimeOffKind, TimeOffSettings, Workspace
from plane.tests.team import BASE, while_open
from plane.tests.time_off import TODAY, january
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

    def test_it_stops_where_a_holiday_begins(self, ws, person, time_off):
        """Also when only the days after the holiday are asked for."""
        marco = person()
        time_off(marco, date(2026, 12, 14), preset="sick")
        time_off(marco, date(2026, 12, 17), date(2026, 12, 18))
        team = calendar_of(ws, marco, date(2026, 12, 14))
        taken = [team.away(marco.id, date(2026, 12, day)) for day in (14, 15, 16, 17, 18, 21, 22, 23)]
        assert taken == [480] * 5 + [0] * 3
        assert calendar_of(ws, marco, date(2026, 12, 21)).away(marco.id, date(2026, 12, 21)) == 0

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
