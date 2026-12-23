# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""What people are told: missing hours, weeks to approve and a timer that still runs."""

import pytest
from django.core import mail

from plane.bgtasks.notify_task import send_record_emails
from plane.bgtasks.time_task import remind_about_time
from plane.db.models import (
    HolidayCalendar,
    Holiday,
    Notification,
    NotificationSwitch,
    TimeSettings,
    Timer,
    WorkingHours,
    WorkspaceMember,
)
from plane.tests.contract.app.time_weeks.conftest import HOUR, added, send, set_manager, switch
from plane.utils import time_reminders
from plane.utils.modules import turn_off

pytestmark = [pytest.mark.contract, pytest.mark.django_db]
# Berlin is an hour ahead in winter, so this is Monday at nine
MONDAY = "2026-12-21T08:00:10Z"


@pytest.fixture(autouse=True)
def team(ws, clock):
    """A workspace in Berlin that works 40 hours and is reminded on Mondays at nine."""
    clock("2026-12-01T10:00:00Z")
    ws.timezone = "Europe/Berlin"
    ws.save()
    week = {"minutes": [480] * 5 + [0] * 2, "starts_on": "2026-01-01", "state": "confirmed"}
    WorkingHours.objects.create(workspace=ws, **week)
    TimeSettings.objects.create(workspace=ws, reminder_weekday=1)
    WorkspaceMember.objects.update(created_at="2026-01-01T00:00:00Z")


@pytest.fixture
def run(clock, monkeypatch, django_capture_on_commit_callbacks):
    """Run the task at a moment, with its emails."""
    monkeypatch.setattr(send_record_emails, "delay", send_record_emails)

    def go(moment):
        clock(moment)
        with django_capture_on_commit_callbacks(execute=True):
            remind_about_time()

    return go


def told(who, kind="missing"):
    rows = Notification.objects.filter(receiver=who.user, data__text_key=f"time_weeks.notify.{kind}")
    return [row.data for row in rows.order_by("created_at")]


def joined(who, moment):
    WorkspaceMember.objects.filter(member=who.user).update(created_at=moment)


class TestMissingHours:
    def test_what_it_says(self, clock, marco, web, run):
        clock("2026-12-20T10:00:00Z")
        for day in (14, 15, 16):
            added(marco, web, minutes=8 * HOUR, date=f"2026-12-{day}")
        run(MONDAY)
        assert told(marco) == [
            {
                "text_key": "time_weeks.notify.missing",
                "params": {"hours": "24:00", "room": "40:00", "first": "2026-12-14", "last": "2026-12-20"},
                "url": "/northside/time/?week=2026-12-14",
            }
        ]
        [message] = [message for message in mail.outbox if marco.user.email in message.to]
        assert message.subject == "Your week is missing some hours"
        assert "You logged 24h of 40h for December 14 to 20." in message.body

    def test_once_also_when_the_task_runs_twice_or_was_down_a_day(self, marco, run):
        run("2026-12-22T09:00:00Z")
        run("2026-12-22T09:15:00Z")
        run("2026-12-23T09:15:00Z")
        assert len(told(marco)) == 1

    def test_enough_hours_or_time_to_finish(self, ws, clock, marco, web, run):
        clock("2026-12-20T10:00:00Z")
        for day in (14, 15, 16):
            added(marco, web, minutes=8 * HOUR, date=f"2026-12-{day}")
        Timer.objects.create(
            workspace=ws, user=marco.user, seconds=8 * 3600, stopped_at="2026-12-17T10:00:00Z", day="2026-12-17"
        )
        run(MONDAY)
        assert told(marco) == []

    @pytest.mark.parametrize(
        "zone, early, due",
        [
            ("Europe/Berlin", "2026-12-21T07:45:00Z", MONDAY),
            ("America/New_York", "2026-12-21T13:45:00Z", "2026-12-21T14:00:10Z"),
            # The clocks changed the day before
            ("Europe/Berlin", "2027-03-29T06:45:00Z", "2027-03-29T07:00:10Z"),
        ],
    )
    def test_nine_oclock_is_the_workspaces(self, ws, marco, run, zone, early, due):
        ws.timezone = zone
        ws.save()
        run(early)
        assert told(marco) == []
        run(due)
        assert len(told(marco)) == 1

    @pytest.fixture
    def closed(self, ws):
        calendar = HolidayCalendar.objects.create(workspace=ws, name="Here", is_default=True)

        def close(*days):
            for day in days:
                Holiday.objects.create(workspace=ws, calendar=calendar, name="Closed", date=f"2026-12-{day}")

        return close

    def test_a_day_off_waits_for_the_next_working_day(self, closed, marco, run):
        closed(21)
        run(MONDAY)
        assert told(marco) == []
        run("2026-12-22T07:45:00Z")
        assert told(marco) == []
        run("2026-12-22T08:00:10Z")
        assert len(told(marco)) == 1

    def test_hours_that_were_filled_in_meanwhile(self, clock, closed, marco, web, run):
        closed(21)
        run(MONDAY)
        for day in range(14, 18):
            added(marco, web, minutes=8 * HOUR, date=f"2026-12-{day}")
        run("2026-12-22T08:00:10Z")
        assert told(marco) == []

    @pytest.mark.parametrize("days_off", [1, 2, 3])
    def test_on_a_friday_that_day_doesnt_count_yet(self, clock, closed, marco, web, run, days_off):
        TimeSettings.objects.update(reminder_weekday=5)
        closed(*range(14, 14 + days_off))
        clock("2026-12-17T18:00:00Z")
        for day in range(14 + days_off, 18):
            added(marco, web, minutes=8 * HOUR, date=f"2026-12-{day}")
        run("2026-12-18T08:00:10Z")
        assert told(marco) == []

    def test_on_a_friday_with_a_day_missing(self, clock, closed, marco, web, run):
        TimeSettings.objects.update(reminder_weekday=5)
        closed(14)
        clock("2026-12-17T18:00:00Z")
        for day in (15, 16):
            added(marco, web, minutes=8 * HOUR, date=f"2026-12-{day}")
        run("2026-12-18T08:00:10Z")
        assert told(marco)[0]["params"] == {
            "hours": "16:00",
            "room": "24:00",
            "first": "2026-12-14",
            "last": "2026-12-17",
        }

    def test_off_all_four_days(self, closed, marco, run):
        closed(21, 22, 23, 24)
        for day in range(21, 26):
            run(f"2026-12-{day}T09:00:00Z")
        assert told(marco) == []

    def test_without_working_hours_nobody_hears_and_settings_say_so(self, admin, marco, run):
        assert admin.ok("get", "time/settings/")["hours_are_set"] is True
        WorkingHours.objects.all().delete()
        run(MONDAY)
        assert not Notification.objects.exists()
        assert admin.ok("get", "time/settings/")["hours_are_set"] is False

    def test_someone_who_joined_on_thursday(self, clock, marco, web, run):
        joined(marco, "2026-12-17T08:00:00Z")
        clock("2026-12-20T10:00:00Z")
        added(marco, web, minutes=8 * HOUR, date="2026-12-17")
        run(MONDAY)
        assert told(marco)[0]["params"]["room"] == "16:00"

    def test_someone_who_joined_after_that_week(self, marco, run):
        joined(marco, "2026-12-21T07:00:00Z")
        run(MONDAY)
        assert told(marco) == []

    def test_guests_people_who_left_and_module_off(self, ws, marco, person, run):
        guest = person(role=5)
        WorkspaceMember.objects.filter(member=marco.user).update(is_active=False)
        run(MONDAY)
        assert told(guest) == told(marco) == []
        WorkspaceMember.objects.filter(member=marco.user).update(is_active=True)
        turn_off(ws, "time")
        run("2026-12-21T09:00:00Z")
        assert told(marco) == []

    def test_email_off_keeps_the_message_in_the_app(self, ws, marco, run):
        NotificationSwitch.objects.create(workspace=ws, user=marco.user, module="time", email=False)
        run(MONDAY)
        assert len(told(marco)) == 1
        assert not [message for message in mail.outbox if marco.user.email in message.to]

    def test_no_reminders_until_someone_asks_for_them(self, marco, run):
        TimeSettings.objects.update(reminder_weekday=None)
        run(MONDAY)
        assert told(marco) == []

    def test_one_broken_workspace_does_not_stop_the_rest(self, other_ws, marco, run):
        other_ws.timezone = "Nowhere/Here"
        other_ws.save()
        settings = TimeSettings.objects.create(workspace=other_ws, reminder_weekday=1)
        # It comes first
        TimeSettings.objects.filter(pk=settings.pk).update(created_at="2020-01-01T00:00:00Z")
        run(MONDAY)
        assert len(told(marco)) == 1

    def test_the_switch_is_on_the_settings_page(self, marco):
        assert "time" in str(marco.get("/api/workspaces/northside/notification-switches/").data)


class TestWeeksToApprove:
    @pytest.fixture(autouse=True)
    def on(self, admin, clock, team):
        switch(admin, True)
        clock("2026-12-20T10:00:00Z")

    def test_one_message_for_three_waiting_weeks(self, admin, person, web, run):
        for number in range(3):
            send(person(projects=[web], name=f"P{number}"))
        run(MONDAY)
        run("2026-12-21T08:15:00Z")
        [message] = told(admin, "to_approve")
        assert (message["params"], message["url"]) == ({"count": 3}, "/northside/approvals/")
        assert "3 weeks are waiting for you" in [email.subject for email in mail.outbox]

    def test_none_when_nothing_waits_or_approval_is_off(self, admin, marco, run):
        run(MONDAY)
        assert told(admin, "to_approve") == []

    def test_off(self, admin, marco, run):
        send(marco)
        switch(admin, False)
        run(MONDAY)
        assert told(admin, "to_approve") == []

    def test_only_on_mondays(self, clock, admin, marco, run):
        clock("2026-12-21T12:00:00Z")
        send(marco, "2026-12-14")
        run("2026-12-22T09:00:00Z")
        assert told(admin, "to_approve") == []

    def test_admins_hear_about_late_weeks_on_monday(self, clock, admin, person, web, nora, marco, run):
        late, fresh = marco, person(projects=[web], name="Fay")
        set_manager(fresh, nora)
        clock("2026-12-17T07:00:00Z")
        send(late)
        clock("2026-12-20T10:00:00Z")
        send(fresh)
        run(MONDAY)
        assert told(admin, "to_approve")[0]["params"] == {"count": 1}
        assert told(nora, "to_approve")[0]["params"] == {"count": 2}

    def test_nobody_hears_about_their_own_week(self, admin, person, run):
        ivy = person(role=20, name="Ivy")
        send(ivy)
        run(MONDAY)
        assert told(ivy, "to_approve") == []
        assert len(told(admin, "to_approve")) == 1


class TestTimers:
    def start(self, clock, who, moment="2026-12-22T08:12:00Z"):
        clock(moment)
        who.ok("post", "timer/", {})

    def test_a_timer_after_ten_hours(self, clock, marco, run):
        marco.user.user_timezone = "America/New_York"
        marco.user.save()
        self.start(clock, marco, "2026-12-22T14:12:00Z")
        run("2026-12-23T00:11:00Z")
        assert told(marco, "timer") == []
        run("2026-12-23T00:12:30Z")
        run("2026-12-23T00:27:00Z")
        [message] = told(marco, "timer")
        assert (message["params"], message["url"]) == ({"time": "09:12"}, "/northside/time/?stop=1")
        assert "It started at 09:12." in mail.outbox[-1].body

    def test_again_after_a_pause(self, clock, marco, run):
        self.start(clock, marco)
        run("2026-12-22T18:13:00Z")
        for is_running in (False, True):
            marco.ok("patch", "timer/", {"is_running": is_running})
        run("2026-12-22T22:00:00Z")
        assert len(told(marco, "timer")) == 1
        run("2026-12-23T04:14:00Z")
        assert len(told(marco, "timer")) == 2

    def test_paused_or_stopped_ones_are_left_alone(self, clock, marco, run):
        self.start(clock, marco)
        marco.ok("patch", "timer/", {"is_running": False})
        run("2026-12-23T04:14:00Z")
        assert told(marco, "timer") == []

    def test_on_a_day_off_it_waits(self, clock, marco, run):
        self.start(clock, marco, "2026-12-18T15:00:00Z")
        run("2026-12-19T09:00:00Z")
        assert told(marco, "timer") == []
        run("2026-12-21T07:00:00Z")
        assert len(told(marco, "timer")) == 1


def test_the_answer_says_how_many(clock, marco, ws):
    clock(MONDAY)
    assert (time_reminders.missing_hours(), time_reminders.weeks_to_approve()) == (2, 0)
