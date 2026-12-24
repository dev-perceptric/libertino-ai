# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""A fixed price in parts: what they come to, when a draft of each is made, and what the client reads of them."""

from datetime import date
from decimal import Decimal as D

import pytest
from django.db import connection
from django.test.utils import CaptureQueriesContext

from plane.bgtasks.planned_invoices_task import make_planned_invoices
from plane.db.models import Budget, DealMember, Invoice, Milestone, Notification, PaymentPlanPart, Service
from plane.tests.contract.app.billing.conftest import send_draft
from plane.tests.contract.app.billing.test_budget_invoiced import Books
from plane.tests.contract.app.billing.test_credit_notes import fix
from plane.tests.contract.app.billing.test_drafts import change, make
from plane.tests.contract.app.billing.test_payment_account import southside  # noqa: F401 -- a fixture
from plane.tests.contract.app.billing.test_payments import at_once
from plane.tests.contract.app.budget.conftest import Person
from plane.utils.modules import turn_off, turn_on
from plane.utils.payment_plans import kept_plans, make_part_draft, on_milestone, split_price

pytestmark = [pytest.mark.contract, pytest.mark.django_db]

SITE = {"name": "Website", "billing": "fixed", "price": "6000"}
START = {"text": "At the start", "share": "50", "when": "click"}
DESIGN = {"text": "Design", "share": "25", "when": "click"}
LAUNCH = {"text": "Launch", "share": "25", "when": "click"}
PARTS = [START, DESIGN, LAUNCH]


@pytest.mark.parametrize(
    "price, shares, currency, amounts",
    [
        ("6000", ["50", "25", "25"], "USD", "3000.00 1500.00 1500.00"),
        ("999.99", ["50", "25", "25"], "USD", "500.00 250.00 249.99"),
        ("1000", 3, "USD", "333.33 333.33 333.34"),
        ("10000", 3, "JPY", "3333 3333 3334"),
        ("1000", ["33.33", "33.33", "33.34"], "USD", "333.30 333.30 333.40"),
    ],
)
def test_the_numbers(price, shares, currency, amounts):
    shares = shares if isinstance(shares, int) else [D(share) for share in shares]
    assert split_price(D(price), shares, currency) == [D(amount) for amount in amounts.split()]


@pytest.fixture
def site(admin, web, ready):
    """A budget with a website for $6,000, and short ways to use its plan."""
    return Site(admin, admin.make_budget([SITE], project_id=str(web.id)))


class Site:
    def __init__(self, admin, budget):
        self.admin, self.id, self.line_id = admin, budget["id"], budget["lines"][0]["id"]
        self.path = f"budgets/{self.id}/lines/{self.line_id}/payment-plan/"

    def save(self, *parts, person=None):
        return (person or self.admin).ok("put", self.path, {"parts": list(parts)})

    def plan(self):
        return self.admin.ok("get", self.path)

    def refused(self, *parts, **fields):
        return self.admin.refused("put", self.path, {"parts": list(parts), **fields})[0]

    def states(self):
        return [part["state"] for part in self.plan()["parts"]]

    def click(self, position=0, person=None):
        part = self.plan()["parts"][position]
        return (person or self.admin).call("post", f"budgets/{self.id}/payment-plan-parts/{part['id']}/draft/")

    def draft(self, position=0):
        answer = self.click(position)
        assert answer.status_code == 200, answer.data
        return Invoice.objects.get(pk=answer.data["invoice_id"])

    def choices(self):
        [row] = self.admin.ok("get", f"invoices/choices/?budget={self.id}")["budgets"]
        return row["choices"]

    def suggested(self):
        return [choice.get("text", choice["key"]) for choice in self.choices() if choice["is_suggested"]]

    def pick(self, *choices):
        return {"budget_id": self.id, "choices": list(choices)}

    def plan_line(self):
        return self.admin.ok("get", f"budgets/{self.id}/")["lines"][0]["name"]

    def reprice(self, price):
        line = self.admin.ok("get", f"budgets/{self.id}/")["lines"][0]
        path = f"budgets/{self.id}/lines/{self.line_id}/"
        self.admin.ok("patch", path, {"version": line["version"], "price": price, "is_confirmed": True})


@pytest.fixture
def milestone(ws, web):
    def make(name="Design", project=web, **fields):
        return Milestone.objects.create(
            workspace=ws, project=project, name=name, date=date(2027, 1, 15), **{"state": "planned", **fields}
        )

    return make


def at(when, **fields):
    return {"text": "Design", "share": "50", "when": when, **fields}


def reached(milestone):
    Milestone.objects.filter(pk=milestone.pk).update(state="done")
    on_milestone(
        {
            **{"record_type": "milestone", "verb": "reached", "record_id": str(milestone.pk), "slug": "northside"},
            "workspace_id": str(milestone.workspace_id),
        }
    )


class TestMakingOne:
    def test_what_comes_back(self, site):
        plan = site.save(*PARTS)
        assert (plan["price"], plan["adds_up"], plan["difference"], plan["currency"]) == (
            "6000.00",
            True,
            "0.00",
            "USD",
        )
        first = plan["parts"][0]
        assert {name: value for name, value in first.items() if name != "id"} == {
            **{"text": "At the start", "share": "50.00", "amount": "3000.00", "when": "click", "on": None},
            **{"milestone": None, "state": "waiting", "invoice": None},
        }
        assert [part["amount"] for part in plan["parts"]] == ["3000.00", "1500.00", "1500.00"]
        assert site.plan() == plan

    def test_without_one(self, site):
        plan = site.plan()
        assert (plan["price"], plan["adds_up"], plan["parts"]) == ("6000.00", True, [])

    def test_equal_parts(self, site):
        site.reprice("1000")
        plan = site.admin.ok("put", site.path, {"equal": 3})
        assert [(part["text"], part["amount"], part["share"]) for part in plan["parts"]] == [
            ("Part 1", "333.33", None),
            ("Part 2", "333.33", None),
            ("Part 3", "333.34", None),
        ]

    def test_trying_saves_nothing(self, site):
        tried = site.admin.ok("put", site.path, {"parts": [START, DESIGN], "is_check": True})
        assert (tried["adds_up"], tried["difference"]) == (False, "1500.00")
        assert [part["amount"] for part in tried["parts"]] == ["3000.00", "1500.00"]
        assert site.admin.ok("put", site.path, {"equal": 2, "is_check": True})["adds_up"]
        assert site.plan()["parts"] == []

    def test_has_to_add_up(self, site):
        amounts = [{"text": "First", "amount": "3000"}, {"text": "Last", "amount": "2500"}]
        text = "The parts add up to $5,500.00, and the price is $6,000.00. $500.00 is missing."
        assert site.refused(*amounts) == text
        amounts[1]["amount"] = "3500.50"
        text = "The parts add up to $6,500.50, and the price is $6,000.00. $500.50 is too much."
        assert site.refused(*amounts) == text
        assert site.refused({"text": "First", "amount": "0"}, START) == "Every part has to be above zero."
        assert site.refused() == "Add at least one part."
        assert site.refused({"text": "First", "when": "click"}) == "Say how much it is: a percentage or an amount."
        assert site.plan()["parts"] == []

    def test_a_part_that_would_come_to_nothing(self, site):
        site.reprice("0.02")
        assert site.refused(*[{"text": "Quarter", "share": "25"}] * 4) == "Every part has to be above zero."

    def test_yen_have_no_cents(self, admin, make_client, make_project):
        project = make_project("YEN")
        budget = admin.make_budget(
            [{**SITE, "price": "10000"}],
            project_id=str(project.id),
            client_id=str(make_client("Sushi", project, currency="JPY").id),
        )
        site = Site(admin, budget)
        assert [part["amount"] for part in admin.ok("put", site.path, {"equal": 3})["parts"]] == [
            "3333",
            "3333",
            "3334",
        ]
        assert "no cents" in site.refused({"text": "Half", "amount": "5000.50"}, {"text": "Rest", "amount": "4999.50"})

    def test_when(self, site, milestone):
        assert site.refused(at("date"), at("click")) == "Pick a date."
        design = milestone()
        plan = site.save(at("date", on="2027-01-15"), at("milestone", milestone_id=str(design.id)))
        first, second = plan["parts"]
        assert (first["on"], first["milestone"]) == ("2027-01-15", None)
        assert second["milestone"] == {"id": str(design.id), "name": "Design", "date": "2027-01-15", "is_done": False}

    def test_a_milestone_of_another_project(self, site, milestone, make_project, southside, ws):  # noqa: F811
        other = milestone(project=make_project("OTH"))
        for milestone_id in (other.id, site.id, None):
            text = site.refused(at("milestone", milestone_id=str(milestone_id) if milestone_id else None), at("click"))
            assert text == "Pick a milestone of this project."

    def test_a_part_of_another_line(self, admin, site, web):
        other = Site(admin, admin.make_budget([SITE], name="App", project_id=str(web.id)))
        theirs = other.save(*PARTS)["parts"]
        assert "isn't there anymore" in site.refused({**START, "id": theirs[0]["id"]}, DESIGN, LAUNCH)
        path = f"budgets/{site.id}/payment-plan-parts/{theirs[0]['id']}/draft/"
        assert admin.call("post", path).status_code == 404
        # Nor through the body of a new invoice
        choice = {"key": "plan_part", "part_id": theirs[0]["id"]}
        client = str(Budget.objects.get(pk=site.id).client_id)
        body = {"client_id": client, "currency": "USD", "budgets": [site.pick(choice)]}
        assert admin.call("post", "invoices/", body).status_code == 404
        assert not Invoice.objects.exists()

    def test_changing_and_removing_it(self, site):
        first, second, third = site.save(*PARTS)["parts"]
        plan = site.save({**DESIGN, "id": second["id"], "share": "50"}, {**START, "id": first["id"]})
        assert [part["id"] for part in plan["parts"]] == [second["id"], first["id"]]
        site.admin.ok("delete", site.path)
        assert site.plan()["parts"] == [] and not PaymentPlanPart.objects.exists()

    def test_it_is_in_the_history(self, site):
        site.save(*PARTS)
        rows = site.admin.ok("get", f"activity/budget/{site.id}/")
        assert "line_payment_plan" in str(rows)

    def test_lines_that_cannot_have_a_plan(self, admin, web, ready):
        hours, unpriced = (
            Site(admin, admin.make_budget([line], project_id=str(web.id)))
            for line in ({"name": "Work", "quantity": "10", "price": "100"}, {**SITE, "price": None})
        )
        fee = Site(admin, admin.make_retainer([{**SITE, "name": "Hosting"}], project_id=str(web.id)))
        for site, text in (
            (hours, "Only a fixed price can have a payment plan."),
            (unpriced, "Fill in the price of this line first."),
            (fee, "This is a fee that comes back. Set up its invoices under Invoices."),
        ):
            assert site.refused(START, at("click")) == text


class TestWhoMay:
    def test_each_role(self, site, person, web, southside):  # noqa: F811
        site.save(*PARTS)
        part = site.plan()["parts"][0]["id"]
        calls = [
            ("get", site.path, None),
            ("put", site.path, {"parts": PARTS}),
            ("delete", site.path, None),
            ("post", f"budgets/{site.id}/payment-plan-parts/{part}/draft/", None),
        ]
        for someone, expected in (
            (person(role=5, projects=[web]), 403),
            (person(projects=[web]), 403),
            (person(money="own", projects=[web]), 403),
            (southside, 404),
        ):
            for method, path, data in calls[:3]:
                assert someone.call(method, path, data).status_code == expected, (method, path)
            assert someone.call(*calls[3]).status_code in (403, 404)
        assert not Invoice.objects.exists() and len(site.plan()["parts"]) == 3
        mia = person(money="own", projects=[web], name="Mia")
        Budget.objects.filter(pk=site.id).update(owner=mia.user)
        site.save(*PARTS, person=mia)
        assert site.click(person=mia).status_code == 200
        turn_off(Budget.objects.get(pk=site.id).workspace, "billing")
        for method, path, data in calls:
            assert site.admin.call(method, path, data).status_code == 404

    def test_a_plan_on_a_deal(self, ws, person, web, bakery):
        """Its owner makes one. Someone who only reads the deal doesn't, and it's still there once the deal is won."""
        turn_on(ws, "sales")
        mia, noor = (person(money="own", projects=[web], name=name) for name in ("Mia", "Noor"))
        deal = mia.ok("post", "deals/", {"name": "Site", "client_id": str(bakery.id)})
        budget = mia.ok("post", f"budgets/{deal['budget_id']}/lines/", {"lines": [SITE]})
        site = Site(mia, budget)
        assert site.save(*PARTS)["adds_up"]
        assert noor.call("get", site.path).status_code == 404
        DealMember.objects.create(deal_id=deal["id"], user=noor.user)
        assert noor.ok("get", site.path)["parts"][0]["text"] == "At the start"
        assert noor.call("put", site.path, {"parts": PARTS}).status_code == 403
        # Nobody bills what wasn't agreed yet
        assert site.click().status_code == 404
        parts = kept_plans(Budget.objects.get(pk=site.id), [site.line_id])[site.line_id]
        assert [(part["text"], part["share"], part["amount"]) for part in parts] == [
            ("At the start", "50.00", "3000.00"),
            ("Design", "25.00", "1500.00"),
            ("Launch", "25.00", "1500.00"),
        ]
        assert [parts[0][name] for name in ("when", "on", "milestone_id")] == ["click", None, None]
        Budget.objects.filter(pk=site.id).update(state="active")
        assert len(site.plan()["parts"]) == 3


class TestBilling:
    def test_the_deposit_counts(self, admin, site):
        site.save(*PARTS)
        draft = site.draft()
        [line] = draft.lines.all()
        assert (line.text, line.amount) == ("Website\nAt the start", D(3000))
        assert (site.states()[0], site.plan()["parts"][0]["invoice"]["id"]) == ("drafted", str(draft.id))
        invoice = send_draft(draft, by=admin.user)
        assert site.states() == ["sent", "waiting", "waiting"]
        assert site.plan()["parts"][0]["invoice"]["number"] == invoice.number
        assert next(choice for choice in site.choices() if choice["key"] == "rest")["amount"] == "3000.00"
        admin.ok("post", f"invoices/{invoice.id}/payments/", {
            **{"kind": "payment", "amount": "3000.00", "date": "2026-12-22", "how": "transfer"},
        })  # fmt: skip
        assert site.states()[0] == "paid"

    def test_a_new_price(self, site, messages, commit):
        first = at("date", share="25", on="2026-12-01")
        site.save(first, at("date", share="25", on="2026-12-02"), at("click"))
        site.reprice("7000")
        plan = site.plan()
        assert (plan["adds_up"], plan["difference"]) == (False, "1000.00")
        for _ in range(2):
            commit(make_planned_invoices)
        # Once for the whole plan
        [message] = messages
        assert message["subject"] == f"Website's plan for '{site.plan_line()}' doesn't add up"
        assert message["body"] == (
            "The parts add up to $6,000.00, and the price is $7,000.00. $1,000.00 is missing. "
            "Change the plan, so we can make the next draft."
        )
        assert message["url"] == f"/northside/budgets/{site.id}/"
        told = Notification.objects.get(title="payments.notify.plan_does_not_add_up").data["params"]
        assert told == {
            **{"budget": "Website", "line": site.plan_line(), "parts": "6000.00", "price": "7000.00"},
            "currency": "USD",
        }
        answer = site.click()
        assert answer.status_code == 400 and "$1,000.00 is missing" in answer.data["error"]
        # The rest is there again, and the parts aren't
        assert [choice["key"] for choice in site.choices()] == ["part", "rest"]
        assert not Invoice.objects.exists()
        site.save(first, at("click", share="75"))
        make_planned_invoices()
        assert Invoice.objects.get().lines.get().amount == D(1750)
        # Another price is news again
        site.save(first | {"id": site.plan()["parts"][0]["id"]}, at("date", share="75", on="2026-12-02"))
        site.reprice("8000")
        commit(make_planned_invoices)
        assert len([row for row in messages if "add up" in row["subject"]]) == 2

    def test_half_of_it_was_billed_by_hand(self, admin, site, bakery, messages, commit):
        make(admin, bakery, site.pick({"key": "part", "amount": "5000"}))
        site.save(at("date", on="2026-12-22", share="25"), at("click", share="75"))
        for _ in range(3):
            commit(make_planned_invoices)
        assert Invoice.objects.count() == 1
        [message] = messages
        assert message["subject"] == "Website's part 'Design' doesn't fit"
        assert "is $1,500.00, but only $1,000.00 is left to invoice" in message["body"]
        # The app writes these in the reader's language
        amounts = {"amount": "1500.00", "left": "1000.00", "currency": "USD"}
        told = Notification.objects.get(title="payments.notify.part_does_not_fit").data["params"]
        assert told == {"budget": "Website", "part": "Design", **amounts}
        answer = site.click()
        text = "There's $1,000.00 left to invoice on this line, and this part is $1,500.00. Change the plan first."
        assert (answer.status_code, answer.data["error"], answer.data["left"]) == (409, text, "1000.00")
        assert Invoice.objects.count() == 1 and site.suggested() == []

    def test_two_parts_that_only_fit_one_by_one(self, admin, site, bakery):
        make(admin, bakery, site.pick({"key": "part", "amount": "4000"}))
        first, second, _ = site.save(at("click", share="25"), at("click", share="25"), at("click"))["parts"]
        both = [{"key": "plan_part", "part_id": part["id"]} for part in (first, second)]
        body = {"client_id": str(bakery.id), "currency": "USD", "budgets": [site.pick(*both)], "is_confirmed": True}
        answer = admin.call("post", "invoices/", body)
        assert (answer.status_code, answer.data["left"]) == (409, "500.00")
        assert site.states() == ["waiting"] * 3

    def test_two_parts_in_one_invoice(self, admin, site, bakery):
        plan = site.save(*PARTS)
        both = [{"key": "plan_part", "part_id": part["id"]} for part in plan["parts"][:2]]
        draft = make(admin, bakery, site.pick(*both))
        assert [line["amount"] for line in draft["lines"]] == ["3000.00", "1500.00"]
        assert site.states() == ["drafted", "drafted", "waiting"]
        body = {"client_id": str(bakery.id), "currency": "USD", "budgets": [site.pick(both[0], both[0])]}
        assert admin.call("post", "invoices/", body).status_code == 400
        assert admin.call("post", "invoices/", {**body, "budgets": [site.pick(both[0])]}).status_code == 409
        missing = {**body, "budgets": [site.pick({"key": "plan_part"})]}
        assert admin.call("post", "invoices/", missing).status_code == 400

    def test_ready_parts_are_suggested(self, admin, web, bakery, make_item, ready):
        lines = [SITE, {"name": "Work", "quantity": "10", "price": "100"}]
        budget = admin.make_budget(lines, project_id=str(web.id))
        site = Site(admin, budget)
        site.save(at("date", on="2026-12-20"), at("click", text="Later"))
        assert site.suggested() == ["Design"]
        books = Books(admin, make_item(web))
        books.line = Service.objects.get(pk=budget["lines"][1]["id"])
        books.work(60)
        assert site.suggested() == ["hours", "Design"]
        [client] = admin.ok("get", "invoices/ready/")["clients"]
        [row] = client["budgets"]
        assert row["amount"] == "3100.00"
        assert row["choices"][1]["part_id"] == site.plan()["parts"][0]["id"]
        assert row["choices"][1]["text"] == "Design"

    def test_a_finished_budget(self, site):
        """What waits for a click can go. What waits for a date was agreed for that day."""
        site.save(at("date", on="2027-02-01"), at("click", text="Later"))
        Budget.objects.filter(pk=site.id).update(state="finished")
        assert site.suggested() == ["Later"]

    def test_a_part_from_the_ready_list(self, admin, site, bakery):
        site.save(at("date", on="2026-12-22"), at("click"))
        row = {"client_id": str(bakery.id), "currency": "USD", "budget_ids": [site.id]}
        admin.ok("post", "invoices/drafts/", {"until": "2026-12-22", "clients": [row]})
        assert site.states() == ["drafted", "waiting"]
        make_planned_invoices()
        assert Invoice.objects.count() == 1

    def test_parts_on_an_invoice_stay(self, admin, site):
        first, second, third = site.save(*PARTS)["parts"]
        invoice = send_draft(site.draft(), by=admin.user)
        text = f"The first part is on {invoice.number}, so it stays as it is."
        kept = {**START, "id": first["id"]}
        for changed in ({**kept, "share": "40"}, {**kept, "text": "Deposit"}):
            assert site.refused(changed, {**DESIGN, "share": "60"}) == text
        assert site.refused({**DESIGN, "share": "100"}) == text
        assert site.admin.refused("delete", site.path)[0] == text
        site.draft(1)
        text = "The second part is on a draft invoice, so it stays as it is."
        assert site.refused(kept, {**LAUNCH, "share": "50"}) == text
        plan = site.save(kept, {**DESIGN, "id": second["id"]}, at("click", share="10"), at("click", share="15"))
        assert [part["state"] for part in plan["parts"]] == ["sent", "drafted", "waiting", "waiting"]

    def test_a_new_price_after_the_first_part(self, admin, site):
        """What was billed counts for what it was, and the others make up the rest."""
        first = site.save(*PARTS)["parts"][0]
        send_draft(site.draft(), by=admin.user)
        site.reprice("7000")
        kept = {**START, "id": first["id"]}
        plan = site.save(kept, {"text": "Design", "amount": "2000"}, {"text": "Launch", "amount": "2000"})
        # Half of the old price isn't half of the new one
        assert (plan["parts"][0]["share"], plan["parts"][0]["amount"]) == (None, "3000.00")

    @pytest.mark.django_db(transaction=True)
    def test_two_clicks_at_once(self, site):
        site.save(*PARTS)
        part = PaymentPlanPart.objects.order_by("sort_order").first()
        path = f"budgets/{site.id}/payment-plan-parts/{part.id}/draft/"
        found = at_once(*[lambda: Person(site.admin.user).call("post", path).status_code] * 2)
        assert sorted(found) == [200, 409]
        assert Invoice.objects.count() == 1


class TestByItself:
    def test_by_date(self, site, clock, messages, commit):
        site.save(at("date", on="2027-01-15"), at("click"))
        commit(make_planned_invoices)
        # The workspace is on UTC. Nothing happens in the night
        clock("2027-01-15T05:59")
        commit(make_planned_invoices)
        assert not Invoice.objects.exists()
        clock("2027-01-15T06:01")
        commit(make_planned_invoices)
        commit(make_planned_invoices)
        draft = Invoice.objects.get()
        assert (draft.state, draft.created_by, draft.owner) == ("draft", None, site.admin.user)
        [message] = messages
        assert message["subject"] == "A draft of $3,000.00 for Website is ready"
        assert message["url"] == f"/northside/invoices/{draft.id}/"
        told = Notification.objects.get(title="payments.notify.part_ready").data["params"]
        assert told == {"budget": "Website", "amount": "3000.00", "currency": "USD"}

    def test_a_done_milestone_makes_one_draft(self, site, milestone, messages, commit):
        design = milestone()
        site.save(at("milestone", milestone_id=str(design.id)), at("click"))
        commit(make_planned_invoices)
        assert not Invoice.objects.exists()
        for _ in range(2):
            commit(reached, design)
        commit(make_planned_invoices)
        assert Invoice.objects.count() == 1
        [message] = messages
        assert message["body"] == "Design is done, so a draft of $3,000.00 for Website is ready."
        # Undone later changes nothing
        Milestone.objects.filter(pk=design.pk).update(state="planned")
        assert site.states() == ["drafted", "waiting"]

    def test_a_lost_event(self, site, milestone):
        design = milestone(state="done")
        site.save(at("milestone", milestone_id=str(design.id)), at("click"))
        assert site.states() == ["ready", "waiting"]
        make_planned_invoices()
        assert site.states() == ["drafted", "waiting"]

    def test_a_deleted_milestone(self, site, milestone, messages, commit):
        design = milestone(state="done")
        site.save(at("milestone", milestone_id=str(design.id)), at("click"))
        design.delete()
        for _ in range(2):
            commit(make_planned_invoices)
        assert not Invoice.objects.exists()
        [message] = messages
        assert message["subject"] == "Website's part 'Design' waits for you"
        assert (site.states()[0], site.plan()["parts"][0]["milestone"]) == ("waiting", None)
        assert site.click().status_code == 200

    def test_a_deleted_draft_stays_away(self, admin, site):
        """Someone took it away for a reason. It can still be made with a click."""
        site.save(at("date", on="2026-12-22"), at("click"))
        make_planned_invoices()
        admin.ok("delete", f"invoices/{Invoice.objects.get().id}/")
        assert site.states() == ["ready", "waiting"]
        make_planned_invoices()
        assert not Invoice.objects.exists()
        assert site.suggested() == ["Design"] and site.click().status_code == 200

    def test_when_nothing_happens(self, ws, site, bakery):
        site.save(at("date", on="2026-12-22"), at("click"))
        turn_off(ws, "billing")
        make_planned_invoices()
        turn_on(ws, "billing")
        Budget.objects.filter(pk=site.id).update(state="proposed")
        make_planned_invoices()
        Budget.objects.filter(pk=site.id).update(state="active")
        type(bakery).objects.filter(pk=bakery.pk).update(archived_at="2026-12-01")
        make_planned_invoices()
        assert not Invoice.objects.exists()

    def test_one_that_fails_stops_no_other(self, admin, site, web, monkeypatch):
        other = Site(admin, admin.make_budget([SITE], name="App", project_id=str(web.id)))
        for each in (site, other):
            each.save(at("date", on="2026-12-22"), at("click"))

        def broken(part, **fields):
            if str(part.service_id) == site.line_id:
                raise RuntimeError("Broken")
            return make_part_draft(part, **fields)

        monkeypatch.setattr("plane.utils.payment_plans.make_part_draft", broken)
        make_planned_invoices()
        assert (site.states()[0], other.states()[0]) == ("ready", "drafted")


class TestPuttingRight:
    def test_credited_with_bill_again(self, admin, site):
        site.save(at("date", on="2026-12-22"), at("click"))
        make_planned_invoices()
        invoice = send_draft(Invoice.objects.get(), by=admin.user)
        line = str(invoice.lines.get().id)
        credit = admin.ok("post", f"invoices/{invoice.id}/credit/", {"lines": [{"line_id": line, "bill_again": True}]})
        # Not before it went out
        assert site.states()[0] == "sent"
        send_draft(Invoice.objects.get(pk=credit["id"]), by=admin.user, total=D(-3000), due_date="2026-12-22")
        assert site.states()[0] == "ready"
        make_planned_invoices()
        assert not Invoice.objects.filter(sent_at__isnull=True).exists()
        assert site.click().status_code == 200
        assert site.states()[0] == "drafted"

    def test_given_away(self, admin, site):
        site.save(*PARTS)
        invoice = send_draft(site.draft(), by=admin.user)
        line = str(invoice.lines.get().id)
        credit = admin.ok("post", f"invoices/{invoice.id}/credit/", {"lines": [{"line_id": line}]})
        send_draft(Invoice.objects.get(pk=credit["id"]), by=admin.user, total=D(-3000), due_date="2026-12-22")
        assert site.states()[0] == "sent"
        assert site.click().status_code == 409

    def test_fixing_an_invoice_keeps_the_part(self, admin, site):
        site.save(at("date", on="2026-12-22"), at("click"))
        make_planned_invoices()
        first = send_draft(Invoice.objects.get(), by=admin.user)
        draft = fix(admin, {"id": str(first.id)})
        plan = site.plan()["parts"][0]
        assert (plan["state"], plan["invoice"]["id"]) == ("drafted", draft["id"])
        # Without the draft it's on the old one again
        admin.ok("delete", f"invoices/{draft['id']}/")
        plan = site.plan()["parts"][0]
        assert (plan["state"], plan["invoice"]["id"]) == ("sent", str(first.id))
        make_planned_invoices()
        assert Invoice.objects.count() == 1 and site.click().status_code == 409
        # And the same when only its line goes
        draft = fix(admin, {"id": str(first.id)})
        change(admin, draft, f"lines/{draft['lines'][0]['id']}/", "delete")
        assert site.states()[0] == "sent"


class TestTheClient:
    @pytest.fixture
    def plans(self, contact, bakery, make_client):
        cleo = contact(bakery, handles_invoices=True)

        def read(someone=None):
            return (someone or cleo).ok("get", "payment-plans/")

        return read

    def test_what_the_client_sees(self, admin, site, plans, contact, bakery, make_client, milestone):
        shown, hidden = milestone("Launch", company=bakery), milestone("Ours")
        site.save(
            START,
            at("milestone", share="20", milestone_id=str(shown.id)),
            at("milestone", share="20", milestone_id=str(hidden.id)),
            at("date", share="10", on="2027-01-15"),
        )
        assert plans() == {"results": [], "total": 0}
        draft = site.draft()
        assert plans()["total"] == 0
        invoice = send_draft(draft, by=admin.user)
        site.draft(1)
        found = plans()
        [plan] = found["results"]
        assert {name: value for name, value in plan.items() if name != "parts"} == {
            **{"budget_name": "Website", "client_name": "Bakery", "currency": "USD"},
        }
        assert plan["parts"][0] == {
            **{"text": "At the start", "amount": "3000.00", "when": "click", "on": None, "milestone": None},
            **{"is_paid": False, "invoice_id": str(invoice.id)},
        }
        # A draft isn't theirs yet, and neither is the name of a milestone they can't see
        assert [(part["milestone"], part["invoice_id"], part["on"]) for part in plan["parts"][1:]] == [
            ("Launch", None, None),
            (None, None, None),
            (None, None, "2027-01-15"),
        ]
        lumen = make_client("Lumen")
        assert plans(contact(lumen, name="Ada", handles_invoices=True))["results"] == []
        assert plans(contact(bakery, name="Bo", handles_invoices=False))["results"] == []

    def test_a_budget_the_client_does_not_see(self, admin, site, plans):
        """Its name can say something that's only ours. The one of the line is on their invoice."""
        site.save(*PARTS)
        send_draft(site.draft(), by=admin.user)
        line = site.plan_line()
        for client_sees, name in (("nothing", line), ("hours", "Our secret")):
            Budget.objects.filter(pk=site.id).update(name="Our secret", client_sees=client_sees)
            [plan] = plans()["results"]
            assert plan["budget_name"] == name

    def test_when_the_budget_shares_money(self, ws, site, plans):
        site.save(*PARTS)
        Budget.objects.filter(pk=site.id).update(client_sees="money")
        assert plans()["total"] == 1
        # Also with Billing off, as their invoices are
        turn_off(ws, "billing")
        assert plans()["total"] == 1
        Budget.objects.filter(pk=site.id).update(client_sees="hours")
        assert plans()["total"] == 0

    def test_what_is_only_offered(self, site, plans):
        site.save(*PARTS)
        Budget.objects.filter(pk=site.id).update(client_sees="money", state="proposed")
        assert plans()["total"] == 0


def test_as_many_queries_for_one_as_for_all(admin, web, ready):
    def count(path):
        with CaptureQueriesContext(connection) as queries:
            admin.ok("get", path)
        return len(queries)

    def add(name):
        site = Site(admin, admin.make_budget([SITE], name=name, project_id=str(web.id)))
        site.save(at("date", on="2026-12-20"), at("click"))
        return site

    add("One")
    count("invoices/ready/")
    before = count("invoices/ready/")
    for name in ("Two", "Three", "Four"):
        add(name)
    assert count("invoices/ready/") == before
