# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""What can be billed on a budget, with the amount of each choice."""

import pytest
from django.db.models import Q

from plane.db.models import Budget
from plane.tests.contract.app.billing.conftest import HOUR, Person
from plane.tests.contract.app.billing.test_budget_invoiced import CEILING, FIXED, HOURS, Books
from plane.utils import budget as budget_sums_file
from plane.utils import invoice_sources

pytestmark = [pytest.mark.contract, pytest.mark.django_db]


@pytest.fixture
def books(admin, item):
    return Books(admin, item)


def choices(person, books, query=""):
    """The choices of one budget, by key."""
    found = person.ok("get", f"invoices/choices/?budget={books.line.budget_id}{query}")
    [budget] = found["budgets"]
    return {choice.pop("key"): choice for choice in budget["choices"]}


def claims(books, **choice):
    """What a choice puts on an invoice, as usual amounts by the name of the line."""
    budget = Budget.objects.select_related("client__workspace").get(pk=books.line.budget_id)
    today = invoice_sources.date(2026, 12, 22)
    work = invoice_sources.work_of([budget], today, today)[budget.id]
    return [
        (claim.service.name, f"{claim.usual:.2f}", claim.minutes) for claim in invoice_sources.claims_of(work, choice)
    ]


class TestHours:
    def test_a_ceiling(self, books, admin):
        books.budget(CEILING)
        for day, hours in enumerate((38, 5, 9), start=1):
            books.work(hours * HOUR, day)
        assert choices(admin, books)["hours"] == {
            **{"minutes": 40 * HOUR, "amount": "4000.00", "waiting_minutes": 0},
            **{"over_minutes": 12 * HOUR, "over_amount": "1200.00", "is_suggested": True},
        }
        books.bill(30 * HOUR)
        hours = choices(admin, books)["hours"]
        assert (hours["minutes"], hours["amount"], hours["over_minutes"]) == (10 * HOUR, "1000.00", 12 * HOUR)
        # The entry at the ceiling is cut
        assert claims(books, key="hours") == [("Design", "800.00", 8 * HOUR), ("Design", "200.00", 2 * HOUR)]

    def test_until_leaves_later_hours(self, books, admin):
        books.budget(HOURS)
        books.work(2 * HOUR, day=10)
        books.work(3 * HOUR, day=20)
        assert choices(admin, books, "&until=2026-12-10")["hours"]["amount"] == "200.00"
        assert choices(admin, books, "&until=2026-12-20")["hours"]["amount"] == "500.00"
        assert choices(admin, books, "&until=2026-12-09") == {}
        # Without a date it's until today
        assert choices(admin, books)["hours"]["minutes"] == 5 * HOUR

    def test_hours_that_wait_for_approval(self, books, admin, monkeypatch):
        books.budget(HOURS).work(3 * HOUR)
        books.work(2 * HOUR, day=2)
        for module in (budget_sums_file, invoice_sources):
            monkeypatch.setattr(module, "approved_time", lambda: Q(date="2026-12-01"))
        hours = choices(admin, books)["hours"]
        assert (hours["minutes"], hours["amount"], hours["waiting_minutes"]) == (180, "300.00", 120)

    def test_what_a_draft_holds_is_not_offered(self, books, admin):
        books.budget(HOURS).work(5 * HOUR)
        draft = books.bill(5 * HOUR, sent=False)
        assert choices(admin, books) == {}
        books.work(HOUR, day=2)
        assert choices(admin, books)["hours"]["amount"] == "100.00"
        draft.delete(soft=False)
        assert choices(admin, books)["hours"]["amount"] == "600.00"

    def test_a_draft_holds_what_its_hours_became(self, books, admin):
        """The entry went from 2 to 5 hours after the draft was made."""
        entry = books.budget(CEILING).work(2 * HOUR)
        books.bill(2 * HOUR, sent=False)
        entry.minutes = entry.billable_minutes = 38 * HOUR
        entry.save()
        books.work(5 * HOUR, day=2)
        hours = choices(admin, books)["hours"]
        assert (hours["minutes"], hours["over_minutes"]) == (2 * HOUR, 3 * HOUR)

    def test_no_cent_is_lost_after_a_draft(self, books, admin):
        """Table B, with the first two on drafts."""
        books.budget(HOURS)
        for day, amount in ((1, "33.33"), (2, "33.34"), (3, "33.33")):
            books.work(20, day)
            assert choices(admin, books)["hours"]["amount"] == amount
            [(_, usual, _)] = claims(books, key="hours")
            books.bill(20, amount=usual, sent=False)


class TestFixedPrices:
    def test_part_and_the_rest(self, books, admin):
        books.budget(FIXED).bill_part("2000")
        found = choices(admin, books)
        assert found == {
            "part": {"agreed": "6000.00", "left": "4000.00", "is_suggested": False},
            "rest": {"minutes": 0, "amount": "4000.00", "is_suggested": False},
        }
        assert claims(books, key="part", percent=50) == [("Shop", "3000.00", 0)]
        books.bill_part("3000")
        assert claims(books, key="rest") == [("Shop", "1000.00", 0)]
        Budget.objects.update(state="finished")
        assert choices(admin, books)["rest"]["is_suggested"] is True

    def test_all_of_it_is_invoiced(self, books, admin):
        books.budget(FIXED).bill_part("6000")
        assert choices(admin, books) == {"part": {"agreed": "6000.00", "left": "0.00", "is_suggested": False}}
        assert claims(books, key="part", amount=500) == [("Shop", "500.00", 0)]

    def test_hours_never_come_with_a_fixed_price(self, books, admin):
        books.budget(FIXED).work(5 * HOUR)
        assert set(choices(admin, books)) == {"part", "rest"}
        assert all(minutes == 0 for _, _, minutes in claims(books, key="rest"))

    def test_an_amount_over_two_fixed_lines(self, books, admin, bakery):
        budget = admin.make_budget(
            [{**FIXED, "name": "A", "price": "4000"}, {**FIXED, "name": "B", "price": "2000"}], client_id=str(bakery.id)
        )
        books.line = Budget.objects.get(pk=budget["id"]).services.first()
        assert claims(books, key="part", amount=1000) == [("A", "666.66", 0), ("B", "333.34", 0)]

    def test_the_rest_has_everything(self, books, admin):
        budget = admin.make_budget([FIXED, HOURS], project_id=str(books.item.project_id))
        books.line = Budget.objects.get(pk=budget["id"]).services.get(name="Design")
        books.work(2 * HOUR)
        rest = choices(admin, books)["rest"]
        assert (rest["minutes"], rest["amount"]) == (2 * HOUR, "6200.00")
        # A finished budget suggests everything at once, and never the same hours twice
        Budget.objects.update(state="finished")
        assert [key for key, row in choices(admin, books).items() if row["is_suggested"]] == ["rest"]


def test_not_billed_and_cost_lines_are_left_out(books, admin):
    books.budget({"name": "Internal", "billing": "not_billed"}).work(HOUR)
    assert choices(admin, books) == {}
    books.budget({"name": "Fonts", "billing": "cost", "unit": "piece", "quantity": "1", "price": "50"})
    assert choices(admin, books) == {}


def test_a_line_without_a_price(books, admin, bakery):
    bakery.hourly_rate = None
    bakery.save()
    books.budget({"name": "Support"}).work(HOUR)
    [budget] = admin.ok("get", f"invoices/choices/?budget={books.line.budget_id}")["budgets"]
    assert (budget["choices"], budget["unpriced_lines"]) == ([], ["Support"])


def test_all_budgets_of_a_client(books, admin, bakery, make_client):
    books.budget(HOURS, name="First").work(HOUR)
    books.budget(HOURS, name="Nothing yet")
    books.budget(FIXED, name="In euros", currency="EUR")
    lumen = make_client("Lumen")
    admin.make_budget([FIXED], name="Of Lumen", client_id=str(lumen.id))
    found = admin.ok("get", f"invoices/choices/?client={bakery.id}")
    assert {key: found[key] for key in ("client_id", "currency", "until")} == {
        **{"client_id": str(bakery.id), "currency": "USD", "until": "2026-12-22"}
    }
    assert {(row["name"], row["currency"]) for row in found["budgets"]} == {("First", "USD"), ("In euros", "EUR")}


def test_a_budget_of_someone_else(books, admin, person, web, bakery, other_ws):
    books.budget(HOURS).work(HOUR)
    mia = person(money="own", projects=[web])
    path = f"invoices/choices/?budget={books.line.budget_id}"
    assert mia.call("get", path).status_code == 404
    assert mia.ok("get", f"invoices/choices/?client={bakery.id}")["budgets"] == []
    Budget.objects.update(owner=mia.user)
    assert mia.ok("get", path)["budgets"][0]["choices"]
    for nobody in (person(projects=[web]), person(money="all", role=5)):
        assert nobody.call("get", path).status_code == 403
    olga = Person(other_ws.owner, base="/api/workspaces/southside")
    from plane.utils.modules import turn_on

    turn_on(other_ws, "billing")
    assert olga.call("get", path).status_code == 404
    assert olga.call("get", f"invoices/choices/?client={bakery.id}").status_code == 404


@pytest.mark.parametrize("query", ["", "budget=x", "client=1", "until=2026-12-22"])
def test_what_is_refused(admin, query):
    assert admin.call("get", f"invoices/choices/?{query}").status_code == 400


def test_ten_budgets_take_as_many_queries_as_one(books, admin, bakery, django_assert_max_num_queries):
    from django.db import connection
    from django.test.utils import CaptureQueriesContext

    def count():
        with CaptureQueriesContext(connection) as queries:
            admin.ok("get", f"invoices/choices/?client={bakery.id}")
        return len(queries)

    books.budget(HOURS).work(HOUR)
    one = count()
    for _ in range(9):
        books.budget(HOURS).work(HOUR)
    assert count() == one
