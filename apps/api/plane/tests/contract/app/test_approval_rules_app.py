# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Who may say yes, what happens when they do, and two people doing it at the same moment."""

from datetime import date, datetime, timedelta, timezone
from threading import Barrier, Thread

import pytest
from django.core import mail
from django.db import connection, transaction

from plane.bgtasks.notify_task import send_record_emails
from plane.db.models import Approval, ApprovalSetting, ApprovalStandIn, Notification
from plane.tests.approval_kinds import OTHER_PATH, PATH, make_sticky
from plane.tests.team import member_of, while_open
from plane.utils import registry
from plane.utils.approvals import (
    AlreadyDecided,
    ApprovalError,
    NotAllowed,
    NoteNeeded,
    approvers_for,
    ask,
    decide,
    kinds,
    manages,
    withdraw,
)

pytestmark = [pytest.mark.contract, pytest.mark.django_db]

TODAY = date(2026, 12, 22)


@pytest.fixture(autouse=True)
def sticky_kinds(monkeypatch):
    monkeypatch.setattr(registry, "APPROVAL_KINDS", [PATH, OTHER_PATH])


@pytest.fixture
def noon(monkeypatch):
    """It's noon in London."""
    monkeypatch.setattr("django.utils.timezone.now", lambda: datetime(2026, 12, 22, 12, tzinfo=timezone.utc))


@pytest.fixture
def asks(ws):
    """Stickies ask for approval in this workspace."""
    return ApprovalSetting.objects.create(workspace=ws, kind="sticky", is_on=True)


@pytest.fixture
def tess(ws):
    return ws.owner


@pytest.fixture
def lena(person):
    return person("Lena Berg")


@pytest.fixture
def marco(person, lena):
    """Lena is his manager."""
    return person("Marco Ruiz", manager=lena)


@pytest.fixture
def request_of(ws, asks):
    """A sticky of someone that waits for a yes."""

    def make(user, kind="sticky", **fields):
        sticky = make_sticky(user, ws, **fields)
        with transaction.atomic():
            ask(kind, sticky, person=user, workspace=ws)
        return sticky

    return make


@pytest.fixture
def away(ws):
    def add(user, stand_in, first=TODAY, last=TODAY):
        return ApprovalStandIn.objects.create(
            workspace=ws, person=user, stand_in=stand_in, first_day=first, last_day=last
        )

    return add


def names(users):
    return [user.first_name for user in users]


def state_of(sticky):
    return Approval.objects.filter(record_id=sticky.pk).latest("created_at").state


def test_nothing_is_registered_yet():
    """The modules bring their own kinds. This one only knows the ones of the tests."""
    assert set(kinds()) == {"sticky", "strict_sticky"}
    with pytest.raises(KeyError):
        kinds()["time_off"]


class TestAsk:
    def test_off_means_no_approval(self, ws, marco):
        sticky = make_sticky(marco, ws)
        assert ask("sticky", sticky, person=marco, workspace=ws) is None
        ApprovalSetting.objects.create(workspace=ws, kind="sticky", is_on=False)
        assert ask("sticky", sticky, person=marco, workspace=ws) is None
        sticky.refresh_from_db()
        assert (Approval.objects.count(), Notification.objects.count(), sticky.name) == (0, 0, "new")

    def test_a_kind_without_a_switch_always_asks(self, ws, marco):
        assert ask("strict_sticky", make_sticky(marco, ws), person=marco, workspace=ws).state == "waiting"

    def test_asking_again_while_it_waits_changes_nothing(self, ws, marco, request_of):
        sticky = request_of(marco)
        again = ask("sticky", sticky, person=marco, workspace=ws)
        assert again == Approval.objects.get()
        assert Notification.objects.count() == 1

    def test_the_named_approver_is_kept(self, tess, marco, request_of):
        request_of(marco, logo_props={"approver": str(tess.id)})
        assert Approval.objects.get().approver == tess

    def test_the_approvers_hear_about_it(self, ws, marco, lena, asks, monkeypatch, django_capture_on_commit_callbacks):
        monkeypatch.setattr(send_record_emails, "delay", send_record_emails)
        with django_capture_on_commit_callbacks(execute=True):
            ask("sticky", make_sticky(marco, ws), person=marco, workspace=ws)
        row = Notification.objects.get()
        assert (row.receiver, row.sender) == (lena, "module:time")
        assert row.data == {
            "text_key": "approvals.notify.asked",
            "params": {"name": "Marco Ruiz", "note": "", "title_key": "sticky.title", "title_params": {"days": 3}},
            "url": "/northside/approvals/",
        }
        [message] = mail.outbox
        assert (message.to, message.subject) == ([lena.email], "Marco Ruiz is waiting for your answer")
        assert "There's something to approve in Northside. Say yes, or send it back with a note." in message.body

    @pytest.mark.django_db(transaction=True)
    def test_outside_a_transaction_raises(self, ws, marco, asks):
        with pytest.raises(RuntimeError):
            ask("sticky", make_sticky(marco, ws), person=marco, workspace=ws)


@pytest.mark.usefixtures("noon")
class TestApprovers:
    def test_order_manager_first_admins(self, ws, tess, lena, marco, person):
        """``first`` is who the record names, such as the owner of a budget. The manager comes before them."""
        nora, bo = person("Nora Lind", role=20), person("Bo Falk")
        assert names(approvers_for(marco, ws, first=nora)) == ["Lena"]
        assert names(approvers_for(bo, ws, first=lena)) == ["Lena"]
        assert names(approvers_for(marco, ws)) == ["Lena"]
        assert sorted(names(approvers_for(lena, ws))) == ["Nora", "Tess"]
        assert names(approvers_for(tess, ws)) == ["Nora"]
        # Their own name in front doesn't count
        assert names(approvers_for(marco, ws, first=marco)) == ["Lena"]

    @pytest.mark.parametrize("change", ["left", "guest", "closed"])
    def test_a_manager_who_left_or_became_a_guest_is_skipped(self, ws, tess, lena, marco, request_of, change):
        sticky = request_of(marco)
        member = member_of(ws, lena)
        if change == "left":
            member.is_active = False
        elif change == "guest":
            member.role = 5
        else:
            lena.is_active = False
            lena.save()
        member.save()
        assert names(approvers_for(marco, ws)) == ["Tess"]
        with pytest.raises(NotAllowed):
            decide("sticky", sticky.pk, by=lena, state="approved")
        assert decide("sticky", sticky.pk, by=tess, state="approved").decided_by == tess

    def test_someone_of_another_workspace_is_no_approver(self, ws, other_ws, marco, lena):
        assert names(approvers_for(marco, ws, first=other_ws.owner)) == ["Lena"]
        member_of(ws, marco).__class__.objects.filter(member=marco).update(manager=other_ws.owner)
        assert names(approvers_for(marco, ws)) == ["Tess"]

    def test_stand_in_decides_while_the_approver_is_away(self, ws, lena, marco, person, away):
        nora = person("Nora Lind")
        row = away(lena, nora, TODAY - timedelta(days=1), TODAY)
        for first, last, who in (
            (TODAY - timedelta(days=1), TODAY, "Nora"),
            (TODAY, TODAY + timedelta(days=1), "Nora"),
            (TODAY - timedelta(days=3), TODAY - timedelta(days=1), "Lena"),
            (TODAY + timedelta(days=1), TODAY + timedelta(days=3), "Lena"),
        ):
            row.first_day, row.last_day = first, last
            row.save()
            assert names(approvers_for(marco, ws)) == [who]

    def test_the_day_is_the_one_where_the_approver_is(self, ws, lena, marco, person, away):
        """At noon in London it's the 23rd already on Kiritimati."""
        away(lena, person("Nora Lind"), TODAY + timedelta(days=1), TODAY + timedelta(days=1))
        assert names(approvers_for(marco, ws)) == ["Lena"]
        lena.user_timezone = "Pacific/Kiritimati"
        lena.save()
        assert names(approvers_for(marco, ws)) == ["Nora"]

    def test_the_approver_may_still_decide_while_away(self, lena, marco, person, away, request_of):
        nora = person("Nora Lind")
        away(lena, nora)
        decide("sticky", request_of(marco).pk, by=lena, state="approved")
        decide("sticky", request_of(marco).pk, by=nora, state="approved")

    def test_stand_in_is_the_person_who_asked(self, ws, lena, marco, away):
        away(lena, marco)
        assert names(approvers_for(marco, ws)) == ["Tess"]

    def test_one_more_stand_in_is_followed(self, ws, lena, marco, person, away):
        nora, ivo = person("Nora Lind"), person("Ivo Kern")
        away(lena, nora)
        away(nora, ivo)
        assert names(approvers_for(marco, ws)) == ["Ivo"]
        away(ivo, person("Una Moss"))
        assert names(approvers_for(marco, ws)) == ["Tess"]

    def test_two_away_standing_in_for_each_other_ends_at_the_admins(self, ws, tess, lena, marco, person, away):
        nora = person("Nora Lind")
        away(lena, nora)
        away(nora, lena)
        assert names(approvers_for(marco, ws)) == ["Tess"]
        # The admin is away too, with nobody who can stand in. Better them than nobody
        away(tess, lena)
        assert names(approvers_for(marco, ws)) == ["Tess"]

    def test_manages(self, ws, other_ws, tess, lena, marco, person, away):
        nora = person("Nora Lind")
        assert manages(lena, marco.id, "northside")
        assert not manages(nora, marco.id, "northside")
        assert not manages(tess, marco.id, "northside")
        assert not manages(marco, lena.id, "northside")
        assert not manages(lena, marco.id, "southside")
        away(lena, nora)
        assert manages(lena, marco.id, "northside") and manages(nora, str(marco.id), "northside")

    def test_queries_stay_the_same_for_a_large_team(self, ws, marco, person, away, lena, django_assert_max_num_queries):
        away(lena, person("Nora Lind"))
        for _ in range(5):
            person(role=20)
        with django_assert_max_num_queries(2):
            approvers_for(marco, ws)


class TestDecide:
    def test_yes_reaches_the_record_and_the_person(self, ws, lena, marco, request_of):
        sticky = request_of(marco)
        approval = decide("sticky", sticky.pk, by=lena, state="approved")
        assert (approval.state, approval.decided_by, approval.decided_at is None) == ("approved", lena, False)
        sticky.refresh_from_db()
        assert sticky.name == "new, approved"
        row = Notification.objects.get(receiver=marco)
        assert row.data["text_key"] == "approvals.notify.approved"
        assert row.data["params"]["name"] == "Lena Berg"
        assert row.data["url"] == f"/northside/stickies/{sticky.pk}/"

    def test_sending_back_needs_a_note(self, lena, marco, request_of):
        sticky = request_of(marco)
        for note in ("", "  "):
            with pytest.raises(NoteNeeded) as error:
                decide("sticky", sticky.pk, by=lena, state="sent_back", note=note)
            assert (error.value.status, str(error.value)) == (400, "Add a note, so they know what to change.")
        assert state_of(sticky) == "waiting"
        assert decide("sticky", sticky.pk, by=lena, state="sent_back", note=" Too long ").note == "Too long"
        sticky.refresh_from_db()
        assert (sticky.name, sticky.description_html) == ("new, sent_back", "Too long")
        row = Notification.objects.get(receiver=marco)
        assert (row.data["text_key"], row.data["params"]["note"]) == ("approvals.notify.sent_back", "Too long")

    @pytest.mark.parametrize("role", [15, 20])
    def test_nobody_approves_their_own(self, tess, person, request_of, role):
        user = person("Nora Lind", role=role)
        sticky = request_of(user)
        with pytest.raises(NotAllowed) as error:
            decide("sticky", sticky.pk, by=user, state="approved")
        assert (error.value.status, str(error.value)) == (403, "Someone else decides this one.")
        assert state_of(sticky) == "waiting"

    def test_others_decide_only_what_is_theirs(self, other_ws, tess, lena, marco, person, request_of):
        """A colleague, someone's manager for another person, a guest and another workspace's admin can't."""
        nora, guest = person("Nora Lind"), person(role=5)
        person("Ivo Kern", manager=nora)
        sticky = request_of(marco)
        for user in (nora, guest, other_ws.owner):
            with pytest.raises(NotAllowed):
                decide("sticky", sticky.pk, by=user, state="approved")
        # Any admin may, also when the manager was asked
        assert decide("sticky", sticky.pk, by=tess, state="approved").decided_by == tess

    def test_the_only_admin_approves_their_own(self, tess, marco, request_of):
        sticky = request_of(tess)
        assert state_of(sticky) == "waiting"
        assert decide("sticky", sticky.pk, by=tess, state="approved").state == "approved"

    def test_alone_can_mean_yes_at_once(self, tess, person, request_of):
        sticky = request_of(tess, kind="strict_sticky")
        sticky.refresh_from_db()
        approval = Approval.objects.get()
        assert (approval.state, approval.decided_by, sticky.name) == ("approved", tess, "new, approved")
        assert approval.decided_at
        assert not Notification.objects.exists()
        # Not once there's a second admin
        person(role=20)
        assert state_of(request_of(tess, kind="strict_sticky")) == "waiting"

    def test_second_decision_is_told_who_decided(self, tess, lena, marco, request_of):
        sticky = request_of(marco)
        decide("sticky", sticky.pk, by=tess, state="approved")
        with pytest.raises(AlreadyDecided) as error:
            decide("sticky", sticky.pk, by=lena, state="sent_back", note="No")
        assert (error.value.status, str(error.value)) == (409, "Tess Hill already approved it.")
        sticky = request_of(marco)
        decide("sticky", sticky.pk, by=tess, state="sent_back", note="No")
        with pytest.raises(AlreadyDecided, match="Tess Hill already sent it back."):
            decide("sticky", sticky.pk, by=lena, state="approved")
        sticky = request_of(marco)
        withdraw("sticky", sticky.pk, by=marco)
        with pytest.raises(AlreadyDecided, match="Marco Ruiz took it back."):
            decide("sticky", sticky.pk, by=lena, state="approved")

    @pytest.mark.django_db(transaction=True)
    def test_two_at_once_leave_one_decision(self, tess, lena, marco, request_of):
        sticky = request_of(marco)
        start, results = Barrier(2), []

        def work(user, state):
            try:
                start.wait(timeout=30)
                decide("sticky", sticky.pk, by=user, state=state, note="Look")
                results.append("decided")
            except Exception as error:
                results.append(type(error).__name__)
            finally:
                connection.close()

        threads = [Thread(target=work, args=args) for args in ((tess, "approved"), (lena, "sent_back"))]
        for thread in threads:
            thread.start()
        for thread in threads:
            thread.join(timeout=60)
        assert sorted(results) == ["AlreadyDecided", "decided"]
        sticky.refresh_from_db()
        # The record heard it once, and agrees with the approval
        assert sticky.name == f"new, {Approval.objects.get().state}"
        assert Notification.objects.filter(receiver=marco).count() == 1

    @pytest.mark.django_db(transaction=True)
    def test_the_second_of_two_at_once_is_told_who_decided(self, tess, lena, marco, request_of):
        sticky = request_of(marco)
        _, error = while_open(
            lambda: decide("sticky", sticky.pk, by=tess, state="approved"),
            lambda: decide("sticky", sticky.pk, by=lena, state="sent_back", note="No"),
        )
        assert isinstance(error, AlreadyDecided)
        assert str(error) == "Tess Hill already approved it."

    @pytest.mark.django_db(transaction=True)
    def test_asked_twice_at_once_waits_once(self, ws, marco, asks):
        sticky, start, results = make_sticky(marco, ws), Barrier(2), []

        def work():
            try:
                start.wait(timeout=30)
                with transaction.atomic():
                    results.append(ask("sticky", sticky, person=marco, workspace=ws).id)
            except Exception as error:
                results.append(error)
            finally:
                connection.close()

        threads = [Thread(target=work) for _ in range(2)]
        for thread in threads:
            thread.start()
        for thread in threads:
            thread.join(timeout=60)
        assert results == [Approval.objects.get().id] * 2
        assert Notification.objects.count() == 1

    def test_a_kind_can_refuse(self, lena, marco, request_of):
        sticky = request_of(marco, color="stuck")
        with pytest.raises(ApprovalError, match="There are only 2 days left."):
            decide("sticky", sticky.pk, by=lena, state="approved")
        sticky.refresh_from_db()
        assert (state_of(sticky), sticky.name) == ("waiting", "new")
        assert not Notification.objects.filter(receiver=marco).exists()

    def test_turning_off_decides_nothing(self, ws, lena, marco, asks, request_of):
        sticky = request_of(marco)
        asks.is_on = False
        asks.save()
        assert state_of(sticky) == "waiting"
        assert ask("sticky", make_sticky(marco, ws), person=marco, workspace=ws) is None
        # Someone edits what still waits, so the module asks again
        assert ask("sticky", sticky, person=marco, workspace=ws) == Approval.objects.get(record_id=sticky.pk)
        assert decide("sticky", sticky.pk, by=lena, state="approved").state == "approved"

    def test_asked_again_after_sent_back_keeps_both(self, ws, lena, marco, request_of):
        sticky = request_of(marco)
        decide("sticky", sticky.pk, by=lena, state="sent_back", note="Shorter")
        ask("sticky", sticky, person=marco, workspace=ws)
        assert list(Approval.objects.order_by("created_at").values_list("state", "note")) == [
            ("sent_back", "Shorter"),
            ("waiting", ""),
        ]
        decide("sticky", sticky.pk, by=lena, state="approved")
        assert list(Approval.objects.order_by("created_at").values_list("state", flat=True)) == [
            "sent_back",
            "approved",
        ]

    def test_missing_or_deleted_records_are_gone(self, ws, lena, marco, request_of):
        with pytest.raises(Approval.DoesNotExist):
            decide("sticky", ws.id, by=lena, state="approved")
        sticky = request_of(marco)
        sticky.delete()
        with pytest.raises(Approval.DoesNotExist):
            decide("sticky", sticky.pk, by=lena, state="approved")
        assert state_of(sticky) == "waiting"

    @pytest.mark.parametrize("state", ["waiting", "withdrawn", "x"])
    def test_only_yes_or_back_is_a_decision(self, lena, marco, request_of, state):
        with pytest.raises(ValueError):
            decide("sticky", request_of(marco).pk, by=lena, state=state)

    def test_withdraw_is_for_the_person_only(self, tess, lena, marco, request_of):
        sticky = request_of(marco)
        for user in (tess, lena):
            with pytest.raises(NotAllowed):
                withdraw("sticky", sticky.pk, by=user)
        withdraw("sticky", sticky.pk, by=marco)
        sticky.refresh_from_db()
        assert (state_of(sticky), sticky.name) == ("withdrawn", "new, withdrawn")
        assert not Notification.objects.filter(receiver=marco).exists()
        with pytest.raises(AlreadyDecided):
            withdraw("sticky", sticky.pk, by=marco)
