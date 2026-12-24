# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Rules about proposals: whoever can't open the deal hears nothing, and nobody hears an amount."""

import pytest
from django.utils import timezone

from plane.db.models import AutomationRun, DealMember, Proposal
from plane.tests.contract.app.automations.test_deals import act, add_deal, mia, noor, sales, seller  # noqa: F401
from plane.utils.activity import record_activity
from plane.utils.automations.parts import Offer
from plane.utils.modules import turn_off

from .helpers import BASE, add_rule, api, only, tell, when

# The fixtures of the deals work here too, and a fixture that uses one repeats its name
# ruff: noqa: F811

pytestmark = [pytest.mark.contract, pytest.mark.django_db]
# What every rule can use
ALWAYS = {"link", "today"}
KEYS = {"proposal.opened", "proposal.accepted", "proposal.declined"}


@pytest.fixture
def propose(ws, add_deal):
    """A version that was sent, for a deal of this person."""

    def make(user, name="New website", state="sent", **fields):
        deal = add_deal(user, name, **fields)
        return Proposal.objects.create(
            **{"workspace": ws, "deal": deal, "version": 1, "number": "PRO-0007", "title": name, "state": state},
            **{"language": "en", "subtotal": "98765.00", "sent_at": timezone.now()},
        )

    return make


@pytest.fixture
def happens(django_capture_on_commit_callbacks):
    def go(proposal, verb):
        with django_capture_on_commit_callbacks(execute=True):
            record_activity(proposal, verb, actor=None, source="portal")

    return go


class TestTriggers:
    @pytest.mark.parametrize("verb", ["opened", "accepted", "declined"])
    def test_each_runs_once(self, ws, tess, mia, propose, happens, told, verb):
        add_rule(tess, ws, f"proposal.{verb}", [tell(tess, text="{number} {name} for {client}, {owner}")])
        proposal = propose(mia)
        for other in {"opened", "accepted", "declined", "sent"} - {verb}:
            happens(proposal, other)
        assert told.texts == []
        happens(proposal, verb)
        assert told.texts == ["PRO-0007 New website for Acme, Mia Diaz"]
        [run] = AutomationRun.objects.all()
        assert (run.record_type, run.record_id, run.record_name) == ("proposal", proposal.id, "New website")

    def test_a_draft_starts_nothing(self, ws, tess, mia, propose, happens, told):
        add_rule(tess, ws, "proposal.opened", [tell(tess)])
        happens(propose(mia, state="draft"), "opened")
        assert told.texts == []

    def test_the_owner_by_role(self, ws, tess, mia, propose, happens, told):
        add_rule(tess, ws, "proposal.accepted", [tell("owner")])
        happens(propose(mia), "accepted")
        assert told.names == ["Mia"]

    def test_only_for_one_client(self, ws, tess, mia, bolt, acme, propose, happens, told):
        for_bolt = only(when("client", "is", [str(bolt.id)]))
        add_rule(tess, ws, "proposal.opened", [tell(tess, text="{client}")], conditions=for_bolt)
        for client in (acme, bolt):
            happens(propose(tess, client=client), "opened")
        assert told.texts == ["Bolt"]

    def test_a_rule_for_some_projects(self, ws, tess, web, bolt, propose, happens, told):
        add_rule(tess, ws, "proposal.opened", [tell(tess)], projects=[web])
        happens(propose(tess, "Ours"), "opened")
        happens(propose(tess, "Elsewhere", client=bolt), "opened")
        assert told.texts == ["Ours needs you"]


class TestWhoHears:
    def test_only_people_who_can_open_the_deal(self, ws, tess, mia, noor, omar, propose, happens, told):
        add_rule(tess, ws, "proposal.accepted", [tell(noor, omar, mia)])
        proposal = propose(mia)
        happens(proposal, "accepted")
        assert told.names == ["Mia"]
        DealMember.objects.create(deal=proposal.deal, user=noor)
        happens(proposal, "accepted")
        assert sorted(told.names) == ["Mia", "Mia", "Noor"]

    def test_readers_answer_the_same_as_rows(self, ws, tess, mia, noor, omar, gina, propose, other):
        everyone = [tess, mia, noor, omar, gina, other.owner]
        proposal = propose(mia)
        DealMember.objects.create(deal=proposal.deal, user=noor)
        about = Offer(ws.slug).abouts["proposal"]
        opens = {user.id for user in everyone if about.rows(user, ws.slug).filter(pk=proposal.pk).exists()}
        assert about.readers(proposal, [user.id for user in everyone], ws.slug) == opens == {tess.id, mia.id, noor.id}


class TestWhatTheyOffer:
    def offered(self, user):
        return api(user).get(f"{BASE}/automations/options/").data["triggers"]

    def test_no_amounts(self, ws, tess, mia, propose, happens, told):
        found = [trigger for trigger in self.offered(tess) if trigger["key"] in KEYS]
        assert {trigger["key"] for trigger in found} == KEYS
        for trigger in found:
            assert {field["key"] for field in trigger["fields"]} == {"name", "client", "owner"}
            assert {word["key"] for word in trigger["words"]} == {"name", "client", "owner", "number", *ALWAYS}
        add_rule(tess, ws, "proposal.accepted", [tell(tess, text="{name} {client} {owner} {number}")])
        happens(propose(mia), "accepted")
        assert "98765" not in str(told.messages)

    def test_sales_off_hides_them(self, ws, tess):
        turn_off(ws, "sales")
        assert not KEYS & {trigger["key"] for trigger in self.offered(tess)}
