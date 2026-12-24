# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Reports that are sent by themselves: when, to whom, with whose numbers, and when they stop."""

import threading
import time as clock
from datetime import date, datetime, time, timedelta
from datetime import timezone as dt_timezone
from unittest import mock

import pytest
from django.db import connection
from django.utils import timezone

from plane.bgtasks.report_task import send_due_reports, send_scheduled_report
from plane.db.models import ClientContact, Report, ReportSchedule
from plane.tests.contract.app.report_fixtures import *  # noqa: F403
from plane.tests.contract.app.report_fixtures import (
    REPORTS,
    client_for,
    give_to_client,
    log_time,
    make_issue,
    make_member,
    make_workspace,
)
from plane.tests.factories import UserFactory
from plane.utils.reporting.schedule import next_time

pytestmark = [pytest.mark.contract, pytest.mark.django_db]

DEFINITION = {
    "source": "hours",
    "date": "date",
    "period": {"key": "last_month"},
    "filters": [],
    "groups": ["client"],
    "columns": ["minutes"],
    "sort": {},
    "chart": {"kind": "table"},
}
DAILY = {
    "every": "day",
    "weekday": 0,
    "day": 1,
    "time": "09:00",
    "people": [],
    "emails": [],
    "format": "csv",
    "skips_empty": True,
    "state": "on",
}
# When the worker looks, and when the emails below were due
NOW = datetime(2026, 12, 22, 9, 5, tzinfo=dt_timezone.utc)
DUE = datetime(2026, 12, 22, 9, 0, tzinfo=dt_timezone.utc)


@pytest.fixture
def report(ws, tess, web, shop, riverside, harbor):
    log_time(make_issue(web), tess, 60, day=date(2026, 11, 3))
    log_time(make_issue(shop), tess, 30, day=date(2026, 11, 4))
    return Report.objects.create(workspace=ws, owner=tess, name="Hours", **DEFINITION)


@pytest.fixture
def mona(ws):
    """The other admin."""
    return make_member(ws, "Mona", "Lind", role=20)


def _path(report, end=""):
    return f"{REPORTS}{report.id}/schedule/{end}"


def _put(client, report, **changes):
    if changes.get("confirms_outside"):
        # What the page got when it was opened
        changes = {"version": Report.objects.get(pk=report.pk).version(), **changes}
    return client.put(_path(report), {**DAILY, **changes}, format="json")


def _saved(client, report, **changes):
    response = _put(client, report, **changes)
    assert response.status_code == 200, response.data
    ReportSchedule.objects.filter(report=report).update(next_at=DUE)
    return ReportSchedule.objects.get(report=report)


@pytest.fixture
def send(eager, outbox, django_capture_on_commit_callbacks):
    """What the worker does every fifteen minutes. Gives the new emails."""

    def send(now=NOW):
        before = len(outbox)
        with (
            mock.patch("django.utils.timezone.now", return_value=now),
            django_capture_on_commit_callbacks(execute=True),
        ):
            send_due_reports()
        return outbox[before:]

    return send


def _html(message):
    return message.alternatives[0][0]


def _utc(*parts):
    return datetime(*parts, tzinfo=dt_timezone.utc)


class TestNextTime:
    def _next(self, after, zone="UTC", at=time(9), **fields):
        workspace = mock.Mock(timezone=zone)
        fields = {"every": "day", "weekday": 0, "day": 1, **fields}
        return next_time(mock.Mock(workspace=workspace, time=at, **fields), after)

    @pytest.mark.parametrize(
        "fields,after,expected",
        [
            ({}, (2026, 12, 22, 8), (2026, 12, 22, 9)),
            # Asked at exactly nine: the next one
            ({}, (2026, 12, 22, 9), (2026, 12, 23, 9)),
            ({"every": "week"}, (2026, 12, 22, 8), (2026, 12, 28, 9)),
            ({"every": "week", "weekday": 1}, (2026, 12, 22, 8), (2026, 12, 22, 9)),
            ({"every": "week", "weekday": 1}, (2026, 12, 22, 10), (2026, 12, 29, 9)),
            ({"every": "month", "day": 31}, (2027, 2, 1), (2027, 2, 28, 9)),
            ({"every": "month", "day": 31}, (2027, 2, 28, 9), (2027, 3, 31, 9)),
            ({"every": "month", "day": 1}, (2026, 12, 22), (2027, 1, 1, 9)),
        ],
    )
    def test_days(self, fields, after, expected):
        assert self._next(_utc(*after), **fields) == _utc(*expected)

    def test_nine_stays_nine_when_the_clock_changes(self):
        assert self._next(_utc(2027, 3, 26, 9), "Europe/Berlin") == _utc(2027, 3, 27, 8)
        assert self._next(_utc(2027, 3, 27, 9), "Europe/Berlin") == _utc(2027, 3, 28, 7)

    def test_an_hour_that_is_skipped_still_sends_once(self):
        first = self._next(_utc(2027, 3, 27, 12), "Europe/Berlin", at=time(2, 30))
        assert first.date() == date(2027, 3, 28)
        assert self._next(first, "Europe/Berlin", at=time(2, 30)) == _utc(2027, 3, 29, 0, 30)

    def test_the_day_is_the_one_there(self):
        # Still the 21st in Los Angeles
        after = _utc(2026, 12, 22, 5)
        assert self._next(after, "America/Los_Angeles", at=time(23)) == _utc(2026, 12, 22, 7)


class TestSaving:
    def test_save_read_and_delete(self, admin, tess, omar, ws, report):
        ws.timezone = "Europe/Berlin"
        ws.save()
        with mock.patch("django.utils.timezone.now", return_value=NOW):
            answer = _put(admin, report, every="week", people=[str(omar.id)], format="xlsx").json()
        assert answer == {
            "every": "week",
            "weekday": 0,
            "day": 1,
            "time": "09:00",
            "people": [str(omar.id)],
            "emails": [],
            "format": "xlsx",
            "skips_empty": True,
            "state": "on",
            "stop_reason": "",
            "owner_name": "Tess Hill",
            "next_at": "2026-12-28T08:00:00Z",
            "last_sent_at": None,
            "needs_confirming": False,
            "timezone": "Europe/Berlin",
        }
        assert admin.get(_path(report)).json() == answer
        [listed] = admin.get(REPORTS).json()["results"]
        assert listed["schedule"] == {
            "every": "week",
            "weekday": 0,
            "day": 1,
            "time": "09:00",
            "state": "on",
            "needs_confirming": False,
        }
        off = _put(admin, report, people=[str(omar.id)], state="off").json()
        assert off["state"] == "off" and off["next_at"] is None
        assert ReportSchedule.objects.count() == 1
        assert admin.delete(_path(report)).status_code == 204
        assert admin.get(_path(report)).status_code == 404
        assert _put(admin, report, people=[str(omar.id)]).status_code == 200

    @pytest.mark.parametrize(
        "change,field",
        [
            ({"every": "hour"}, "every"),
            ({"weekday": 7}, "weekday"),
            ({"day": 0}, "day"),
            ({"day": 32}, "day"),
            ({"time": "25:00"}, "time"),
            ({"format": "docx"}, "format"),
            ({"state": "stopped"}, "state"),
            ({"people": []}, "people"),
            ({"emails": ["not an address"]}, "emails"),
            ({"emails": ["a@b.test\r\nBcc: c@d.test"]}, "emails"),
        ],
    )
    def test_refuses(self, admin, omar, report, change, field):
        response = _put(admin, report, **{"people": [str(omar.id)], **change})
        assert response.status_code == 400
        assert field in response.json() or response.json()["field"] == field
        assert not ReportSchedule.objects.exists()

    def test_only_who_may_change_the_report(self, admin, member, omar, ws, web, report):
        Report.objects.filter(pk=report.pk).update(sharing="team")
        _saved(admin, report, people=[str(omar.id)])
        for call in (
            member.get(_path(report)),
            _put(member, report, people=[str(omar.id)]),
            member.delete(_path(report)),
            member.post(_path(report, "test/")),
        ):
            assert call.status_code == 403
        mia = client_for(make_member(ws, "Mia", projects=[web]))
        Report.objects.filter(pk=report.pk).update(sharing="private")
        assert mia.get(_path(report)).status_code == 404
        guest = client_for(make_member(ws, "Gina", role=5, projects=[web]))
        for client in (guest, client_for(UserFactory())):
            assert client.get(_path(report)).status_code == 403
            assert _put(client, report).status_code == 403
            assert client.post(_path(report, "test/")).status_code == 403

    def test_another_workspace_cannot_be_reached(self, admin, tess, report):
        other = make_workspace("other", tess)
        stranger = make_member(other, "Sam")
        assert admin.get(f"/api/workspaces/other/reports/{report.id}/schedule/").status_code == 404
        path = f"/api/workspaces/other/reports/{report.id}/schedule/"
        assert admin.put(path, {**DAILY, "people": [str(tess.id)]}, format="json").status_code == 404
        response = _put(admin, report, people=[str(stranger.id)])
        assert response.status_code == 400 and response.json()["field"] == "people"

    def test_only_admins_send_outside(self, admin, member, omar, ws, report):
        own = Report.objects.create(workspace=ws, owner=omar, name="His", **DEFINITION)
        assert _put(member, own, people=[str(omar.id)]).status_code == 200
        assert _put(member, own, emails=["books@office.test"], confirms_outside=True).status_code == 403
        response = _put(admin, report, emails=["Books@Office.test"])
        assert response.status_code == 409
        body = response.json()
        assert body["code"] == "outside" and body["emails"] == ["books@office.test"] and body["error"]
        assert not ReportSchedule.objects.filter(report=report).exists()
        saved = _put(admin, report, emails=["Books@Office.test", "books@office.test"], confirms_outside=True)
        assert saved.status_code == 200 and saved.json()["emails"] == ["books@office.test"]

    def test_people_on_the_team_are_not_outside(self, admin, omar, ws, report):
        gina = make_member(ws, "Gina", role=5)
        for person, text in ((omar, "Pick them from the list"), (gina, "guest")):
            response = _put(admin, report, emails=[person.email.upper()], confirms_outside=True)
            assert response.status_code == 400 and response.json()["field"] == "emails"
            assert text in response.json()["error"]

    def test_a_client_contact_gets_only_their_own_client(self, admin, tess, riverside, harbor, report, send):
        ClientContact.objects.create(company=riverside, name="Cleo", email="Cleo@Riverside.test")

        def put(**definition):
            Report.objects.filter(pk=report.pk).update(**{**DEFINITION, **definition})
            return _put(admin, report, emails=["cleo@riverside.test"], confirms_outside=True)

        def only(*companies, op="is"):
            return [{"field": "client", "op": op, "value": [company and str(company.id) for company in companies]}]

        refused = put()
        assert refused.status_code == 400
        assert refused.json()["error"].startswith("cleo@riverside.test is a contact at Riverside.")
        for filters in (only(harbor), only(riverside, harbor), only(riverside, None), only(riverside, op="is_not")):
            assert put(filters=filters).status_code == 400
        # Notes on hours are the team's own
        assert put(filters=only(riverside), groups=[], columns=["note", "minutes"]).status_code == 400
        # A project can be of two clients
        assert put(source="projects", filters=only(riverside), groups=[], columns=["project"]).status_code == 400
        assert put(filters=only(riverside)).status_code == 200
        ReportSchedule.objects.update(next_at=DUE)
        [message] = send()
        assert "Riverside" in _html(message) and "Harbor" not in _html(message)

        # The filter goes away later, by the owner's own hand
        assert admin.patch(f"{REPORTS}{report.id}/", {"definition": DEFINITION}, format="json").status_code == 200
        ReportSchedule.objects.update(next_at=DUE)
        [note] = send()
        assert note.to == [tess.email] and "contact at Riverside" in _html(note)

    def test_a_contact_of_two_clients(self, admin, riverside, harbor, report):
        for company in (riverside, harbor):
            ClientContact.objects.create(company=company, name="Cleo", email="cleo@both.test")
        filters = [{"field": "client", "op": "is", "value": [str(harbor.id)]}]
        Report.objects.filter(pk=report.pk).update(filters=filters)
        assert _put(admin, report, emails=["cleo@both.test"], confirms_outside=True).status_code == 200

    @pytest.fixture
    def cleo(self, riverside):
        user = UserFactory(email="cleo@old.test")
        return ClientContact.objects.create(company=riverside, name="Cleo", email="cleo@old.test", user=user)

    def _only(self, company):
        return [{"field": "client", "op": "is", "value": [str(company.id)]}]

    def test_a_contact_stays_one_with_another_sign_in_address(self, admin, tess, cleo, riverside, report, send):
        cleo.user.email = "Cleo@New.test"
        cleo.user.save()
        for email in ("cleo@old.test", "cleo@new.test"):
            response = _put(admin, report, emails=[email], confirms_outside=True)
            assert response.status_code == 400 and "contact at Riverside" in response.json()["error"]
        # It was fine when it was set up, and she took this address later
        cleo.user.email = "cleo@old.test"
        cleo.user.save()
        _saved(admin, report, emails=["cleo@new.test"], confirms_outside=True)
        cleo.user.email = "cleo@new.test"
        cleo.user.save()
        [note] = send()
        assert note.to == [tess.email] and "contact at Riverside" in _html(note)

    @pytest.mark.parametrize("by_sign_in", [False, True])
    def test_someone_who_is_no_contact_anymore_gets_nothing(
        self, admin, tess, cleo, riverside, report, send, by_sign_in
    ):
        if by_sign_in:
            cleo.user.email = "cleo@new.test"
            cleo.user.save()
        email = cleo.user.email
        Report.objects.filter(pk=report.pk).update(filters=self._only(riverside))
        _saved(admin, report, emails=[email], confirms_outside=True)
        assert [message.to for message in send()] == [[email]]
        path = f"/api/workspaces/northside/clients/{riverside.id}/contacts/{cleo.id}/"
        assert admin.delete(path).status_code in (200, 204)
        ReportSchedule.objects.update(next_at=DUE)
        [note] = send()
        assert note.to == [tess.email]
        assert f"{email} isn&#x27;t a contact at Riverside anymore" in _html(note)
        # Long after, when nothing of her is left
        ClientContact.all_objects.all().delete()
        ReportSchedule.objects.update(next_at=DUE)
        assert [message.to for message in send()] == [[tess.email]]
        # An admin can still say yes, such as for a bookkeeper who left the client
        _saved(admin, report, emails=[email], confirms_outside=True)
        assert [message.to for message in send()] == [[email]]

    def test_a_contact_never_gets_work_that_is_not_shared(self, admin, tess, web, riverside, cleo, report, send):
        shared, hidden = make_issue(web, name="Homepage"), make_issue(web, name="Our mistake")
        give_to_client(shared, riverside)
        give_to_client(hidden, riverside, is_shared=False)
        log_time(hidden, tess, 5, day=date(2026, 11, 5))

        def put(**definition):
            Report.objects.filter(pk=report.pk).update(**{**DEFINITION, "groups": [], **definition})
            return _put(admin, report, emails=[cleo.email], confirms_outside=True)

        only = self._only(riverside)
        work = {"source": "work_items", "date": "", "period": {}, "columns": ["work_item", "is_shared", "person"]}
        is_shared = {"field": "is_shared", "op": "is", "value": True}
        named = {"field": "work_item", "op": "contains", "value": "mistake"}
        for refused in (
            {**work, "filters": only},
            {**work, "filters": [*only, {**is_shared, "value": False}]},
            {"filters": only, "columns": ["work_item", "minutes"]},
            {"filters": only, "columns": ["minutes"], "groups": ["work_item"]},
            {"filters": [*only, named], "columns": ["minutes"]},
        ):
            response = put(**refused)
            assert response.status_code == 400, refused
            assert "shared" in response.json()["error"]
        assert put(**work, filters=[*only, is_shared]).status_code == 200
        ReportSchedule.objects.update(next_at=DUE)
        [message] = send()
        assert "Homepage" in _html(message) and "Our mistake" not in _html(message)
        assert "Our mistake" not in str(message.attachments[0][1])
        # Hours without titles are fine
        assert put(filters=only, columns=["date", "minutes"]).status_code == 200


class TestSending:
    def test_each_person_gets_their_own_numbers(self, admin, tess, omar, report, send):
        _saved(admin, report, people=[str(tess.id), str(omar.id)], emails=["books@office.test"], confirms_outside=True)
        messages = {message.to[0]: _html(message) for message in send()}
        assert set(messages) == {tess.email, omar.email, "books@office.test"}
        assert "Harbor" in messages[tess.email] and "Harbor" in messages["books@office.test"]
        assert "Harbor" not in messages[omar.email] and "You see 1 of 2 projects" in messages[omar.email]
        assert f"/northside/reports/{report.id}" in messages[omar.email]
        assert str(report.id) not in messages["books@office.test"]
        # They can open what they're sent
        assert client_for(omar).get(f"{REPORTS}{report.id}/").status_code == 200

    def test_it_is_sent_once_and_moves_on(self, admin, tess, report, send):
        schedule = _saved(admin, report, people=[str(tess.id)])
        assert len(send()) == 1 and send() == []
        schedule.refresh_from_db()
        assert schedule.next_at == DUE + timedelta(days=1) and schedule.last_sent_at == NOW

    def test_after_an_outage_one_mail(self, admin, tess, report, send):
        schedule = _saved(admin, report, people=[str(tess.id)])
        late = NOW + timedelta(days=12)
        [message] = send(late)
        # About the day it was due
        assert message.subject == "Hours, 1 – 30 November 2026"
        schedule.refresh_from_db()
        assert schedule.next_at == DUE + timedelta(days=13)

    def test_it_waits_until_it_is_due_or_on(self, admin, tess, report, send):
        schedule = _saved(admin, report, people=[str(tess.id)])
        assert send(DUE - timedelta(minutes=1)) == []
        ReportSchedule.objects.filter(pk=schedule.pk).update(state="off")
        assert send() == []

    def test_empty_is_skipped_per_person(self, admin, tess, omar, ws, web, report, send):
        mia = make_member(ws, "Mia")
        people = [str(tess.id), str(mia.id)]
        _saved(admin, report, people=people)
        assert [message.to for message in send()] == [[tess.email]]
        _saved(admin, report, people=people, skips_empty=False)
        messages = {message.to[0]: _html(message) for message in send()}
        assert "Nothing in this period" in messages[mia.email] and "Riverside" in messages[tess.email]

    def test_people_who_left_or_became_guests_get_nothing(self, admin, tess, omar, ws, report, send):
        mia = make_member(ws, "Mia")
        _saved(admin, report, people=[str(tess.id), str(omar.id), str(mia.id)], skips_empty=False)
        ws.workspace_member.filter(member=omar).update(is_active=False)
        ws.workspace_member.filter(member=mia).update(role=5)
        assert [message.to for message in send()] == [[tess.email]]

    def test_someone_can_leave_while_it_is_being_sent(self, admin, tess, omar, ws, report, eager, outbox):
        schedule = _saved(admin, report, people=[str(omar.id)], emails=["books@office.test"], confirms_outside=True)
        ws.workspace_member.filter(member=omar).update(is_active=False)
        send_scheduled_report(str(schedule.id), "2026-12-22", user_id=str(omar.id))
        # Not one of its receivers
        send_scheduled_report(str(schedule.id), "2026-12-22", user_id=str(tess.id))
        send_scheduled_report(str(schedule.id), "2026-12-22", email="other@office.test")
        ws.workspace_member.filter(member=tess).update(role=15)
        send_scheduled_report(str(schedule.id), "2026-12-22", email="books@office.test")
        assert outbox == []

    def test_deleted_report_sends_nothing(self, admin, tess, report, send):
        schedule = _saved(admin, report, people=[str(tess.id)])
        assert admin.delete(f"{REPORTS}{report.id}/").status_code == 204
        assert send() == []
        send_scheduled_report(str(schedule.id), "2026-12-22", user_id=str(tess.id))
        assert send() == []

    def test_one_broken_report_does_not_stop_the_rest(self, admin, ws, tess, report, send):
        broken = Report.objects.create(workspace=ws, owner=tess, name="Broken", **{**DEFINITION, "source": "gone"})
        for each in (broken, report):
            schedule = ReportSchedule.objects.create(
                workspace=ws, report=each, owner=tess, every="day", time=time(9), format="csv", next_at=DUE
            )
            schedule.people.set([tess])
        assert [message.subject for message in send()] == ["Hours, 1 – 30 November 2026"]

    def test_a_workspace_without_reports(self, admin, tess, report, send, monkeypatch):
        _saved(admin, report, people=[str(tess.id)])
        monkeypatch.setattr("plane.utils.reporting.schedule.module_on", lambda slug, key: False)
        assert send() == []

    def test_a_test_goes_only_to_the_person_who_asks(self, admin, tess, omar, report, eager, outbox):
        schedule = _saved(admin, report, people=[str(omar.id)], emails=["books@office.test"], confirms_outside=True)
        before = ReportSchedule.objects.values().get()
        assert admin.post(_path(report, "test/"), {}, format="json").status_code == 202
        assert [message.to for message in outbox] == [[tess.email]]
        assert ReportSchedule.objects.values().get() == before and schedule.next_at == DUE
        # Before it's saved as well
        schedule.delete(soft=False)
        assert admin.post(_path(report, "test/"), {"format": "xlsx"}, format="json").status_code == 202
        assert outbox[-1].to == [tess.email] and outbox[-1].attachments[0][0].endswith(".xlsx")
        assert not ReportSchedule.objects.exists()


class TestOutside:
    @pytest.fixture
    def his(self, ws, omar, web, tess, riverside):
        """A member's report, that an admin sends to an outside address."""
        log_time(make_issue(web), tess, 60, day=date(2026, 11, 3))
        return Report.objects.create(workspace=ws, owner=omar, name="His", **DEFINITION)

    def _change(self, client, report, **changes):
        response = client.patch(f"{REPORTS}{report.id}/", changes, format="json")
        assert response.status_code == 200, response.data

    def _again(self, send):
        ReportSchedule.objects.update(next_at=DUE)
        return send()

    def test_outside_mail_waits_after_someone_else_changes_the_report(self, admin, member, tess, omar, his, send):
        _saved(admin, his, people=[str(omar.id)], emails=["books@office.test"], confirms_outside=True)
        assert {message.to[0] for message in send()} == {omar.email, "books@office.test"}
        by_person = {**DEFINITION, "groups": ["person"]}
        self._change(member, his, definition=by_person)
        assert admin.get(_path(his)).json()["needs_confirming"] is True
        # The report itself says so too, for who opens it
        assert admin.get(f"{REPORTS}{his.id}/").json()["schedule"]["needs_confirming"] is True
        messages = {message.to[0]: _html(message) for message in self._again(send)}
        assert set(messages) == {omar.email, tess.email} and "changed this report since" in messages[tess.email]
        # A new name from the admin says nothing about the change
        self._change(admin, his, name="Still his")
        assert "books@office.test" not in {message.to[0] for message in self._again(send)}
        assert _put(admin, his, emails=["books@office.test"], confirms_outside=True).status_code == 200
        assert [message.to for message in self._again(send)] == [["books@office.test"]]

    def test_a_change_by_its_owner_goes_out(self, admin, his, send):
        _saved(admin, his, emails=["books@office.test"], confirms_outside=True)
        self._change(admin, his, definition={**DEFINITION, "groups": ["person"]})
        assert [message.to for message in send()] == [["books@office.test"]]

    def test_a_change_by_another_admin_waits(self, admin, mona, his, send, tess):
        _saved(admin, his, emails=["books@office.test"], confirms_outside=True)
        self._change(client_for(mona), his, definition={**DEFINITION, "groups": ["person"]})
        assert [message.to for message in send()] == [[tess.email]]

    def test_pausing_asks_nothing_and_turning_it_on_does(self, admin, his, send):
        books = {"emails": ["books@office.test"]}
        _saved(admin, his, **books, confirms_outside=True)
        paused = _put(admin, his, **books, state="off")
        assert paused.status_code == 200 and paused.json()["needs_confirming"] is False
        assert self._again(send) == []
        assert _put(admin, his, **books).json()["code"] == "outside"
        assert ReportSchedule.objects.get().state == "off"
        assert _put(admin, his, **books, confirms_outside=True).status_code == 200
        assert [message.to for message in self._again(send)] == [["books@office.test"]]

    def test_a_change_the_admin_has_not_seen_is_not_confirmed(self, admin, member, his):
        seen = admin.get(f"{REPORTS}{his.id}/").json()["version"]
        self._change(member, his, definition={**DEFINITION, "groups": ["person"]})
        for version in (seen, "", None):
            response = _put(admin, his, emails=["books@office.test"], confirms_outside=True, version=version)
            assert response.status_code == 409 and response.json()["code"] == "changed"
        assert not ReportSchedule.objects.exists()
        # The name is on the email too
        seen = admin.get(f"{REPORTS}{his.id}/").json()["version"]
        self._change(member, his, name="Still his")
        response = _put(admin, his, emails=["books@office.test"], confirms_outside=True, version=seen)
        assert response.status_code == 409 and response.json()["code"] == "changed"
        self._change(member, his, text="For Mondays")
        assert _put(admin, his, emails=["books@office.test"], confirms_outside=True).status_code == 200

    def test_a_name_someone_else_gave_it_waits(self, admin, member, tess, his, send):
        _saved(admin, his, emails=["books@office.test"], confirms_outside=True)
        self._change(member, his, name="Harbor pays 95 an hour")
        assert admin.get(_path(his)).json()["needs_confirming"] is True
        assert [message.to for message in send()] == [[tess.email]]
        # Changing what it counts says nothing about the name
        by_person = {**DEFINITION, "groups": ["person"]}
        self._change(admin, his, definition=by_person, project_id=None)
        assert [message.to for message in self._again(send)] == [[tess.email]]
        self._change(admin, his, name="Hours")
        [message] = self._again(send)
        assert message.to == ["books@office.test"] and message.subject.startswith("Hours, ")

    def test_its_maker_changes_when_it_goes_and_leaves_the_addresses(self, admin, member, tess, omar, his, send):
        books = {"emails": ["books@office.test"]}
        _saved(admin, his, **books, confirms_outside=True)
        later = _put(member, his, **books, time="10:00", people=[str(omar.id)])
        assert later.status_code == 200, later.data
        # It still goes out with the numbers of the admin who agreed
        assert (later.json()["time"], later.json()["owner_name"]) == ("10:00", "Tess Hill")
        assert {message.to[0] for message in self._again(send)} == {omar.email, "books@office.test"}
        assert _put(member, his, **books, state="off").status_code == 200
        assert self._again(send) == []
        assert _put(member, his, **books).json()["needs_confirming"] is False
        assert [message.to for message in self._again(send)] == [["books@office.test"]]
        for emails in (["other@office.test"], ["books@office.test", "other@office.test"]):
            assert _put(member, his, emails=emails, confirms_outside=True).status_code == 403
        # What he changes in the report still waits for the admin, also after he saves this again
        self._change(member, his, definition={**DEFINITION, "groups": ["person"]})
        assert _put(member, his, **books).json()["needs_confirming"] is True
        assert [message.to for message in self._again(send)] == [[tess.email]]

    def test_a_member_cannot_turn_on_what_an_admin_paused(self, admin, member, tess, his, send):
        books = {"emails": ["books@office.test"]}
        _saved(admin, his, **books, confirms_outside=True)
        assert _put(admin, his, **books, state="off").status_code == 200
        assert _put(member, his, **books).json()["needs_confirming"] is True
        assert [message.to for message in self._again(send)] == [[tess.email]]

    def test_a_member_cannot_keep_addresses_nobody_answers_for(self, admin, member, tess, ws, his):
        books = {"emails": ["books@office.test"]}
        _saved(admin, his, **books, confirms_outside=True)
        ws.workspace_member.filter(member=tess).update(role=15)
        assert _put(member, his, **books, time="10:00").status_code == 403

    def test_a_project_someone_else_took_out_waits(self, admin, mona, tess, his, web, send):
        self._change(admin, his, project_id=str(web.id))
        _saved(admin, his, emails=["books@office.test"], confirms_outside=True)
        self._change(client_for(mona), his, project_id=None)
        by_person = {**DEFINITION, "groups": ["person"]}
        self._change(admin, his, definition=by_person)
        assert [message.to for message in send()] == [[tess.email]]
        # Choosing the project as well says what the report counts
        self._change(admin, his, definition=by_person, project_id=None)
        assert [message.to for message in self._again(send)] == [["books@office.test"]]

    def test_outside_mail_stops_when_its_owner_no_longer_sees_all_money(self, admin, mona, tess, omar, ws, his, send):
        _saved(admin, his, people=[str(omar.id)], emails=["books@office.test"], confirms_outside=True)
        ws.workspace_member.filter(member=tess).update(role=15)
        messages = {message.to[0]: _html(message) for message in send()}
        assert set(messages) == {omar.email, tess.email} and "Only people who see all money" in messages[tess.email]
        assert ReportSchedule.objects.get().state == "on"


class TestStopping:
    @pytest.mark.parametrize("change", [{"is_active": False}, {"role": 5}])
    def test_it_stops_when_its_maker_leaves_and_an_admin_takes_over(
        self, admin, mona, tess, omar, member, ws, report, send, change
    ):
        _saved(admin, report, people=[str(omar.id)])
        ws.workspace_member.filter(member=tess).update(**change)
        with mock.patch("plane.utils.reporting.schedule.notify") as notify:
            assert send() == []
        assert [user.id for user in notify.call_args.args[0]] == [mona.id]
        assert notify.call_args.kwargs["text_key"] == "reports.notify.owner_left"
        schedule = ReportSchedule.objects.get()
        assert (schedule.state, schedule.stop_reason, schedule.next_at) == ("stopped", "owner_left", None)
        boss = client_for(mona)
        assert boss.get(REPORTS).json()["stopped"] == [
            {"report_id": str(report.id), "name": "Hours", "owner_name": "Tess Hill"}
        ]
        # He gets it, so he can read it. That doesn't make it his
        assert _put(member, report, people=[str(omar.id)]).status_code == 403
        taken = _put(boss, report, people=[str(omar.id)]).json()
        assert (taken["state"], taken["stop_reason"], taken["owner_name"]) == ("on", "", "Mona Lind")
        assert boss.get(REPORTS).json()["stopped"] == []
        ReportSchedule.objects.update(next_at=DUE)
        assert [message.to for message in send()] == [[omar.email]]

    def test_a_deleted_account(self, admin, mona, tess, omar, report, send):
        _saved(admin, report, people=[str(omar.id)])
        ReportSchedule.objects.update(owner=None)
        assert send() == [] and ReportSchedule.objects.get().state == "stopped"


@pytest.mark.django_db(transaction=True)
def test_two_workers_send_once(ws, tess, report):
    schedule = ReportSchedule.objects.create(
        workspace=ws, report=report, owner=tess, every="day", time=time(9), format="csv", next_at=DUE
    )
    schedule.people.set([tess])
    both = threading.Barrier(2)

    def slow_next_time(*args):
        # Long enough for the other worker to look as well
        clock.sleep(0.5)
        return next_time(*args)

    def work():
        try:
            both.wait(5)
            send_due_reports()
        finally:
            connection.close()

    with (
        mock.patch("plane.utils.reporting.schedule.next_time", slow_next_time),
        mock.patch("plane.bgtasks.report_task.send_scheduled_report.delay") as start,
    ):
        workers = [threading.Thread(target=work) for _ in range(2)]
        for worker in workers:
            worker.start()
        for worker in workers:
            worker.join()
    assert start.call_count == 1
    schedule.refresh_from_db()
    assert schedule.next_at > timezone.now()


@pytest.mark.django_db(transaction=True)
def test_two_admins_save_at_the_same_moment(ws, tess, report):
    mona = make_member(ws, "Mona", "Lind", role=20)
    both, answers = threading.Barrier(2), []

    def slow_next_time(*args):
        # Long enough for the other one to save as well
        clock.sleep(0.5)
        return next_time(*args)

    def save(person):
        try:
            client = client_for(person)
            both.wait(5)
            answers.append(_put(client, report, people=[str(person.id)]).status_code)
        finally:
            connection.close()

    with mock.patch("plane.app.views.reports.next_time", slow_next_time):
        savers = [threading.Thread(target=save, args=(person,)) for person in (tess, mona)]
        for saver in savers:
            saver.start()
        for saver in savers:
            saver.join()
    assert answers == [200, 200]
    # The last one has it, with only their own people
    schedule = ReportSchedule.objects.get()
    assert [person.id for person in schedule.people.all()] == [schedule.owner_id]
