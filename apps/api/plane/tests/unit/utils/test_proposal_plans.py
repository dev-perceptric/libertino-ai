# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Payment plans in a proposal: kept when it's sent, put back by a yes, and what the client reads of them."""

import json
from datetime import date
from decimal import Decimal

import pytest
from django.db import connection
from django.test.utils import CaptureQueriesContext
from django.utils import timezone

from plane.db.models import (
    Budget,
    BudgetSection,
    ClientCompany,
    ClientCompanyProject,
    Milestone,
    PaymentPlanPart,
    RecordActivity,
    Service,
)
from plane.tests.deals import FIXED, HOURS, offer
from plane.tests.factories import ProjectFactory, UserFactory
from plane.tests.unit.utils.test_proposal_page import draft, fresh, part_of, tax_rate
from plane.tests.unit.utils.test_proposal_snapshot import put_back
from plane.utils.modules import turn_on
from plane.utils.payment_plans import save_plan
from plane.utils.proposal_page import build_content, missing_things
from plane.utils.proposal_snapshot import differ, take

pytestmark = [pytest.mark.unit, pytest.mark.django_db]

SHOP = {**FIXED, "price": "8000"}
HALVES = ("50", "50")
QUARTERS = ("50", "25", "25")


def plan(line, *shares, amounts=(), first=None):
    """Save a plan. ``first`` is what's different about its first part."""
    rows = [{"text": f"Part {number}", "share": Decimal(share)} for number, share in enumerate(shares, start=1)]
    rows += [{"text": f"Part {number}", "amount": Decimal(amount)} for number, amount in enumerate(amounts, start=1)]
    if first:
        rows[0].update(first)
    save_plan(Service.objects.select_related("budget__workspace", "budget__client").get(pk=line.pk), rows, by=None)


def reprice(line, price):
    Service.objects.filter(pk=line.pk).update(price=price)


def parts(line):
    return list(PaymentPlanPart.objects.filter(service=line))


def amounts(line):
    return [str(part.amount) for part in parts(line)]


def kept(deal):
    """What a proposal keeps, the way it comes back from the database."""
    return json.loads(json.dumps(take(fresh(deal))))


def line_of(deal, name="Homepage"):
    return deal.budget.services.get(name=name)


@pytest.fixture
def shop():
    """A deal with 40 hours and a homepage for $8,000, half now and two times a quarter later. Billing is on."""
    deal = offer(HOURS, SHOP)
    turn_on(deal.workspace, "budgets")
    turn_on(deal.workspace, "billing")
    plan(line_of(deal), *QUARTERS)
    return deal


@pytest.fixture
def project(shop):
    project = ProjectFactory(workspace=shop.workspace, name="Riverside website", identifier="WEB")
    ClientCompanyProject.objects.create(company=shop.client, project=project)
    Budget.objects.filter(pk=shop.budget_id).update(project=project)
    return project


def milestone(project, company=None, name="Design"):
    return Milestone.objects.create(
        workspace=project.workspace, project=project, company=company, name=name, date=date(2027, 1, 15)
    )


def waits_for(milestone):
    return {"when": "milestone", "milestone_id": milestone.id}


class TestAYes:
    def test_the_first_plan_comes_back(self, shop):
        line, snapshot = line_of(shop), kept(shop)
        reprice(line, "9000")
        plan(line, *QUARTERS)
        assert amounts(line) == ["4500.00", "2250.00", "2250.00"]
        replaced = put_back(shop, snapshot)
        assert amounts(line) == ["4000.00", "2000.00", "2000.00"]
        assert [str(part.share) for part in parts(line)] == ["50.00", "25.00", "25.00"]
        assert [part["amount"] for part in replaced["lines"][1]["plan"]] == ["4500.00", "2250.00", "2250.00"]
        assert replaced["lines"][0]["plan"] == []

    @pytest.mark.parametrize(
        ("currency", "price", "fields", "expected"),
        [
            ("USD", "999.99", {"shares": QUARTERS}, ["500.00", "250.00", "249.99"]),
            ("USD", "1000", {"amounts": ["333.33", "333.33", "333.34"]}, ["333.33", "333.33", "333.34"]),
            ("JPY", "10000", {"amounts": ["3333", "3333", "3334"]}, ["3333.00", "3333.00", "3334.00"]),
        ],
    )
    def test_to_the_cent(self, currency, price, fields, expected):
        deal = offer({**FIXED, "price": price}, currency=currency)
        line = line_of(deal)
        plan(line, *fields.get("shares", ()), amounts=fields.get("amounts", ()))
        snapshot, shares = kept(deal), [part.share for part in parts(line)]
        assert amounts(line) == expected
        plan(line, *HALVES)
        put_back(deal, snapshot)
        assert (amounts(line), [part.share for part in parts(line)]) == (expected, shares)

    def test_nothing_changed(self, shop):
        ids, before = [part.id for part in parts(line_of(shop))], RecordActivity.objects.count()
        assert put_back(shop, kept(shop)) is None
        assert [part.id for part in parts(line_of(shop))] == ids
        assert RecordActivity.objects.count() == before

    def test_only_the_plan_changed(self, shop):
        snapshot = kept(shop)
        plan(line_of(shop), *HALVES)
        assert differ(snapshot, kept(shop))
        assert put_back(shop, snapshot)
        assert amounts(line_of(shop)) == ["4000.00", "2000.00", "2000.00"]
        assert not differ(snapshot, kept(shop))

    def test_a_plan_that_was_taken_away(self, shop):
        snapshot = kept(shop)
        plan(line_of(shop))
        assert parts(line_of(shop)) == []
        assert put_back(shop, snapshot)
        assert amounts(line_of(shop)) == ["4000.00", "2000.00", "2000.00"]

    def test_a_plan_made_later_goes(self):
        """The client never read it. It's still in what the yes replaced."""
        deal = offer(SHOP)
        snapshot = kept(deal)
        plan(line_of(deal), *HALVES)
        replaced = put_back(deal, snapshot)
        assert parts(line_of(deal)) == []
        assert [part["text"] for part in replaced["lines"][0]["plan"]] == ["Part 1", "Part 2"]

    def test_an_older_snapshot(self, shop):
        """From before proposals kept plans: it says nothing about them."""
        snapshot = kept(shop)
        for row in snapshot["lines"]:
            row.pop("plan")
        ids = [part.id for part in parts(line_of(shop))]
        assert not differ(snapshot, kept(shop))
        reprice(line_of(shop), "9000")
        assert put_back(shop, snapshot)
        assert line_of(shop).price == 8000
        assert [part.id for part in parts(line_of(shop))] == ids

    @pytest.mark.parametrize("soft", [True, False])
    def test_a_deleted_line_brings_its_plan_along(self, shop, soft):
        line, snapshot = line_of(shop), kept(shop)
        PaymentPlanPart.objects.filter(service=line).update(deleted_at=timezone.now())
        line.delete(soft=soft)
        assert put_back(shop, snapshot)
        assert amounts(line_of(shop)) == ["4000.00", "2000.00", "2000.00"]

    def test_a_line_that_was_added(self, shop):
        snapshot = kept(shop)
        added = Service.objects.create(budget=shop.budget, name="App", billing="fixed", unit="piece", price="500")
        Service.objects.filter(pk=added.pk).update(quantity=1)
        plan(added, *HALVES)
        replaced = put_back(shop, snapshot)
        assert not Service.objects.filter(pk=added.pk).exists()
        assert [line["name"] for line in replaced["lines"] if line["plan"]] == ["App", "Homepage"]
        assert [row["name"] for row in kept(shop)["lines"] if row["plan"]] == ["Homepage"]

    def test_another_way_of_billing(self, shop):
        """What can't have a plan now still gets back what was agreed."""
        app = Service.objects.create(
            **{"budget": shop.budget, "name": "App", "billing": "fixed", "unit": "piece", "quantity": 1},
            **{"price": 500, "sort_order": 9},
        )
        plan(app, *HALVES)
        snapshot = kept(shop)
        plan(line_of(shop))
        Service.objects.filter(pk=line_of(shop).pk).update(billing="hours")
        Budget.objects.filter(pk=shop.budget_id).update(kind="retainer", every="month")
        plan_of_app = [part.id for part in parts(app)]
        assert put_back(shop, snapshot)
        assert amounts(line_of(shop)) == ["4000.00", "2000.00", "2000.00"]
        assert [part.id for part in parts(app)] == plan_of_app

    @pytest.mark.parametrize("how", ["deleted", "for good", "another project"])
    def test_a_milestone_that_is_gone(self, shop, project, how):
        line, found = line_of(shop), milestone(project, shop.client)
        plan(line, *QUARTERS, first=waits_for(found))
        snapshot = kept(shop)
        assert snapshot["lines"][1]["plan"][0]["milestone_id"] == str(found.id)
        if how == "deleted":
            Milestone.objects.filter(pk=found.pk).update(deleted_at=timezone.now())
        elif how == "for good":
            found.delete(soft=False)
        else:
            Budget.objects.filter(pk=shop.budget_id).update(project=None)
        before = json.dumps(snapshot)
        # The client accepted the same amounts, so nothing went back
        assert put_back(shop, snapshot) is None
        plan(line, *HALVES)
        assert put_back(shop, snapshot)
        first = parts(line)[0]
        assert (first.when, first.milestone_id, first.text, str(first.amount)) == (
            *("milestone", None, "Part 1", "4000.00"),
        )
        assert json.dumps(snapshot) == before

    def test_a_milestone_of_someone_else(self, shop, project):
        """An id in a snapshot never reaches another project or workspace."""
        elsewhere = offer(SHOP)
        other = ProjectFactory(workspace=elsewhere.workspace, name="Lumen", identifier="LUM")
        plan(line_of(shop), *QUARTERS, first=waits_for(milestone(project)))
        snapshot = kept(shop)
        snapshot["lines"][1]["plan"][0]["milestone_id"] = str(milestone(other).id)
        put_back(shop, snapshot)
        assert parts(line_of(shop))[0].milestone_id is None

    def test_when_it_is_due(self, shop, project):
        line, found = line_of(shop), milestone(project)
        rows = [
            {"text": "Start", "share": Decimal(50), "when": "date", "on": date(2027, 1, 15)},
            {"text": "Design", "share": Decimal(25), **waits_for(found)},
            {"text": "Launch", "share": Decimal(25), "when": "click"},
        ]
        save_plan(Service.objects.select_related("budget").get(pk=line.pk), rows, by=None)
        snapshot = kept(shop)
        plan(line, *HALVES)
        put_back(shop, snapshot)
        assert [(part.text, part.when, part.on, part.milestone_id) for part in parts(line)] == [
            ("Start", "date", date(2027, 1, 15), None),
            ("Design", "milestone", None, found.id),
            ("Launch", "click", None, None),
        ]

    def test_what_the_history_says(self, shop):
        by, snapshot = UserFactory(), kept(shop)
        for actor in (None, by):
            plan(line_of(shop), *HALVES)
            before = set(RecordActivity.objects.values_list("id", flat=True))
            put_back(shop, snapshot, by=actor)
            row = RecordActivity.objects.exclude(id__in=before).get()
            assert (row.field, row.is_money, row.actor_id) == ("line_payment_plan", True, actor and actor.id)
            assert row.old_value["value"] == "Part 1 4000.00, Part 2 4000.00"
            assert row.new_value["value"] == "Part 1 4000.00, Part 2 2000.00, Part 3 2000.00"
            assert {(part.created_by_id, part.updated_by_id) for part in parts(line_of(shop))} == {
                (actor and actor.id, None)
            }

    def test_someone_elses_plan_stays(self, shop):
        other = offer(SHOP)
        plan(line_of(other), *HALVES)
        snapshot = kept(shop)
        plan(line_of(shop), *HALVES)
        put_back(shop, snapshot)
        assert amounts(line_of(other)) == ["4000.00", "4000.00"]

    def test_the_same_queries_for_any_number_of_lines(self):
        def asked(count):
            deal = offer(*({**SHOP, "name": f"Line {number}"} for number in range(count)))
            for line in deal.budget.services.all():
                plan(line, *QUARTERS)
            deal = fresh(deal)
            with CaptureQueriesContext(connection) as queries:
                take(deal)
            return len(queries)

        assert asked(1) == asked(5)


def page_of(deal, **fields):
    deal = fresh(deal)
    proposal = deal.proposals.first() or draft(deal, **fields)
    return build_content(proposal, take(deal))


def shown_plan(deal, **fields):
    return part_of(page_of(deal, **fields), "price")["price"].get("plan")


def missing(deal):
    deal = fresh(deal)
    codes = missing_things(deal.proposals.first() or draft(deal), take(deal))
    return [row for row in codes if row["code"] == "plan"]


def shown(text, amount, line="Homepage", on=None, milestone=None):
    return {"line": line, "text": text, "amount": amount, "on": on, "milestone": milestone}


class TestThePage:
    def test_what_a_client_reads(self, shop):
        assert shown_plan(shop) == [
            shown("Part 1", "4000.00"),
            shown("Part 2", "2000.00"),
            shown("Part 3", "2000.00"),
        ]
        assert missing(shop) == []

    @pytest.mark.parametrize("shows", ["sections", "total"])
    def test_without_every_line(self, shop, shows):
        found = shown_plan(shop, price_shows=shows)
        assert [part["amount"] for part in found] == ["4000.00", "2000.00", "2000.00"]
        assert {name for part in found for name in part} == {"text", "amount", "on", "milestone"}
        assert "Homepage" not in json.dumps(found)

    def test_the_moments(self, shop, project):
        plan(line_of(shop), *HALVES, first={"when": "date", "on": date(2027, 1, 15)})
        assert shown_plan(shop) == [shown("Part 1", "4000.00", on="2027-01-15"), shown("Part 2", "4000.00")]
        Budget.objects.update(project=project)
        plan(line_of(shop), *HALVES, first=waits_for(milestone(project, shop.client)))
        assert shown_plan(shop)[0] == shown("Part 1", "4000.00", milestone="Design")

    @pytest.mark.parametrize("whose", ["nobody", "another client"])
    def test_a_milestone_that_is_not_theirs(self, shop, project, whose):
        company = None
        if whose == "another client":
            company = ClientCompany.objects.create(workspace=shop.workspace, name="Lumen", currency="USD")
            ClientCompanyProject.objects.create(company=company, project=project)
        plan(line_of(shop), *HALVES, first=waits_for(milestone(project, company, name="Lay off Bob")))
        content = page_of(shop)
        assert part_of(content, "price")["price"]["plan"][0] == shown("Part 1", "4000.00")
        assert "Lay off Bob" not in json.dumps(content)

    def test_yen(self):
        deal = offer({**FIXED, "price": "10000"}, currency="JPY")
        turn_on(deal.workspace, "billing")
        plan(line_of(deal), amounts=["3333", "3333", "3334"])
        assert [part["amount"] for part in shown_plan(deal)] == ["3333", "3333", "3334"]

    def test_with_tax(self, shop):
        """The parts are without tax, as the prices of the lines are."""
        tax_rate(shop, "21")
        price = part_of(page_of(shop), "price")["price"]
        assert (price["total"], price["plan"][0]["amount"]) == ("14520.00", "4000.00")

    def test_lines_in_the_order_of_the_page(self):
        deal = offer({**SHOP, "name": "Site", "section": "Build"}, {**SHOP, "name": "Logo", "section": "Brand"}, SHOP)
        turn_on(deal.workspace, "billing")
        for line in deal.budget.services.all():
            plan(line, *HALVES)
        assert [part["line"] for part in shown_plan(deal)][::2] == ["Homepage", "Site", "Logo"]
        BudgetSection.objects.filter(name="Brand").update(sort_order=0)
        assert [part["line"] for part in shown_plan(deal)][::2] == ["Homepage", "Logo", "Site"]

    def test_a_plan_that_does_not_add_up(self, shop):
        reprice(line_of(shop), "9000")
        deal = fresh(shop)
        proposal = draft(deal)
        assert "plan" not in part_of(build_content(proposal, take(deal)), "price")["price"]
        assert missing_things(proposal, take(deal))[0] == {"code": "plan", "names": ["Homepage"]}

    def test_two_that_do_not(self):
        deal = offer(SHOP, {**SHOP, "name": "Shop"}, {**SHOP, "name": "Fits"})
        turn_on(deal.workspace, "billing")
        for line in deal.budget.services.all():
            plan(line, *HALVES)
        Service.objects.exclude(name="Fits").update(price="9000")
        assert missing(deal) == [{"code": "plan", "names": ["Homepage", "Shop"]}]

    @pytest.mark.parametrize("change", [{"billing": "hours"}, {"price": "0"}, {"price": None}, "retainer"])
    def test_what_cannot_have_a_plan(self, shop, change):
        """The parts from before are still there. Nobody can open them, so they stop nothing."""
        if change == "retainer":
            Budget.objects.update(kind="retainer", every="month")
        else:
            Service.objects.filter(name="Homepage").update(**change)
        deal = fresh(shop)
        proposal = draft(deal)
        assert "plan" not in part_of(build_content(proposal, take(deal)), "price")["price"]
        assert "plan" not in [row["code"] for row in missing_things(proposal, take(deal))]
        assert len(take(deal)["lines"][1]["plan"]) == 3

    @pytest.mark.parametrize("price", ["8000", "9000"])
    def test_billing_is_off(self, price):
        deal = offer(SHOP)
        plan(line_of(deal), *HALVES)
        reprice(line_of(deal), price)
        deal = fresh(deal)
        proposal = draft(deal)
        assert "plan" not in part_of(build_content(proposal, take(deal)), "price")["price"]
        assert "plan" not in [row["code"] for row in missing_things(proposal, take(deal))]

    def test_no_plan_no_key(self, shop):
        plan(line_of(shop))
        assert "plan" not in part_of(page_of(shop), "price")["price"]

    def test_no_id_and_no_word_for_us(self, shop, project):
        found = milestone(project, shop.client)
        plan(line_of(shop), *QUARTERS, first=waits_for(found))
        content = page_of(shop)
        rows, text = part_of(content, "price")["price"]["plan"], json.dumps(content)
        assert {name for part in rows for name in part} == {"line", "text", "amount", "on", "milestone"}
        for secret in (*(part.id for part in parts(line_of(shop))), line_of(shop).id, found.id):
            assert str(secret) not in text
        assert "share" not in json.dumps(rows) and "25.00" not in json.dumps(rows)
