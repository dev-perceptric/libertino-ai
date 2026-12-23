# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""A deal for work by the month: what a month comes to, how long it runs, and its services without any months."""

import pytest

from plane.db.models import Budget, BudgetPeriod, Deal, Service, ServicePeriod
from plane.utils.deals import stages_of

pytestmark = [pytest.mark.contract, pytest.mark.django_db]

DESIGN = {"name": "Design", "quantity": "30", "price": "100"}


def url(deal, *path):
    return "/".join(["deals", deal["id"], *path, ""])


def lines_url(deal, *path):
    return "/".join(["budgets", deal["budget_id"], "lines", *path, ""])


def by_the_month(person, deal, months=12, **fields):
    return person.ok("put", url(deal, "kind"), {"kind": "retainer", "months": months, **fields})


def money(deal):
    return deal["amount"], deal["total"], deal["counts_as"]


class TestTheKind:
    @pytest.mark.parametrize(
        ("lines", "fields", "months", "expected"),
        [
            ([DESIGN], {}, 12, ("3000.00", "36000.00", "36000.00")),
            ([DESIGN], {}, None, ("3000.00", None, "36000.00")),
            ([{**DESIGN, "quantity": "12.5", "price": "98.76"}], {}, 6, ("1234.50", "7407.00", "7407.00")),
            ([], {"amount": "2500"}, 3, ("2500.00", "7500.00", "7500.00")),
        ],
    )
    def test_a_month_and_in_total(self, mia, make_deal, lines, fields, months, expected):
        deal = by_the_month(mia, make_deal(mia, lines=lines), months, **fields)
        assert (deal["kind"], deal["months"]) == ("retainer", months)
        assert money(deal) == expected
        budget = Budget.objects.get()
        assert (budget.kind, budget.every, budget.starts_on) == ("retainer", "month", None)

    def test_yen(self, admin, make_client, make_deal):
        deal = make_deal(admin, make_client("Tokyo", currency="JPY"), [{**DESIGN, "quantity": "2.5", "price": "3333"}])
        assert money(by_the_month(admin, deal)) == ("8333", "99996", "99996")

    def test_a_line_without_hours_is_named(self, mia, make_deal):
        deal = make_deal(mia, lines=[{"name": "Design", "price": "100"}])
        assert mia.refused("put", url(deal, "kind"), {"kind": "retainer"}) == (
            "Design has no number of hours yet. A retainer needs one.",
            "kind",
        )
        assert Budget.objects.get().kind == "one_off"

    def test_back_to_one_off(self, mia, make_deal):
        deal = by_the_month(mia, make_deal(mia, lines=[DESIGN]))
        line = Service.objects.get()
        mia.ok("patch", lines_url(deal, str(line.id)), {"version": 1, "unused": "roll_over", "extra": "billed"})
        deal = mia.ok("put", url(deal, "kind"), {"kind": "one_off"})
        assert (deal["kind"], deal["months"], *money(deal)) == ("one_off", None, "3000.00", "3000.00", "3000.00")
        line.refresh_from_db()
        assert (line.unused, line.extra, Budget.objects.get().every) == ("end", "given_away", "")

    @pytest.mark.parametrize(
        ("data", "error", "field"),
        [
            ({"kind": "retainer", "amount": "5"}, "The services decide the value now.", "amount"),
            ({"kind": "retainer", "months": 0}, "Pick between 1 and 120 months, or leave it empty.", "months"),
            ({"kind": "retainer", "months": 121}, "Pick between 1 and 120 months, or leave it empty.", "months"),
            ({"kind": "yearly"}, "Pick one-off or by the month.", "kind"),
            ({}, "Pick one-off or by the month.", "kind"),
        ],
    )
    def test_what_cant_be_saved(self, mia, make_deal, data, error, field):
        deal = make_deal(mia, lines=[DESIGN])
        assert mia.refused("put", url(deal, "kind"), data) == (error, field)

    def test_not_after_it_is_closed(self, mia, ws, make_deal):
        deal = make_deal(mia)
        for stage, error in ((-2, "This deal is won."), (-1, "This deal is lost. Reopen it first.")):
            Deal.objects.update(stage=stages_of(ws)[stage])
            assert mia.refused("put", url(deal, "kind"), {"kind": "retainer"})[0] == error

    def test_only_for_who_changes_the_deal(self, admin, mia, noor, make_deal):
        deal = make_deal(admin)
        mine = make_deal(mia)
        Deal.objects.get(pk=mine["id"]).members.create(user=noor.user)
        assert mia.call("put", url(deal, "kind"), {"kind": "retainer"}).status_code == 404
        assert noor.call("put", url(mine, "kind"), {"kind": "retainer"}).status_code == 403

    def test_its_history(self, mia, make_deal):
        deal = by_the_month(mia, make_deal(mia), amount="2500")
        rows = mia.ok("get", f"activity/deal/{deal['id']}/")["results"]
        assert {row["field"]: (row["old"], row["new"]) for row in rows if row["verb"] == "updated"} == {
            "kind": ("one_off", "retainer"),
            "months": (None, 12),
            "rough_value": (None, "2500.00"),
        }


class TestItsServices:
    def test_the_editor_shows_a_month(self, mia, make_deal):
        deal = by_the_month(mia, make_deal(mia, lines=[DESIGN]))
        budget = mia.ok("get", f"budgets/{deal['budget_id']}/")
        [line] = budget["lines"]
        assert (line["total"], line["planned_minutes"], line["month"], line["upcoming"]) == (
            "3000.00",
            1800,
            None,
            None,
        )
        assert (line["unused"], line["extra"], line["unused_lasts"]) == ("end", "given_away", None)
        assert (budget["total"], budget["planned_minutes"], budget["kind"]) == ("3000.00", 1800, "retainer")
        assert (budget["period"], budget["periods"], budget["can_open_next"]) == (None, [], False)

    def test_lines_change_without_months(self, mia, make_deal):
        deal = by_the_month(mia, make_deal(mia, lines=[DESIGN]))
        added = mia.ok("post", lines_url(deal), {"lines": [{**DESIGN, "name": "Care"}], "applies_from": "current"})
        first, second = added["lines"]
        for applies_from, price in (("current", "110"), ("next", "120")):
            line = Service.objects.get(pk=first["id"])
            change = {"version": line.version, "price": price, "applies_from": applies_from}
            shown = mia.ok("patch", lines_url(deal, first["id"]), change)["lines"][0]
            assert shown["price"] == f"{price}.00"
        mia.ok("patch", lines_url(deal, second["id"]), {"version": 1, "is_closed": True})
        assert money(mia.ok("get", url(deal)))[0] == "3600.00"
        mia.ok("patch", lines_url(deal, second["id"]), {"version": 2, "is_closed": False})
        assert money(mia.ok("get", url(deal)))[0] == "6600.00"
        mia.ok("delete", lines_url(deal, second["id"]))
        assert (BudgetPeriod.objects.count(), ServicePeriod.objects.count()) == (0, 0)

    def test_a_new_line_needs_its_hours(self, mia, make_deal):
        deal = by_the_month(mia, make_deal(mia))
        assert mia.refused("post", lines_url(deal), {"lines": [{"name": "Design", "price": "100"}]}) == (
            "Say how many hours a month this is.",
            "quantity",
        )
