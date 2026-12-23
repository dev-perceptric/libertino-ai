# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Saying yes to time off or sending it back."""

from datetime import date

import pytest
from django.core import mail
from django.db import connection
from django.test.utils import CaptureQueriesContext

from plane.bgtasks.approvals_task import remind_admins
from plane.bgtasks.notify_task import send_record_emails
from plane.db.models import (
    Approval,
    ApprovalStandIn,
    Issue,
    IssueAssignee,
    Notification,
    RecordActivity,
    State,
    TimeOff,
)
from plane.tests.team import BASE, client_for, while_open
from plane.tests.time_off import TODAY, URL, january

pytestmark = [pytest.mark.contract, pytest.mark.django_db]

REQUESTS = f"{URL}requests/"


@pytest.fixture
def lena(off, person):
    return person("Lena Berg")


@pytest.fixture
def marco(person, lena):
    return person("Marco Ruiz", manager=lena)


@pytest.fixture
def send(kind):
    def post(user, first=4, last=8, preset="holiday", **fields):
        data = {"kind_id": str(kind(preset).id), "first_day": str(january(first)), "last_day": str(january(last))}
        return client_for(user).post(REQUESTS, {**data, **fields}, format="json")

    return post


@pytest.fixture
def outbox(monkeypatch, django_capture_on_commit_callbacks):
    """Do something and get the emails it sent."""

    def run(change):
        monkeypatch.setattr(send_record_emails, "delay", send_record_emails)
        mail.outbox.clear()
        with django_capture_on_commit_callbacks(execute=True):
            change()
        return mail.outbox

    return run


def inbox(user):
    return client_for(user).get(f"{BASE}/approvals/").data["results"]


def answer(user, approval_id, state="approved", note=""):
    data = {"ids": [str(approval_id)], "state": state, "note": note}
    return client_for(user).post(f"{BASE}/approvals/decide/", data, format="json")


def waiting_id(row_id):
    return Approval.objects.get(record_id=row_id, state="waiting").id


class TestCard:
    def test_the_manager_gets_it_with_days_left_and_who_else_is_away(
        self, marco, lena, person, send, time_off, holiday
    ):
        holiday()
        for name in ("Nora Lind", "Ivo Kern", "Una Moss", "Bo Falk"):
            time_off(person(name), january(7), january(12))
        time_off(person("Quiet Quinn"), january(7), january(12), state="waiting")
        row_id = send(marco, note="Skiing").data["id"]
        [row] = inbox(lena)
        assert (row["kind"], row["record_id"], row["waits_for"]) == ("time_off", row_id, ["Lena Berg"])
        assert row["card"] == {
            "title_key": "time_off.card.title",
            "params": {"first_day": "2027-01-04", "last_day": "2027-01-08"},
            "url": f"/northside/time-off/?request={row_id}",
            "facts": [
                {"label_key": "time_off.card.kind", "value": {"text_key": "time_off.presets.holiday", "params": {}}},
                {
                    "label_key": "time_off.card.takes",
                    "value": {"text_key": "time_off.amount.days", "params": {"amount": 4.0}},
                },
                {
                    "label_key": "time_off.card.left_after",
                    "value": {"text_key": "time_off.amount.days", "params": {"amount": 26.0}},
                },
                {"label_key": "time_off.card.away_too", "value": "Bo Falk, Ivo Kern, Nora Lind +1"},
                {"label_key": "time_off.card.note", "value": "Skiing"},
            ],
            "warnings": [],
        }

    def test_a_card_with_less(self, marco, lena, send, kind):
        kind("unpaid", name="Unpaid leave", unit="hours")
        send(marco, 4, 4, preset="unpaid", minutes=90)
        [row] = inbox(lena)
        assert (row["card"]["title_key"], row["card"]["params"]) == ("time_off.card.title_day", {"day": "2027-01-04"})
        assert row["card"]["facts"] == [
            {"label_key": "time_off.card.kind", "value": "Unpaid leave"},
            {
                "label_key": "time_off.card.takes",
                "value": {"text_key": "time_off.amount.hours", "params": {"amount": 1.5}},
            },
        ]

    def test_half_a_day(self, marco, lena, send):
        send(marco, 4, 4, first_is_half=True)
        assert inbox(lena)[0]["card"]["title_key"] == "time_off.card.title_half"

    def test_warnings(self, marco, lena, send, time_off, project, kind):
        kind("holiday", per_year=2, carry_limit=0)
        state = State.objects.create(name="Todo", project=project, group="started", color="#000")
        for day in (4, 20):
            issue = Issue.objects.create(name="Homepage", project=project, state=state, target_date=january(day))
            IssueAssignee.objects.create(issue=issue, assignee=marco, project=project)
        send(marco)
        data = {"first_day": "2026-12-21", "last_day": "2026-12-21", "kind_id": str(kind("unpaid").id)}
        client_for(marco).post(REQUESTS, data, format="json")
        over, past = [row["card"]["warnings"] for row in inbox(lena)]
        assert over == [
            {"text_key": "time_off.card.over", "params": {"amount": 3.0}},
            {"text_key": "time_off.card.work_due", "params": {"count": 1}},
        ]
        assert past == [{"text_key": "time_off.card.past", "params": {}}]

    def test_an_inbox_of_fifty_costs_the_same_queries_as_one_of_five(
        self, ws, admin, person, send, holiday, django_assert_num_queries
    ):
        holiday()
        for _ in range(5):
            send(person())
        address = f"{BASE}/approvals/?limit=200"
        assert admin.get(address).data["total"] == 5
        with CaptureQueriesContext(connection) as few:
            admin.get(address)
        expected = len(few)
        for _ in range(45):
            send(person())
        # The first look opens the year of everyone who's new
        admin.get(address)
        with django_assert_num_queries(expected):
            assert len(admin.get(address).data["results"]) == 50

    def test_the_number_in_the_top_bar_does_not_count_days(self, marco, lena, send, django_assert_max_num_queries):
        """It's asked for on every page."""
        for day in (4, 5, 6):
            send(marco, day, day)
        client = client_for(lena)
        with django_assert_max_num_queries(8):
            assert client.get(f"{BASE}/approvals/count/").data == {"count": 3, "is_used": True}


class TestAnswer:
    def test_approve_and_the_person_hears_it_in_the_app_and_by_email(self, marco, lena, send, outbox):
        row_id = send(marco).data["id"]
        emails = outbox(lambda: answer(lena, waiting_id(row_id)))
        assert [(message.to, message.subject) for message in emails] == [([marco.email], "Lena Berg said yes")]
        assert Notification.objects.get(receiver=marco).data["text_key"] == "approvals.notify.approved"
        row = client_for(marco).get(f"{REQUESTS}{row_id}/").data
        assert (row["state"], row["approved_as"], row["waits_for"]) == ("approved", "answer", [])
        assert (row["answer"]["by"], row["answer"]["note"]) == ("Lena Berg", "")
        assert row["can"]["cancel"] is True
        assert list(
            RecordActivity.objects.filter(record_id=row_id).order_by("created_at").values_list("verb", "actor")
        ) == [("created", marco.id), ("approved", lena.id)]

    def test_send_back_needs_a_note_and_can_be_sent_again(self, marco, lena, send):
        row_id = send(marco).data["id"]
        response = answer(lena, waiting_id(row_id), "sent_back")
        assert (response.status_code, response.data["failed"][0]["code"]) == (400, "note_needed")
        answer(lena, waiting_id(row_id), "sent_back", "Could you start on Wednesday?")
        row = client_for(marco).get(f"{REQUESTS}{row_id}/").data
        assert (row["state"], row["answer"]["note"]) == ("sent_back", "Could you start on Wednesday?")
        assert (row["can"]["change"], row["can"]["withdraw"]) == (True, False)
        response = client_for(marco).patch(f"{REQUESTS}{row_id}/", {"first_day": "2027-01-06"}, format="json")
        assert (response.data["state"], response.data["answer"]) == ("waiting", None)
        assert len(inbox(lena)) == 1

    def test_send_it_again_as_it_was(self, marco, lena, send):
        row_id = send(marco).data["id"]
        answer(lena, waiting_id(row_id), "sent_back", "Are you sure?")
        response = client_for(marco).patch(f"{REQUESTS}{row_id}/", {}, format="json")
        assert (response.status_code, response.data["state"]) == (200, "waiting")

    def test_the_old_card_cannot_approve_changed_days(self, marco, lena, send):
        row_id = send(marco).data["id"]
        old = waiting_id(row_id)
        client_for(marco).patch(f"{REQUESTS}{row_id}/", {"last_day": "2027-01-15"}, format="json")
        response = answer(lena, old)
        assert (response.status_code, response.data["error"]) == (409, "Marco Ruiz took it back.")
        assert TimeOff.objects.get().state == "waiting"
        assert answer(lena, waiting_id(row_id)).status_code == 200

    @pytest.mark.django_db(transaction=True)
    def test_changing_while_it_is_being_approved(self, marco, lena, send):
        row_id = send(marco).data["id"]
        approval_id = waiting_id(row_id)
        client = client_for(marco)
        yes, change = while_open(
            lambda: answer(lena, approval_id),
            lambda: client.patch(f"{REQUESTS}{row_id}/", {"last_day": "2027-01-15"}, format="json"),
        )
        assert (yes.status_code, change.status_code) == (200, 409)
        assert change.data["error"] == "Lena Berg already approved it."
        row = TimeOff.objects.get()
        assert (row.state, row.last_day) == ("approved", january(8))

    @pytest.mark.django_db(transaction=True)
    def test_approving_while_it_is_being_changed(self, marco, lena, send):
        row_id = send(marco).data["id"]
        approval_id, client = waiting_id(row_id), client_for(marco)
        change, yes = while_open(
            lambda: client.patch(f"{REQUESTS}{row_id}/", {"last_day": "2027-01-15"}, format="json"),
            lambda: answer(lena, approval_id),
        )
        assert (change.status_code, yes.status_code) == (200, 409)
        assert TimeOff.objects.get().state == "waiting"

    @pytest.mark.django_db(transaction=True)
    def test_two_approvers_leave_one_answer(self, ws, marco, lena, send):
        row_id = send(marco).data["id"]
        approval_id = waiting_id(row_id)
        yes, no = while_open(
            lambda: answer(ws.owner, approval_id), lambda: answer(lena, approval_id, "sent_back", "Too long")
        )
        assert (yes.status_code, no.status_code) == (200, 409)
        assert no.data["error"] == "Tess Hill already approved it."
        assert TimeOff.objects.get().state == "approved"

    def test_a_stand_in_decides(self, ws, marco, lena, person, send):
        nora = person("Nora Lind")
        ApprovalStandIn.objects.create(workspace=ws, person=lena, stand_in=nora, first_day=TODAY, last_day=TODAY)
        row_id = send(marco).data["id"]
        assert [row["record_id"] for row in inbox(nora)] == [row_id]
        assert answer(nora, waiting_id(row_id)).status_code == 200

    def test_after_three_days_the_admins_hear_it(self, ws, marco, lena, send, clock):
        send(marco)
        clock(2026, 12, 26, 13)
        remind_admins()
        [row] = Notification.objects.filter(receiver=ws.owner)
        assert row.data["text_key"] == "approvals.notify.late"
        assert row.data["params"]["title_key"] == "time_off.card.title"

    def test_no_answer_never_becomes_a_yes(self, marco, lena, send, clock):
        send(marco)
        clock(2027, 1, 22, 12)
        remind_admins()
        assert TimeOff.objects.get().state == "waiting"

    def test_days_taken_in_the_meantime_are_not_approved_twice(self, ws, marco, lena, send, time_off):
        """They called in sick on days that were still waiting."""
        row_id = send(marco).data["id"]
        time_off(marco, january(4), january(5), preset="sick")
        response = answer(lena, waiting_id(row_id))
        assert (response.status_code, response.data["error"]) == (
            400,
            "Marco Ruiz has other time off on those days by now. Send it back, so they can pick other days.",
        )
        assert TimeOff.objects.get(pk=row_id).state == "waiting"

    def test_an_open_sick_day_ends_where_approved_days_begin(self, marco, lena, send, time_off, clock):
        time_off(marco, date(2026, 12, 21), preset="sick")
        row_id = send(marco).data["id"]
        clock(2027, 1, 5, 12)
        assert answer(lena, waiting_id(row_id)).status_code == 200

    def test_a_waiting_request_of_an_archived_kind_can_still_be_approved(self, ws, marco, lena, send, kind):
        row_id = send(marco).data["id"]
        kind("holiday", archived_at=ws.created_at)
        assert answer(lena, waiting_id(row_id)).status_code == 200
        assert client_for(marco).get(f"{REQUESTS}{row_id}/").data["state"] == "approved"


class TestAlone:
    def test_the_only_admin_is_approved_and_marked_alone(self, ws, off, send):
        response = send(ws.owner)
        assert (response.data["state"], response.data["approved_as"]) == ("approved", "alone")
        assert response.data["answer"] is None
        assert not Notification.objects.exists()

    def test_with_a_second_admin_it_waits(self, ws, off, person, send):
        person("Nora Lind", role=20)
        response = send(ws.owner)
        assert (response.data["state"], response.data["waits_for"]) == ("waiting", ["Nora Lind"])

    def test_nobody_approves_their_own(self, ws, off, person, send):
        nora = person("Nora Lind", role=20)
        row_id = send(nora).data["id"]
        assert client_for(nora).get(f"{REQUESTS}{row_id}/").data["can"]["decide"] is False
        assert answer(nora, waiting_id(row_id)).status_code == 403


class TestNoNeed:
    def test_a_kind_without_approval_tells_the_manager(self, marco, lena, send, kind, outbox):
        kind("unpaid", needs_approval=False)
        emails = outbox(lambda: send(marco, preset="unpaid"))
        row = TimeOff.objects.get()
        assert (row.state, row.approved_as) == ("approved", "no_need")
        assert not Approval.objects.exists()
        [message] = Notification.objects.filter(receiver=lena)
        assert message.data["text_key"] == "time_off.notify.no_need"
        days = {"first_day": "2027-01-04", "last_day": "2027-01-08", "span": "days"}
        assert message.data["params"] == {"name": "Marco Ruiz", **days}
        [email] = emails
        assert email.subject == "Marco Ruiz is away from January 4, 2027 until January 8, 2027"

    def test_working_elsewhere_has_its_own_text(self, marco, lena, send):
        send(marco, preset="elsewhere")
        [message] = Notification.objects.filter(receiver=lena)
        assert message.data["text_key"] == "time_off.notify.elsewhere"

    def test_without_a_manager_the_admins_hear_it(self, ws, lena, send):
        send(lena, preset="elsewhere")
        assert Notification.objects.get().receiver == ws.owner


class TestPrivacy:
    def test_the_title_and_the_emails_name_no_kind(self, ws, marco, lena, send, kind, outbox, clock):
        kind("holiday", name="CANARY-KIND")
        emails = [*outbox(lambda: send(marco, note="CANARY-NOTE"))]
        approval = Approval.objects.get()
        emails += outbox(lambda: answer(lena, approval.id))
        emails += outbox(lambda: client_for(marco).post(f"{REQUESTS}{approval.record_id}/cancel/"))
        send(marco)
        clock(2026, 12, 27, 12)
        emails += outbox(remind_admins)
        assert len(emails) == 4
        told = [message.data for message in Notification.objects.all()]
        everything = str([(message.subject, message.body, message.alternatives) for message in emails]) + str(told)
        assert "CANARY" not in everything
