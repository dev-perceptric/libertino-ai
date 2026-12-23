# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Calling in sick with one button."""

from datetime import date

import pytest
from django.core import mail

from plane.bgtasks.notify_task import send_record_emails
from plane.db.models import Issue, IssueAssignee, Notification, NotificationSwitch, Project, State, TimeOff
from plane.tests.team import client_for, while_open
from plane.tests.time_off import TODAY, URL, january
from plane.utils.approvals import decide
from plane.utils.working_time import WorkCalendar

pytestmark = [pytest.mark.contract, pytest.mark.django_db]

SICK = f"{URL}sick/"


@pytest.fixture
def lena(off, person):
    return person("Lena Berg")


@pytest.fixture
def marco(person, lena, project):
    return person("Marco Ruiz", manager=lena, projects=[project])


@pytest.fixture
def lead(person, project, marco):
    """Leads the project where Marco has something due today."""
    user = person("Nora Lind", projects=[project])
    Project.objects.filter(pk=project.pk).update(project_lead=user)
    due_today(project, marco, target_date=TODAY)
    return user


def due_today(project, user, group="started", **days):
    state, _ = State.objects.get_or_create(name=group, project=project, defaults={"group": group, "color": "#000"})
    row = Issue.objects.create(name="Homepage", project=project, state=state, **days)
    IssueAssignee.objects.create(issue=row, assignee=user, project=project)


def call_in(user):
    return client_for(user).post(SICK)


def end(user, last_day, **fields):
    return client_for(user).patch(SICK, {"last_day": str(last_day), **fields}, format="json")


def told(user):
    """What they heard, the latest first."""
    return [row.data["text_key"] for row in Notification.objects.filter(receiver=user).order_by("-created_at")]


class TestCallingIn:
    def test_one_call_and_nothing_to_fill_in(self, marco, kind):
        kind("sick", needs_approval=True)
        assert client_for(marco).get(SICK).data == {"request": None}
        response = call_in(marco)
        assert response.status_code == 201
        assert (response.data["first_day"], response.data["last_day"], response.data["state"]) == (
            TODAY,
            None,
            "approved",
        )
        assert (response.data["approved_as"], response.data["amount"]) == ("sick", 1)
        assert client_for(marco).get(SICK).data["request"]["id"] == response.data["id"]

    def test_the_manager_reads_sick_and_the_lead_reads_away(self, marco, lena, lead):
        call_in(marco)
        [row] = Notification.objects.filter(receiver=lena)
        assert (row.data["text_key"], row.data["params"]) == ("time_off.notify.sick", {"name": "Marco Ruiz"})
        [row] = Notification.objects.filter(receiver=lead)
        assert (row.data["text_key"], row.data["params"]) == ("time_off.notify.away_today", {"name": "Marco Ruiz"})
        assert row.data["url"] == "/northside/time-off/"

    def test_a_lead_who_is_the_manager_hears_it_once(self, marco, lena, project):
        Project.objects.filter(pk=project.pk).update(project_lead=lena)
        due_today(project, marco, target_date=TODAY)
        call_in(marco)
        assert told(lena) == ["time_off.notify.sick"]

    @pytest.mark.parametrize(
        "days, group, hears",
        [
            ({"start_date": date(2026, 12, 21), "target_date": january(8)}, "started", True),
            ({"target_date": january(8)}, "started", False),
            ({"start_date": date(2026, 12, 21), "target_date": date(2026, 12, 22)}, "started", False),
            ({"target_date": TODAY}, "completed", False),
        ],
    )
    def test_which_work_is_todays(self, marco, person, project, days, group, hears):
        user = person("Nora Lind", projects=[project])
        Project.objects.filter(pk=project.pk).update(project_lead=user)
        due_today(project, marco, group, **days)
        call_in(marco)
        assert bool(told(user)) is hears

    def test_the_email_to_the_lead_does_not_say_sick(
        self, marco, lena, lead, monkeypatch, django_capture_on_commit_callbacks
    ):
        monkeypatch.setattr(send_record_emails, "delay", send_record_emails)
        with django_capture_on_commit_callbacks(execute=True):
            call_in(marco)
        emails = {message.to[0]: message for message in mail.outbox}
        assert set(emails) == {lena.email, lead.email}
        assert emails[lena.email].subject == "Marco Ruiz is sick today"
        message = emails[lead.email]
        assert message.subject == "Marco Ruiz is away today"
        assert "sick" not in f"{message.subject} {message.body} {message.alternatives}".lower()

    def test_twice_is_refused(self, marco):
        call_in(marco)
        response = call_in(marco)
        assert (response.status_code, response.data["error"]) == (409, "You're marked as sick already.")

    @pytest.mark.django_db(transaction=True)
    def test_two_taps_at_once_leave_one(self, marco):
        one, two = while_open(lambda: call_in(marco), lambda: call_in(marco))
        assert (one.status_code, two.status_code) == (201, 409)
        assert TimeOff.objects.count() == 1

    def test_during_a_holiday_is_refused(self, marco, time_off):
        time_off(marco, date(2026, 12, 21), date(2026, 12, 24))
        response = call_in(marco)
        assert (response.status_code, response.data["error"]) == (
            409,
            "You have time off today already. If you're sick instead, ask an admin to change it.",
        )

    def test_an_archived_kind_has_no_button(self, ws, marco, kind):
        kind("sick", archived_at=ws.created_at)
        assert call_in(marco).status_code == 404

    def test_a_holiday_later_on_can_still_be_asked(self, ws, marco, kind):
        call_in(marco)
        data = {"kind_id": str(kind("holiday").id), "first_day": "2026-12-28", "last_day": "2026-12-30"}
        assert client_for(marco).post(f"{URL}requests/", data, format="json").status_code == 201
        # From today on, it would be two things at once
        data["first_day"] = str(TODAY)
        assert client_for(marco).post(f"{URL}requests/", data, format="json").status_code == 409

    def test_today_is_the_persons_today(self, person, off, clock):
        clock(2026, 12, 24, 5)
        auckland = person("Ana Kiwi", user_timezone="Pacific/Auckland")
        los_angeles = person("Lou Angel", user_timezone="America/Los_Angeles")
        assert call_in(auckland).data["first_day"] == date(2026, 12, 24)
        assert call_in(los_angeles).data["first_day"] == date(2026, 12, 23)


class TestEnding:
    def test_it_stays_open_until_they_are_back(self, ws, marco, clock):
        call_in(marco)
        clock(2026, 12, 28, 12)
        assert client_for(marco).get(SICK).data["request"]["amount"] == 4
        response = end(marco, date(2026, 12, 24), last_is_half=True)
        assert (response.status_code, response.data["last_day"], response.data["amount"]) == (
            200,
            date(2026, 12, 24),
            1.5,
        )
        assert client_for(marco).get(SICK).data == {"request": None}
        assert WorkCalendar(ws, [marco.id], TODAY, january(1)).away(marco.id, date(2026, 12, 25)) == 0
        assert end(marco, TODAY).status_code == 404

    def test_an_end_can_lie_ahead(self, marco, clock):
        call_in(marco)
        assert end(marco, date(2026, 12, 31)).data["last_day"] == date(2026, 12, 31)
        # Back sooner than the note said
        clock(2026, 12, 29, 12)
        assert client_for(marco).get(SICK).data["request"]["last_day"] == date(2026, 12, 31)
        assert call_in(marco).data["error"] == "You're marked as sick already."
        assert end(marco, date(2026, 12, 28)).data["last_day"] == date(2026, 12, 28)

    def test_the_lead_hears_about_work_until_the_end(self, marco, lead, project):
        call_in(marco)
        due_today(project, marco, target_date=date(2026, 12, 29))
        end(marco, date(2026, 12, 31))
        assert told(lead).count("time_off.notify.work_due") == 1

    def test_back_the_same_day_cancels_it(self, marco):
        call_in(marco)
        response = end(marco, date(2026, 12, 22))
        assert (response.data["state"], response.data["last_day"]) == ("cancelled", TODAY)
        assert client_for(marco).get(SICK).data == {"request": None}
        assert call_in(marco).status_code == 201

    def test_it_runs_on_around_a_later_half_day(self, ws, marco, lena, time_off, clock):
        """Only the person ends it. What comes in between takes its own part of the day."""
        call_in(marco)
        half = time_off(marco, date(2026, 12, 28), date(2026, 12, 28), first_is_half=True)
        clock(2026, 12, 30, 12)
        row = client_for(marco).get(SICK).data["request"]
        # Dec 23, 24, 25, 29 and 30, and half of Dec 28
        assert (row["last_day"], row["amount"]) == (None, 5.5)
        team = WorkCalendar(ws, [marco.id], TODAY, january(1))
        assert [team.room(marco.id, date(2026, 12, day)) for day in (28, 29, 30, 31)] == [0, 0, 0, 480]
        today = client_for(lena).get(f"{URL}away/").data["people"]
        assert [(entry["kind"]["preset"], entry["last_day"]) for entry in today] == [("sick", None)]
        assert call_in(marco).status_code == 409
        response = end(marco, date(2026, 12, 29))
        assert (response.status_code, response.data["amount"]) == (200, 4.5)
        # Without the half day, they were sick all of it
        half.state = "cancelled"
        half.save()
        assert client_for(marco).get(f"{URL}requests/{row['id']}/").data["amount"] == 5

    def test_a_yes_to_other_days_does_not_end_it(self, marco, lena, kind, clock):
        call_in(marco)
        data = {"kind_id": str(kind("holiday").id), "first_day": "2026-12-28", "last_day": "2026-12-28"}
        row = client_for(marco).post(f"{URL}requests/", {**data, "first_is_half": True}, format="json").data
        decide("time_off", row["id"], by=lena, state="approved")
        clock(2026, 12, 29, 12)
        assert client_for(marco).get(SICK).data["request"]["amount"] == 4.5

    def test_a_few_hours_off_leave_the_rest_of_the_day_sick(self, ws, marco, time_off, kind, clock):
        call_in(marco)
        kind("unpaid", unit="hours")
        time_off(marco, date(2026, 12, 24), date(2026, 12, 24), preset="unpaid", minutes=120)
        clock(2026, 12, 24, 12)
        assert client_for(marco).get(SICK).data["request"]["amount"] == 1.75
        assert WorkCalendar(ws, [marco.id], TODAY, january(1)).away(marco.id, date(2026, 12, 24)) == 480

    def test_cancelling_other_days_later_opens_nothing(self, ws, marco, time_off, clock):
        """Sick, then a holiday, then back: that is over, whatever happens to the holiday."""
        row_id = call_in(marco).data["id"]
        holiday = time_off(marco, date(2026, 12, 28), date(2026, 12, 30))
        clock(2026, 12, 31, 12)
        assert end(marco, date(2026, 12, 27)).status_code == 200
        clock(2027, 3, 1, 12)
        address = f"{URL}requests/{holiday.id}/cancel/"
        assert client_for(ws.owner).post(address, {"all": True}, format="json").data["state"] == "cancelled"
        row = client_for(marco).get(f"{URL}requests/{row_id}/").data
        assert (row["last_day"], row["amount"]) == (date(2026, 12, 27), 3)
        assert client_for(marco).get(SICK).data == {"request": None}
        assert WorkCalendar(ws, [marco.id], TODAY, date(2027, 3, 1)).room(marco.id, date(2027, 3, 1)) == 480

    def test_the_end_can_come_after_other_time_off(self, marco, time_off, clock):
        call_in(marco)
        time_off(marco, date(2026, 12, 28), date(2026, 12, 30))
        clock(2027, 1, 5, 12)
        response = end(marco, january(4))
        # Three days before the holiday, and Dec 31, Jan 1 and Jan 4
        assert (response.status_code, response.data["amount"]) == (200, 6)

    def test_a_mistake_is_taken_back_with_everyone_who_heard_it(self, marco, lena, lead):
        call_in(marco)
        end(marco, date(2026, 12, 22))
        assert told(lena) == ["time_off.notify.sick_undone", "time_off.notify.sick"]
        assert told(lead) == ["time_off.notify.away_undone", "time_off.notify.away_today"]

    def test_who_only_gets_emails_hears_it_too(
        self, ws, marco, lena, lead, monkeypatch, django_capture_on_commit_callbacks
    ):
        for user in (lena, lead):
            NotificationSwitch.objects.create(workspace=ws, user=user, module="time_off", in_app=False, email=True)
        monkeypatch.setattr(send_record_emails, "delay", send_record_emails)
        with django_capture_on_commit_callbacks(execute=True):
            call_in(marco)
            end(marco, date(2026, 12, 22))
        emails = [(message.to[0], message.subject) for message in mail.outbox]
        assert sorted(emails) == sorted(
            [
                (lena.email, "Marco Ruiz is sick today"),
                (lena.email, "Marco Ruiz isn't sick after all"),
                (lead.email, "Marco Ruiz is away today"),
                (lead.email, "Marco Ruiz isn't away after all"),
            ]
        )

    def test_a_mistake_is_no_news_to_who_never_heard_of_it(self, marco, lead, person, project):
        """The work got another lead in between, and a new manager was picked."""
        call_in(marco)
        new_lead, new_manager = person("Ida Holm", projects=[project]), person("Omar Haddad")
        Project.objects.filter(pk=project.pk).update(project_lead=new_lead)
        marco.member_workspace.update(manager=new_manager)
        end(marco, date(2026, 12, 22))
        assert told(new_lead) == told(new_manager) == []
        assert told(lead) == ["time_off.notify.away_undone", "time_off.notify.away_today"]

    def test_the_end_stays_before_other_time_off(self, marco, time_off):
        call_in(marco)
        time_off(marco, date(2026, 12, 28), date(2026, 12, 30))
        response = end(marco, date(2026, 12, 28))
        assert (response.status_code, response.data["error"]) == (
            409,
            "You have time off from December 28, 2026 until December 30, 2026 already.",
        )
        assert end(marco, date(2026, 12, 27)).status_code == 200

    @pytest.mark.parametrize("last_day", ["soon", "", None, "2028-01-01"])
    def test_ends_that_do_not_work(self, marco, last_day):
        call_in(marco)
        response = client_for(marco).patch(SICK, {"last_day": last_day}, format="json")
        assert response.status_code == 400 and set(response.data) == {"error"}

    def test_it_is_always_your_own(self, marco, lena, ws):
        call_in(marco)
        assert client_for(ws.owner).get(f"{SICK}?person_id={marco.id}").data == {"request": None}
        assert end(ws.owner, TODAY, person_id=str(marco.id)).status_code == 404

    def test_an_admin_can_end_it_too(self, ws, marco):
        """Someone forgot to say they're back."""
        row_id = call_in(marco).data["id"]
        response = client_for(ws.owner).post(f"{URL}requests/{row_id}/cancel/")
        assert (response.data["state"], response.data["last_day"]) == ("approved", TODAY)
