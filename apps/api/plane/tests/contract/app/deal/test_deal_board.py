# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""The board and the list of deals: what's in them, their totals, filters, sorting and saved views."""

from datetime import date

import pytest
from django.db import connection
from django.test.utils import CaptureQueriesContext

from plane.db.models import Budget, Deal, DealMember, DealStep, DealView
from plane.tests.contract.app.budget.conftest import Person
from plane.utils.deals import stages_of
from plane.utils.modules import turn_on

pytestmark = [pytest.mark.contract, pytest.mark.django_db]

HOURS = {"name": "Design", "quantity": "1"}


@pytest.fixture(autouse=True)
def now(clock):
    clock("2026-12-15T12:00:00Z")


def names(person, query=""):
    return [row["name"] for row in person.ok("get", f"deals/{query}")["results"]]


class TestTheBoard:
    def test_it_adds_up_per_currency(self, admin, bakery, make_client, propose):
        paris, tokyo = make_client("Paris", currency="EUR"), make_client("Tokyo", currency="JPY")
        propose(admin, bakery, {**HOURS, "price": 12000})
        propose(admin, bakery, {**HOURS, "price": 3000}, kind="retainer", months=12)
        propose(admin, paris, {**HOURS, "price": "5000.50"})
        propose(admin, tokyo, {**HOURS, "price": 99996})
        propose(admin, bakery)
        board = admin.ok("get", "deals/board/")
        assert board["can_create"] is True
        assert [column["count"] for column in board["columns"]] == [5, 0, 0]
        assert board["columns"][0]["totals"] == [
            {"currency": "USD", "amount": "48000.00"},
            {"currency": "EUR", "amount": "5000.50"},
            {"currency": "JPY", "amount": "99996"},
        ]
        assert board["columns"][1]["totals"] == []

    def test_only_open_stages_have_a_column(self, admin, ws, make_deal):
        make_deal(admin)
        Deal.objects.update(stage=stages_of(ws)[-1])
        board = admin.ok("get", "deals/board/")
        assert [column["stage_id"] for column in board["columns"]] == [str(stage.id) for stage in stages_of(ws)[:3]]
        assert sum(column["count"] for column in board["columns"]) == 0

    def test_the_most_urgent_step_comes_first(self, admin, make_deal):
        for name, due_on in (("Later", "2026-12-30"), ("None", None), ("First", "2026-12-16")):
            deal = make_deal(admin, name=name)
            DealStep.objects.create(deal_id=deal["id"], text="Call", person=admin.user, due_on=due_on)
        make_deal(admin, name="Without")
        [column, *_] = admin.ok("get", "deals/board/")["columns"]
        assert [deal["name"] for deal in column["deals"]] == ["First", "Later", "None", "Without"]
        assert column["deals"][0]["next_step"] == {
            "id": str(DealStep.objects.get(due_on="2026-12-16").id),
            "text": "Call",
            "due_on": date(2026, 12, 16),
            "is_late": False,
            "person_name": "Tess Hill",
        }

    def test_a_long_column_is_cut(self, admin, bakery, propose):
        for number in range(52):
            propose(admin, bakery, name=f"Deal {number}", rough_value=1)
        [column, *_] = admin.ok("get", "deals/board/")["columns"]
        assert (len(column["deals"]), column["count"], column["totals"][0]["amount"]) == (50, 52, "52.00")
        # "Show more" asks for more of it
        [column, *_] = admin.ok("get", "deals/board/?limit=100")["columns"]
        assert (len(column["deals"]), column["count"], column["totals"][0]["amount"]) == (52, 52, "52.00")
        assert admin.call("get", "deals/board/?limit=501").status_code == 400

    def test_it_takes_filters(self, admin, make_client, make_deal):
        harbor = make_client("Harbor")
        make_deal(admin, name="One")
        make_deal(admin, harbor, name="Two")
        [column, *_] = admin.ok("get", f"deals/board/?client={harbor.id}")["columns"]
        assert ([deal["name"] for deal in column["deals"]], column["count"]) == (["Two"], 1)


class TestFilters:
    def test_the_deals_of_a_main_contact(self, admin, bakery, make_deal):
        """The page of a contact asks for these, won and lost ones too."""
        noor, sam = [
            admin.ok("post", "contacts/", {"name": name, "email": f"{name}@bakery.test", "company_id": str(bakery.id)})
            for name in ("noor", "sam")
        ]
        for name, contact in (("One", noor), ("Two", sam)):
            admin.ok("patch", f"deals/{make_deal(admin, name=name)['id']}/", {"main_contact_id": contact["id"]})
        make_deal(admin, name="Three")
        assert names(admin, f"?contact={noor['id']}&state=all") == ["One"]
        assert names(admin, f"?contact={bakery.id}&state=all") == []
        assert admin.call("get", "deals/?contact=1").status_code == 400

    def test_state_and_stage(self, admin, ws, make_deal):
        new, talking, _, won, lost = stages_of(ws)
        for stage in (new, talking, won, lost):
            deal = make_deal(admin, name=stage.key)
            Deal.objects.filter(pk=deal["id"]).update(stage=stage)
        assert sorted(names(admin)) == ["new", "talking"]
        assert names(admin, "?state=won") == ["won"]
        assert names(admin, "?state=lost") == ["lost"]
        assert len(names(admin, "?state=all")) == 4
        assert names(admin, f"?stage={talking.id}") == ["talking"]

    @pytest.mark.parametrize(
        ("closes", "found"),
        [
            ("late", ["Dec 14"]),
            ("this_month", ["Dec 14", "Dec 15", "Dec 31"]),
            ("next_month", ["Jan 1", "Jan 31"]),
            ("this_quarter", ["Oct 1", "Dec 14", "Dec 15", "Dec 31"]),
            ("none", ["Never"]),
        ],
    )
    def test_when_it_closes(self, admin, bakery, propose, closes, found):
        days = {
            **{"Sep 30": "2026-09-30", "Oct 1": "2026-10-01", "Dec 14": "2026-12-14", "Dec 15": "2026-12-15"},
            **{"Dec 31": "2026-12-31", "Jan 1": "2027-01-01", "Jan 31": "2027-01-31", "Feb 1": "2027-02-01"},
            "Never": None,
        }
        for name, day in days.items():
            propose(admin, bakery, name=name, expected_close=day)
        if closes == "late":
            found = ["Sep 30", "Oct 1", *found]
        assert names(admin, f"?closes={closes}&sort=expected_close") == found

    def test_late_steps_owner_client_and_search(self, admin, mia, bakery, make_client, make_deal):
        riverside = make_client("Riverside")
        late, mias = make_deal(admin, name="Shop"), make_deal(mia, name="Menu")
        make_deal(admin, riverside, name="Logo")
        DealStep.objects.create(deal_id=late["id"], text="Call", due_on="2026-12-14")
        DealStep.objects.create(deal_id=mias["id"], text="Call", due_on="2026-12-15")
        DealStep.objects.create(deal_id=mias["id"], text="Done", due_on="2026-12-01", done_at="2026-12-02T00:00Z")
        assert names(admin, "?late_steps=true") == ["Shop"]
        assert names(admin, f"?owner={mia.user.id}") == ["Menu"]
        assert names(admin, f"?client={riverside.id}") == ["Logo"]
        assert names(admin, "?search=log") == ["Logo"]
        assert names(admin, "?search=riverSIDE") == ["Logo"]
        assert names(admin, "?search=100%25") == []

    @pytest.mark.parametrize("query", ["state=proposed", "closes=soon", "stage=1", "sort=secret", "limit=0"])
    def test_unknown_ones(self, admin, query):
        assert admin.call("get", f"deals/?{query}").status_code == 400


class TestSorting:
    def test_empty_values_come_last_both_ways(self, admin, bakery, propose):
        propose(admin, bakery, name="Nothing")
        propose(admin, bakery, name="Small", rough_value=5)
        # Three months of 100 are more than one of 200
        propose(admin, bakery, name="Months", rough_value=100, kind="retainer", months=3)
        propose(admin, bakery, name="Middle", rough_value=200)
        assert names(admin, "?sort=value") == ["Small", "Middle", "Months", "Nothing"]
        assert names(admin, "?sort=-value") == ["Months", "Middle", "Small", "Nothing"]

    def test_currencies_stay_apart(self, admin, bakery, make_client, propose):
        tokyo = make_client("Tokyo", currency="JPY")
        propose(admin, tokyo, name="Yen", rough_value=50000)
        propose(admin, bakery, name="Dollars", rough_value=1000)
        propose(admin, bakery, name="More dollars", rough_value=2000)
        assert names(admin, "?sort=-value") == ["More dollars", "Dollars", "Yen"]

    def test_the_other_columns(self, admin, mia, ws, bakery, make_client, propose):
        acme, stages = make_client("acme"), stages_of(ws)
        one = propose(admin, bakery, name="b", chance=20, expected_close="2026-12-20", stage=stages[0])
        propose(mia, acme, name="A", chance=None, stage=stages[1])
        propose(admin, bakery, name="c", chance=90, expected_close="2026-12-18", stage=stages[2])
        DealStep.objects.create(deal=one, text="Call", due_on="2026-12-19")
        for sort, found in {
            "name": ["A", "b", "c"],
            "-name": ["c", "b", "A"],
            # The newest first where the rest is the same
            "client": ["A", "c", "b"],
            "owner": ["A", "c", "b"],
            "chance": ["b", "A", "c"],
            "-chance": ["c", "A", "b"],
            "expected_close": ["c", "b", "A"],
            "-expected_close": ["b", "c", "A"],
        }.items():
            assert names(admin, f"?sort={sort}") == found, sort
        assert names(admin, "?sort=next_step")[0] == "b"
        assert len(names(admin, "?sort=-days")) == 3

    def test_paging(self, admin, bakery, propose):
        for number in range(5):
            propose(admin, bakery, name=f"Deal {number}")
        page = admin.ok("get", "deals/?sort=name&limit=2&offset=2")
        assert ([row["name"] for row in page["results"]], page["total"]) == (["Deal 2", "Deal 3"], 5)
        assert len(admin.ok("get", "deals/?limit=500")["results"]) == 5


class TestQueries:
    @pytest.mark.parametrize("path", ["deals/", "deals/board/", "deals/?sort=-value"])
    def test_their_number_stays_the_same(self, mia, bakery, propose, path):
        def add(count):
            for number in range(count):
                deal = propose(mia, bakery, {**HOURS, "price": 100}, {**HOURS, "price": 50}, name=f"Deal {number}")
                DealStep.objects.create(deal=deal, text="Call", person=mia.user)

        add(1)
        mia.ok("get", path)
        with CaptureQueriesContext(connection) as few:
            mia.ok("get", path)
        add(39)
        with CaptureQueriesContext(connection) as many:
            mia.ok("get", path)
        assert len(many) == len(few), [query["sql"][:200] for query in many]


class TestViews:
    VIEW = {"name": "Late ones", "layout": "list", "sort": "-value", "filters": {"closes": "late"}}

    def test_a_view_is_private_until_an_admin_shares_it(self, admin, mia, noor):
        view = mia.ok("post", "deal-views/", self.VIEW)
        assert view == {**self.VIEW, "id": view["id"], "is_shared": False, "can_edit": True}
        for reader in (admin, noor):
            assert reader.ok("get", "deal-views/")["results"] == []
            assert reader.call("patch", f"deal-views/{view['id']}/", {"name": "Mine"}).status_code == 404
            assert reader.call("delete", f"deal-views/{view['id']}/").status_code == 404
        assert mia.call("patch", f"deal-views/{view['id']}/", {"is_shared": True}).status_code == 403
        assert mia.call("post", "deal-views/", {**self.VIEW, "is_shared": True}).status_code == 403
        shared = admin.ok("post", "deal-views/", {**self.VIEW, "name": "For all", "is_shared": True})
        [row] = noor.ok("get", "deal-views/")["results"]
        assert (row["name"], row["is_shared"], row["can_edit"]) == ("For all", True, False)
        assert noor.call("patch", f"deal-views/{shared['id']}/", {"name": "Mine"}).status_code == 403
        assert noor.call("delete", f"deal-views/{shared['id']}/").status_code == 403

    def test_change_and_delete(self, mia):
        view = mia.ok("post", "deal-views/", self.VIEW)
        path = f"deal-views/{view['id']}/"
        changed = mia.ok("patch", path, {"name": "Shop", "filters": {}, "layout": "board"})
        assert (changed["name"], changed["filters"], changed["layout"], changed["sort"]) == (
            *("Shop", {}, "board"),
            "-value",
        )
        assert mia.call("delete", path).status_code == 204
        assert not DealView.objects.exists()

    @pytest.mark.parametrize(
        ("data", "field"),
        [
            ({"name": ""}, "name"),
            ({"filters": {"secret": 1}}, "filters"),
            ({"filters": {"closes": "soon"}}, "filters"),
            ({"filters": []}, "filters"),
            ({"layout": "calendar"}, "layout"),
            ({"sort": "secret"}, "sort"),
        ],
    )
    def test_what_cant_be_saved(self, mia, data, field):
        assert mia.refused("post", "deal-views/", {**self.VIEW, **data})[1] == field

    def test_no_views_without_money_or_from_elsewhere(self, admin, no_money, other_ws):
        assert no_money.call("get", "deal-views/").status_code == 403
        assert no_money.call("post", "deal-views/", self.VIEW).status_code == 403
        turn_on(other_ws, "sales")
        olga = Person(other_ws.owner, base="/api/workspaces/southside")
        theirs = olga.ok("post", "deal-views/", {**self.VIEW, "is_shared": True})
        assert admin.ok("get", "deal-views/")["results"] == []
        assert admin.call("patch", f"deal-views/{theirs['id']}/", {"name": "Mine"}).status_code == 404


def test_a_member_sees_only_their_deals(admin, mia, noor, make_deal):
    make_deal(admin, name="Secret")
    added = make_deal(admin, name="Shared")
    make_deal(mia, name="Hers")
    DealMember.objects.create(deal_id=added["id"], user=noor.user)
    assert names(mia) == ["Hers"]
    assert names(noor) == ["Shared"]
    assert sum(column["count"] for column in noor.ok("get", "deals/board/")["columns"]) == 1
    assert Budget.objects.count() == 3
