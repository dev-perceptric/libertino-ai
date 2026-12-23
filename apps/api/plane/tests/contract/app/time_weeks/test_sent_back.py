# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Hours that come back with a note, and approved ones that are opened again."""

import pytest

from plane.db.models import Notification, RecordActivity, TimeEntry
from plane.tests.contract.app.time_weeks.conftest import (
    HOUR,
    Person,
    added,
    decide,
    entries_in,
    send,
    state,
    switch,
    waiting,
)

pytestmark = [pytest.mark.contract, pytest.mark.django_db, pytest.mark.usefixtures("approval")]
DAY = "2026-12-15"
NOTE_NEEDED = ("Add a note, so they know what to change.", "note")


def patch(who, entry, **fields):
    return who.call("patch", f"time/entries/{entry['id']}/", fields)


def approval_of(entry):
    return TimeEntry.objects.get(pk=entry["id"]).approval


def count(value):
    return TimeEntry.objects.filter(approval=value).count()


def messages(who, key):
    rows = Notification.objects.filter(receiver=who.user, data__text_key=key)
    return [row.data["params"] for row in rows.order_by("created_at")]


class TestSentBack:
    def test_two_of_forty_come_back(self, admin, marco, web, item):
        entries = [added(marco, web, date=DAY, minutes=5, note=f"Call {number}") for number in range(39)]
        entries.append(added(marco, web, date=DAY, issue_id=str(item.id)))
        answer = decide(admin, send(marco), [(entries[0], "Which client?"), (entries[-1], "Too long")])
        assert (answer.status_code, answer.data["state"]) == (200, "sent_back")
        assert (count("approved"), count("sent_back")) == (38, 2)
        [params] = messages(marco, "approvals.notify.sent_back")
        assert params["note"] == f"Call 0: Which client?\nWEB-{item.sequence_id} Homepage: Too long"
        rows = {row["id"]: row for row in entries_in(marco.ok("get", f"time/weeks/{answer.data['id']}/"))}
        first = rows[entries[0]["id"]]
        assert (first["sent_back_note"], first["was"]["minutes"]) == ("Which client?", 5)

    def test_twelve_notes_are_one_message(self, admin, marco, web):
        entries = [added(marco, web, date=DAY, minutes=5, note=f"Call {number}") for number in range(12)]
        decide(admin, send(marco), [(entry, "Why?") for entry in entries])
        [params] = messages(marco, "approvals.notify.sent_back")
        lines = params["note"].split("\n")
        assert (len(lines), lines[-1]) == (11, "and 2 more")

    def test_a_note_is_needed(self, admin, marco, web):
        entry = added(marco, web, date=DAY)
        answer = decide(admin, send(marco), [(entry, "  ")])
        assert (answer.status_code, answer.data["error"], answer.data["field"]) == (400, *NOTE_NEEDED)
        assert approval_of(entry) == "waiting"

    def test_saving_a_change_sends_it_again(self, admin, marco, web):
        entry, fine = added(marco, web, date=DAY, minutes=180), added(marco, web, date=DAY)
        week_id = send(marco)
        decide(admin, week_id, [(entry, "Shorter")])
        assert patch(marco, entry, minutes=120).status_code == 204
        week = waiting(admin, week_id)
        rows = {row["id"]: row for row in entries_in(week)}
        assert (week["state"], week["can_decide"]) == ("sent", True)
        assert [row["approval"] for row in (rows[entry["id"]], rows[fine["id"]])] == ["waiting", "approved"]
        assert (rows[entry["id"]]["was"]["minutes"], rows[entry["id"]]["minutes"]) == (180, 120)

    def test_saving_it_unchanged_sends_it_too(self, admin, marco, web):
        entry = added(marco, web, date=DAY)
        decide(admin, send(marco), [(entry, "Sure?")])
        patch(marco, entry, minutes=HOUR)
        assert (approval_of(entry), state(marco)) == ("waiting", "sent")

    def test_fixing_one_of_two(self, admin, marco, web):
        one, two = added(marco, web, date=DAY), added(marco, web, date=DAY)
        week_id = send(marco)
        decide(admin, week_id, [(one, "Why?"), (two, "Why?")])
        patch(marco, one, minutes=30)
        assert state(marco) == "sent"
        decide(admin, week_id)
        assert (approval_of(one), state(marco)) == ("approved", "sent_back")
        patch(marco, two, minutes=30)
        decide(admin, week_id)
        assert state(marco) == "approved"
        assert TimeEntry.objects.get(pk=two["id"]).sent_back_was is None

    def test_sent_back_twice_keeps_the_newest_before(self, admin, marco, web):
        entry = added(marco, web, date=DAY, minutes=180)
        week_id = send(marco)
        decide(admin, week_id, [(entry, "Shorter")])
        patch(marco, entry, minutes=120)
        decide(admin, week_id, [(entry, "Still too long")])
        saved = TimeEntry.objects.get()
        assert (saved.sent_back_was["minutes"], saved.sent_back_note) == (120, "Still too long")

    def test_taking_back_a_fix_leaves_it_sent_back(self, admin, marco, web):
        entry = added(marco, web, date=DAY)
        decide(admin, send(marco), [(entry, "Why?")])
        patch(marco, entry, minutes=30)
        marco.ok("post", "time/weeks/withdraw/", {"first_day": DAY})
        assert (approval_of(entry), state(marco)) == ("sent_back", "sent_back")

    def test_deleting_a_sent_back_entry_settles_the_week(self, admin, marco, web):
        entry, _ = added(marco, web, date=DAY), added(marco, web, date=DAY)
        decide(admin, send(marco), [(entry, "Not yours")])
        assert marco.call("delete", f"time/entries/{entry['id']}/").status_code == 204
        assert state(marco) == "approved"

    def test_notes_are_not_for_everyone(self, admin, marco, person, web):
        """The rest of the project reads the hours, and not what the approver said."""
        omar, entry = person(projects=[web]), added(marco, web, date=DAY)
        decide(admin, send(marco), [(entry, "Too slow")])
        path = "time/entries/?start=2026-12-01&end=2026-12-31"
        assert omar.ok("get", path)["entries"][0]["sent_back_note"] == ""
        assert marco.ok("get", path)["entries"][0]["sent_back_note"] == "Too slow"


class TestReopening:
    def test_a_reason_and_an_approver(self, admin, nora, marco, person, web, other_ws):
        entry = added(marco, web, date=DAY)
        week_id = send(marco)
        decide(admin, week_id)
        south = Person(admin.user, base="/api/workspaces/southside")
        for path in (f"time/weeks/{week_id}/reopen/", f"time/entries/{entry['id']}/reopen/"):
            assert nora.refused("post", path, {"note": " "}) == NOTE_NEEDED
            assert marco.call("post", path, {"note": "Oops"}).status_code == 403
            assert person(projects=[web], project_role=20).call("post", path, {"note": "Oops"}).status_code == 403
            assert south.call("post", path, {"note": "Oops"}).status_code == 404
        assert approval_of(entry) == "approved"
        assert nora.ok("post", path, {"note": "Wrong day"}) == {"approval": "sent_back"}
        assert (approval_of(entry), state(marco)) == ("sent_back", "sent_back")
        [params] = messages(marco, "time_weeks.notify.sent_back")
        assert params["note"] == "Call: Wrong day"

    def test_a_whole_week(self, admin, marco, web):
        entries = [added(marco, web, date=DAY) for _ in range(3)]
        week_id = send(marco)
        decide(admin, week_id)
        added(marco, web, date=DAY)
        assert admin.ok("post", f"time/weeks/{week_id}/reopen/", {"note": "Look again"}) == {"reopened": 4, "left": 0}
        assert (count("open"), state(marco)) == (4, "open")
        assert admin.ok("get", "approvals/")["total"] == 0
        assert len(messages(marco, "time_weeks.notify.reopened")) == 1
        assert RecordActivity.objects.filter(record_type="time_week", verb="reopened").count() == 1
        assert patch(marco, entries[0], minutes=30).status_code == 204
        assert send(marco) == week_id
        assert state(marco) == "sent"

    def test_nothing_to_reopen(self, admin, marco, web):
        entry = added(marco, web, date=DAY)
        week_id = send(marco)
        answer = admin.call("post", f"time/entries/{entry['id']}/reopen/", {"note": "Oops"})
        assert (answer.status_code, answer.data["error"]) == (
            409,
            "These hours aren't approved, so there's nothing to open again.",
        )
        marco.ok("post", "time/weeks/withdraw/", {"first_day": DAY})
        assert admin.call("post", f"time/weeks/{week_id}/reopen/", {"note": "Oops"}).status_code == 409

    def test_invoiced_hours_stay(self, invoiced, admin, marco, web):
        entries = [added(marco, web, date=DAY, minutes=5) for _ in range(13)]
        week_id = send(marco)
        decide(admin, week_id)
        invoiced.update(entry["id"] for entry in entries[:2])
        one = admin.call("post", f"time/entries/{entries[0]['id']}/reopen/", {"note": "Oops"})
        assert (one.status_code, one.data["error"]) == (409, "This is on invoice 12. Take it off to change it.")
        assert admin.ok("post", f"time/weeks/{week_id}/reopen/", {"note": "Oops"}) == {"reopened": 11, "left": 2}
        assert (count("open"), count("approved")) == (11, 2)
        invoiced.update(entry["id"] for entry in entries)
        assert admin.call("post", f"time/weeks/{week_id}/reopen/", {"note": "Oops"}).status_code == 409


class TestTheOwnerOfABudget:
    @pytest.fixture
    def owned(self, admin, person, web, bakery):
        owner = person(projects=[web], name="Ona", money="own")
        lines = [{"name": "Design", "quantity": "40", "price": "100"}]
        budget = admin.make_budget(lines, client_id=str(bakery.id), project_id=str(web.id), owner_id=str(owner.user.id))
        return owner, budget["lines"][0]["id"]

    def test_sends_one_back(self, admin, marco, person, web, owned, other_ws):
        owner, line_id = owned
        theirs, outside = added(marco, web, date=DAY, service_id=line_id), added(marco, web, date=DAY, service_id=None)
        send(marco)

        def back(who, *entries, note="Not on this budget"):
            return who.call(
                "post", "time/entries/send-back/", {"entry_ids": [entry["id"] for entry in entries], "note": note}
            )

        assert back(owner, theirs, note="").status_code == 400
        assert back(owner, theirs, outside).status_code == 404
        assert back(person(projects=[web]), theirs).status_code == 404
        assert back(Person(admin.user, base="/api/workspaces/southside"), theirs).status_code == 404
        assert back(person(role=5), theirs).status_code == 403
        assert count("waiting") == 2
        assert back(owner, theirs).data == {"sent_back": 1}
        assert (approval_of(theirs), state(marco)) == ("sent_back", "sent")
        assert len(messages(marco, "time_weeks.notify.sent_back")) == 1

    def test_the_last_one_also_leaves_the_inbox(self, admin, marco, web, owned):
        owner, line_id = owned
        entry = added(marco, web, date=DAY, service_id=line_id)
        send(marco)
        owner.ok("post", "time/entries/send-back/", {"entry_ids": [entry["id"]], "note": "Not on this one"})
        assert admin.ok("get", "approvals/")["total"] == 0
        assert state(marco) == "sent_back"


class TestWhatAManagerMayFix:
    def test_the_rest_but_not_the_hours(self, admin, nora, marco, web, bakery):
        lines = [{"name": "Design", "quantity": "40", "price": "100"}]
        line = admin.make_budget(lines, client_id=str(bakery.id), project_id=str(web.id))["lines"][0]
        entry = added(marco, web, date=DAY, service_id=None)
        assert patch(nora, entry, note="Before it was sent").status_code == 404
        send(marco)
        Notification.objects.all().delete()
        assert (
            patch(nora, entry, service_id=line["id"], is_billable=False, note="Call about the menu").status_code == 204
        )
        saved = TimeEntry.objects.get()
        assert (str(saved.service_id), saved.is_billable, saved.note, saved.approval) == (
            line["id"],
            False,
            "Call about the menu",
            "waiting",
        )
        assert len(messages(marco, "time_weeks.notify.changed")) == 1
        for fields in (
            {"minutes": 30},
            {"date": "2026-12-16"},
            {"billable_minutes": 5},
            {"user_id": str(nora.user.id)},
        ):
            refused = patch(nora, entry, **fields)
            assert (refused.status_code, str(refused.data["detail"])) == (
                403,
                "Send it back, so Marco can change the hours.",
            )
        assert nora.call("delete", f"time/entries/{entry['id']}/").status_code == 403

    def test_a_work_item_in_a_project_both_are_in(self, admin, person, nora, marco, web, item, make_project, make_item):
        from plane.tests.factories import ProjectMemberFactory

        entry = added(marco, web, date=DAY)
        send(marco)
        # Nora isn't in WEB, so its work isn't there for her
        assert patch(nora, entry, issue_id=str(item.id)).status_code == 404
        ops = make_project("OPS")
        in_ops = make_item(ops)
        for who in (nora, marco):
            ProjectMemberFactory(project=ops, workspace=ops.workspace, member=who.user, role=15)
        assert patch(nora, entry, issue_id=str(in_ops.id)).status_code == 204
        assert TimeEntry.objects.get().project == ops

    def test_only_of_people_they_manage(self, nora, person, web):
        omar = person(projects=[web])
        entry = added(omar, web, date=DAY)
        send(omar)
        assert patch(nora, entry, note="Hi").status_code == 404
        assert nora.call("delete", f"time/entries/{entry['id']}/").status_code == 404


def test_approval_off_later(admin, marco, web):
    entry = added(marco, web, date=DAY)
    decide(admin, send(marco))
    switch(admin, False)
    assert patch(marco, entry, minutes=30).status_code == 204
    assert approval_of(entry) == "open"
