# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Rules about deals: whoever can't open a deal gets no run, no message and no name of it. Never an amount either."""

import json
from datetime import timedelta
from unittest import mock

import pytest
from django.db import transaction
from django.utils import timezone

from plane.db.models import (
    AutomationRun,
    ClientCompany,
    Deal,
    DealMember,
    ProjectMember,
    Service,
    WorkspaceMember,
)
from plane.utils.automations import clock
from plane.utils.automations.engine import on_event
from plane.utils.automations.parts import Offer
from plane.utils.deals import locked_deal, stages_of, win_deal
from plane.utils.modules import turn_off, turn_on

from .helpers import BASE, add_person, add_rule, api, event, only, tell, when

pytestmark = [pytest.mark.contract, pytest.mark.django_db]


@pytest.fixture(autouse=True)
def sales(ws, other):
    turn_on(ws, "sales")
    turn_on(other, "sales")


@pytest.fixture
def seller(ws, web):
    """Add someone who sees the amounts of their own budgets."""

    def add(name, money="own"):
        user = add_person(ws, name, web=(web, 15))
        WorkspaceMember.objects.filter(workspace=ws, member=user).update(money_access=money)
        return user

    return add


@pytest.fixture
def mia(seller):
    return seller("Mia Diaz")


@pytest.fixture
def noor(seller):
    return seller("Noor Aziz")


@pytest.fixture
def act(django_capture_on_commit_callbacks):
    """Use the app as someone, and let everything that waits for it run."""

    def call(user, method, path, data=None, base=BASE):
        with django_capture_on_commit_callbacks(execute=True):
            answer = getattr(api(user), method)(f"{base}{path}", data, format="json")
        assert answer.status_code in (200, 201, 204), getattr(answer, "data", answer)
        return answer.data

    return call


@pytest.fixture
def add_deal(act, acme):
    def add(user, name="New website", client=acme, **fields):
        about = {"client_id": str(client.id)} if client else {}
        return Deal.objects.get(pk=act(user, "post", "/deals/", {"name": name, **about, **fields})["id"])

    return add


@pytest.fixture
def win(act):
    def by_hand(user, deal):
        act(user, "post", f"/deals/{deal.id}/win/", {"start": None})

    return by_hand


def of_kind(workspace, kind):
    return next(stage for stage in stages_of(workspace) if stage.kind == kind)


class TestTriggers:
    def test_a_won_deal_runs_the_rule_once(self, ws, tess, mia, add_deal, win, told):
        add_rule(tess, ws, "deal.won", [tell(tess, text="{name} for {client}, looked after by {owner}")])
        deal = add_deal(mia)
        assert not AutomationRun.objects.exists()
        win(mia, deal)
        assert told.texts == ["New website for Acme, looked after by Mia Diaz"]
        [run] = AutomationRun.objects.all()
        assert (run.record_type, run.record_id, run.record_name) == ("deal", deal.id, "New website")

    def test_a_yes_of_the_client_runs_it_once_too(
        self, ws, tess, mia, add_deal, told, django_capture_on_commit_callbacks
    ):
        add_rule(tess, ws, "deal.won", [tell(tess)])
        deal = add_deal(mia)
        with django_capture_on_commit_callbacks(execute=True), transaction.atomic():
            win_deal(locked_deal(ws.slug, deal.id), by=None, source="proposal")
        assert told.texts == ["New website needs you"]
        assert AutomationRun.objects.get().started_by == {"kind": "event", "actor": ""}

    def test_made_moved_and_lost(self, ws, tess, mia, add_deal, act, told):
        for trigger in ("deal.created", "deal.moved", "deal.lost"):
            add_rule(tess, ws, trigger, [tell(tess, text=trigger)])
        deal = add_deal(mia)
        act(mia, "patch", f"/deals/{deal.id}/", {"name": "Bigger website"})
        assert told.texts == ["deal.created"]
        second = stages_of(ws)[1]
        act(mia, "post", f"/deals/{deal.id}/move/", {"stage_id": str(second.id)})
        assert told.texts == ["deal.created", "deal.moved"]
        reason = act(mia, "get", "/lost-reasons/")["reasons"][0]["id"]
        act(mia, "post", f"/deals/{deal.id}/lose/", {"reason_id": reason})
        assert told.texts == ["deal.created", "deal.moved", "deal.lost"]

    def test_only_into_one_stage(self, ws, tess, mia, add_deal, act, told):
        first, second, third = stages_of(ws)[:3]
        into = only(when("stage", "changed_to", [str(third.id)]))
        rule = add_rule(tess, ws, "deal.moved", [tell(tess, text="{stage}")], conditions=into)
        deal = add_deal(mia)
        act(mia, "post", f"/deals/{deal.id}/move/", {"stage_id": str(second.id)})
        assert told.texts == []
        act(mia, "post", f"/deals/{deal.id}/move/", {"stage_id": str(third.id)})
        assert len(told.texts) == 1
        names = api(tess).get(f"{BASE}/automations/{rule.id}/").data["names"]
        assert names[str(third.id)] == told.texts[0]
        assert str(first.id) not in names

    def test_a_rule_for_some_projects_follows_deals_of_their_clients(
        self, ws, tess, mia, web, shop, bolt, add_deal, told
    ):
        add_rule(tess, ws, "deal.created", [tell(tess)], projects=[web])
        add_deal(tess, "Ours")
        add_deal(tess, "Elsewhere", client=bolt)
        assert told.texts == ["Ours needs you"]


class TestWhoSees:
    def test_a_rule_only_reaches_deals_its_owner_opens(self, ws, web, mia, noor, add_deal, win, told):
        ProjectMember.objects.filter(project=web, member=noor).update(role=20)
        add_rule(noor, ws, "deal.won", [tell(noor)], projects=[web])
        deal = add_deal(mia)
        win(mia, deal)
        assert not AutomationRun.objects.exists() and told.texts == []
        shared = add_deal(mia, "Shared")
        DealMember.objects.create(deal=shared, user=noor)
        win(mia, shared)
        assert told.texts == ["Shared needs you"]

    def test_the_list_of_a_clock_leaves_out_what_someone_cant_open(
        self, ws, tess, mia, noor, add_deal, told, django_capture_on_commit_callbacks
    ):
        for user, name in ((mia, "Of Mia"), (noor, "Of Noor")):
            add_deal(user, name)
        trigger = {
            "key": "clock",
            "clock": {"every": "day", "weekday": 0, "day": 1, "time": "09:00"},
            "each": {"about": "deal", "conditions": only(when("client", "not_empty")), "as": "list"},
        }
        add_rule(tess, ws, trigger, [tell(tess, mia, text="{count}: {list}")])
        with (
            mock.patch("plane.utils.automations.clock.TOO_LATE", timedelta(days=99)),
            django_capture_on_commit_callbacks(execute=True),
        ):
            clock.tick(timezone.now().replace(hour=12))
        texts = dict(zip(told.names, told.texts, strict=True))
        assert texts["Mia"] == "1: - Of Mia"
        assert "Of Mia" in texts["Tess"] and "Of Noor" in texts["Tess"]

    def test_only_people_who_can_open_the_deal_hear_it(self, ws, tess, mia, noor, omar, add_deal, win, told):
        """Noor sees amounts of her own budgets and Omar none, so neither can open it."""
        add_rule(tess, ws, "deal.won", [tell(noor, omar), tell(mia, noor)])
        win(mia, add_deal(mia))
        assert told.names == ["Mia"]
        nobody, some = AutomationRun.objects.get().steps
        assert (nobody["state"], nobody["code"]) == ("skipped", "cannot_open")
        assert nobody["params"]["names"] == ["Noor Aziz", "Omar Reed"]
        assert some["state"] == "done" and some["notes"][0]["params"]["names"] == ["Noor Aziz"]

    def test_readers_answer_the_same_as_rows(self, ws, tess, mia, noor, omar, gina, seller, add_deal, other):
        everyone = [tess, mia, noor, omar, gina, seller("Ann Lee", money="all"), other.owner]
        deal = add_deal(mia)
        DealMember.objects.create(deal=deal, user=noor)
        DealMember.objects.create(deal=deal, user=omar)
        about = Offer(ws.slug).abouts["deal"]
        opens = {user.id for user in everyone if about.rows(user, ws.slug).filter(pk=deal.pk).exists()}
        assert about.readers(deal, [user.id for user in everyone], ws.slug) == opens == {tess.id, mia.id, noor.id}

    def test_a_run_is_hidden_from_who_cant_open_its_deal(self, ws, web, tess, mia, omar, add_deal, win):
        """The rule is for everyone, and Omar can read it. Its runs would name the deal."""
        rule = add_rule(tess, ws, "deal.won", [tell(tess)])
        win(mia, add_deal(mia, "Secret pitch"))

        def runs(user):
            return api(user).get(f"{BASE}/automations/{rule.id}/runs/").data

        assert [run["record_name"] for run in runs(tess)["results"]] == ["Secret pitch"]
        assert [run["record_name"] for run in runs(mia)["results"]] == ["Secret pitch"]
        assert runs(omar) == {"results": [], "total": 0}
        assert "Secret pitch" not in json.dumps(api(omar).get(f"{BASE}/automations/").data, default=str)
        [listed] = api(omar).get(f"{BASE}/automations/").data["automations"]
        assert listed["last_run"] is None

    def test_a_run_about_a_client_is_hidden_from_who_isnt_on_it(self, ws, web, shop, tess, omar, bolt, acme, act):
        rule = add_rule(tess, ws, "client.created", [tell(tess)])
        on_event(event("client", "created", bolt))
        on_event(event("client", "created", acme))
        assert AutomationRun.objects.count() == 2

        def names(user):
            found = api(user).get(f"{BASE}/automations/{rule.id}/runs/").data["results"]
            return sorted(run["record_name"] for run in found)

        assert (names(tess), names(omar)) == (["Acme", "Bolt"], ["Acme"])

    def test_admins_keep_seeing_runs_of_a_deleted_deal(self, ws, tess, mia, add_deal, act):
        rule = add_rule(tess, ws, "deal.created", [tell(tess)])
        deal = add_deal(mia)
        act(mia, "delete", f"/deals/{deal.id}/")
        assert api(tess).get(f"{BASE}/automations/{rule.id}/runs/").data["total"] == 1

    def test_another_workspace(self, ws, other, tess, add_deal, act, told):
        theirs = other.owner
        add_rule(tess, ws, "deal.created", [tell(tess)])
        act(theirs, "post", "/deals/", {"name": "Pier", "client_id": str(other.client.id)}, "/api/workspaces/southside")
        assert not AutomationRun.objects.exists() and told.texts == []
        their_stage = of_kind(other, "open")
        body = {
            **{"name": "Rule", "is_everywhere": True, "trigger": {"key": "deal.moved"}, "actions": []},
            "conditions": only(when("stage", "is", [str(their_stage.id)])),
        }
        answer = api(tess).post(f"{BASE}/automations/", body, format="json")
        assert answer.status_code == 400 and "Proposal" not in str(answer.data)

    def test_stages_are_only_for_who_sees_money(self, ws, web, lena, tess, add_deal):
        """Lena runs a project and sees no deals, so she doesn't read what their stages are called either."""
        stage = stages_of(ws)[0]
        conditions = only(when("stage", "is", [str(stage.id)]))
        rule = add_rule(tess, ws, "deal.moved", [tell(tess)], conditions=conditions, projects=[web])
        assert str(stage.id) in api(tess).get(f"{BASE}/automations/{rule.id}/").data["names"]
        assert str(stage.id) not in api(lena).get(f"{BASE}/automations/{rule.id}/").data["names"]


class TestWhatTheyOffer:
    def offered(self, user):
        return api(user).get(f"{BASE}/automations/options/").data["triggers"]

    def test_no_amounts_in_words_or_fields(self, ws, tess, mia, add_deal, win, told):
        [won] = [trigger for trigger in self.offered(tess) if trigger["key"] == "deal.won"]
        fields = {field["key"] for field in won["fields"]}
        assert fields == {"name", "client", "owner", "stage", "expected_close", "created_at"}
        words = {word["key"] for word in won["words"]}
        assert not words & {"amount", "value", "rough_value", "total", "price"}
        text = " ".join(f"{{{word}}}" for word in sorted(words))
        add_rule(tess, ws, "deal.won", [tell(tess, text=text)])
        deal = add_deal(mia, rough_value="98765.00")
        Service.objects.create(budget=deal.budget, name="Design", quantity=1, price="54321.00")
        win(mia, deal)
        assert "New website" in told.texts[0]
        assert "98765" not in str(told.messages) and "54321" not in str(told.messages)
        [run] = AutomationRun.objects.all()
        assert "98765" not in str((run.changes, run.steps)) and "54321" not in str((run.changes, run.steps))

    def test_sales_off_hides_the_triggers(self, ws, tess):
        keys = {"deal.created", "deal.moved", "deal.won", "deal.lost"}
        assert keys <= {trigger["key"] for trigger in self.offered(tess)}
        turn_off(ws, "sales")
        assert not keys & {trigger["key"] for trigger in self.offered(tess)}
        recipes = api(tess).get(f"{BASE}/automation-recipes/").data["recipes"]
        assert "deal_won" not in {recipe["key"] for recipe in recipes}

    def test_the_owner_by_role(self, ws, tess, mia, add_deal, win, told):
        add_rule(tess, ws, "deal.won", [tell("owner")])
        win(mia, add_deal(mia))
        assert told.names == ["Mia"]

    def test_a_work_item_after_a_win(self, ws, tess, web, mia, add_deal, win, act):
        make = {"do": "make_work_item", "project": {"id": str(web.id)}, "name": "Kick off {name}", "people": []}
        add_rule(tess, ws, "deal.won", [{**make, "text": ""}])
        win(mia, add_deal(mia))
        assert web.project_issue.get().name == "Kick off New website"

    def test_dates(self, ws, tess, mia, add_deal, win, told):
        soon = only(when("expected_close", "less", "2027-02-01"))
        add_rule(tess, ws, "deal.created", [tell(tess, text="{expected_close}")], conditions=soon)
        add_deal(mia, "Later", expected_close="2027-03-01")
        add_deal(mia, expected_close="2027-01-15")
        assert told.texts == ["15 Jan 2027"]


class TestLeads:
    """A lead becomes a client with the first deal they say yes to. That's when a rule for new clients starts."""

    @pytest.fixture(autouse=True)
    def rule(self, ws, tess, sales):
        return add_rule(tess, ws, "client.created", [tell(tess)])

    def test_a_lead_isnt_a_new_client_yet(self, ws, tess, add_deal, win, act, told):
        deal = add_deal(tess, client=None, client_name="Fresh Foods")
        assert deal.client.stage == "lead" and told.texts == []
        act(tess, "post", "/clients/leads/", {"name": "Quiet Co"})
        assert told.texts == []
        win(tess, deal)
        assert told.texts == ["Fresh Foods needs you"]
        win(tess, add_deal(tess, "Second job", client=deal.client))
        assert told.texts == ["Fresh Foods needs you"]

    def test_a_client_made_by_hand(self, ws, tess, act, told):
        act(tess, "post", "/clients/", {"name": "Harbor", "email": "bo@harbor.test"})
        assert told.texts == ["Harbor needs you"]
        client = ClientCompany.objects.get(name="Harbor")
        act(tess, "patch", f"/clients/{client.id}/", {"website": "harbor.test"})
        assert len(told.texts) == 1

    def test_a_win_right_after_the_lead_counts_once(self, ws, tess, add_deal, win, told):
        """The worker can be slow: by the time it hears of the lead, they're a client already."""
        deal = add_deal(tess, client=None, client_name="Fresh Foods")
        win(tess, deal)
        client = deal.client
        client.refresh_from_db()
        on_event(event("client", "created", client))
        assert told.texts == ["Fresh Foods needs you"]
