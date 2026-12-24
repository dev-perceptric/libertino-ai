# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Expenses: what was bought for a client, who pays for it, and who may see it."""

import json
from datetime import date
from decimal import Decimal
from unittest import mock

import pytest
from django.db import IntegrityError, connection, transaction
from django.test.utils import CaptureQueriesContext

from plane.bgtasks.deletion_task import soft_delete_related_objects
from plane.bgtasks.event_task import send_to_webhooks
from plane.db.models import Budget, BudgetPeriod, Expense, Webhook
from plane.tests.contract.app.budget.conftest import Person
from plane.tests.northside import at_once
from plane.utils.modules import turn_off

pytestmark = [pytest.mark.contract, pytest.mark.django_db]

PHOTOS = {"name": "Photos", "billing": "cost", "price": "800"}


@pytest.fixture
def budget(admin, web, bakery):
    return admin.make_budget([PHOTOS], project_id=str(web.id))


class TestTheTable:
    def test_what_can_never_be_saved(self, ws, bakery, budget):
        fields = {"workspace": ws, "date": "2026-12-10", "text": "Photos", "currency": "USD", "payer": "us"}
        amounts = {"amount": 100, "net_amount": 100}
        line_id = budget["lines"][0]["id"]
        Expense.objects.create(number="EXP-1", **fields, **amounts)
        for number, wrong in enumerate(
            [
                {**amounts, "service_id": line_id},
                {**amounts, "client": bakery, "budget_id": budget["id"]},
                {"amount": 0, "net_amount": 0},
                {**amounts, "tax": 101},
                {**amounts, "tax": -1},
            ]
        ):
            with pytest.raises(IntegrityError), transaction.atomic():
                Expense.objects.create(number=f"EXP-9{number}", **fields, **wrong)
        with pytest.raises(IntegrityError), transaction.atomic():
            Expense.objects.create(number="EXP-1", **fields, **amounts)

    @pytest.mark.parametrize("is_for_good", [False, True])
    def test_it_goes_along_with_its_workspace(self, southside, is_for_good):
        """An expense on a line needs a budget, so the order they let go of each other matters."""
        fields = {"text": "x", "currency": "USD", "payer": "us", "amount": 5, "net_amount": 5, "date": "2026-12-10"}
        plan, workspace = southside.plan, southside.client.workspace
        places = {"budget_id": plan["id"], "service_id": plan["lines"][0]["id"]}
        expense = Expense.objects.create(workspace=workspace, number="EXP-1", **places, **fields)
        if is_for_good:
            workspace.delete(soft=False)
            assert not Expense.all_objects.filter(pk=expense.pk).exists()
        else:
            soft_delete_related_objects("db", "workspace", workspace.pk)
            assert not Expense.objects.exists() and not Budget.objects.exists()


DESIGN = {"name": "Design", "quantity": "40", "price": "100"}
SECRET = {"markup", "billable_amount", "show_client"}


def _photos(**fields):
    return {"date": "2026-12-10", "vendor": "Pixel Shop", "text": "Stock photos", "payer": "client", **fields}


def _add(someone, budget=None, **fields):
    data = _photos(**{"amount": "500", **({"budget_id": budget["id"]} if budget else {}), **fields})
    return someone.ok("post", "expenses/", data)


def _line(budget, name):
    return next(line["id"] for line in budget["lines"] if line["name"] == name)


@pytest.fixture
def both(admin, web, bakery):
    """A budget with a line for costs and one for hours."""
    return admin.make_budget([PHOTOS, DESIGN], project_id=str(web.id))


@pytest.fixture
def euros(admin, web, bakery):
    return admin.make_budget([PHOTOS], project_id=str(web.id), currency="EUR", name="Print")


class TestAmounts:
    def test_the_example_of_the_spec(self, admin, budget):
        data = _add(admin, budget, markup="20")
        assert (data["number"], data["net_amount"], data["billable_amount"]) == ("EXP-0001", "500.00", "600.00")
        assert (data["line"]["name"], data["client"]["name"], data["state"]) == ("Photos", "Bakery", "to_bill")
        assert (data["person"]["name"], data["has_receipt"], data["can_edit"]) == ("Tess Hill", False, True)
        assert admin.budget(budget)["lines"][0]["used"] == "600.00"
        assert admin.ok("get", f"expenses/{data['id']}/") == data

    def test_another_currency_asks_and_keeps_both(self, admin, euros):
        data = _photos(budget_id=euros["id"], amount="108", tax="8", currency="USD", markup="20")
        text = "This budget is in EUR. Type what it came to in EUR, without tax."
        assert admin.refused("post", "expenses/", data) == (text, "net_amount")
        saved = admin.ok("post", "expenses/", {**data, "net_amount": "92.40"})
        assert (saved["net_amount"], saved["billable_amount"]) == ("92.40", "110.88")
        assert (saved["amount"], saved["tax"], saved["currency"]) == ("108.00", "8.00", "USD")
        # Another amount needs another one. Another text doesn't
        path = f"expenses/{saved['id']}/"
        assert admin.ok("patch", path, {"text": "Prints"})["billable_amount"] == "110.88"
        assert admin.refused("patch", path, {"amount": "200"}) == (text, "net_amount")

    def test_a_sent_net_amount_is_ignored_in_the_same_currency(self, admin, euros):
        saved = _add(admin, euros, amount="121", tax="21", net_amount="90", markup="10")
        assert (saved["currency"], saved["net_amount"], saved["billable_amount"]) == ("EUR", "100.00", "110.00")

    @pytest.mark.parametrize(
        ("fields", "text", "field"),
        [
            ({"amount": "0"}, "Type an amount above zero.", "amount"),
            ({"amount": "-5"}, "Type an amount above zero.", "amount"),
            ({"amount": "x"}, "Type an amount above zero.", "amount"),
            ({"tax": "501"}, "Tax can't be more than the amount.", "tax"),
            ({"text": " "}, "Say what it was.", "text"),
            ({"date": "2026-02-30"}, "Pick the day it was bought.", "date"),
            ({"payer": "nobody"}, "Say who pays for it.", "payer"),
            ({"currency": "JPY", "amount": "9.50"}, "JPY has no cents. Use a whole number.", "amount"),
            ({"markup": "-1"}, "Type a markup between 0 and 1,000 percent.", "markup"),
        ],
    )
    def test_what_is_refused(self, admin, bakery, fields, text, field):
        assert admin.refused("post", "expenses/", _photos(**{"amount": "500", **fields})) == (text, field)
        assert not Expense.objects.exists()

    def test_a_markup_only_counts_while_the_client_pays(self, admin, both):
        saved = _add(admin, both, markup="20")
        changed = admin.ok("patch", f"expenses/{saved['id']}/", {"payer": "included"})
        assert (changed["billable_amount"], changed["markup"], changed["state"]) == ("0.00", "0.00", "not_billed")


class TestPlacing:
    def test_saved_without_a_budget_and_placed_later(self, admin, bakery, budget):
        saved = _add(admin, client_id=str(bakery.id))
        assert (saved["state"], saved["budget"], saved["client"]["name"]) == ("unplaced", None, "Bakery")
        assert saved["billable_amount"] == "0.00"
        placed = admin.ok("patch", f"expenses/{saved['id']}/", {"budget_id": budget["id"]})
        assert (placed["state"], placed["billable_amount"], placed["line"]["name"]) == ("to_bill", "500.00", "Photos")
        expense = Expense.objects.get()
        assert (expense.client, str(expense.budget_id)) == (None, budget["id"])
        # And off it again
        off = admin.ok("patch", f"expenses/{saved['id']}/", {"budget_id": None})
        assert (off["state"], off["client"]["name"], off["line"]) == ("unplaced", "Bakery", None)

    def test_many_at_once_lists_what_cannot_go(self, admin, budget):
        ids = [_add(admin, currency=currency)["id"] for currency in ("USD", "USD", "GBP")]
        answer = admin.ok("post", "expenses/place/", {"expense_ids": ids, "budget_id": budget["id"]})
        assert set(answer["placed"]) == set(ids[:2])
        assert [(row["id"], row["reason"]) for row in answer["refused"]] == [(ids[2], "currency")]
        assert "This budget is in USD." in answer["refused"][0]["error"]
        assert Expense.objects.filter(budget_id=budget["id"], service_id=_line(budget, "Photos")).count() == 2

    def test_only_a_line_for_costs_takes_what_the_client_pays(self, admin, both, euros):
        design = _line(both, "Design")
        text = "Pick a line for costs. Hours and fixed prices can't take this expense."
        data = _photos(amount="5", budget_id=both["id"], service_id=design)
        assert admin.refused("post", "expenses/", data) == (text, "service_id")
        assert admin.ok("post", "expenses/", {**data, "payer": "us"})["line"]["name"] == "Design"
        strange = {**data, "service_id": _line(euros, "Photos")}
        assert admin.refused("post", "expenses/", strange) == ("Pick a line of this budget.", "service_id")
        assert admin.refused("post", "expenses/", {**data, "budget_id": None}) == (
            "Pick a budget first, and then its line.",
            "service_id",
        )

    def test_two_lines_for_costs_need_a_choice(self, admin, web, bakery):
        budget = admin.make_budget([PHOTOS, {**PHOTOS, "name": "Fonts"}], project_id=str(web.id))
        assert _add(admin, budget)["line"] is None
        assert _add(admin, budget, service_id=_line(budget, "Fonts"))["line"]["name"] == "Fonts"

    def test_who_pays_changes_where_it_can_be(self, admin, both):
        saved = _add(admin, both, payer="us", service_id=_line(both, "Design"))
        changed = admin.ok("patch", f"expenses/{saved['id']}/", {"payer": "client"})
        assert (changed["line"]["name"], changed["billable_amount"]) == ("Photos", "500.00")

    def test_an_expense_that_goes_to_another_client_is_not_shown(self, admin, web, make_client, make_project, budget):
        brand = make_project("BRA")
        make_client("Lumen", brand)
        other = admin.make_budget([PHOTOS], project_id=str(brand.id))
        saved = _add(admin, budget, show_client=True)
        assert saved["show_client"] is True
        # Also when a form sends along what was ticked before
        moved = admin.ok("patch", f"expenses/{saved['id']}/", {"budget_id": other["id"], "show_client": True})
        assert (moved["client"]["name"], moved["show_client"]) == ("Lumen", False)


class TestWhoSeesWhat:
    @pytest.fixture
    def omar(self, person, web):
        return person(projects=[web])

    def test_a_member_without_money(self, admin, omar, budget):
        own = _add(omar, budget, amount="121", tax="21")
        assert not SECRET & set(own)
        assert (own["amount"], own["tax"], own["net_amount"]) == ("121.00", "21.00", "100.00")
        for _ in range(3):
            _add(admin, budget)
        _add(omar)
        page = omar.ok("get", "expenses/")
        assert (page["total"], len(page["results"])) == (2, 2)
        assert "totals" not in page and not SECRET & {name for row in page["results"] for name in row}
        assert admin.ok("get", "expenses/")["total"] == 5

    def test_a_member_without_money_sets_no_markup(self, omar, budget):
        for budget_id in (budget["id"], None):
            for field, value in (("markup", "10"), ("show_client", True)):
                answer = omar.call("post", "expenses/", _photos(amount="5", budget_id=budget_id, **{field: value}))
                assert answer.status_code == 403, (field, budget_id)
                assert "Only people who see this budget's money" in answer.data["error"]
        assert not Expense.objects.exists()

    def test_for_someone_else(self, admin, omar, person, budget):
        mia = person(name="Mia")
        data = _photos(amount="5", person_id=str(mia.user.id))
        answer = omar.call("post", "expenses/", data)
        assert answer.status_code == 403
        assert answer.data["error"] == "Only people who see all money can add an expense for someone else."
        saved = admin.ok("post", "expenses/", data)
        assert saved["person"]["name"] == "Mia Diaz"
        assert mia.ok("get", "expenses/")["total"] == 1

    def test_an_edit_keeps_the_markup(self, admin, omar, budget):
        saved = _add(omar, budget)
        path = f"expenses/{saved['id']}/"
        admin.ok("patch", path, {"markup": "20"})
        changed = omar.ok("patch", path, {"text": "Photos of bread"})
        assert not SECRET & set(changed)
        row = admin.ok("get", path)
        assert (row["text"], row["markup"], row["billable_amount"]) == ("Photos of bread", "20.00", "600.00")

    def test_the_owner_of_a_budget_sees_its_expenses(self, admin, person, web, budget, euros):
        mia = person(money="own", projects=[web])
        Budget.objects.filter(pk=budget["id"]).update(owner=mia.user)
        _add(admin, budget, markup="20")
        theirs = _add(admin, euros)
        page = mia.ok("get", "expenses/")
        assert [row["billable_amount"] for row in page["results"]] == ["600.00"]
        assert "totals" not in page
        for method in ("get", "patch", "delete"):
            assert mia.call(method, f"expenses/{theirs['id']}/", {}).status_code == 404
        # Their own on a budget of someone else comes without what's billed
        assert not SECRET & set(_add(mia, euros))

    def test_someone_elses(self, admin, omar, budget):
        saved = _add(admin, budget)
        for method in ("get", "patch", "delete"):
            assert omar.call(method, f"expenses/{saved['id']}/", {"text": "x"}).status_code == 404
        answer = omar.ok("post", "expenses/place/", {"expense_ids": [saved["id"]], "budget_id": budget["id"]})
        assert answer == {"placed": [], "refused": [{"id": saved["id"], "reason": "gone", "error": mock.ANY}]}

    def test_a_budget_they_cannot_open(self, omar, admin, make_project, make_client):
        ops = make_project("OPS")
        make_client("Lumen", ops)
        other = admin.make_budget([PHOTOS], project_id=str(ops.id))
        data = _photos(amount="5", budget_id=other["id"])
        text = "Pick a client or a budget from this workspace."
        assert omar.refused("post", "expenses/", data) == (text, "budget_id")

    def test_guests_and_budgets_off(self, ws, admin, person, budget):
        guest = person(role=5)
        saved = _add(admin, budget)
        for method, path in (("get", ""), ("post", ""), ("get", f"{saved['id']}/"), ("patch", f"{saved['id']}/")):
            assert guest.call(method, f"expenses/{path}", {}).status_code == 403
        turn_off(ws, "budgets")
        assert admin.call("get", "expenses/").status_code == 404

    def test_ids_of_another_workspace(self, admin, southside, budget):
        text = "Pick a client or a budget from this workspace."
        for field, value, error in (
            ("budget_id", southside.plan["id"], text),
            ("client_id", str(southside.client.id), text),
            ("person_id", str(southside.user.id), "Pick someone from your team."),
        ):
            assert admin.refused("post", "expenses/", _photos(amount="5", **{field: value})) == (error, field)
        line = southside.plan["lines"][0]["id"]
        wrong_line = _photos(amount="5", budget_id=budget["id"], service_id=line)
        assert admin.refused("post", "expenses/", wrong_line)[1] == "service_id"
        assert not Expense.objects.exists()
        theirs = _add(southside, southside.plan)
        for method in ("get", "patch", "delete"):
            assert admin.call(method, f"expenses/{theirs['id']}/", {}).status_code == 404
        placed = admin.ok("post", "expenses/place/", {"expense_ids": [theirs["id"]], "budget_id": budget["id"]})
        assert (placed["placed"], placed["refused"][0]["reason"]) == ([], "gone")
        assert admin.ok("get", "expenses/")["total"] == 0
        assert Person(admin.user, southside.base).call("get", "expenses/").status_code == 403


class TestWhenItCannotChange:
    def test_on_a_finished_budget(self, admin, budget, web):
        saved = _add(admin, budget)
        open_one = admin.make_budget([PHOTOS], project_id=str(web.id))
        Budget.objects.filter(pk=budget["id"]).update(state="finished")
        text = "This budget is finished. Reopen it, or pick another one."
        path = f"expenses/{saved['id']}/"
        assert admin.refused("patch", path, {"text": "x"})[0] == text
        assert admin.refused("delete", path)[0] == text
        assert admin.refused("post", "expenses/", _photos(amount="5", budget_id=budget["id"])) == (text, "budget_id")
        placed = admin.ok("post", "expenses/place/", {"expense_ids": [saved["id"]], "budget_id": open_one["id"]})
        assert [row["reason"] for row in placed["refused"]] == ["finished"]
        assert admin.ok("get", path)["can_edit"] is False

    def test_on_an_invoice(self, admin, budget, invoices):
        saved = _add(admin, budget)
        path = f"expenses/{saved['id']}/"
        assert saved["state"] == "to_bill"
        invoices.on_expenses[saved["id"]] = "500"
        text = "This expense is on an invoice, so it can't change anymore."
        assert admin.refused("patch", path, {"text": "x"})[0] == text
        assert admin.refused("delete", path)[0] == text
        placed = admin.ok("post", "expenses/place/", {"expense_ids": [saved["id"]], "budget_id": budget["id"]})
        assert [row["reason"] for row in placed["refused"]] == ["invoiced"]
        row = admin.ok("get", path)
        assert (row["state"], row["can_edit"]) == ("invoiced", False)
        assert admin.ok("get", "expenses/?state=invoiced")["total"] == 1
        assert admin.ok("get", "expenses/?state=to_bill")["total"] == 0

    def test_a_line_with_expenses(self, admin, budget):
        saved = _add(admin, budget)
        line = budget["lines"][0]
        path = f"budgets/{budget['id']}/lines/{line['id']}/"
        text = "This line has expenses on it. Move them first."
        assert admin.refused("delete", path)[0] == text
        change = {"billing": "fixed", "version": line["version"]}
        assert admin.refused("patch", path, change) == (text, "billing")
        admin.ok("patch", path, {"name": "Pictures", "version": line["version"]})
        admin.ok("delete", f"expenses/{saved['id']}/")
        admin.ok("delete", path)

    def test_a_deleted_budget_leaves_its_expenses(self, admin, euros, bakery):
        saved = _add(admin, euros, amount="108", tax="8", currency="USD", net_amount="92.40", markup="20")
        admin.ok("delete", f"budgets/{euros['id']}/")
        row = admin.ok("get", f"expenses/{saved['id']}/")
        assert (row["state"], row["client"]["name"], row["budget"], row["line"]) == ("unplaced", "Bakery", None, None)
        # The markup was for that budget
        assert (row["net_amount"], row["billable_amount"], row["markup"]) == ("100.00", "0.00", "0.00")

    def test_the_currency_stays_while_there_are_expenses(self, admin, web, make_client, bakery):
        budget = admin.make_budget(project_id=str(web.id))
        _add(admin, budget)
        assert admin.refused("patch", f"budgets/{budget['id']}/", {"currency": "EUR"}) == (
            "The currency can't change once there are lines or expenses.",
            "currency",
        )
        lumen = make_client("Lumen", web, currency="EUR")
        moved = admin.ok("patch", f"budgets/{budget['id']}/", {"client_id": str(lumen.id)})
        assert (moved["client_name"], moved["currency"]) == ("Lumen", "USD")
        assert admin.ok("get", "expenses/")["results"][0]["client"]["name"] == "Lumen"


class TestRetainers:
    @pytest.fixture
    def plan(self, admin, web, bakery, clock):
        clock("2026-08-20")
        budget = admin.make_retainer([PHOTOS, DESIGN], project_id=str(web.id), starts_on="2026-07-01")
        BudgetPeriod.objects.filter(budget_id=budget["id"], starts_on="2026-07-01").update(state="closed")
        return budget

    def test_it_counts_in_the_month_of_its_day(self, admin, plan):
        _add(admin, plan, date="2026-08-02")
        assert admin.budget(plan)["lines"][0]["used"] == "500.00"

    def test_a_day_without_an_open_month(self, admin, plan, person, web):
        omar = person(projects=[web])
        data = _photos(amount="5", budget_id=plan["id"])
        text = "This retainer has no open month for {}. Pick another day, or save the expense without a budget."
        assert omar.refused("post", "expenses/", {**data, "date": "2026-07-10"}) == (text.format("July 10"), "date")
        assert admin.refused("post", "expenses/", {**data, "date": "2026-03-03"}) == (text.format("March 3"), "date")
        closed = admin.ok("post", "expenses/", {**data, "date": "2026-07-10"})
        # A closed month keeps its money. Words can still change
        Expense.objects.filter(pk=closed["id"]).update(created_by=omar.user, person=omar.user)
        path = f"expenses/{closed['id']}/"
        omar.ok("patch", path, {"text": "Bread"})
        for change in ({"amount": "9"}, {"date": "2026-08-02"}, {"budget_id": None}):
            assert omar.refused("patch", path, change)[1] == "date"
        assert omar.refused("delete", path)[1] == "date"
        admin.ok("delete", path)

    def test_next_month_opens_by_itself(self, admin, plan, clock):
        clock("2026-09-01")
        saved = _add(admin, plan, date="2026-09-01")
        assert saved["line"]["name"] == "Photos"
        assert BudgetPeriod.objects.filter(budget_id=plan["id"], starts_on=date(2026, 9, 1)).exists()


class TestTheList:
    def test_filters_and_totals(self, admin, budget, euros, person, bakery, web):
        mia = person(name="Mia", projects=[web])
        _add(admin, budget, markup="20")
        _add(admin, euros, amount="121", tax="21")
        _add(admin, budget, payer="us", amount="50")
        _add(mia, amount="9")
        page = admin.ok("get", "expenses/?limit=1")
        assert (page["total"], len(page["results"])) == (4, 1)
        assert page["totals"] == [
            {"currency": "EUR", "net_amount": "100.00", "billable_amount": "100.00"},
            {"currency": "USD", "net_amount": "559.00", "billable_amount": "600.00"},
        ]
        found = {
            query: admin.ok("get", f"expenses/?{query}")["total"]
            for query in (
                *("state=to_bill", "state=not_billed", "state=unplaced", f"budget={budget['id']}"),
                *(f"client={bakery.id}", f"person={mia.user.id}", "state=invoiced"),
            )
        }
        assert list(found.values()) == [2, 1, 1, 2, 3, 1, 0]
        assert admin.call("get", "expenses/?state=nonsense").status_code == 400
        assert len(admin.ok("get", "expenses/?limit=2&offset=3")["results"]) == 1

    def test_queries_stay_flat(self, admin, budget):
        def count():
            with CaptureQueriesContext(connection) as queries:
                admin.ok("get", "expenses/")
            return len(queries)

        _add(admin, budget)
        one = count()
        for _ in range(5):
            _add(admin, budget)
        assert count() == one

    def test_a_part_of_the_days(self, admin, budget, spent):
        """A month of a retainer shows what was bought in that month."""
        for day in ("2026-11-30", "2026-12-01", "2026-12-31", "2027-01-01"):
            spent(budget, "10", date=day)
        page = admin.ok("get", "expenses/?since=2026-12-01&until=2026-12-31")
        assert [str(row["date"]) for row in page["results"]] == ["2026-12-31", "2026-12-01"]
        assert (page["total"], page["totals"][0]["net_amount"]) == (2, "20.00")
        assert admin.call("get", "expenses/?since=soon").status_code == 400


class TestHistory:
    def test_it_hides_money(self, admin, person, web, budget):
        omar = person(projects=[web])
        saved = _add(omar, budget)
        admin.ok("patch", f"expenses/{saved['id']}/", {"text": "Bread", "markup": "20", "amount": "400"})
        path = f"activity/expense/{saved['id']}/"

        def fields(someone, verb="updated"):
            return {row["field"] for row in someone.ok("get", path)["results"] if row["verb"] == verb}

        assert fields(admin) == {"text", "markup", "amount", "net_amount", "billable_amount"}
        # What they typed themselves, and never what the client pays for it
        assert fields(omar) == {"text", "amount", "net_amount"}
        assert not {"markup", "billable_amount"} & fields(omar, "created")
        assert person(projects=[web]).call("get", path).status_code == 404
        admin.ok("delete", f"expenses/{saved['id']}/")
        assert not Expense.objects.exists()

    def test_a_webhook_says_no_amounts(self, ws, admin, budget, django_capture_on_commit_callbacks):
        Webhook.objects.create(workspace=ws, url="https://hooks.example.com/x", records=["expense"])
        with (
            mock.patch("plane.utils.activity.publish_event.delay") as publish,
            django_capture_on_commit_callbacks(execute=True),
        ):
            saved = _add(admin, budget, amount="531.17", tax="13.13", markup="17.31", text="Secret bread")
        with mock.patch("plane.bgtasks.event_task.webhook_send_task.delay") as send:
            for call in publish.call_args_list:
                send_to_webhooks(json.loads(json.dumps(call.args[0], default=str)))
        messages = [call.kwargs for call in send.call_args_list if "expense" in json.dumps(call.kwargs, default=str)]
        assert len(messages) == 1
        assert {key: str(value) for key, value in messages[0]["event_data"].items()} == {
            **{"id": saved["id"], "number": "EXP-0001", "date": "2026-12-10", "payer": "client"},
            "budget_id": budget["id"],
        }
        assert {row["field"] for row in messages[0]["activity"]["changes"]} <= {"date", "payer", "budget"}
        text = json.dumps(messages, default=str)
        assert not [one for one in ("531.17", "13.13", "17.31", "518.04", "Secret", "Pixel") if one in text]


@pytest.mark.django_db(transaction=True)
class TestTwoAtOnce:
    def test_two_get_two_numbers(self, admin, budget):
        path, data = f"{admin.base}/expenses/", _photos(amount="5", budget_id=budget["id"])
        answers = at_once(*[lambda: Person(admin.user).post(path, data, format="json") for _ in range(2)])
        assert [answer.status_code for answer in answers] == [201, 201]
        assert sorted(answer.data["number"] for answer in answers) == ["EXP-0001", "EXP-0002"]
        assert admin.budget(budget)["lines"][0]["used"] == str(Decimal("10.00"))
