# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Winning a deal, which makes its budget count, and taking that back."""

from datetime import date
from unittest import mock

import pytest
from django.db import transaction
from django.utils import timezone

from plane.db.models import (
    Budget,
    BudgetPeriod,
    ClientCompany,
    Deal,
    DealMember,
    DealMove,
    DealStep,
    Notification,
    RecordActivity,
    Service,
    TimeEntry,
    WorkItemService,
)
from plane.tests.contract.app.budget.conftest import Person
from plane.tests.factories import WorkspaceMemberFactory
from plane.tests.team import while_open
from plane.utils import deals as deal_changes
from plane.utils.deals import locked_deal, stages_of, win_deal

pytestmark = [pytest.mark.contract, pytest.mark.django_db]

LINE = {"name": "Design", "quantity": "40", "price": "100"}


def url(deal, *path):
    return "/".join(["deals", deal["id"], *path, ""])


def win(person, deal, **data):
    return person.call("post", url(deal, "win"), {"start": None, **data})


def by_client(deal, by=None):
    """What a yes on a proposal does."""
    with transaction.atomic():
        win_deal(locked_deal("northside", deal["id"]), by=by, source="proposal")


def lose(deal, workspace):
    Deal.objects.filter(pk=deal["id"]).update(stage=stages_of(workspace)[-1], closed_at=timezone.now())


class TestWinning:
    def test_it_makes_the_budget_active(self, mia, make_deal, clock):
        clock("2026-12-15T12:00:00Z")
        deal = make_deal(mia, lines=[LINE])
        line = Service.objects.get()
        won = win(mia, deal)
        assert won.status_code == 200
        assert (won.data["state"], won.data["amount"], won.data["chance"]) == ("won", "4000.00", 100)
        assert (won.data["closed_at"].date(), won.data["started_at"]) == (date(2026, 12, 15), None)
        [budget] = mia.ok("get", "budgets/")["budgets"]
        assert (budget["id"], budget["state"], budget["total"]) == (deal["budget_id"], "active", "4000.00")
        assert budget["deal"] == {"id": deal["id"], "name": "New website"}
        again = Service.objects.get()
        assert (again.id, again.quantity, again.price, again.version) == (line.id, line.quantity, line.price, 1)

    def test_just_mark_as_won(self, mia, make_deal, clock):
        """Setting up the work waits as a step, so nobody forgets it."""
        clock("2026-12-15T12:00:00Z")
        won = win(mia, make_deal(mia)).data
        [step] = won["steps"]
        assert (step["kind"], step["text"], step["due_on"], step["person"]["name"]) == (
            *("start_work", "Start the work"),
            *(date(2026, 12, 15), "Mia Diaz"),
        )
        budget = Budget.objects.get()
        assert (budget.starts_on, budget.ends_on, budget.project) == (None, None, None)

    def test_a_lead_becomes_a_client_and_past_ones_stay(self, admin, make_client, make_deal):
        lead = make_deal(admin, None, client_name="Riverside")
        assert win(admin, lead).data["client"]["stage"] == "client"
        past = make_client("Old Mill", stage="past")
        assert win(admin, make_deal(admin, past)).data["client"]["stage"] == "past"

    def test_an_open_proposal_asks_first(self, mia, make_deal, version_of):
        deal = make_deal(mia)
        row = Deal.objects.get()
        version_of(row, 1, state="declined")
        proposal, draft = version_of(row, 2, state="sent"), version_of(row, 3)
        response = win(mia, deal)
        assert (response.status_code, response.data) == (
            409,
            {
                "code": "proposal_open",
                "error": "The proposal is still open. Winning the deal closes it.",
                "proposal": {"id": str(proposal.id), "number": "PRO-0001", "version": 2, "title": "New website"},
            },
        )
        proposal.refresh_from_db()
        assert (Budget.objects.get().state, proposal.state) == ("proposed", "sent")
        assert win(mia, deal, closes_proposal=True).status_code == 200
        for version, state in ((proposal, "closed"), (draft, "draft")):
            version.refresh_from_db()
            assert version.state == state
        closed = RecordActivity.objects.get(record_type="proposal")
        assert (closed.record_id, closed.verb, closed.actor) == (proposal.id, "closed", mia.user)

    def test_twice(self, mia, make_deal):
        deal = make_deal(mia)
        win(mia, deal)
        response = win(mia, deal)
        assert (response.status_code, response.data["code"], response.data["error"]) == (
            *(409, "already_won"),
            "This deal is won already.",
        )
        assert response.data["deal"]["state"] == "won"

    def test_a_lost_deal(self, mia, ws, make_deal):
        deal = make_deal(mia)
        lose(deal, ws)
        assert mia.refused("post", url(deal, "win"), {"start": None})[0] == "This deal is lost. Reopen it first."

    def test_who(self, admin, mia, noor, make_deal, django_capture_on_commit_callbacks):
        deal = make_deal(mia)
        assert win(noor, deal).status_code == 404
        DealMember.objects.create(deal_id=deal["id"], user=noor.user)
        assert win(noor, deal).status_code == 403
        assert win(admin, deal).status_code == 200
        # The owner hears about it when someone else did it
        message = Notification.objects.get()
        assert (message.receiver, message.data["text_key"], message.data["params"]) == (
            *(mia.user, "deals.notify.won"),
            {"deal": "New website", "client": "Bakery"},
        )
        Notification.objects.all().delete()
        win(mia, make_deal(mia))
        assert not Notification.objects.exists()

    def test_a_win_that_fails_keeps_nothing(self, mia, make_deal):
        deal = make_deal(mia, lines=[LINE])
        with mock.patch.object(deal_changes, "add_step", side_effect=RuntimeError):
            assert win(mia, deal).status_code == 500
        assert (Budget.objects.get().state, Deal.objects.get().stage.kind) == ("proposed", "open")
        assert (DealMove.objects.count(), DealStep.objects.count()) == (1, 0)

    def test_its_history_and_events(self, mia, make_deal, django_capture_on_commit_callbacks):
        deal = make_deal(mia, None, client_name="Riverside")
        with mock.patch("plane.utils.activity.publish_event.delay") as published:
            with django_capture_on_commit_callbacks(execute=True):
                win(mia, deal)
        events = [
            (event["record_type"], event["verb"], [(change["field"], change["new"]) for change in event["changes"]])
            for event in (call.args[0] for call in published.call_args_list)
        ]
        won = {"id": str(Deal.objects.get().stage_id), "name": "Won"}
        assert events == [
            ("budget", "updated", [("state", "active")]),
            ("deal", "won", [("stage", won)]),
            ("client", "updated", [("stage", "client")]),
        ]


class TestAYesFromTheClient:
    def test_nobody_on_the_team_did_it(self, admin, bakery, make_deal):
        """Even an archived client can say yes to what they were sent."""
        deal = make_deal(admin, lines=[LINE])
        ClientCompany.objects.update(archived_at=timezone.now())
        by_client(deal)
        assert admin.ok("get", url(deal))["state"] == "won"
        assert DealMove.objects.get(to_kind="won").moved_by is None
        assert Budget.objects.get().state == "active"
        # Again is fine, and changes nothing
        by_client(deal)
        assert (DealMove.objects.filter(to_kind="won").count(), DealStep.objects.count()) == (1, 1)


class TestReopening:
    def test_a_won_deal(self, mia, ws, make_deal):
        deal = make_deal(mia, lines=[LINE])
        mia.ok("put", url(deal, "kind"), {"kind": "retainer", "months": 12})
        talking = stages_of(ws)[1]
        mia.ok("post", url(deal, "move"), {"stage_id": str(talking.id)})
        assert win(mia, deal).data["can_reopen"] is True
        mia.ok("patch", f"budgets/{deal['budget_id']}/", {"starts_on": "2026-12-01", "name": "Another name"})
        assert BudgetPeriod.objects.exists()
        reopened = mia.ok("post", url(deal, "reopen"))
        assert (reopened["state"], reopened["stage_id"], reopened["closed_at"]) == ("open", str(talking.id), None)
        assert (reopened["steps"], reopened["amount"], reopened["months"]) == ([], "4000.00", 12)
        budget = Budget.objects.get()
        assert (budget.state, budget.starts_on, budget.ends_on, budget.name) == ("proposed", None, None, "New website")
        assert not BudgetPeriod.objects.exists()
        assert mia.ok("get", "budgets/")["budgets"] == []

    def test_a_lost_deal(self, mia, ws, make_deal):
        deal = make_deal(mia)
        lose(deal, ws)
        assert mia.ok("get", url(deal))["can_reopen"] is True
        assert mia.ok("post", url(deal, "reopen"))["stage_id"] == str(stages_of(ws)[0].id)

    def test_the_stage_it_was_in_is_gone(self, admin, ws, make_deal):
        new, talking, *_ = stages_of(ws)
        deal = make_deal(admin, stage_id=str(talking.id))
        win(admin, deal)
        admin.ok("delete", f"deal-stages/{talking.id}/")
        assert admin.ok("post", url(deal, "reopen"))["stage_id"] == str(new.id)

    def test_with_time_on_it(self, admin, mia, item, make_deal):
        deal = make_deal(mia, lines=[LINE])
        win(mia, deal)
        TimeEntry.objects.create(
            **{"workspace": item.workspace, "project": item.project, "issue": item, "user": mia.user},
            **{"date": "2026-12-10", "minutes": 60, "service": Service.objects.get()},
        )
        assert mia.ok("get", url(deal))["can_reopen"] is False
        assert mia.refused("post", url(deal, "reopen"))[0] == (
            "There's already time on this budget, so the deal stays won."
        )

    def test_what_isnt_closed_or_isnt_theirs(self, admin, mia, noor, make_deal):
        deal = make_deal(mia)
        assert mia.refused("post", url(deal, "reopen"))[0] == "This deal is open already."
        win(mia, deal)
        assert noor.call("post", url(deal, "reopen")).status_code == 404
        DealMember.objects.create(deal_id=deal["id"], user=noor.user)
        assert noor.call("post", url(deal, "reopen")).status_code == 403
        assert noor.ok("get", url(deal))["can_reopen"] is False


class TestTheBudgetOfAWonDeal:
    def test_it_stays(self, admin, person, make_deal):
        deal = make_deal(admin)
        win(admin, deal)
        path = f"budgets/{deal['budget_id']}/"
        assert admin.refused("delete", path)[0] == (
            "This budget comes from the deal New website, so it stays. Finish it instead."
        )
        # They see every budget, and not every deal
        assert person(money="all").refused("delete", path)[0] == (
            "This budget comes from a deal, so it stays. Finish it instead."
        )

    def test_people_on_the_deal_dont_get_the_budget(self, mia, noor, make_deal):
        deal = make_deal(mia)
        DealMember.objects.create(deal_id=deal["id"], user=noor.user)
        assert noor.ok("get", url(deal))["budget_can_open"] is True
        win(mia, deal)
        assert noor.ok("get", url(deal))["budget_can_open"] is False
        assert noor.call("get", f"budgets/{deal['budget_id']}/").status_code == 404


@pytest.fixture
def pitch(ws, bakery):
    """A deal of the workspace's owner with one line, for tests with real transactions."""
    admin = Person(ws.owner)
    deal = admin.ok("post", "deals/", {"name": "New website", "client_id": str(bakery.id)})
    admin.ok("post", f"budgets/{deal['budget_id']}/lines/", {"lines": [LINE]})
    return deal


@pytest.mark.django_db(transaction=True)
class TestAtTheSameMoment:
    def test_two_presses(self, ws, pitch):
        first, second = while_open(lambda: win(Person(ws.owner), pitch), lambda: win(Person(ws.owner), pitch))
        assert (first.status_code, second.status_code, second.data["code"]) == (200, 409, "already_won")
        assert (DealMove.objects.filter(to_kind="won").count(), DealStep.objects.count()) == (1, 1)

    def test_a_line_saved_while_winning(self, ws, pitch):
        """What the client agreed to is what the budget keeps."""
        line = Service.objects.get()
        change = {"version": line.version, "price": "1"}
        path = f"budgets/{pitch['budget_id']}/lines/{line.id}/"
        _, late = while_open(lambda: by_client(pitch), lambda: Person(ws.owner).call("patch", path, change))
        assert (late.status_code, late.data["code"], late.data["budget"]["state"]) == (409, "changed", "active")
        assert Service.objects.get().price == 100

    def test_reopening_while_someone_logs_time(self, ws, web, bakery, pitch, make_item):
        """Time never ends up on a budget that's only offered."""
        admin, item = Person(ws.owner), make_item(web, bakery)
        WorkItemService.objects.create(issue=item, project=web, service=Service.objects.get())
        win(admin, pitch)
        reopened, logged = while_open(
            lambda: admin.call("post", url(pitch, "reopen")), lambda: Person(ws.owner).log(item)
        )
        assert (reopened.status_code, logged.status_code) == (200, 201)
        assert TimeEntry.objects.get().service is None

        win(admin, pitch)
        line = str(Service.objects.get().id)
        logged, reopened = while_open(
            lambda: Person(ws.owner).log(item, service_id=line), lambda: admin.call("post", url(pitch, "reopen"))
        )
        assert (logged.status_code, reopened.status_code) == (201, 400)

        TimeEntry.objects.all().delete()
        reopened, logged = while_open(
            lambda: admin.call("post", url(pitch, "reopen")),
            lambda: Person(ws.owner).log(item, service_id=line),
        )
        assert (reopened.status_code, logged.status_code, logged.data["field"]) == (200, 400, "service_id")

    def test_reopening_while_someone_moves_many_hours(self, ws, web, bakery, pitch, make_item):
        admin, item = Person(ws.owner), make_item(web, bakery)
        line = str(Service.objects.get().id)
        admin.log(item)
        win(admin, pitch)
        move = {"entry_ids": [str(TimeEntry.objects.get().id)], "changes": {"service_id": line}}
        reopened, moved = while_open(
            lambda: admin.call("post", url(pitch, "reopen")),
            lambda: Person(ws.owner).call("post", "time/entries/change/", move),
        )
        assert (reopened.status_code, moved.status_code) == (200, 200)
        assert TimeEntry.objects.get().service is None

    def test_handing_it_over_while_the_old_owner_wins_it(self, ws, pitch):
        """Whoever lost the deal in the meantime can't change it anymore."""
        mia = WorkspaceMemberFactory(workspace=ws, role=15, money_access="own").member
        Person(ws.owner).ok("patch", url(pitch), {"owner_id": str(mia.id)})
        _, late = while_open(
            lambda: Person(ws.owner).ok("patch", url(pitch), {"owner_id": str(ws.owner_id)}),
            lambda: win(Person(mia), pitch),
        )
        assert late.status_code == 404
        assert Deal.objects.get().stage.kind == "open"
