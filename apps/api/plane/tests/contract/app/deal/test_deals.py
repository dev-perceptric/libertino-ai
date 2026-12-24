# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Making, changing, moving and deleting deals, and who may do that."""

from datetime import date
from unittest import mock

import pytest

from plane.bgtasks.deletion_task import soft_delete_related_objects
from plane.db.models import (
    Budget,
    ClientCompany,
    ClientContact,
    ClientStage,
    Deal,
    DealMember,
    DealMove,
    NumberSeries,
    RecordActivity,
)
from plane.tests.contract.app.budget.conftest import Person
from plane.tests.team import while_open
from plane.utils.deals import move_to_sent_stage, stages_of
from plane.utils.modules import turn_off, turn_on

pytestmark = [pytest.mark.contract, pytest.mark.django_db]

LINE = {"name": "Design", "quantity": "40", "price": "100"}
PICK_A_CLIENT = "Pick a client, or type a new name."


def url(deal, *path):
    return "/".join(["deals", deal["id"], *path, ""])


def stage(ws, key):
    return next(stage for stage in stages_of(ws) if stage.key == key)


def move(person, deal, ws, key):
    return person.ok("post", url(deal, "move"), {"stage_id": str(stage(ws, key).id)})


class TestANewDeal:
    def test_a_name_and_a_client_are_enough(self, admin, ws, bakery, clock):
        clock("2026-12-15T12:00:00Z")
        response = admin.call("post", "deals/", {"name": " New website ", "client_id": str(bakery.id)})
        assert response.status_code == 201
        deal = response.data
        budget = Budget.objects.get()
        first = stage(ws, "new")
        assert deal == {
            "id": str(Deal.objects.get().id),
            "name": "New website",
            "state": "open",
            "stage_id": str(first.id),
            "days_in_stage": 0,
            "client": {"id": str(bakery.id), "name": "Bakery", "stage": "client", "can_open": True},
            "owner": {"id": str(ws.owner_id), "name": "Tess Hill", "avatar_url": None, "has_left": False},
            "currency": "USD",
            "kind": "one_off",
            "months": None,
            "amount": None,
            "total": None,
            "counts_as": None,
            "value_comes_from": "",
            "has_open_hours": False,
            "chance": 10,
            "has_own_chance": False,
            "expected_close": None,
            "is_late": False,
            "next_step": None,
            "can_edit": True,
            "budget_id": str(budget.id),
            "rough_value": None,
            "source": "",
            "opened_on": date(2026, 12, 15),
            "closed_at": None,
            "started_at": None,
            "main_contact": None,
            "people": [],
            "steps": [],
            "project": None,
            "lost_reason": None,
            "lost_note": "",
            "client_is_fixed": False,
            "start_job": None,
            "can_set_owner": True,
            "can_reopen": False,
            "budget_can_open": True,
        }
        assert (budget.state, budget.name, budget.client, budget.owner) == (
            *("proposed", "New website", bakery),
            ws.owner,
        )
        assert budget.number == "BUD-0001"
        [first_move] = DealMove.objects.all()
        assert (first_move.from_stage, first_move.from_name, first_move.to_name) == (None, "", "New")
        assert admin.ok("get", url(deal)) == deal

    def test_everything_at_once(self, admin, ws, bakery, mia):
        deal = admin.ok(
            "post",
            "deals/",
            {
                "name": "New website",
                "client_id": str(bakery.id),
                "owner_id": str(mia.user.id),
                "stage_id": str(stage(ws, "talking").id),
                "rough_value": "10000",
                "expected_close": "2027-01-31",
            },
        )
        assert (deal["owner"]["name"], deal["chance"], deal["amount"], deal["value_comes_from"]) == (
            *("Mia Diaz", 30),
            *("10000.00", "rough"),
        )
        assert deal["expected_close"] == date(2027, 1, 31)
        assert mia.ok("get", url(deal))["can_edit"] is True

    def test_a_new_client_becomes_a_lead(self, mia, make_deal, mailoutbox):
        deal = make_deal(mia, None, client_name="  Riverside  Coffee ")
        client = ClientCompany.objects.get(name="Riverside Coffee")
        assert deal["client"] == {"id": str(client.id), "name": "Riverside Coffee", "stage": "lead", "can_open": True}
        assert client.stage == ClientStage.LEAD
        assert (client.contacts.count(), client.company_projects.count(), len(mailoutbox)) == (0, 0, 0)

    def test_a_name_that_is_taken(self, mia, admin, bakery, make_client):
        make_client("Hidden Inn")
        new = {"name": "New website", "client_name": "bakery"}
        assert mia.refused("post", "deals/", new) == (
            "You already have a client with this name. Pick them from the list.",
            "client_name",
        )
        assert mia.refused("post", "deals/", {**new, "client_name": "Hidden Inn"}) == (
            "There's already a client with this name. Ask an admin to open it to you.",
            "client_name",
        )

    @pytest.mark.parametrize(
        ("data", "error", "field"),
        [
            ({"name": ""}, "Give the deal a name.", "name"),
            ({"name": None}, "Give the deal a name.", "name"),
            ({}, PICK_A_CLIENT, "client_id"),
            ({"client_name": " "}, PICK_A_CLIENT, "client_id"),
            ({"client_name": "New", "rough_value": "-1"}, "Use an amount of 0 or more.", "rough_value"),
            ({"client_name": "New", "expected_close": "soon"}, "Pick a date.", "expected_close"),
        ],
    )
    def test_what_cant_be_saved(self, admin, data, error, field):
        assert admin.refused("post", "deals/", {"name": "New website", **data}) == (error, field)
        assert not Deal.objects.exists()

    def test_yen_has_no_cents(self, admin, make_client):
        client = make_client("Tokyo Books", currency="JPY")
        new = {"name": "Shop", "client_id": str(client.id), "rough_value": "99.50"}
        assert admin.refused("post", "deals/", new) == ("JPY has no cents. Use a whole number.", "rough_value")

    def test_a_client_they_cant_see(self, mia, make_client):
        """The answer is the same as for an id that doesn't exist."""
        for client_id in (make_client("Hidden Inn").id, "9b2d3f0e-0000-4000-8000-000000000000"):
            new = {"name": "New website", "client_id": str(client_id)}
            assert mia.refused("post", "deals/", new) == (PICK_A_CLIENT, "client_id")

    def test_an_archived_client(self, admin, make_client):
        client = make_client("Old Mill", archived_at="2026-01-01T00:00Z")
        new = {"name": "New website", "client_id": str(client.id)}
        assert admin.refused("post", "deals/", new) == (
            "Old Mill is archived. Restore the client first.",
            "client_id",
        )

    def test_a_failed_deal_leaves_no_lead_no_budget_and_no_gap(self, admin):
        with mock.patch.object(Deal, "save", side_effect=RuntimeError):
            assert admin.call("post", "deals/", {"name": "Fails", "client_name": "New one"}).status_code == 500
        assert not (Budget.objects.exists() or ClientCompany.objects.exists())
        assert admin.ok("post", "deals/", {"name": "Works", "client_name": "New one"})
        assert Budget.objects.get().number == "BUD-0001"
        assert NumberSeries.objects.count() == 1


class TestWho:
    def test_opens_and_changes_a_deal(self, admin, mia, noor, no_money, person, web, make_deal):
        deal = make_deal(mia)
        DealMember.objects.create(deal_id=deal["id"], user=noor.user)
        DealMember.objects.create(deal_id=deal["id"], user=no_money.user)
        guest, everything = person(money="all", role=5), person(money="all", projects=[web])
        for reader, get, patch in [
            (admin, 200, 200),
            (mia, 200, 200),
            (noor, 200, 403),
            (everything, 404, 404),
            (no_money, 404, 404),
            (guest, 403, 403),
        ]:
            assert reader.call("get", url(deal)).status_code == get
            assert reader.call("patch", url(deal), {"source": "Referral"}).status_code == patch
            for path in ("deals/?state=all", "deals/board/"):
                answer = reader.call("get", path)
                assert answer.status_code == (403 if reader is guest else 200)
                assert ("New website" in answer.content.decode()) is (get == 200)
        assert noor.ok("get", url(deal))["can_edit"] is False

    def test_makes_one(self, mia, no_money, person, bakery):
        new = {"name": "New website", "client_id": str(bakery.id)}
        assert mia.ok("post", "deals/", new)["owner"]["id"] == str(mia.user.id)
        response = no_money.call("post", "deals/", new)
        assert (response.status_code, str(response.data["detail"])) == (
            403,
            "Ask an admin if you need to make deals.",
        )
        assert person(role=5).call("post", "deals/", new).status_code == 403
        assert no_money.ok("get", "deals/board/") == {"can_create": False, "columns": []}

    def test_gives_one_away(self, admin, mia, noor, no_money, person, make_deal):
        deal = make_deal(mia)
        for method, path, data in [
            ("patch", url(deal), {"owner_id": str(noor.user.id)}),
            ("post", "deals/", {"name": "Hers", "client_name": "New one", "owner_id": str(noor.user.id)}),
        ]:
            response = mia.call(method, path, data)
            assert (response.status_code, str(response.data["detail"])) == (
                403,
                "Ask an admin to give this deal to someone else.",
            )
        # Naming themselves is fine
        mia.ok("patch", url(deal), {"owner_id": str(mia.user.id)})
        assert admin.refused("patch", url(deal), {"owner_id": str(no_money.user.id)}) == (
            "Nina Diaz can't see amounts yet. An admin can change that on the Members page.",
            "owner_id",
        )
        guest = person(money="all", role=5)
        for owner_id in (str(guest.user.id), None, "9b2d3f0e-0000-4000-8000-000000000000"):
            assert admin.refused("patch", url(deal), {"owner_id": owner_id}) == (
                "Pick someone from the team.",
                "owner_id",
            )
        assert admin.ok("patch", url(deal), {"owner_id": str(noor.user.id)})["owner"]["name"] == "Noor Diaz"
        assert Budget.objects.get(pk=deal["budget_id"]).owner == noor.user
        assert mia.call("get", url(deal)).status_code == 404

    def test_a_deal_of_another_workspace(self, admin, ws, other_ws, propose, bakery, make_deal):
        turn_on(other_ws, "sales")
        olga = Person(other_ws.owner, base="/api/workspaces/southside")
        theirs = olga.ok("post", "deals/", {"name": "Theirs", "client_name": "Their client"})
        their_contact = ClientContact.objects.create(
            company_id=theirs["client"]["id"], email="tom@example.com", name="Tom"
        )
        for method, path, data in [
            ("get", url(theirs), None),
            ("patch", url(theirs), {"name": "Mine"}),
            ("delete", url(theirs), None),
            ("post", url(theirs, "move"), {"stage_id": str(stage(ws, "sent").id)}),
        ]:
            assert admin.call(method, path, data).status_code == 404
            assert olga.call(method, path.replace(theirs["id"], make_deal(admin)["id"]), data).status_code == 404
        new = {"name": "New website"}
        assert admin.refused("post", "deals/", {**new, "client_id": theirs["client"]["id"]})[1] == "client_id"
        new["client_id"] = str(bakery.id)
        assert admin.refused("post", "deals/", {**new, "owner_id": str(other_ws.owner_id)})[1] == "owner_id"
        assert admin.refused("post", "deals/", {**new, "stage_id": theirs["stage_id"]})[1] == "stage_id"
        mine = make_deal(admin)
        assert admin.refused("post", url(mine, "move"), {"stage_id": theirs["stage_id"]})[1] == "stage_id"
        assert admin.refused("patch", url(mine), {"main_contact_id": str(their_contact.id)}) == (
            "Pick someone who works at Bakery.",
            "main_contact_id",
        )
        assert admin.refused("patch", url(mine), {"client_id": theirs["client"]["id"]})[1] == "client_id"


class TestChanging:
    def test_the_rough_value_is_replaced(self, mia, make_deal):
        deal = make_deal(mia, lines=[LINE], rough_value="10000")
        assert (deal["amount"], deal["value_comes_from"], deal["rough_value"]) == ("4000.00", "services", "10000.00")
        assert mia.refused("patch", url(deal), {"rough_value": "1"}) == (
            "The services decide the value now.",
            "rough_value",
        )
        # Sending what's there already is no change
        mia.ok("patch", url(deal), {"rough_value": "10000.00", "name": "Website"})

    def test_a_typed_chance_lasts_until_it_moves(self, mia, ws, make_deal):
        deal = make_deal(mia)
        deal = mia.ok("patch", url(deal), {"chance": 45})
        assert (deal["chance"], deal["has_own_chance"]) == (45, True)
        deal = move(mia, deal, ws, "talking")
        assert (deal["chance"], deal["has_own_chance"]) == (30, False)
        mia.ok("patch", url(deal), {"chance": 0})
        assert mia.ok("patch", url(deal), {"chance": None})["chance"] == 30
        assert mia.refused("patch", url(deal), {"chance": 101}) == ("Use a chance between 0 and 100.", "chance")

    def test_the_budget_follows(self, admin, ws, mia, make_deal, make_client):
        deal = make_deal(admin)
        harbor = make_client("Harbor", currency="EUR")
        admin.ok("patch", url(deal), {"name": "Shop", "client_id": str(harbor.id), "owner_id": str(mia.user.id)})
        budget = Budget.objects.get()
        assert (budget.name, budget.client, budget.owner, budget.currency) == ("Shop", harbor, mia.user, "EUR")

    def test_another_client_keeps_agreed_prices(self, admin, make_deal, make_client):
        harbor = make_client("Harbor", currency="EUR")
        deal = admin.ok("patch", url(make_deal(admin, lines=[LINE])), {"client_id": str(harbor.id)})
        assert (deal["currency"], deal["amount"]) == ("USD", "4000.00")
        assert admin.refused("patch", url(deal), {"currency": "EUR"}) == (
            "The currency can't change once there are lines.",
            "currency",
        )
        assert admin.ok("patch", url(make_deal(admin)), {"currency": "EUR"})["currency"] == "EUR"

    def test_a_client_who_pays_without_cents(self, admin, make_deal, make_client):
        deal = make_deal(admin, rough_value="100.50")
        tokyo = str(make_client("Tokyo", currency="JPY").id)
        assert admin.refused("patch", url(deal), {"client_id": tokyo}) == (
            "JPY has no cents. Use a whole number.",
            "rough_value",
        )
        assert Budget.objects.get().currency == "USD"
        moved = admin.ok("patch", url(deal), {"client_id": tokyo, "rough_value": "100"})
        assert (moved["currency"], moved["rough_value"]) == ("JPY", "100")

    def test_its_notes_come_along_to_another_client(self, admin, bakery, make_deal, make_client):
        """Else they'd go when the first client is deleted."""
        deal = make_deal(admin)
        admin.ok("post", url(deal, "notes"), {"html": "<p>Call in May</p>"})
        admin.ok("post", f"clients/{bakery.id}/notes/", {"html": "<p>About the bakery</p>"})
        admin.ok("patch", url(deal), {"client_id": str(make_client("Mill").id)})
        assert admin.call("delete", f"clients/{bakery.id}/").status_code == 204
        soft_delete_related_objects("db", "clientcompany", str(bakery.id))
        [row] = admin.ok("get", url(deal, "timeline") + "?kind=note")["results"]
        assert row["note"]["html"] == "<p>Call in May</p>"

    def test_the_main_contact_works_there(self, admin, bakery, make_deal, make_client):
        cleo = ClientContact.objects.create(company=bakery, email="cleo@example.com", name="Cleo Park")
        deal = admin.ok("patch", url(make_deal(admin)), {"main_contact_id": str(cleo.id)})
        assert deal["main_contact"] == {"id": str(cleo.id), "name": "Cleo Park", "email": "cleo@example.com"}
        # A new client has other people
        harbor = make_client("Harbor")
        assert admin.ok("patch", url(deal), {"client_id": str(harbor.id)})["main_contact"] is None
        assert admin.refused("patch", url(deal), {"main_contact_id": str(cleo.id)})[1] == "main_contact_id"
        admin.ok("patch", url(deal), {"client_id": str(bakery.id), "main_contact_id": str(cleo.id)})
        assert admin.ok("patch", url(deal), {"main_contact_id": None})["main_contact"] is None

    def test_the_client_stays_after_a_proposal(self, admin, make_deal, make_client, version_of):
        deal, harbor = make_deal(admin), make_client("Harbor")
        proposal = version_of(Deal.objects.get(), 1)
        assert admin.ok("get", url(deal))["client_is_fixed"] is False
        proposal.delete()
        version_of(Deal.objects.get(), 1, state="declined")
        assert admin.refused("patch", url(deal), {"client_id": str(harbor.id)}) == (
            "A proposal went out to Bakery, so the client stays. Make a new deal instead.",
            "client_id",
        )
        assert admin.ok("patch", url(deal), {"name": "Shop", "client_id": deal["client"]["id"]})["name"] == "Shop"
        assert admin.ok("get", url(deal))["client_is_fixed"] is True

    def test_the_client_of_a_lead_they_own(self, mia, make_deal):
        """Someone who made a lead can keep working with it, also without a project."""
        deal = make_deal(mia, None, client_name="Riverside")
        assert mia.ok("patch", url(deal), {"client_id": deal["client"]["id"], "source": "Referral"})["source"]
        again = {"name": "Second", "client_id": deal["client"]["id"]}
        assert mia.ok("post", "deals/", again)["client"]["name"] == "Riverside"

    @pytest.mark.parametrize("day", [("2026-12-14", True), ("2026-12-15", False), (None, False)])
    @pytest.mark.parametrize("key", ["new", "won", "lost"])
    def test_late(self, admin, ws, make_deal, clock, day, key):
        clock("2026-12-15T12:00:00Z")
        expected_close, is_late = day
        deal = make_deal(admin, expected_close=expected_close)
        Deal.objects.update(stage=stage(ws, key))
        assert admin.ok("get", url(deal))["is_late"] is (is_late and key == "new")


class TestMoving:
    def test_each_move_is_kept(self, mia, ws, make_deal):
        deal = make_deal(mia)
        move(mia, deal, ws, "sent")
        # To where it is already is no move
        move(mia, deal, ws, "sent")
        moves = DealMove.objects.order_by("moved_at").values_list("from_name", "to_name", "to_kind", "moved_by")
        assert list(moves) == [("", "New", "open", mia.user.id), ("New", "Proposal sent", "open", mia.user.id)]

    def test_only_to_an_open_stage(self, mia, ws, make_deal):
        deal = make_deal(mia)
        for key in ("won", "lost"):
            assert mia.refused("post", url(deal, "move"), {"stage_id": str(stage(ws, key).id)}) == (
                "Pick one of the open stages.",
                "stage_id",
            )
        assert mia.refused("post", url(deal, "move"), {})[1] == "stage_id"

    @pytest.mark.parametrize(
        ("key", "error"), [("won", "This deal is won."), ("lost", "This deal is lost. Reopen it first.")]
    )
    def test_a_closed_deal_stays(self, mia, ws, make_deal, key, error):
        deal = make_deal(mia)
        Deal.objects.update(stage=stage(ws, key))
        assert mia.refused("post", url(deal, "move"), {"stage_id": str(stage(ws, "new").id)})[0] == error

    def test_after_a_win_its_details_still_change(self, admin, ws, make_deal, make_client):
        deal = make_deal(admin)
        Deal.objects.update(stage=stage(ws, "won"))
        for data in ({"client_id": str(make_client("Harbor").id)}, {"rough_value": "1"}, {"chance": 5}):
            assert admin.refused("patch", url(deal), data) == ("This deal is won.", next(iter(data)))
        assert admin.ok("patch", url(deal), {"name": "Shop", "source": "Referral"})["name"] == "Shop"
        # The budget is on its own now
        assert Budget.objects.get().name == "New website"

    def test_a_sent_proposal_only_moves_it_forward(self, admin, ws, make_deal):
        later = admin.ok("post", "deal-stages/", {"name": "Almost", "chance": 90})["stages"][3]
        first, further, won = make_deal(admin), make_deal(admin), make_deal(admin)
        admin.ok("post", url(further, "move"), {"stage_id": later["id"]})
        Deal.objects.filter(pk=won["id"]).update(stage=stage(ws, "won"))
        for deal in (first, further, won):
            move_to_sent_stage(Deal.objects.get(pk=deal["id"]), by=admin.user)
        places = {str(deal.id): deal.stage.key or deal.stage.name for deal in Deal.objects.all()}
        assert places == {first["id"]: "sent", further["id"]: "Almost", won["id"]: "won"}


@pytest.mark.django_db(transaction=True)
def test_a_deal_never_lands_in_a_stage_that_is_being_removed(ws, bakery):
    admin, talking = Person(ws.owner), stage(ws, "talking")
    deal = admin.ok("post", "deals/", {"name": "New website", "client_id": str(bakery.id)})
    first, second = while_open(
        lambda: admin.call("delete", f"deal-stages/{talking.id}/"),
        lambda: Person(ws.owner).call("post", url(deal, "move"), {"stage_id": str(talking.id)}),
    )
    assert (first.status_code, second.status_code, second.data["field"]) == (200, 400, "stage_id")
    assert Deal.objects.get().stage.key == "new"


class TestDeleting:
    def test_an_open_deal_goes_with_its_budget(self, mia, make_deal):
        deal = make_deal(mia, lines=[LINE])
        assert mia.call("delete", url(deal)).status_code == 204
        assert not (Deal.objects.exists() or Budget.objects.exists())
        verbs = RecordActivity.objects.filter(verb="deleted").values_list("record_type", flat=True)
        assert sorted(verbs) == ["budget", "deal"]
        assert mia.call("get", url(deal)).status_code == 404

    def test_a_won_deal_stays(self, admin, ws, make_deal):
        deal = make_deal(admin)
        Deal.objects.update(stage=stage(ws, "won"))
        assert admin.refused("delete", url(deal))[0] == "This deal is won, so it stays."

    def test_a_deal_with_a_sent_proposal_stays(self, admin, make_deal, version_of):
        deal = make_deal(admin)
        version_of(Deal.objects.get(), 1, state="sent")
        assert admin.refused("delete", url(deal))[0] == (
            "This deal has a proposal that was sent, so it stays. Mark it as lost instead."
        )


class TestSalesOff:
    def test_every_path_is_gone(self, ws, admin, make_deal):
        deal = make_deal(admin)
        turn_off(ws, "sales")
        for method, path in [
            *(("get", path) for path in ("deals/", "deals/board/", url(deal), "deal-stages/", "lost-reasons/")),
            *(("get", "deal-views/"), ("post", "deals/"), ("patch", url(deal)), ("delete", url(deal))),
            ("post", url(deal, "move")),
        ]:
            assert admin.call(method, path, {}).status_code == 404

    def test_an_agreed_budget_goes_on(self, ws, admin, make_deal):
        deal = make_deal(admin, lines=[LINE])
        Deal.objects.update(stage=stage(ws, "won"))
        Budget.objects.update(state="active")
        turn_off(ws, "sales")
        budget = admin.ok("get", f"budgets/{deal['budget_id']}/")
        assert (budget["deal"], budget["total"]) == (None, "4000.00")

    def test_it_can_be_turned_on(self, admin):
        assert "sales" in [row["key"] for row in admin.ok("get", "module-switches/")["modules"]]


class TestItsHistory:
    def test_says_what_changed(self, mia, make_deal, ws):
        deal = make_deal(mia)
        mia.ok("patch", url(deal), {"name": "Shop", "rough_value": "5000", "expected_close": "2027-01-31"})
        move(mia, deal, ws, "talking")
        rows = mia.ok("get", f"activity/deal/{deal['id']}/")["results"]
        new, talking = stage(ws, "new"), stage(ws, "talking")
        assert [(row["verb"], row["field"], row["old"], row["new"]) for row in rows] == [
            ("moved", "stage", {"id": str(new.id), "name": "New"}, {"id": str(talking.id), "name": "Talking"}),
            ("updated", "name", "New website", "Shop"),
            ("updated", "rough_value", None, "5000.00"),
            ("updated", "expected_close", None, "2027-01-31"),
            ("created", "", None, None),
        ]

    def test_only_for_people_who_can_open_it(self, mia, noor, person, make_deal):
        deal = make_deal(mia)
        path = f"activity/deal/{deal['id']}/"
        for reader in (noor, person(money="all")):
            assert reader.call("get", path).status_code == 404
        DealMember.objects.create(deal_id=deal["id"], user=noor.user)
        assert noor.ok("get", path)["results"]

    def test_webhooks_get_no_amounts(self, mia, make_deal, django_capture_on_commit_callbacks):
        with mock.patch("plane.utils.activity.publish_event.delay") as published:
            with django_capture_on_commit_callbacks(execute=True):
                deal = make_deal(mia, rough_value="5000")
        events = [call.args[0] for call in published.call_args_list]
        assert [(event["record_type"], event["verb"]) for event in events] == [("deal", "created")]
        assert set(Deal.objects.get(pk=deal["id"]).webhook_data()) == {
            *("name", "client_id", "owner_id", "stage", "state", "expected_close")
        }

    def test_the_contact_is_kept_by_id_only(self, admin, bakery, make_deal):
        cleo = ClientContact.objects.create(company=bakery, email="cleo@example.com", name="Cleo Park")
        deal = make_deal(admin)
        admin.ok("patch", url(deal), {"main_contact_id": str(cleo.id)})
        row = RecordActivity.objects.get(field="main_contact")
        assert row.new_value == str(cleo.id)
