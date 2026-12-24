# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Losing a deal: always with a reason, so the team learns from it."""

from unittest import mock
from uuid import uuid4

import pytest

from plane.db.models import Budget, Deal, DealMember, DealStep, LostReason
from plane.tests.contract.app.budget.conftest import Person
from plane.tests.team import while_open
from plane.utils import deals as deal_changes
from plane.utils.deals import reasons_of, stages_of

pytestmark = [pytest.mark.contract, pytest.mark.django_db]


def url(deal, *path):
    return "/".join(["deals", deal["id"], *path, ""])


@pytest.fixture
def price(ws):
    return reasons_of(ws)[0]


class TestLosing:
    def test_with_a_reason_and_a_note(self, mia, make_deal, price, clock):
        clock("2026-12-15T12:00:00Z")
        deal = make_deal(mia)
        mia.ok("post", url(deal, "steps"), {"text": "Call"})
        lost = mia.ok("post", url(deal, "lose"), {"reason_id": str(price.id), "note": "Twice our price"})
        assert (lost["state"], lost["lost_reason"], lost["lost_note"]) == (
            "lost",
            {"id": str(price.id), "key": "price", "name": ""},
            "Twice our price",
        )
        assert (str(lost["closed_at"])[:10], lost["can_reopen"], lost["chance"]) == ("2026-12-15", True, 0)
        # Its steps go quiet, and its budget stays an offer
        assert mia.ok("get", "deal-steps/mine/")["results"] == []
        assert (DealStep.objects.get().done_at, Budget.objects.get().state) == (None, "proposed")

    def test_a_reason_is_needed(self, mia, other_ws, make_deal, price):
        deal = make_deal(mia)
        old = LostReason.objects.create(workspace=price.workspace, name="Old", archived_at="2026-12-01T00:00Z")
        for reason in (None, "", "price", str(uuid4()), str(old.id), str(reasons_of(other_ws)[0].id)):
            assert mia.refused("post", url(deal, "lose"), {"reason_id": reason}) == ("Pick a reason.", "reason_id")
        assert mia.refused("post", url(deal, "lose"), {}) == ("Pick a reason.", "reason_id")
        assert Deal.objects.get().stage.kind == "open"

    def test_a_long_note(self, mia, make_deal, price):
        data = {"reason_id": str(price.id), "note": "x" * 1001}
        assert mia.refused("post", url(make_deal(mia), "lose"), data)[1] == "note"

    def test_it_closes_the_proposal(self, mia, make_deal, price, version_of):
        deal, other = make_deal(mia), make_deal(mia)
        proposals = [version_of(Deal.objects.get(pk=row["id"]), 1, state="sent") for row in (deal, other)]
        mia.ok("post", url(deal, "lose"), {"reason_id": str(price.id)})
        # All of it or nothing
        with mock.patch.object(deal_changes, "set_stage", side_effect=RuntimeError):
            assert mia.call("post", url(other, "lose"), {"reason_id": str(price.id)}).status_code == 500
        for proposal, state in zip(proposals, ("closed", "sent"), strict=True):
            proposal.refresh_from_db()
            assert proposal.state == state
        assert Deal.objects.get(pk=other["id"]).stage.kind == "open"

    def test_a_closed_deal(self, mia, make_deal, price):
        won, lost = make_deal(mia), make_deal(mia)
        mia.ok("post", url(won, "win"), {"start": None})
        mia.ok("post", url(lost, "lose"), {"reason_id": str(price.id)})
        assert mia.refused("post", url(won, "lose"), {"reason_id": str(price.id)})[0] == "This deal is won."
        assert mia.refused("post", url(lost, "lose"), {"reason_id": str(price.id)})[0] == "This deal is lost already."

    def test_who(self, mia, noor, make_deal, price):
        deal = make_deal(mia)
        assert noor.call("post", url(deal, "lose"), {"reason_id": str(price.id)}).status_code == 404
        DealMember.objects.create(deal_id=deal["id"], user=noor.user)
        assert noor.call("post", url(deal, "lose"), {"reason_id": str(price.id)}).status_code == 403

    def test_reopening_brings_it_back(self, mia, ws, make_deal, price):
        deal, talking = make_deal(mia), stages_of(ws)[1]
        mia.ok("post", url(deal, "steps"), {"text": "Call"})
        mia.ok("post", url(deal, "move"), {"stage_id": str(talking.id)})
        mia.ok("post", url(deal, "lose"), {"reason_id": str(price.id), "note": "Twice our price"})
        page = mia.ok("post", url(deal, "reopen"))
        assert (page["stage_id"], page["lost_reason"], page["lost_note"], page["closed_at"]) == (
            *(str(talking.id), None),
            *("", None),
        )
        assert [step["text"] for step in mia.ok("get", "deal-steps/mine/")["results"]] == ["Call"]
        verbs = [row["verb"] for row in mia.ok("get", f"activity/deal/{deal['id']}/")["results"]]
        assert verbs[:2] == ["reopened", "lost"]

    def test_why_stays_with_the_team(self, mia, make_deal, price, django_capture_on_commit_callbacks):
        deal = make_deal(mia)
        with mock.patch("plane.utils.activity.publish_event.delay") as published:
            with django_capture_on_commit_callbacks(execute=True):
                mia.ok("post", url(deal, "lose"), {"reason_id": str(price.id), "note": "Twice our price"})
        [event] = [call.args[0] for call in published.call_args_list]
        assert (event["record_type"], event["verb"]) == ("deal", "lost")
        assert "Twice" not in str(event) and "price" not in str(event).lower()
        assert "Twice" not in str(Deal.objects.get().webhook_data())


@pytest.mark.django_db(transaction=True)
def test_win_and_lose_at_once(ws, bakery):
    """The budget counts exactly when the deal is won."""
    admin, reason = Person(ws.owner), str(reasons_of(ws)[0].id)
    for first, second, state in [
        (("win", {"start": None}), ("lose", {"reason_id": reason}), "active"),
        (("lose", {"reason_id": reason}), ("win", {"start": None}), "proposed"),
    ]:
        deal = admin.ok("post", "deals/", {"name": "New website", "client_id": str(bakery.id)})
        did, late = while_open(
            lambda: admin.call("post", url(deal, first[0]), first[1]),
            lambda: Person(ws.owner).call("post", url(deal, second[0]), second[1]),
        )
        assert (did.status_code, late.status_code) == (200, 400)
        assert Budget.objects.get(pk=deal["budget_id"]).state == state
