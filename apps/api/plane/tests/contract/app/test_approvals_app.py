# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""The approval inbox, its settings, managers and stand-ins, for every role and across workspaces."""

from datetime import date, timedelta
from uuid import uuid4

import pytest
from django.core import mail
from django.db import transaction
from django.utils import timezone

from plane.bgtasks.approvals_task import remind_admins
from plane.bgtasks.notify_task import send_record_emails
from plane.db.models import (
    Approval,
    ApprovalSetting,
    ApprovalStandIn,
    Notification,
    RecordActivity,
    WorkspaceMember,
)
from plane.tests.approval_kinds import OTHER_PATH, PATH, make_sticky
from plane.tests.team import BASE, OTHER, client_for, member_of
from plane.utils import registry
from plane.utils.approvals import ask, decide
from plane.utils.client_portal import person_name
from plane.utils.modules import turn_off, turn_on

pytestmark = [pytest.mark.contract, pytest.mark.django_db]

URL = f"{BASE}/approvals/"
COUNT = f"{URL}count/"
DECIDE = f"{URL}decide/"
SETTINGS = f"{BASE}/approval-settings/"
STAND_IN = f"{BASE}/approval-stand-in/"


@pytest.fixture(autouse=True)
def sticky_kinds(monkeypatch):
    monkeypatch.setattr(registry, "APPROVAL_KINDS", [PATH, OTHER_PATH])


@pytest.fixture
def asks(ws):
    return ApprovalSetting.objects.create(workspace=ws, kind="sticky", is_on=True)


@pytest.fixture
def lena(person):
    return person("Lena Berg")


@pytest.fixture
def marco(person, lena):
    return person("Marco Ruiz", manager=lena)


@pytest.fixture
def waits(ws, asks):
    """An approval that waits. ``days`` is how long it has."""

    def make(user, days=0, kind="sticky", workspace=ws, **fields):
        sticky = make_sticky(user, workspace, **fields)
        with transaction.atomic():
            approval = ask(kind, sticky, person=user, workspace=workspace)
        if days:
            asked = timezone.now() - timedelta(days=days, minutes=1)
            Approval.objects.filter(pk=approval.pk).update(created_at=asked)
        approval.sticky = sticky
        return approval

    return make


def ids(client, scope="mine", **query):
    response = client.get(URL, {"scope": scope, **query})
    assert response.status_code == 200
    assert response.data["total"] >= len(response.data["results"])
    return [row["id"] for row in response.data["results"]]


def count(client):
    return client.get(COUNT).data["count"]


def answer(client, approvals, state="approved", note="", **more):
    data = {"ids": [str(row.id) for row in approvals], "state": state, "note": note, **more}
    return client.post(DECIDE, data, format="json")


class TestInbox:
    def test_a_row_has_what_the_screen_needs(self, lena, marco, waits):
        approval = waits(marco)
        response = client_for(lena).get(URL)
        assert response.data == {
            "total": 1,
            "results": [
                {
                    "id": str(approval.id),
                    "kind": "sticky",
                    "record_id": str(approval.sticky.id),
                    "asked_at": approval.created_at,
                    "is_late": False,
                    "person": {"id": str(marco.id), "name": "Marco Ruiz", "avatar_url": marco.avatar_url},
                    "waits_for": ["Lena Berg"],
                    "card": {
                        "title_key": "sticky.title",
                        "params": {"days": 3},
                        "url": f"/northside/stickies/{approval.sticky.id}/",
                        # Made for the one who reads it
                        "facts": [{"label_key": "sticky.reader", "value": str(lena.id)}],
                        "warnings": [],
                    },
                    # Only for records that can change while they wait
                    "version": "",
                }
            ],
        }

    def test_inbox_has_what_waits_for_me(self, admin, lena, marco, person, waits):
        first, second = waits(marco), waits(marco)
        assert ids(client_for(lena)) == [str(first.id), str(second.id)]
        for client in (client_for(marco), client_for(person("Nora Lind")), admin):
            assert ids(client) == []
            assert count(client) == 0
        assert count(client_for(lena)) == 2

    def test_admin_sees_everyones_and_a_member_does_not(self, admin, lena, marco, waits):
        approval = waits(marco)
        assert ids(admin, "all") == [str(approval.id)]
        response = client_for(lena).get(URL, {"scope": "all"})
        assert (response.status_code, response.data) == (403, {"error": "Only admins see everyone's approvals."})
        assert admin.get(URL, {"scope": "x"}).status_code == 400

    def test_who_stands_in_finds_it_too(self, ws, lena, marco, person, waits):
        nora = person("Nora Lind")
        approval = waits(marco)
        today = timezone.now().date()
        ApprovalStandIn.objects.create(
            workspace=ws,
            person=lena,
            stand_in=nora,
            first_day=today - timedelta(days=1),
            last_day=today + timedelta(days=1),
        )
        assert ids(client_for(nora)) == [str(approval.id)]
        assert client_for(nora).get(URL).data["results"][0]["waits_for"] == ["Nora Lind"]
        assert ids(client_for(lena)) == []

    def test_old_requests_reach_admins(
        self, ws, admin, lena, marco, waits, monkeypatch, django_capture_on_commit_callbacks
    ):
        monkeypatch.setattr(send_record_emails, "delay", send_record_emails)
        waits(marco, days=2)
        old = waits(marco, days=3)
        assert ids(admin) == [str(old.id)]
        assert admin.get(URL).data["results"][0]["is_late"] is True
        assert count(admin) == 1

        Notification.objects.all().delete()
        with django_capture_on_commit_callbacks(execute=True):
            remind_admins()
        row = Notification.objects.get()
        assert row.receiver == ws.owner
        assert row.data["text_key"] == "approvals.notify.late"
        assert row.data["params"] == {"name": "Marco Ruiz", "title_key": "sticky.title", "title_params": {"days": 3}}
        assert [message.subject for message in mail.outbox] == ["Marco Ruiz has waited three days for an answer"]
        with django_capture_on_commit_callbacks(execute=True):
            remind_admins()
        assert (Notification.objects.count(), len(mail.outbox)) == (1, 1)

    def test_no_reminder_for_what_is_off_gone_or_their_own(self, ws, marco, waits):
        waits(ws.owner, days=5)
        waits(marco, days=5).sticky.delete()
        quiet = waits(marco, days=5)
        turn_off(ws, "time")
        Notification.objects.all().delete()
        remind_admins()
        assert not Notification.objects.exists()
        # Told once the module is back
        turn_on(ws, "time")
        remind_admins()
        assert [row.entity_identifier for row in Notification.objects.all()] == [quiet.sticky.id]

    def test_an_old_request_of_an_admin_goes_to_the_others(self, admin, person, waits):
        other = person("Ada Boss", role=20)
        approval = waits(other, days=5)
        assert ids(client_for(other)) == []
        assert ids(admin) == [str(approval.id)]

    def test_count_equals_list(self, ws, admin, lena, marco, waits):
        waits(marco, days=4)
        waits(marco).sticky.delete()
        decide("sticky", waits(marco).sticky.id, by=lena, state="approved")
        waits(marco, days=4, kind="strict_sticky")
        for client, expected in ((admin, 2), (client_for(lena), 2)):
            assert count(client) == len(ids(client)) == expected
        turn_off(ws, "time")
        for client in (admin, client_for(lena)):
            assert (count(client), ids(client), ids(admin, "all")) == (0, [], [])

    def test_is_used(self, ws, admin, lena, marco, monkeypatch):
        """Shows the page to people who could decide, once something asks here."""

        def used(client):
            return client.get(COUNT).data["is_used"]

        # The strict kind always asks
        assert used(admin) and used(client_for(lena))
        assert not used(client_for(marco))
        monkeypatch.setattr(registry, "APPROVAL_KINDS", [PATH])
        assert not used(admin)
        ApprovalSetting.objects.create(workspace=ws, kind="sticky", is_on=True)
        assert used(admin)
        turn_off(ws, "time")
        assert not used(admin)
        monkeypatch.setattr(registry, "APPROVAL_KINDS", [])
        assert admin.get(COUNT).data == {"count": 0, "is_used": False}

    def test_is_used_while_something_waits(self, admin, marco, asks, waits):
        """Turned off, but this one still needs an answer."""
        waits(marco, days=4)
        asks.is_on = False
        asks.save()
        assert count(admin) == 1
        assert admin.get(COUNT).data["is_used"] is True

    def test_pages(self, lena, marco, waits):
        rows = [str(waits(marco).id) for _ in range(3)]
        client = client_for(lena)
        assert ids(client, limit=2) == rows[:2]
        assert ids(client, limit=2, offset=2) == rows[2:]
        assert client.get(URL, {"limit": 2}).data["total"] == 3
        assert client.get(URL, {"limit": "x"}).status_code == 400

    def test_a_list_of_50_costs_no_more_queries_than_of_5(
        self, ws, admin, lena, marco, waits, person, django_assert_max_num_queries
    ):
        for _ in range(50):
            waits(marco, days=4)
        for client in (admin, client_for(lena)):
            with django_assert_max_num_queries(9):
                assert len(ids(client, limit=5)) == 5
            with django_assert_max_num_queries(9):
                assert len(ids(client, limit=50)) == 50
            with django_assert_max_num_queries(10):
                assert count(client) == 50


class TestDecide:
    def test_yes(self, lena, marco, waits):
        approval = waits(marco)
        response = answer(client_for(lena), [approval])
        assert (response.status_code, response.data) == (200, {"decided": [str(approval.id)], "failed": []})
        approval.sticky.refresh_from_db()
        assert approval.sticky.name == "new, approved"

    def test_decide_many_reports_each(self, admin, lena, marco, person, waits):
        fine, before, foreign = waits(marco), waits(marco), waits(person("Nora Lind"))
        decide("sticky", before.sticky.id, by=lena, state="approved")
        response = answer(client_for(lena), [fine, before, foreign])
        assert response.status_code == 200
        assert response.data == {
            "decided": [str(fine.id)],
            "failed": [
                {"id": str(before.id), "code": "already_decided", "error": "Lena Berg already approved it."},
                {"id": str(foreign.id), "code": "not_allowed", "error": "Someone else decides this one."},
            ],
        }
        foreign.refresh_from_db()
        assert foreign.state == "waiting"

    def test_single_conflict_is_409_with_the_name(self, ws, lena, marco, waits):
        approval = waits(marco)
        decide("sticky", approval.sticky.id, by=ws.owner, state="approved")
        response = answer(client_for(lena), [approval])
        assert (response.status_code, response.data["error"]) == (409, "Tess Hill already approved it.")
        assert response.data["failed"][0]["code"] == "already_decided"

    def test_an_old_card_does_not_answer_the_new_request(self, ws, lena, marco, waits):
        """Sent back and asked again while the page was open: what they saw isn't what waits now."""
        old = waits(marco)
        decide("sticky", old.sticky.id, by=lena, state="sent_back", note="Shorter")
        ask("sticky", old.sticky, person=marco, workspace=ws)
        assert answer(client_for(lena), [old]).status_code == 409
        assert Approval.objects.filter(state="waiting").count() == 1

    def test_send_back_many_with_one_note(self, lena, marco, waits):
        rows = [waits(marco), waits(marco)]
        response = answer(client_for(lena), rows, "sent_back")
        assert (response.status_code, response.data["error"]) == (400, "Add a note, so they know what to change.")
        assert [row["code"] for row in response.data["failed"]] == ["note_needed", "note_needed"]
        assert answer(client_for(lena), rows, "sent_back", "Shorter").status_code == 200
        assert list(Approval.objects.values_list("state", "note")) == [("sent_back", "Shorter")] * 2

    def test_a_refusal_of_the_kind(self, lena, marco, waits):
        response = answer(client_for(lena), [waits(marco, color="stuck")])
        assert (response.status_code, response.data["error"]) == (400, "There are only 2 days left.")
        assert response.data["failed"][0]["code"] == "refused"

    def test_deleted_record_is_gone(self, admin, lena, marco, waits):
        approval = waits(marco, days=4)
        approval.sticky.delete()
        assert (ids(admin), ids(admin, "all"), count(admin), count(client_for(lena))) == ([], [], 0, 0)
        response = answer(admin, [approval])
        assert (response.status_code, response.data["failed"][0]["code"]) == (404, "gone")
        assert response.data["error"] == "It isn't there anymore."

    def test_what_a_module_that_is_off_asked_is_gone(self, ws, admin, marco, waits):
        approval = waits(marco)
        turn_off(ws, "time")
        assert answer(admin, [approval]).status_code == 404
        turn_on(ws, "time")
        assert answer(admin, [approval]).status_code == 200

    def test_ids_of_another_workspace_are_404_and_untouched(self, admin, other_ws, person, waits):
        nora = person("Nora Lind", workspace=other_ws)
        ApprovalSetting.objects.create(workspace=other_ws, kind="sticky", is_on=True)
        approval = waits(nora, workspace=other_ws)
        assert ids(admin, "all") == []
        response = answer(admin, [approval])
        assert (response.status_code, response.data["failed"][0]["code"]) == (404, "gone")
        approval.refresh_from_db()
        assert approval.state == "waiting"
        # Not through their workspace either
        assert (
            admin.post(f"{OTHER}/approvals/decide/", {"ids": [str(approval.id)], "state": "approved"}).status_code
            == 403
        )

    @pytest.mark.parametrize(
        "data",
        [
            {},
            {"ids": [], "state": "approved"},
            {"ids": ["x"], "state": "approved"},
            {"ids": [str(uuid4()) for _ in range(201)], "state": "approved"},
            {"ids": [str(uuid4())], "state": "withdrawn"},
            {"ids": [str(uuid4())]},
            {"ids": str(uuid4()), "state": "approved"},
            [1],
        ],
    )
    def test_bad_input_is_400(self, admin, data):
        response = admin.post(DECIDE, data, format="json")
        assert response.status_code == 400
        assert isinstance(response.data["error"], str)

    def test_the_same_id_twice_counts_once(self, lena, marco, waits):
        approval = waits(marco)
        assert answer(client_for(lena), [approval, approval]).data == {"decided": [str(approval.id)], "failed": []}


class TestSettings:
    def test_kinds_and_people(self, ws, admin, lena, marco, person, waits):
        person(role=5)
        waits(marco)
        response = admin.get(SETTINGS)
        assert response.data["kinds"] == [
            {"kind": "sticky", "is_on": True, "can_switch": True, "waiting": 1},
            {"kind": "strict_sticky", "is_on": True, "can_switch": False, "waiting": 0},
        ]
        assert [row["name"] for row in response.data["people"]] == ["Lena Berg", "Marco Ruiz", "Tess Hill"]
        assert response.data["people"][1] == {
            "member_id": str(member_of(ws, marco).id),
            "user_id": str(marco.id),
            "name": "Marco Ruiz",
            "avatar_url": marco.avatar_url,
            "manager_id": str(lena.id),
            "stand_in": None,
        }
        turn_off(ws, "time")
        assert admin.get(SETTINGS).data["kinds"] == []

    def test_a_large_team_costs_no_more_queries(self, admin, person, lena, django_assert_max_num_queries):
        for _ in range(10):
            person(manager=lena)
        with django_assert_max_num_queries(9):
            admin.get(SETTINGS)

    def test_turning_a_kind_off_keeps_what_waits_visible(self, admin, lena, marco, waits):
        approval = waits(marco)
        response = admin.patch(SETTINGS, {"kind": "sticky", "is_on": False}, format="json")
        assert response.data["kinds"][0] == {"kind": "sticky", "is_on": False, "can_switch": True, "waiting": 1}
        assert ids(client_for(lena)) == [str(approval.id)]
        assert admin.patch(SETTINGS, {"kind": "sticky", "is_on": True}, format="json").status_code == 200
        assert ApprovalSetting.objects.get().is_on

    def test_a_kind_that_always_asks_cannot_be_switched(self, admin):
        response = admin.patch(SETTINGS, {"kind": "strict_sticky", "is_on": False}, format="json")
        assert response.status_code == 400
        assert response.data == {"error": "This one always asks. Its own settings say when."}
        assert not ApprovalSetting.objects.exists()

    @pytest.mark.parametrize(
        "data, status", [({"kind": "x", "is_on": True}, 404), ({"kind": ["sticky"], "is_on": True}, 404), ({}, 404)]
    )
    def test_unknown_kind(self, admin, data, status):
        assert admin.patch(SETTINGS, data, format="json").status_code == status

    def test_on_or_off(self, admin):
        for value in (None, "maybe"):
            assert admin.patch(SETTINGS, {"kind": "sticky", "is_on": value}, format="json").status_code == 400

    def test_members_are_refused(self, lena, asks):
        client = client_for(lena)
        assert client.get(SETTINGS).status_code == 403
        assert client.patch(SETTINGS, {"kind": "sticky", "is_on": False}, format="json").status_code == 403
        asks.refresh_from_db()
        assert asks.is_on


class TestManagers:
    @pytest.fixture
    def set_manager(self, ws):
        def run(client, user, manager, workspace=ws):
            url = f"{BASE}/members/{member_of(workspace, user).id}/manager/"
            return client.patch(url, {"manager_id": str(manager) if manager else None}, format="json")

        return run

    def test_set_and_clear(self, ws, admin, lena, person, set_manager):
        nora = person("Nora Lind")
        response = set_manager(admin, nora, lena.id)
        assert (response.status_code, response.data["manager_id"]) == (200, str(lena.id))
        assert member_of(ws, nora).manager == lena
        assert set_manager(admin, nora, None).data["manager_id"] is None
        assert member_of(ws, nora).manager is None

    def test_a_new_manager_can_answer_what_waits(self, admin, lena, marco, person, waits, set_manager):
        approval, nora = waits(marco), person("Nora Lind")
        set_manager(admin, marco, nora.id)
        assert ids(client_for(nora)) == [str(approval.id)]
        assert ids(client_for(lena)) == []

    def test_a_manager_must_be_on_the_team(self, ws, other_ws, admin, marco, lena, person, set_manager):
        guest, gone = person(role=5), person()
        WorkspaceMember.objects.filter(member=gone).update(is_active=False)
        for wrong in (guest.id, gone.id, other_ws.owner.id, uuid4(), "x"):
            response = set_manager(admin, marco, wrong)
            assert (response.status_code, response.data) == (400, {"error": "Pick someone from your team."})
        response = set_manager(admin, marco, marco.id)
        assert (response.status_code, response.data) == (400, {"error": "People can't be their own manager."})
        response = set_manager(admin, guest, lena.id)
        assert (response.status_code, response.data) == (400, {"error": "Guests don't have a manager."})
        assert member_of(ws, marco).manager == lena

    def test_the_field_has_to_be_there(self, ws, admin, lena, marco):
        url = f"{BASE}/members/{member_of(ws, marco).id}/manager/"
        assert admin.patch(url, {}, format="json").status_code == 400
        assert member_of(ws, marco).manager == lena

    def test_only_admins_and_only_here(self, ws, other_ws, admin, lena, marco, set_manager):
        for user in (lena, marco):
            assert set_manager(client_for(user), marco, None).status_code == 403
        assert set_manager(admin, other_ws.owner, lena.id, workspace=other_ws).status_code == 404
        assert member_of(ws, marco).manager == lena


class TestStandIn:
    DAYS = {"first_day": "2026-12-23", "last_day": "2027-01-03"}

    def put(self, client, stand_in, **fields):
        return client.put(STAND_IN, {"stand_in_id": str(stand_in), **self.DAYS, **fields}, format="json")

    def test_own(self, ws, admin, lena, marco):
        client = client_for(lena)
        assert client.get(STAND_IN).data == {"stand_in": None}
        expected = {
            "stand_in_id": str(marco.id),
            "name": "Marco Ruiz",
            "first_day": date(2026, 12, 23),
            "last_day": date(2027, 1, 3),
        }
        response = self.put(client, marco.id)
        assert (response.status_code, response.data) == (200, {"stand_in": expected})
        assert client.get(STAND_IN).data == {"stand_in": expected}
        assert admin.get(SETTINGS).data["people"][0]["stand_in"] == expected
        # Changing it keeps one
        self.put(client, ws.owner.id, last_day="2026-12-23")
        row = ApprovalStandIn.objects.get()
        assert (row.person, row.stand_in, row.last_day) == (lena, ws.owner, date(2026, 12, 23))
        assert client.delete(STAND_IN).status_code == 204
        assert client.delete(STAND_IN).status_code == 204
        assert client.get(STAND_IN).data == {"stand_in": None}
        # A second one after deleting works too
        assert self.put(client, marco.id).status_code == 200

    def test_admin_does_it_for_someone_who_is_ill(self, admin, lena, marco):
        assert self.put(admin, marco.id, person_id=str(lena.id)).status_code == 200
        assert ApprovalStandIn.objects.get().person == lena
        assert admin.get(STAND_IN, {"person_id": str(lena.id)}).data["stand_in"]["name"] == "Marco Ruiz"
        assert admin.get(STAND_IN).data == {"stand_in": None}
        assert admin.delete(f"{STAND_IN}?person_id={lena.id}").status_code == 204
        assert not ApprovalStandIn.objects.exists()

    def test_members_only_their_own(self, ws, lena, marco):
        ApprovalStandIn.objects.create(
            workspace=ws, person=ws.owner, stand_in=lena, first_day="2026-12-01", last_day="2026-12-31"
        )
        client, other = client_for(marco), str(ws.owner.id)
        assert self.put(client, lena.id, person_id=other).status_code == 403
        assert client.get(STAND_IN, {"person_id": other}).status_code == 403
        assert client.delete(f"{STAND_IN}?person_id={other}").status_code == 403
        assert ApprovalStandIn.objects.get().person == ws.owner
        # Their own id is fine
        assert self.put(client, lena.id, person_id=str(marco.id)).status_code == 200

    def test_people_of_another_workspace(self, admin, other_ws, lena, person):
        guest = person(role=5)
        for wrong in (other_ws.owner.id, guest.id, uuid4()):
            response = self.put(admin, lena.id, person_id=str(wrong))
            assert response.status_code == 404
            response = self.put(admin, wrong)
            assert (response.status_code, response.data) == (400, {"error": "Pick someone from your team."})
        assert not ApprovalStandIn.objects.exists()

    def test_the_rules(self, ws, admin, lena):
        response = self.put(admin, ws.owner.id)
        assert (response.status_code, response.data) == (400, {"error": "Pick someone else to stand in."})
        response = self.put(admin, lena.id, first_day="2027-01-04")
        assert (response.status_code, response.data) == (400, {"error": "The last day can't be before the first."})
        for fields in ({"first_day": "x"}, {"last_day": None}):
            assert self.put(admin, lena.id, **fields).status_code == 400
        assert self.put(admin, "x").data == {"error": "Pick someone from your team."}
        assert not ApprovalStandIn.objects.exists()


def test_guests_and_others_get_nothing(ws, other_ws, person, marco):
    manager = f"{BASE}/members/{member_of(ws, marco).id}/manager/"
    for user in (person(role=5), other_ws.owner):
        client = client_for(user)
        for method, url in (
            ("get", URL),
            ("get", COUNT),
            ("post", DECIDE),
            ("get", SETTINGS),
            ("patch", SETTINGS),
            ("get", STAND_IN),
            ("put", STAND_IN),
            ("delete", STAND_IN),
            ("patch", manager),
        ):
            assert getattr(client, method)(url, {}, format="json").status_code == 403, (method, url)


class TestHistory:
    """Who may say yes is itself worth a history."""

    def rows(self, client, kind, record_id):
        response = client.get(f"{BASE}/activity/{kind}/{record_id}/")
        assert response.status_code == 200, response.data
        return [(row["verb"], row["field"], row["old"], row["new"]) for row in response.data["results"]]

    def test_managers(self, ws, admin, lena, marco, person, events):
        member, nora = member_of(ws, marco), person("Nora Lind")
        url = f"{BASE}/members/{member.id}/manager/"
        assert events(lambda: admin.patch(url, {"manager_id": str(nora.id)}, format="json")) == []
        admin.patch(url, {"manager_id": str(nora.id)}, format="json")
        admin.patch(url, {"manager_id": None}, format="json")
        named = {user: {"id": str(user.id), "name": person_name(user)} for user in (lena, nora)}
        assert self.rows(admin, "workspace_member", member.id) == [
            ("updated", "manager", named[nora], None),
            ("updated", "manager", named[lena], named[nora]),
        ]
        for client in (client_for(marco), client_for(lena)):
            assert client.get(f"{BASE}/activity/workspace_member/{member.id}/").status_code == 404

    def test_what_needs_a_yes(self, ws, admin, marco):
        ApprovalSetting.objects.all().delete()
        for is_on in (True, True, False):
            admin.patch(SETTINGS, {"kind": "sticky", "is_on": is_on}, format="json")
        row = ApprovalSetting.objects.get()
        assert self.rows(admin, "approval_setting", row.id) == [
            ("updated", "is_on", True, False),
            ("updated", "is_on", False, True),
        ]
        assert client_for(marco).get(f"{BASE}/activity/approval_setting/{row.id}/").status_code == 404

    def test_stand_ins(self, ws, admin, lena, marco, person):
        nora, url = person("Nora Lind"), f"{BASE}/approval-stand-in/"
        client = client_for(lena)
        data = {"stand_in_id": str(marco.id), "first_day": "2026-12-22", "last_day": "2026-12-24"}
        client.put(url, data, format="json")
        client.put(url, {**data, "stand_in_id": str(nora.id)}, format="json")
        row = ApprovalStandIn.objects.get()
        named = [{"id": str(user.id), "name": person_name(user)} for user in (marco, nora)]
        found = [("updated", "stand_in", *named), ("created", "", None, None)]
        assert self.rows(admin, "approval_stand_in", row.id) == self.rows(client, "approval_stand_in", row.id) == found
        assert client_for(nora).get(f"{BASE}/activity/approval_stand_in/{row.id}/").status_code == 404
        client.delete(url)
        assert RecordActivity.objects.filter(record_id=row.id, verb="deleted").count() == 1
