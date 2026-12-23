# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Sending a week and answering it."""

import random
from datetime import date
from threading import Thread
from uuid import uuid4

import pytest
from django.core import mail
from django.db import connection
from django.test.utils import CaptureQueriesContext

from plane.bgtasks.approvals_task import remind_admins
from plane.db.models import (
    Approval,
    ApprovalStandIn,
    Notification,
    RecordActivity,
    TimeEntry,
    TimeWeek,
    WorkingHours,
)
from plane.tests.contract.app.time_weeks.conftest import (
    HOUR,
    Person,
    add,
    added,
    decide,
    entries_in,
    send,
    state,
    switch,
    waiting,
)
from plane.tests.team import while_open
from plane.utils.modules import turn_off

pytestmark = [pytest.mark.contract, pytest.mark.django_db]
DAY = "2026-12-15"
CHANGED = "Marco changed this week while you were looking. Take another look."


def patch(who, entry, **fields):
    return who.call("patch", f"time/entries/{entry['id']}/", fields)


def approvals():
    return list(TimeEntry.objects.order_by("date", "created_at").values_list("approval", flat=True))


def inbox(who):
    return who.ok("get", "approvals/")["results"]


def verbs():
    events = RecordActivity.objects.filter(record_type="time_week").order_by("created_at")
    return list(events.values_list("verb", flat=True))


@pytest.mark.usefixtures("approval")
class TestSending:
    def test_send_and_approve(self, admin, marco, web):
        added(marco, web, date=DAY)
        assert marco.ok("get", f"time/week/?day={DAY}")["state"] == "open"
        week_id = send(marco)
        assert (state(marco), approvals()) == ("sent", ["waiting"])
        assert decide(admin, week_id).data["state"] == "approved"
        entry = TimeEntry.objects.get()
        assert (entry.approval, entry.approved_by, entry.approved_at.date()) == (
            "approved",
            admin.user,
            date(2026, 12, 22),
        )
        week = marco.ok("get", f"time/week/?day={DAY}")
        assert (week["state"], week["decided_by"], week["week_id"]) == ("approved", "Tess Hill", week_id)
        assert [row.receiver for row in Notification.objects.filter(sender="module:time")] == [marco.user]
        assert verbs() == ["sent", "approved"]

    def test_nobody_hears_when_a_week_comes_in(self, admin, marco, web):
        added(marco, web, date=DAY)
        send(marco)
        assert not Notification.objects.exists()
        assert mail.outbox == []
        assert admin.ok("get", "approvals/count/") == {"count": 1, "is_used": True}

    def test_before_the_week_ends_and_taken_back(self, admin, marco, web):
        added(marco, web, date="2026-12-21")
        send(marco, "2026-12-23")
        assert (state(marco, "2026-12-21"), approvals()) == ("sent", ["waiting"])
        answer = marco.ok("post", "time/weeks/withdraw/", {"first_day": "2026-12-21"})
        assert (answer["state"], answer["sent_at"], approvals()) == ("open", None, ["open"])
        assert inbox(admin) == []
        assert verbs() == ["sent", "withdrawn"]
        send(marco, "2026-12-21")
        assert approvals() == ["waiting"]

    def test_a_week_that_has_not_started(self, marco):
        text = ("This week hasn't started yet.", "first_day")
        assert marco.refused("post", "time/weeks/send/", {"first_day": "2027-01-04"}) == text

    def test_twice_is_once(self, admin, marco, web):
        added(marco, web, date=DAY)
        assert send(marco) == send(marco)
        assert Approval.objects.count() == 1
        assert verbs() == ["sent"]

    def test_taking_back_what_was_answered_or_never_sent(self, admin, marco, web):
        added(marco, web, date=DAY)
        never = marco.call("post", "time/weeks/withdraw/", {"first_day": DAY})
        assert (never.status_code, never.data["error"]) == (409, "This week hasn't been sent.")
        decide(admin, send(marco))
        late = marco.call("post", "time/weeks/withdraw/", {"first_day": DAY})
        assert (late.status_code, late.data["error"]) == (409, "Tess Hill already approved it.")
        again = marco.call("post", "time/weeks/send/", {"first_day": DAY})
        assert (again.status_code, again.data["error"]) == (409, "This week is approved already.")

    def test_an_empty_week(self, admin, marco):
        week_id = send(marco)
        assert state(marco) == "sent"
        assert waiting(admin, week_id)["total_minutes"] == 0
        assert decide(admin, week_id).data["state"] == "approved"

    def test_someone_alone_approves_by_sending(self, admin, web):
        added(admin, web, date=DAY)
        send(admin)
        assert (state(admin), approvals()) == ("approved", ["approved"])
        assert TimeEntry.objects.get().approved_by == admin.user

    def test_nobody_sends_for_someone_else(self, admin, marco, web):
        added(marco, web, date=DAY)
        admin.ok("post", "time/weeks/send/", {"first_day": DAY, "user_id": str(marco.user.id)})
        assert (state(marco), approvals()) == ("open", ["open"])


def test_send_while_off(clock, marco, web):
    clock("2026-12-22T10:00:00Z")
    added(marco, web, date=DAY)
    answer = marco.call("post", "time/weeks/send/", {"first_day": DAY})
    assert (answer.status_code, answer.data["error"]) == (409, "Your workspace doesn't approve hours.")
    assert (approvals(), TimeWeek.objects.count()) == (["open"], 0)


@pytest.mark.usefixtures("approval")
class TestLooking:
    @pytest.mark.parametrize("minutes, marks", [(720, []), (721, ["long_day"])])
    def test_a_long_day(self, admin, marco, web, minutes, marks):
        added(marco, web, date=DAY, minutes=minutes)
        week = waiting(admin, send(marco))
        assert [mark["key"] for mark in week["marks"]] == marks

    def test_marks(self, admin, marco, web, bakery, make_project):
        added(marco, web, date=DAY)
        added(marco, web, date=DAY, note="")
        added(marco, web, date=DAY, is_billable=False)
        week = waiting(admin, send(marco))
        assert week["marks"] == [{"key": "no_budget", "count": 2}, {"key": "no_note", "count": 1}]
        assert [entry["marks"] for entry in entries_in(week)] == [["no_budget"], ["no_budget", "no_note"], []]

    def test_no_budget_marks_for_own_work_or_without_budgets(self, ws, admin, marco, web, make_client):
        added(marco, web, date=DAY)
        week_id = send(marco)
        assert waiting(admin, week_id)["marks"] == []
        make_client("Bakery", web)
        assert [mark["key"] for mark in waiting(admin, week_id)["marks"]] == ["no_budget"]
        turn_off(ws, "budgets")
        assert waiting(admin, week_id)["marks"] == []

    def test_the_card(self, ws, admin, marco, web, bakery):
        added(marco, web, date=DAY, minutes=30 * HOUR // 2)
        added(marco, web, date="2026-12-16", minutes=30 * HOUR // 2)
        added(marco, web, date="2026-12-17", minutes=8 * HOUR, is_billable=False)
        week_id = send(marco)
        [row] = inbox(admin)
        assert row["card"]["url"] == f"/northside/time/weeks/{week_id}/"
        facts = {fact["label_key"].rpartition(".")[2]: fact["value"] for fact in row["card"]["facts"]}
        assert facts == {"total": "38:00", "billed": "79%"}
        hours = {"minutes": [480] * 5 + [0] * 2, "starts_on": "2026-01-01", "state": "confirmed"}
        WorkingHours.objects.create(workspace=ws, **hours)
        [row] = inbox(admin)
        facts = {fact["label_key"].rpartition(".")[2]: fact["value"] for fact in row["card"]["facts"]}
        assert facts == {"total": "38:00", "billed": "79%", "difference": "−2:00"}
        assert {warning["text_key"]: warning["params"]["count"] for warning in row["card"]["warnings"]} == {
            "time_weeks.card.long_day": 2,
            "time_weeks.card.no_budget": 2,
        }

    def test_nothing_about_money(self, admin, marco, web, bakery):
        added(marco, web, date=DAY)
        week = waiting(admin, send(marco))
        assert all("worth" not in entry for entry in entries_in(week))
        assert "worth" not in str(inbox(admin)) and "currency" not in str(week)

    def test_an_approver_sees_a_project_they_are_not_in(self, nora, marco, web):
        added(marco, web, date=DAY, note="Secret call")
        [entry] = entries_in(waiting(nora, send(marco)))
        assert (entry["note"], entry["project_name"], entry["can_open"], entry["can_edit"], entry["can_fix"]) == (
            "Secret call",
            "Project WEB",
            False,
            False,
            True,
        )

    def test_twelve_weeks_in_the_inbox(self, admin, person, web):
        def ask(count):
            for number in range(count):
                someone = person(projects=[web], name=f"P{number}")
                added(someone, web, date=DAY)
                send(someone)
            with CaptureQueriesContext(connection) as queries:
                assert inbox(admin)
            return len(queries)

        assert ask(3) == ask(9)


@pytest.mark.usefixtures("approval")
class TestDeciding:
    def test_changed_while_looking(self, admin, marco, web):
        first, second = added(marco, web, date=DAY), added(marco, web, date="2026-12-16")
        week_id = send(marco)
        steps = [
            lambda: patch(marco, first, note="Longer call"),
            lambda: add(marco, web, date=DAY),
            lambda: patch(marco, second, date="2026-12-21"),
            lambda: marco.call("delete", f"time/entries/{first['id']}/"),
        ]
        for step in steps:
            version = waiting(admin, week_id)["version"]
            assert step().status_code in (201, 204)
            answer = decide(admin, week_id, version=version)
            assert (answer.status_code, answer.data) == (409, {"error": CHANGED, "code": "changed"})
            assert "approved" not in approvals()
        assert decide(admin, week_id).status_code == 200
        # The one that moved to an open week is open there
        assert approvals() == ["approved", "open"]

    def test_changed_since_the_inbox_was_loaded(self, admin, person, marco, web):
        omar = person(projects=[web])
        entries = [added(who, web, date=DAY) for who in (omar, marco)]
        for who in (omar, marco):
            send(who)
        versions = {row["id"]: row["version"] for row in inbox(admin)}
        patch(marco, entries[1], minutes=90)
        answer = admin.ok(
            "post", "approvals/decide/", {"ids": list(versions), "state": "approved", "versions": versions}
        )
        assert (len(answer["decided"]), [(row["code"], row["error"]) for row in answer["failed"]]) == (
            1,
            [("changed", CHANGED)],
        )
        assert (state(omar), state(marco)) == ("approved", "sent")

    def test_sent_back_from_the_inbox(self, admin, marco, web):
        """There it's about the whole week, so every entry gets the note."""
        added(marco, web, date=DAY)
        added(marco, web, date="2026-12-16")
        send(marco)
        [row] = inbox(admin)
        admin.ok("post", "approvals/decide/", {"ids": [row["id"]], "state": "sent_back", "note": "Which client?"})
        assert approvals() == ["sent_back"] * 2
        assert set(TimeEntry.objects.values_list("sent_back_note", flat=True)) == {"Which client?"}
        assert state(marco) == "sent_back"

    def test_someone_was_first(self, admin, nora, marco, web):
        added(marco, web, date=DAY)
        week_id = send(marco)
        assert decide(nora, week_id).status_code == 200
        late = decide(admin, week_id)
        assert (late.status_code, late.data["error"]) == (409, "Nora Diaz already approved it.")

    def test_who_decides(self, ws, admin, nora, marco, person, web, other_ws):
        lead, omar = person(projects=[web], project_role=20, name="Lea"), person(projects=[web])
        ada = person(name="Ada")
        ApprovalStandIn.objects.create(
            workspace=ws, person=nora.user, stand_in=ada.user, first_day="2026-12-20", last_day="2026-12-30"
        )
        added(marco, web, date=DAY)
        week_id = send(marco)
        for who in (marco, omar, lead):
            answer = who.call("post", f"time/weeks/{week_id}/decide/", {"version": "x"})
            assert (answer.status_code, approvals()) == (403, ["waiting"])
        for who in (omar, lead):
            assert who.call("get", f"time/weeks/{week_id}/").status_code == 403
        assert marco.ok("get", f"time/weeks/{week_id}/")["can_decide"] is False
        assert person(role=5).call("get", f"time/weeks/{week_id}/").status_code == 403
        south = Person(admin.user, base="/api/workspaces/southside")
        assert south.call("get", f"time/weeks/{week_id}/").status_code == 404
        assert south.call("post", f"time/weeks/{week_id}/decide/", {"version": "x"}).status_code == 404
        for who in (admin, nora, ada):
            assert waiting(who, week_id)["can_decide"] is True
        assert decide(ada, week_id).status_code == 200

    def test_an_admin_does_not_decide_their_own(self, ws, admin, person, web):
        person(role=20, name="Ivy")
        added(admin, web, date=DAY)
        assert decide(admin, send(admin)).status_code == 403

    def test_entries_of_someone_else_in_the_answer(self, admin, marco, person, web):
        omar = person(projects=[web])
        added(marco, web, date=DAY)
        other = added(omar, web, date=DAY)
        week_id = send(marco)
        assert decide(admin, week_id, [(other, "No")]).status_code == 404
        assert approvals() == ["waiting", "open"]

    def test_a_version_is_needed(self, admin, marco, web):
        added(marco, web, date=DAY)
        week_id = send(marco)
        assert admin.refused("post", f"time/weeks/{week_id}/decide/", {})
        assert approvals() == ["waiting"]


@pytest.mark.usefixtures("approval")
class TestAllWithoutMarks:
    def approve(self, who, *week_ids):
        return who.ok("post", "time/weeks/approve-unmarked/", {"week_ids": list(week_ids)})

    def test_all_without_marks(self, admin, person, web):
        week_ids = []
        for number in range(3):
            who = person(projects=[web], name=f"P{number}")
            added(who, web, date=DAY, note="" if number == 2 else "Call")
            week_ids.append(send(who))
        # It came up after the page was loaded
        assert self.approve(admin, *week_ids) == {
            "approved": 2,
            "left_out": [{"week_id": week_ids[2], "text": "There's something to look at in this week."}],
        }
        assert approvals() == ["approved", "approved", "waiting"]

    def test_fifty_in_one_go(self, admin):
        week_ids = [str(uuid4()) for _ in range(51)]
        assert admin.refused("post", "time/weeks/approve-unmarked/", {"week_ids": week_ids})[1] == "week_ids"
        assert len(self.approve(admin, *week_ids[:50])["left_out"]) == 50

    def test_not_theirs_and_another_workspace(self, admin, marco, person, web, other_ws):
        added(marco, web, date=DAY, note="")
        week_id = send(marco)
        [left] = self.approve(person(projects=[web]), week_id)["left_out"]
        # Nothing about what's in it
        assert left["text"] == "Someone else decides this one."
        south = Person(admin.user, base="/api/workspaces/southside")
        assert self.approve(south, week_id)["left_out"] == [{"week_id": week_id, "text": "It isn't there anymore."}]
        assert approvals() == ["waiting"]


@pytest.mark.usefixtures("approval")
class TestLater:
    def test_late_time_in_an_approved_week_waits_alone(self, admin, marco, web):
        added(marco, web, date=DAY)
        week_id = send(marco)
        decide(admin, week_id)
        late = added(marco, web, date=DAY, minutes=30)
        assert (state(marco), approvals()) == ("sent", ["approved", "waiting"])
        [row] = inbox(admin)
        facts = {fact["label_key"].rpartition(".")[2]: fact["value"] for fact in row["card"]["facts"]}
        assert (facts["total"], facts["waiting"]) == ("1:30", "0:30")
        # Without it nothing waits, and the week is approved again
        assert marco.call("delete", f"time/entries/{late['id']}/").status_code == 204
        assert (inbox(admin), state(marco)) == ([], "approved")

    def test_approved_hours_stay_as_they_are(self, admin, marco, web):
        entry = added(marco, web, date=DAY)
        decide(admin, send(marco))
        text = "Tess Hill approved this on December 22. "
        texts = {
            marco: f"{text}Ask Tess Hill to reopen it if the hours are wrong.",
            admin: f"{text}Reopen it to change the hours.",
        }
        for fields in ({"minutes": 30}, {"date": "2026-12-16"}, {"note": "Other"}, {"is_billable": False}):
            for who in (marco, admin):
                assert who.refused("patch", f"time/entries/{entry['id']}/", fields)[0] == texts[who]
        assert marco.refused("delete", f"time/entries/{entry['id']}/")[0] == texts[marco]
        assert approvals() == ["approved"]

    def test_the_app_writes_the_lock_in_its_own_language(self, admin, marco, nora, person, web):
        """It gets a key, and what the reader can do themselves."""
        added(marco, web, date=DAY)
        decide(nora, send(marco))

        def lock(who):
            [row] = who.ok("get", f"time/week/?day={DAY}&user_id={marco.user.id}")["rows"]
            return row["cells"][DAY]["entries"][0]["locked"]

        assert lock(marco) == {
            "reason": "approved",
            "text": "Nora Diaz approved this on December 22.",
            "opens": "Ask Nora Diaz to reopen it if the hours are wrong.",
            "text_key": "time_weeks.lock.approved",
            "opens_key": "time_weeks.lock.ask_to_reopen",
            "params": {"name": "Nora Diaz", "date": "2026-12-22"},
        }
        assert {lock(who)["opens_key"] for who in (admin, nora)} == {"time_weeks.lock.reopen"}
        TimeEntry.objects.update(approved_by=None)
        assert (lock(marco)["text_key"], lock(marco)["opens_key"], lock(marco)["params"]) == (
            "time_weeks.lock.approved_before",
            "time_weeks.lock.ask_admin_to_reopen",
            {},
        )

    def test_moving_an_entry_from_a_sent_week_to_an_open_one(self, admin, marco, web):
        moves, _ = added(marco, web, date=DAY), added(marco, web, date=DAY)
        send(marco)
        patch(marco, moves, date="2026-12-21")
        assert approvals() == ["waiting", "open"]
        assert (state(marco), state(marco, "2026-12-21")) == ("sent", "open")
        patch(marco, moves, date=DAY)
        assert approvals() == ["waiting", "waiting"]

    def test_handing_hours_to_someone_whose_week_is_open(self, admin, marco, person, web):
        omar = person(projects=[web])
        entry = added(marco, web, date=DAY)
        send(marco)
        patch(admin, entry, user_id=str(omar.user.id))
        assert (approvals(), state(omar)) == (["open"], "open")

    def test_a_late_week_sends_no_message_of_its_own(self, clock, admin, marco, web):
        added(marco, web, date=DAY)
        send(marco)
        clock("2026-12-27T10:00:00Z")
        remind_admins()
        assert not Notification.objects.exists()


class TestSwitching:
    def test_turning_it_on_midweek(self, clock, admin, marco, web):
        clock("2026-12-22T10:00:00Z")
        added(marco, web, date="2026-12-20")
        added(marco, web, date="2026-12-21")
        switch(admin, True)
        assert approvals() == ["approved", "open"]
        old = TimeEntry.objects.earliest("date")
        assert (old.approved_by, marco.ok("get", "time/week/?day=2026-12-20")["state"]) == (None, "approved")
        path = f"time/entries/{old.id}/"
        assert marco.refused("patch", path, {"minutes": 5})[0].startswith(
            "This was approved when your workspace started approving hours."
        )

    def test_off_and_on_again(self, clock, admin, marco, web, approval):
        added(marco, web, date=DAY)
        week_id = send(marco)
        switch(admin, False)
        added(marco, web, date="2026-12-10", minutes=30)
        assert approvals() == ["open", "waiting"]
        switch(admin, True)
        assert approvals() == ["approved", "waiting"]
        assert decide(admin, week_id).status_code == 200

    @pytest.mark.parametrize("answered", ["approved", "sent", "sent_back"])
    def test_off_and_on_again_in_a_week_that_was_sent(self, admin, marco, web, approval, answered):
        """Hours from in between wait too, or nobody would ever ask for them."""
        first = added(marco, web, date="2026-12-21")
        week_id = send(marco, "2026-12-21")
        if answered != "sent":
            decide(admin, week_id, [(first, "Why?")] if answered == "sent_back" else [])
        switch(admin, False)
        late = added(marco, web, date="2026-12-22", minutes=30)
        assert TimeEntry.objects.get(pk=late["id"]).approval == "open"
        switch(admin, True)
        assert TimeEntry.objects.get(pk=late["id"]).approval == "waiting"
        assert marco.ok("get", "time/week/?day=2026-12-22")["state"] == "sent"
        assert decide(admin, week_id).status_code == 200
        assert TimeEntry.objects.get(pk=late["id"]).approval == "approved"

    def test_on_again_leaves_a_week_open_that_nobody_sent(self, admin, marco, web, approval):
        switch(admin, False)
        added(marco, web, date="2026-12-22")
        switch(admin, True)
        assert (approvals(), marco.ok("get", "time/week/?day=2026-12-22")["state"]) == (["open"], "open")

    def test_the_clients_warning_follows_approval(self, monkeypatch, admin, marco, web, bakery, approval):
        checked = []
        for module in ("time_approval", "time_review"):
            monkeypatch.setattr(f"plane.utils.{module}.budget_changed", lambda *ids: checked.extend(ids))
        lines = [{"name": "Design", "quantity": "40", "price": "100"}]
        budget = admin.make_budget(lines, client_id=str(bakery.id), project_id=str(web.id))
        added(marco, web, date=DAY, service_id=budget["lines"][0]["id"])
        week_id = send(marco)
        checked.clear()
        decide(admin, week_id)
        assert budget["id"] in map(str, checked)
        checked.clear()
        added(marco, web, date=DAY, service_id=budget["lines"][0]["id"])
        checked.clear()
        switch(admin, False)
        assert [str(budget_id) for budget_id in checked] == [budget["id"]]


@pytest.mark.django_db(transaction=True)
class TestAtOnce:
    def test_two_approvers_leave_one_decision(self, admin, nora, marco, web, approval):
        added(marco, web, date=DAY)
        week_id = send(marco)
        version = waiting(admin, week_id)["version"]
        first, second = while_open(
            lambda: decide(admin, week_id, version=version), lambda: decide(nora, week_id, version=version)
        )
        assert (first.status_code, second.status_code) == (200, 409)
        assert second.data["error"] == "Tess Hill already approved it."
        assert Approval.objects.get().decided_by == admin.user

    def test_saving_while_someone_approves(self, admin, marco, web, approval):
        entry = added(marco, web, date=DAY)
        week_id = send(marco)
        version = waiting(admin, week_id)["version"]
        first, second = while_open(
            lambda: decide(admin, week_id, version=version), lambda: patch(marco, entry, minutes=10)
        )
        assert (first.status_code, second.status_code) == (200, 400)
        assert "Tess Hill approved this" in second.data["error"]
        assert TimeEntry.objects.get().minutes == HOUR

    def test_approving_while_someone_saves(self, admin, marco, web, approval):
        entry = added(marco, web, date=DAY)
        week_id = send(marco)
        version = waiting(admin, week_id)["version"]
        first, second = while_open(
            lambda: patch(marco, entry, minutes=10), lambda: decide(admin, week_id, version=version)
        )
        assert (first.status_code, second.status_code, second.data["code"]) == (204, 409, "changed")
        assert approvals() == ["waiting"]

    def test_saving_and_deciding_at_once_never_locks_up(self, admin, nora, marco, web, approval):
        random.seed(7)
        for number in range(20):
            entry = added(marco, web, date=DAY, minutes=number + 1)
            spare = added(marco, web, date=DAY, minutes=5)
            week_id, answers = send(marco) if number == 0 else str(TimeWeek.objects.get().id), []
            version = waiting(admin, week_id)["version"]

            def work(act):
                try:
                    answers.append(act().status_code)
                except Exception as error:
                    answers.append(error)
                finally:
                    connection.close()

            acts = [
                lambda: patch(marco, entry, minutes=100 + number),
                lambda: Person(marco.user).call("delete", f"time/entries/{spare['id']}/"),
                lambda: decide(nora, week_id, version=version),
            ]
            random.shuffle(acts)
            threads = [Thread(target=work, args=(act,)) for act in acts]
            for thread in threads:
                thread.start()
            for thread in threads:
                thread.join(timeout=60)
            assert set(answers) <= {200, 204, 400, 404, 409}, answers
            is_asked = Approval.objects.filter(state="waiting").exists()
            assert ("waiting" in approvals()) == is_asked
            assert state(marco) == ("sent" if is_asked else "approved")
            if is_asked:
                assert decide(admin, week_id).status_code == 200


def test_rules_on_a_sent_and_an_approved_week(ws, admin, marco, web, approval, events):
    from plane.utils.automations.parts import listening

    added(marco, web, date=DAY)
    published = events(lambda: send(marco))
    sent = [event for event in published if event["record_type"] == "time_week"]
    assert [trigger.key for event in sent for trigger in listening("time_week", event["verb"])] == ["time_week.sent"]
    week_id = str(TimeWeek.objects.get().id)
    published = events(lambda: decide(admin, week_id))
    done = [event for event in published if event["record_type"] == "time_week"]
    assert [trigger.key for event in done for trigger in listening("time_week", event["verb"])] == [
        "time_week.approved"
    ]


def test_the_report_says_whether_hours_need_a_yes(admin, clock):
    clock("2026-12-22T10:00:00Z")
    path = "time/?start=2026-12-01&end=2026-12-31"
    assert admin.ok("get", path)["asks_approval"] is False
    switch(admin, True)
    assert admin.ok("get", path)["asks_approval"] is True
