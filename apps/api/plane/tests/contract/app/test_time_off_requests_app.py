# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Asking for time off: what it takes, changing it, and taking it back."""

from datetime import date, timedelta
from uuid import uuid4

import pytest

from plane.db.models import Issue, IssueAssignee, Notification, RecordActivity, State, TimeOff
from plane.tests.team import client_for, while_open
from plane.tests.time_off import NO_FRIDAYS, TODAY, URL, january
from plane.utils.time_off.kinds import set_up

pytestmark = [pytest.mark.contract, pytest.mark.django_db]

REQUESTS = f"{URL}requests/"


@pytest.fixture
def lena(off, person):
    return person("Lena Berg")


@pytest.fixture
def marco(person, lena):
    """Lena is his manager."""
    return person("Marco Ruiz", manager=lena)


@pytest.fixture
def values(kind):
    """What the form sends. Days are in January 2027 unless they're dates."""

    def make(first, last=None, preset="holiday", **fields):
        first, last = [january(day) if isinstance(day, int) else day for day in (first, last or first)]
        return {"kind_id": str(kind(preset).id), "first_day": str(first), "last_day": str(last), **fields}

    return make


@pytest.fixture
def send(values):
    def post(user, *days, **fields):
        return client_for(user).post(REQUESTS, values(*days, **fields), format="json")

    return post


@pytest.fixture
def preview(values):
    def get(user, *days, **fields):
        return client_for(user).get(f"{REQUESTS}preview/", values(*days, **fields))

    return get


def act(user, row_id, action, **data):
    return client_for(user).post(f"{REQUESTS}{row_id}/{action}/", data, format="json")


def messages(user):
    return [row.data["text_key"] for row in Notification.objects.filter(receiver=user).order_by("created_at")]


class TestAmount:
    """How many days a request takes, the same before and after sending."""

    @pytest.mark.parametrize(
        "days, fields, hours, amount",
        [
            ((4, 8), {}, None, 4),
            ((4, 8), {}, NO_FRIDAYS, 3),
            ((4, 10), {}, None, 4),
            ((4, 8), {"last_is_half": True}, None, 3.5),
            ((4, 4), {"first_is_half": True}, [360] * 5 + [0] * 2, 0.5),
            ((4, 4), {"last_is_half": True}, None, 0.5),
        ],
    )
    def test_days(self, marco, holiday, week, preview, send, days, fields, hours, amount):
        holiday()
        if hours:
            week(marco, hours)
        assert preview(marco, *days, **fields).data["amount"] == amount
        response = send(marco, *days, **fields)
        assert (response.status_code, response.data["amount"], response.data["state"]) == (201, amount, "waiting")

    def test_half_a_public_holiday_leaves_half_a_day(self, marco, holiday, preview):
        holiday(date(2026, 12, 24), "Christmas Eve", is_half_day=True)
        assert preview(marco, date(2026, 12, 24)).data["amount"] == 0.5

    def test_over_new_year_each_year_has_its_part(self, marco, holiday, preview):
        holiday(january(1), "New Year")
        data = preview(marco, date(2026, 12, 28), january(5)).data
        assert data["amount"] == 6
        assert [(row["first_day"], row["amount"], row["left_after"]) for row in data["years"]] == [
            (date(2026, 1, 1), 4, 21),
            # 5 of last year's days go along
            (january(1), 2, 28),
        ]

    def test_hours(self, marco, kind, preview, send):
        kind("holiday", unit="hours")
        assert preview(marco, 4, 5).data["amount"] == 16
        response = send(marco, 4, minutes=90)
        assert (response.data["amount"], response.data["minutes"]) == (1.5, 90)
        for minutes in (0, 481, -5):
            response = send(marco, 5, minutes=minutes)
            assert (response.status_code, response.data["error"]) == (400, "Fill in between 1 minute and 8 hours.")
        assert send(marco, 11, 12, minutes=60).data["error"] == "Fill in hours for one day at a time."

    def test_minutes_are_only_for_kinds_in_hours(self, marco, send):
        assert send(marco, 4, minutes=90).data["error"] == "This kind of time off is counted in days."


class TestPreview:
    def test_what_is_skipped_and_who_answers(self, marco, holiday, preview, lena):
        holiday()
        data = preview(marco, 4, 10).data
        assert data["skipped"] == [{"date": january(6), "name": "Epiphany"}]
        # The weekend
        assert (data["days_off"], data["unit"], data["is_past"], data["problem"]) == (2, "days", False, None)
        assert (data["needs_approval"], data["asks"]) == (True, ["Lena Berg"])
        assert data["work"] == {"items": [], "hidden": 0} and data["away_too"] == []

    def test_preview_saves_nothing_and_shows_deadlines_and_who_is_away(
        self, ws, marco, project, person, time_off, preview
    ):
        nora = person("Nora Lind")
        time_off(nora, january(7), january(12))
        state = State.objects.create(name="Todo", project=project, group="started", color="#000")
        issue = Issue.objects.create(name="Homepage", project=project, state=state, target_date=january(6))
        IssueAssignee.objects.create(issue=issue, assignee=marco, project=project)
        data = preview(marco, 4, 8).data
        # Marco isn't in that project
        assert data["work"] == {"items": [], "hidden": 1}
        [other] = data["away_too"]
        assert other["person"]["name"] == "Nora Lind"
        assert (other["first_day"], other["last_day"]) == (january(7), january(12))
        assert TimeOff.objects.count() == 1 and not Notification.objects.exists()

    def test_preview_hides_waiting_requests_of_others(self, lena, marco, person, time_off, preview):
        time_off(person("Nora Lind"), january(7), january(12), state="waiting")
        assert preview(marco, 4, 8).data["away_too"] == []

    def test_problems_come_as_text(self, marco, time_off, preview):
        time_off(marco, january(4), january(5))
        assert preview(marco, 5, 6).data["problem"] == (
            "You have time off from January 4, 2027 until January 5, 2027 already."
        )
        assert preview(marco, 9, 10).data["problem"] == ("There's no work on those days, so you don't need time off.")
        assert preview(marco, 9, 8).data["problem"] == "The last day can't be before the first."
        assert preview(marco, "soon").status_code == 400

    def test_changing_a_request_leaves_the_old_one_out(self, marco, time_off, preview, person):
        row = time_off(marco, january(4), january(5), state="waiting")
        data = preview(marco, 4, 8, request_id=str(row.id)).data
        assert (data["problem"], data["years"][0]["left_after"]) == (None, 25)
        theirs = time_off(person("Nora Lind"), january(4), january(5), state="waiting")
        assert preview(marco, 4, 8, request_id=str(theirs.id)).status_code == 404

    def test_below_zero_says_by_how_much(self, ws, marco, preview, admin, kind, time_off, clock, send):
        """25 given and 5 carried, and 28 days after those ended."""
        client_for(marco).get(f"{URL}allowances/")
        clock(2027, 1, 2, 12)
        time_off(marco, date(2027, 4, 5), date(2027, 5, 7))
        data = preview(marco, date(2027, 6, 7), date(2027, 6, 9)).data
        assert data["years"] == [
            {"first_day": january(1), "last_day": date(2027, 12, 31), "amount": 3, "left_after": 2, "over": 3}
        ]
        assert data["problem"] is None
        assert send(marco, date(2027, 6, 7), date(2027, 6, 9)).status_code == 201

    def test_only_admins_look_for_someone_else(self, ws, lena, marco, preview):
        assert preview(ws.owner, 4, person_id=str(marco.id)).data["asks"] == []
        assert preview(ws.owner, 4, person_id=str(marco.id)).data["needs_approval"] is False
        assert preview(lena, 4, person_id=str(marco.id)).status_code == 403


class TestSending:
    def test_the_answer(self, marco, send, kind):
        response = send(marco, 4, 8, note=" Skiing ")
        row = TimeOff.objects.get()
        assert response.data == {
            "id": str(row.id),
            "person": {"id": str(marco.id), "name": "Marco Ruiz", "avatar_url": None},
            "kind": {
                "id": str(kind("holiday").id),
                "preset": "holiday",
                "name": "",
                "color": "green",
                "icon": "globe",
                "type": "away",
                "unit": "days",
            },
            "first_day": january(4),
            "last_day": january(8),
            "first_is_half": False,
            "last_is_half": False,
            "minutes": None,
            "amount": 5.0,
            "state": "waiting",
            "approved_as": "",
            "asked_at": row.created_at,
            "asked_afterwards": False,
            "added_by": None,
            "note": "Skiing",
            "file": None,
            "answer": None,
            "waits_for": ["Lena Berg"],
            "can": {"change": True, "withdraw": True, "cancel": False, "decide": False, "add_file": True},
        }
        assert row.created_by == marco

    def test_weekend_only_is_refused(self, marco, send):
        response = send(marco, 9, 10)
        assert (response.status_code, response.data["error"]) == (
            400,
            "There's no work on those days, so you don't need time off.",
        )
        # They can still be somewhere else
        assert send(marco, 9, 10, preset="elsewhere").status_code == 201

    def test_overlap_is_refused_but_not_with_working_elsewhere(self, marco, send, time_off):
        time_off(marco, january(4), january(5), preset="elsewhere")
        assert send(marco, 4, 5).status_code == 201
        assert send(marco, 5, 6, preset="elsewhere").status_code == 201
        response = send(marco, 5, 6)
        assert (response.status_code, response.data["error"]) == (
            409,
            "You have time off from January 4, 2027 until January 5, 2027 already.",
        )

    def test_two_halves_fit_on_one_day(self, marco, send):
        assert [send(marco, 4, first_is_half=True).status_code for _ in range(3)] == [201, 201, 409]

    def test_a_few_hours_leave_room_for_the_other_half(self, marco, send, kind):
        kind("unpaid", unit="hours")
        assert send(marco, 4, preset="unpaid", minutes=120).status_code == 201
        assert send(marco, 4, first_is_half=True).status_code == 201
        assert send(marco, 5, preset="unpaid", minutes=300).status_code == 201
        assert send(marco, 5, first_is_half=True).status_code == 409

    def test_hours_that_fit_together_on_one_day(self, marco, send, kind):
        kind("unpaid", unit="hours")
        assert send(marco, 4, preset="unpaid", minutes=300).status_code == 201
        assert send(marco, 4, preset="unpaid", minutes=180).status_code == 201
        response = send(marco, 4, preset="unpaid", minutes=1)
        assert (response.status_code, response.data["error"]) == (
            409,
            "You have time off on January 4, 2027 already.",
        )

    def test_time_off_that_is_over_or_taken_back_is_no_overlap(self, marco, send, time_off):
        for state in ("sent_back", "withdrawn", "cancelled"):
            time_off(marco, january(4), january(5), state=state)
        assert send(marco, 4, 5).status_code == 201

    @pytest.mark.django_db(transaction=True)
    def test_two_overlapping_requests_at_once_leave_one(self, marco, send):
        one, two = while_open(lambda: send(marco, 4, 5), lambda: send(marco, 5, 6))
        assert (one.status_code, two.status_code) == (201, 409)
        assert TimeOff.objects.count() == 1

    def test_days_in_the_past_are_marked(self, marco, send, preview):
        monday = date(2026, 12, 21)
        assert preview(marco, monday).data["is_past"] is True
        assert send(marco, monday).data["asked_afterwards"] is True
        assert send(marco, TODAY).data["asked_afterwards"] is False

    @pytest.mark.parametrize(
        "days, text",
        [
            ((8, 4), "The last day can't be before the first."),
            ((date(2027, 1, 4), date(2028, 1, 5)), "Ask for up to a year at a time."),
            ((date(1999, 1, 4), date(1999, 1, 5)), "Pick days from this century."),
        ],
    )
    def test_days_that_do_not_work(self, marco, send, days, text):
        response = send(marco, *days)
        assert (response.status_code, response.data["error"]) == (400, text)

    def test_no_days_or_nonsense(self, marco, values):
        for fields in (
            {"first_day": None},
            {"first_day": "soon"},
            {"last_day": ""},
            {"kind_id": "x"},
            {"minutes": "a"},
        ):
            response = client_for(marco).post(REQUESTS, {**values(4), **fields}, format="json")
            assert response.status_code == 400 and set(response.data) == {"error"}

    def test_a_kind_or_person_of_another_workspace_is_404(self, ws, other_ws, marco, send, person, kind):
        theirs = set_up(other_ws).workspace.time_off_kinds.get(preset="holiday")
        for kind_id in (theirs.id, uuid4()):
            response = send(marco, 4, kind_id=str(kind_id))
            assert (response.status_code, response.data["error"]) == (404, "Pick a kind of time off from the list.")
        for user in (person("Zed Far", workspace=other_ws), person("Gina Wolf", role=5)):
            assert send(ws.owner, 4, person_id=str(user.id)).status_code == 404
        kind("holiday", archived_at=ws.created_at)
        assert send(marco, 4).status_code == 404
        assert not TimeOff.objects.exists()


class TestForSomeoneElse:
    def test_an_admin_adds_time_off_and_the_person_hears_it(self, ws, marco, lena, send):
        response = send(ws.owner, 4, 8, person_id=str(marco.id))
        assert (response.data["state"], response.data["approved_as"]) == ("approved", "added")
        assert (response.data["added_by"], response.data["person"]["name"]) == ("Tess Hill", "Marco Ruiz")
        [row] = Notification.objects.filter(receiver=marco)
        assert row.data == {
            "text_key": "time_off.notify.added",
            "params": {"name": "Tess Hill", "first_day": "2027-01-04", "last_day": "2027-01-08", "span": "days"},
            "url": f"/northside/time-off/?request={response.data['id']}",
        }
        assert messages(lena) == []

    def test_the_text_of_an_overlap_names_them(self, ws, marco, send, time_off):
        time_off(marco, january(4), january(5))
        response = send(ws.owner, 4, person_id=str(marco.id))
        assert (response.status_code, response.data["error"]) == (
            409,
            "Marco Ruiz has time off on those days already.",
        )

    def test_a_member_cannot_add_for_someone_else(self, marco, lena, send):
        """Not even their manager."""
        assert send(lena, 4, person_id=str(marco.id)).status_code == 403
        assert send(marco, 4, person_id=str(marco.id)).data["state"] == "waiting"


class TestReading:
    def test_your_own_and_your_peoples(self, ws, marco, lena, person, time_off):
        nora = person("Nora Lind")
        for user in (marco, lena, nora):
            time_off(user, january(4), january(4))

        def names(user, scope):
            data = client_for(user).get(f"{REQUESTS}?scope={scope}").data
            assert data["total"] == len(data["results"])
            return {row["person"]["name"] for row in data["results"]}, data["is_decider"]

        assert names(lena, "mine") == ({"Lena Berg"}, True)
        assert names(lena, "team") == ({"Marco Ruiz"}, True)
        assert names(ws.owner, "team") == ({"Lena Berg", "Marco Ruiz", "Nora Lind"}, True)
        assert names(nora, "team") == (set(), False)

    def test_filters(self, ws, admin, marco, lena, time_off):
        time_off(marco, january(4), january(8), state="waiting")
        time_off(marco, january(11), january(12))
        time_off(lena, january(11), january(12))

        def count(query):
            return admin.get(f"{REQUESTS}?scope=team&{query}").data["total"]

        assert count("state=waiting") == 1
        assert count(f"person={marco.id}") == 2
        assert count("first=2027-01-09") == 2
        assert count("last=2027-01-09") == 1
        assert count("first=2027-01-08&last=2027-01-08") == 1
        page = admin.get(f"{REQUESTS}?scope=team&limit=1&offset=1").data
        assert (page["total"], len(page["results"])) == (3, 1)
        for wrong in ("state=x", "person=x", "first=x"):
            assert admin.get(f"{REQUESTS}?scope=team&{wrong}").status_code == 400
        assert admin.get(f"{REQUESTS}?scope=team&person={uuid4()}").status_code == 404

    def test_one_request_with_what_is_there(self, ws, marco, lena, send, time_off, person):
        time_off(person("Nora Lind"), january(7), january(8))
        row_id = send(marco, 4, 8).data["id"]
        own = client_for(marco).get(f"{REQUESTS}{row_id}/").data
        assert (own["approval_id"], own["left_after"], own["over"]) == (None, 25, 0)
        assert [row["person"]["name"] for row in own["away_too"]] == ["Nora Lind"]
        assert own["work"] == {"items": [], "hidden": 0}
        theirs = client_for(lena).get(f"{REQUESTS}{row_id}/").data
        assert theirs["approval_id"] and theirs["can"] == {
            "change": False,
            "withdraw": False,
            "cancel": False,
            "decide": True,
            "add_file": False,
        }

    def test_a_colleague_gets_404(self, marco, person, send):
        row_id = send(marco, 4, 8).data["id"]
        nora = client_for(person("Nora Lind"))
        assert nora.get(f"{REQUESTS}{row_id}/").status_code == 404
        assert nora.patch(f"{REQUESTS}{row_id}/", {}, format="json").status_code == 404
        for action in ("withdraw", "cancel"):
            assert nora.post(f"{REQUESTS}{row_id}/{action}/").status_code == 404

    def test_the_list_of_fifty_costs_as_much_as_one_of_five(
        self, ws, admin, person, time_off, holiday, django_assert_max_num_queries
    ):
        holiday()
        for number in range(50):
            time_off(person(), january(4), january(5), state=("waiting", "approved")[number % 2])
        for limit in (5, 50):
            with django_assert_max_num_queries(15):
                assert len(admin.get(f"{REQUESTS}?scope=team&limit={limit}").data["results"]) == limit


class TestChanging:
    def patch(self, user, row_id, **fields):
        return client_for(user).patch(f"{REQUESTS}{row_id}/", fields, format="json")

    def test_change_while_it_waits(self, marco, lena, send, kind):
        row_id = send(marco, 4, 8, note="Skiing").data["id"]
        response = self.patch(marco, row_id, last_day="2027-01-06", kind_id=str(kind("unpaid").id), note="Sleeping")
        assert response.status_code == 200
        assert (response.data["amount"], response.data["state"]) == (3, "waiting")
        assert (response.data["kind"]["preset"], response.data["note"]) == ("unpaid", "Sleeping")
        assert messages(lena) == ["approvals.notify.asked"] * 2
        rows = RecordActivity.objects.filter(record_id=row_id, verb="updated")
        history = {row.field: (row.old_value, row.new_value) for row in rows}
        assert history["last_day"] == ("2027-01-08", "2027-01-06")
        assert history["kind"][0]["preset"] == "holiday"
        # The history says that the note changed, and not what it was
        assert history["note"] == (None, None)

    def test_nothing_new_asks_nobody_again(self, marco, lena, send):
        row_id = send(marco, 4, 8).data["id"]
        assert self.patch(marco, row_id, last_day="2027-01-08").status_code == 200
        assert messages(lena) == ["approvals.notify.asked"]

    def test_a_change_is_checked_like_a_new_one(self, marco, send, time_off):
        time_off(marco, january(11), january(12))
        row_id = send(marco, 4, 8).data["id"]
        assert self.patch(marco, row_id, last_day="2027-01-11").status_code == 409
        assert self.patch(marco, row_id, last_day="2027-01-03").status_code == 400
        assert self.patch(marco, row_id, kind_id=str(uuid4())).status_code == 404
        # Nothing of it stayed, and it still waits
        row = client_for(marco).get(f"{REQUESTS}{row_id}/").data
        assert (row["last_day"], row["state"], row["waits_for"]) == (january(8), "waiting", ["Lena Berg"])

    def test_only_the_person_changes_it(self, ws, marco, lena, send):
        row_id = send(marco, 4, 8).data["id"]
        for user in (lena, ws.owner):
            assert self.patch(user, row_id, last_day="2027-01-06").status_code == 403
            assert act(user, row_id, "withdraw").status_code == 403

    def test_change_after_a_yes_is_refused(self, marco, time_off):
        row = time_off(marco, january(4), january(8))
        response = self.patch(marco, row.id, last_day="2027-01-06")
        assert (response.status_code, response.data["error"]) == (409, "It was already answered. Load it again.")

    def test_withdraw(self, marco, lena, send):
        row_id = send(marco, 4, 8).data["id"]
        response = act(marco, row_id, "withdraw")
        assert (response.status_code, response.data["state"]) == (200, "withdrawn")
        assert response.data["can"] == dict.fromkeys(("change", "withdraw", "cancel", "decide", "add_file"), False)
        response = act(marco, row_id, "withdraw")
        assert (response.status_code, response.data["error"]) == (409, "Marco Ruiz took it back.")
        assert send(marco, 4, 8).status_code == 201


    def test_what_came_back_can_be_withdrawn(self, ws, marco, lena, send):
        from plane.utils.approvals import decide

        row_id = send(marco, 4, 8).data["id"]
        decide("time_off", row_id, by=lena, state="sent_back", note="Can you take Monday instead?")
        assert client_for(marco).get(f"{REQUESTS}{row_id}/").data["can"]["withdraw"] is True
        for user in (lena, ws.owner):
            assert act(user, row_id, "withdraw").status_code == 403
        response = act(marco, row_id, "withdraw")
        assert (response.status_code, response.data["state"]) == (200, "withdrawn")
        assert response.data["can"]["change"] is False
        assert RecordActivity.objects.filter(record_id=row_id, verb="withdrawn").count() == 1
        assert act(marco, row_id, "withdraw").status_code == 409


class TestCancelling:
    def test_cancel_before_the_first_day_gives_all_days_back(self, marco, lena, time_off):
        row = time_off(marco, january(4), january(8))
        response = act(marco, row.id, "cancel")
        assert (response.status_code, response.data["state"]) == (200, "cancelled")
        [message] = Notification.objects.filter(receiver=lena)
        assert message.data["text_key"] == "time_off.notify.cancelled"
        assert message.data["params"] == {
            "name": "Marco Ruiz",
            "first_day": "2027-01-04",
            "last_day": "2027-01-08",
            "span": "days",
        }
        [balance] = client_for(marco).get(f"{URL}allowances/").data["sums"]
        assert balance["next_year"]["given"] == 25
        assert act(marco, row.id, "cancel").status_code == 409

    def test_cancel_halfway_keeps_until_today(self, marco, lena, time_off):
        row = time_off(marco, date(2026, 12, 21), date(2026, 12, 31), last_is_half=True)
        response = act(marco, row.id, "cancel")
        assert (response.data["state"], response.data["last_day"], response.data["amount"]) == ("approved", TODAY, 3)
        [message] = Notification.objects.filter(receiver=lena)
        # The days that came back
        assert (message.data["params"]["first_day"], message.data["params"]["last_day"]) == ("2026-12-24", "2026-12-31")
        response = act(marco, row.id, "cancel")
        assert (response.status_code, response.data["error"]) == (
            400,
            "These days are over. Ask an admin if something's wrong.",
        )

    def test_an_admin_cancels_days_that_are_over(self, ws, marco, lena, time_off):
        row = time_off(marco, date(2026, 12, 14), date(2026, 12, 15))
        assert act(marco, row.id, "cancel").status_code == 400
        assert act(ws.owner, row.id, "cancel").data["state"] == "cancelled"
        assert messages(marco) == ["time_off.notify.cancelled"]
        assert messages(lena) == []

    def test_an_admin_can_cancel_all_of_days_that_run(self, ws, marco, time_off):
        row = time_off(marco, date(2026, 12, 21), date(2026, 12, 31))
        assert act(marco, row.id, "cancel", all=True).status_code == 403
        assert act(ws.owner, row.id, "cancel").data["last_day"] == TODAY
        assert act(ws.owner, row.id, "cancel", all=True).data["state"] == "cancelled"

    def test_a_manager_cannot_cancel(self, marco, lena, time_off):
        row = time_off(marco, january(4), january(8))
        assert act(lena, row.id, "cancel").status_code == 403

    def test_whoever_said_yes_hears_it_too(self, ws, marco, lena, send):
        from plane.utils.approvals import decide

        row_id = send(marco, 4, 8).data["id"]
        decide("time_off", row_id, by=ws.owner, state="approved")
        act(marco, row_id, "cancel")
        assert messages(ws.owner)[-1] == messages(lena)[-1] == "time_off.notify.cancelled"


class TestEvents:
    """What automations and webhooks hear."""

    def published(self, events, change):
        return [(event["verb"], [row["field"] for row in event["changes"]]) for event in events(change)]

    def test_only_what_was_approved_leaves(self, ws, marco, lena, send, events):
        ids = []
        assert self.published(events, lambda: ids.append(send(marco, 4, 8, note="Skiing").data["id"])) == []
        client = client_for(marco)
        assert self.published(events, lambda: client.patch(f"{REQUESTS}{ids[0]}/", {"note": "x"}, format="json")) == []
        assert self.published(events, lambda: act(marco, ids[0], "withdraw")) == []
        assert self.published(events, lambda: send(ws.owner, 4, 8, person_id=str(marco.id))) == [("approved", [])]
        row = TimeOff.objects.get(state="approved")
        assert self.published(events, lambda: act(marco, row.id, "cancel")) == [("cancelled", [])]

    def test_shorter_days_name_only_the_days(self, marco, time_off, events):
        row = time_off(marco, TODAY - timedelta(days=2), TODAY + timedelta(days=5))
        assert self.published(events, lambda: act(marco, row.id, "cancel")) == [("updated", ["last_day"])]

    def test_a_private_place_never_leaves(self, marco, send, kind, events):
        assert self.published(events, lambda: send(marco, 4, preset="elsewhere")) == [("approved", [])]
        kind("elsewhere", is_private=True)
        assert self.published(events, lambda: send(marco, 5, preset="elsewhere")) == []

    def test_webhooks_get_who_and_when(self, marco, time_off):
        row = time_off(marco, date(2026, 12, 21), preset="sick", note="Flu")
        assert row.webhook_data() == {
            "person": {"id": str(marco.id), "name": "Marco Ruiz"},
            "first_day": date(2026, 12, 21),
            "last_day": TODAY,
            "away": True,
        }
