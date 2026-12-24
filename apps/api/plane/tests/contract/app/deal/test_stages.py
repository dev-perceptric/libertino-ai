# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""The stages of deals, and the reasons why they're lost."""

import pytest
from django.utils import timezone

from plane.db.models import Deal, DealMember, DealMove, DealStage, LostReason
from plane.tests.contract.app.budget.conftest import Person
from plane.tests.team import while_open
from plane.utils.deals import reasons_of, stages_of
from plane.utils.modules import turn_on

pytestmark = [pytest.mark.contract, pytest.mark.django_db]


@pytest.fixture
def stages(ws):
    """The standard five, by key."""
    return {stage.key: stage for stage in stages_of(ws)}


@pytest.fixture
def deal(propose, admin, bakery, stages):
    def make(stage="talking", **fields):
        return propose(admin, bakery, stage=stages[stage], **fields)

    return make


def _keys(answer):
    return [row["key"] or row["name"] for row in answer["stages"]]


class TestTheStandardOnes:
    def test_five_stages_with_their_chances(self, admin, ws):
        answer = admin.ok("get", "deal-stages/")
        assert answer["can_edit"] is True
        assert [(row["key"], row["chance"], row["kind"]) for row in answer["stages"]] == [
            ("new", 10, "open"),
            ("talking", 30, "open"),
            ("sent", 60, "open"),
            ("won", 100, "won"),
            ("lost", 0, "lost"),
        ]
        assert [row["key"] for row in answer["stages"] if row["takes_sent"]] == ["sent"]
        assert set(answer["stages"][0]) == {"id", "key", "name", "color", "chance", "kind", "takes_sent", "count"}
        assert {row["name"] for row in answer["stages"]} == {""}
        admin.ok("get", "deal-stages/")
        assert DealStage.objects.count() == 5

    def test_five_reasons(self, admin):
        answer = admin.ok("get", "lost-reasons/")
        assert [row["key"] for row in answer["reasons"]] == ["price", "timing", "other_agency", "no_answer", "other"]
        assert set(answer["reasons"][0]) == {"id", "key", "name", "is_archived", "is_used"}

    def test_each_workspace_has_its_own(self, admin, stages, other_ws):
        turn_on(other_ws, "sales")
        stage = stages_of(other_ws)[0]
        assert str(stage.id) not in [row["id"] for row in admin.ok("get", "deal-stages/")["stages"]]
        assert admin.call("patch", f"deal-stages/{stage.id}/", {"name": "Mine"}).status_code == 404
        assert admin.call("delete", f"deal-stages/{stage.id}/").status_code == 404
        reason = reasons_of(other_ws)[0]
        assert admin.call("patch", f"lost-reasons/{reason.id}/", {"name": "Mine"}).status_code == 404

    def test_it_counts_only_open_deals_that_exist(self, admin, deal):
        deal(), deal(), deal("new")
        deal().delete()
        assert [row["count"] for row in admin.ok("get", "deal-stages/")["stages"]] == [1, 2, 0, 0, 0]

    def test_others_only_count_the_deals_they_can_open(self, ws, mia, noor, bakery, propose, deal):
        deal(), deal("won")
        theirs = propose(mia, bakery, stage=stages_of(ws)[1])
        DealMember.objects.create(deal=theirs, user=noor.user)
        for reader in (mia, noor):
            assert [row["count"] for row in reader.ok("get", "deal-stages/")["stages"]] == [0, 1, 0, 0, 0]


@pytest.mark.django_db(transaction=True)
def test_two_first_visits_make_five(ws):
    first, second = while_open(lambda: stages_of(ws), lambda: stages_of(ws))
    assert DealStage.objects.count() == 5
    assert [stage.id for stage in first] == [stage.id for stage in second]


class TestWhoChangesThem:
    def test_only_admins(self, mia, person, no_money, stages):
        guest = person(money="none", role=5)
        new = {"name": "Warm", "chance": 20}
        path = f"deal-stages/{stages['new'].id}/"
        for reader in (mia, person(money="all")):
            assert reader.ok("get", "deal-stages/")["can_edit"] is False
            assert reader.ok("get", "lost-reasons/")["can_edit"] is False
            for method, where, data in [
                ("post", "deal-stages/", new),
                ("patch", path, {"name": "Cold"}),
                ("delete", path, None),
                ("post", "deal-stages/order/", {"ids": []}),
                ("post", "lost-reasons/", {"name": "Moved away"}),
            ]:
                assert reader.call(method, where, data).status_code == 403
        for reader in (no_money, guest):
            assert reader.call("get", "deal-stages/").status_code == 403
            assert reader.call("get", "lost-reasons/").status_code == 403


class TestChangingStages:
    def test_rename_recolor_and_another_chance(self, admin, stages):
        path = f"deal-stages/{stages['talking'].id}/"
        answer = admin.ok("patch", path, {"name": " Warm ", "color": "#AABBCC", "chance": 40})
        row = answer["stages"][1]
        assert (row["key"], row["name"], row["color"], row["chance"]) == ("talking", "Warm", "#AABBCC", 40)
        # Without a name it goes by its standard one again
        assert admin.ok("patch", path, {"name": ""})["stages"][1]["name"] == ""

    @pytest.mark.parametrize(
        ("data", "error", "field"),
        [
            ({"name": "Warm", "chance": 101}, "Use a chance between 0 and 100.", "chance"),
            ({"name": "Warm", "color": "red"}, "Pick a color.", "color"),
            ({"chance": 10}, "Give the stage a name.", "name"),
            ({"name": "  "}, "Give the stage a name.", "name"),
        ],
    )
    def test_what_cant_be_saved(self, admin, stages, data, error, field):
        assert admin.refused("post", "deal-stages/", data) == (error, field)

    def test_a_new_one_lands_before_won(self, admin, stages):
        answer = admin.ok("post", "deal-stages/", {"name": "Waiting", "chance": 80})
        assert _keys(answer) == ["new", "talking", "sent", "Waiting", "won", "lost"]
        added = answer["stages"][3]
        assert (added["kind"], added["chance"], added["takes_sent"]) == ("open", 80, False)
        assert admin.refused("patch", f"deal-stages/{added['id']}/", {"name": ""})[1] == "name"

    def test_reorder(self, admin, stages):
        order = [str(stages[key].id) for key in ("sent", "new", "talking")]
        assert _keys(admin.ok("post", "deal-stages/order/", {"ids": order})) == [
            *("sent", "new", "talking"),
            *("won", "lost"),
        ]
        for ids in (order[:2], [*order, str(stages["won"].id)], [order[0], order[0], order[1]], "no", None, [1]):
            assert admin.call("post", "deal-stages/order/", {"ids": ids}).status_code == 400

    def test_won_and_lost_keep_their_chance(self, admin, stages):
        path = f"deal-stages/{stages['won'].id}/"
        assert admin.refused("patch", path, {"chance": 90}) == ("Won is always 100% and Lost is always 0%.", "chance")
        assert admin.ok("patch", path, {"name": "Signed"})["stages"][3]["name"] == "Signed"


class TestRemovingAStage:
    def test_a_stage_with_deals_asks_where_they_go(self, admin, deal, stages):
        moved = deal(chance=45)
        path = f"deal-stages/{stages['talking'].id}/"
        response = admin.call("delete", path)
        assert (response.status_code, response.data) == (
            409,
            {
                "code": "has_deals",
                "count": 1,
                "error": "There's 1 deal in this stage. Pick where it goes.",
            },
        )
        answer = admin.ok("delete", f"{path}?move_to={stages['new'].id}")
        assert _keys(answer) == ["new", "sent", "won", "lost"]
        moved.refresh_from_db()
        assert (moved.stage_id, moved.chance) == (stages["new"].id, None)
        move = DealMove.objects.get(deal=moved)
        assert (move.from_name, move.to_name, move.moved_by) == ("Talking", "New", admin.user)

    def test_an_empty_one_just_goes(self, admin, stages):
        assert _keys(admin.ok("delete", f"deal-stages/{stages['talking'].id}/")) == ["new", "sent", "won", "lost"]

    def test_deleted_deals_move_too(self, admin, deal, stages):
        """Else the nightly cleanup can't remove the stage."""
        gone = deal()
        gone.delete()
        admin.ok("delete", f"deal-stages/{stages['talking'].id}/")
        assert Deal.all_objects.get(pk=gone.pk).stage_id != stages["talking"].id
        DealStage.all_objects.get(pk=stages["talking"].pk).delete(soft=False)
        assert not DealMove.objects.exists()

    def test_move_to_must_be_an_open_stage_here(self, admin, deal, stages, other_ws):
        deal()
        path = f"deal-stages/{stages['talking'].id}/"
        for target in (stages["won"].id, stages["talking"].id, stages_of(other_ws)[0].id, "nothing"):
            assert admin.refused("delete", f"{path}?move_to={target}") == ("Pick another open stage.", "move_to")
        assert DealStage.objects.filter(pk=stages["talking"].pk).exists()

    def test_the_mark_for_sent_moves_along(self, admin, deal, stages):
        deal("sent")
        admin.ok("delete", f"deal-stages/{stages['sent'].id}/?move_to={stages['new'].id}")
        stages["new"].refresh_from_db()
        assert stages["new"].takes_sent is True

    def test_the_mark_of_an_empty_stage_goes_to_the_last_open_one(self, admin, stages):
        admin.ok("delete", f"deal-stages/{stages['sent'].id}/")
        stages["talking"].refresh_from_db()
        assert stages["talking"].takes_sent is True

    def test_won_lost_and_the_last_open_one_stay(self, admin, stages):
        for key in ("won", "lost"):
            assert admin.refused("delete", f"deal-stages/{stages[key].id}/")[0] == "Won and Lost always stay."
        for key in ("new", "talking"):
            admin.ok("delete", f"deal-stages/{stages[key].id}/")
        assert admin.refused("delete", f"deal-stages/{stages['sent'].id}/")[0] == "Keep at least one open stage."


@pytest.mark.django_db(transaction=True)
def test_two_admins_removing_the_last_two_leave_one(ws):
    admin, stages = Person(ws.owner), {stage.key: stage for stage in stages_of(ws)}
    admin.ok("delete", f"deal-stages/{stages['new'].id}/")
    first, second = while_open(
        lambda: admin.call("delete", f"deal-stages/{stages['talking'].id}/"),
        lambda: Person(ws.owner).call("delete", f"deal-stages/{stages['sent'].id}/"),
    )
    assert (first.status_code, second.status_code) == (200, 400)
    assert DealStage.objects.filter(kind="open").count() == 1


class TestReasons:
    def test_add_and_rename(self, admin):
        answer = admin.ok("post", "lost-reasons/", {"name": "Moved away"})
        assert [row["name"] for row in answer["reasons"]][-1] == "Moved away"
        path = f"lost-reasons/{answer['reasons'][-1]['id']}/"
        assert admin.ok("patch", path, {"name": "Closed down"})["reasons"][-1]["name"] == "Closed down"
        assert admin.refused("patch", path, {"name": ""}) == ("Give the reason a name.", "name")
        assert admin.refused("post", "lost-reasons/", {})[1] == "name"
        first = answer["reasons"][0]
        assert admin.ok("patch", f"lost-reasons/{first['id']}/", {"name": "Too much"})["reasons"][0]["key"] == "price"

    def test_a_used_one_is_archived(self, admin, ws, deal):
        price, timing = reasons_of(ws)[:2]
        lost = deal("lost", lost_reason=price, closed_at=timezone.now())
        assert [row["is_used"] for row in admin.ok("get", "lost-reasons/")["reasons"]][:2] == [True, False]
        answer = admin.ok("delete", f"lost-reasons/{price.id}/")
        assert answer["reasons"][0]["is_archived"] is True
        lost.refresh_from_db()
        assert lost.lost_reason_id == price.id
        answer = admin.ok("delete", f"lost-reasons/{timing.id}/")
        assert "timing" not in [row["key"] for row in answer["reasons"]]
        assert LostReason.objects.count() == 4
        assert (
            admin.ok("patch", f"lost-reasons/{price.id}/", {"is_archived": False})["reasons"][0]["is_archived"] is False
        )


def test_the_list_takes_a_fixed_number_of_queries(admin, deal, django_assert_max_num_queries):
    for _ in range(3):
        deal()
    with django_assert_max_num_queries(8):
        admin.ok("get", "deal-stages/")
