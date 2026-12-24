# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Expenses on invoices: what's offered, what a draft holds, and what happens once it's sent or credited."""

from datetime import date

import pytest

from plane.db.models import Budget, Expense, Invoice, InvoiceTime
from plane.tests.contract.app.billing.conftest import HOUR
from plane.tests.contract.app.billing.test_budget_invoiced import FIXED, HOURS, Books
from plane.utils.invoice_sources import choices_of, work_of

pytestmark = [pytest.mark.contract, pytest.mark.django_db]

TODAY = date(2026, 12, 22)
PHOTOS = {"name": "Photos", "billing": "cost", "price": "500"}


@pytest.fixture
def books(admin, item):
    return Books(admin, item)


@pytest.fixture
def buy():
    """An expense straight into the database, for ``billed`` to the client."""

    def add(budget, billed, line=None, day=10, **fields):
        budget = Budget.objects.get(pk=budget["id"])
        fields = {"payer": "client", "text": f"Photos of day {day}", **fields}
        return Expense.objects.create(
            **{"workspace": budget.workspace, "number": f"EXP-T{Expense.all_objects.count()}", "budget": budget},
            **{"service_id": line, "date": date(2026, 12, day), "currency": budget.currency},
            **{"amount": billed, "net_amount": billed, "billable_amount": billed, **fields},
        )

    return add


@pytest.fixture
def budget(admin, item):
    return admin.make_budget([PHOTOS], project_id=str(item.project_id))


def choices(budget, today=TODAY, until=None):
    row = Budget.objects.select_related("client__workspace").get(pk=budget["id"])
    work = work_of([row], today, until or today)[row.id]
    return {choice["key"]: choice for choice in choices_of(work)}


def draft(person, budget, *chosen):
    """A draft with these choices, as the app gets it."""
    client_id = str(Budget.objects.get(pk=budget["id"]).client_id)
    picks = [{"budget_id": budget["id"], "choices": [{"key": key} for key in chosen or ("expenses",)]}]
    return person.ok("post", "invoices/", {"client_id": client_id, "currency": budget["currency"], "budgets": picks})


def send(invoice_id):
    """Out it goes, without the checks on addresses."""
    invoice = Invoice.objects.get(pk=invoice_id)
    invoice.sent_at, invoice.state = "2026-12-22T12:00:00Z", "sent"
    invoice.total = sum(line.amount for line in invoice.lines.all())
    invoice.save()
    return invoice


class TestWhatIsOffered:
    def test_what_the_client_pays_for(self, admin, budget, buy):
        buy(budget, 120, budget["lines"][0]["id"])
        buy(budget, 30, day=12)
        buy(budget, 0, payer="us", amount=99)
        assert choices(budget)["expenses"] == {
            **{"key": "expenses", "count": 2, "minutes": 0, "amount": 150, "is_suggested": True},
        }
        assert choices(budget, until=date(2026, 12, 11))["expenses"]["amount"] == 120
        found = admin.ok("get", f"invoices/choices/?budget={budget['id']}")["budgets"][0]["choices"]
        assert [(row["key"], row["amount"]) for row in found] == [("expenses", "150.00"), ("rest", "150.00")]

    def test_everything_thats_left_has_them_too(self, books, admin, item, buy):
        budget = admin.make_budget([FIXED, HOURS], project_id=str(item.project_id))
        buy(budget, 120)
        assert choices(budget)["rest"]["amount"] == 6120
        made = draft(admin, budget, "rest")
        assert [(line["text"], line["amount"]) for line in made["lines"]] == [
            ("Shop", "6000.00"),
            ("Photos of day 10", "120.00"),
        ]
        assert [line["is_expense"] for line in made["lines"]] == [False, True]

    def test_the_month_it_was_bought_in(self, admin, item, buy):
        budget = admin.make_retainer(project_id=str(item.project_id), starts_on="2026-11-01")
        buy(budget, 80)
        assert choices(budget)["expenses"]["amount"] == 80
        made = draft(admin, budget)
        assert [line["month"] for line in made["lines"]] == ["2026-12-01"]
        send(made["id"])
        assert "expenses" not in choices(budget)

    def test_nothing_more_to_invoice(self, budget, buy):
        buy(budget, 120)
        Budget.objects.update(state="finished", finished_on=TODAY, nothing_more_on=TODAY)
        assert choices(budget) == {}

    def test_its_ready_to_invoice(self, admin, budget, buy):
        buy(budget, 120)
        [client] = admin.ok("get", "invoices/ready/")["clients"]
        assert (client["amount"], client["budgets"][0]["choices"][0]["key"]) == ("120.00", "expenses")


class TestOnADraft:
    def test_its_taken(self, admin, budget, buy):
        buy(budget, 120)
        made = draft(admin, budget)
        assert choices(budget) == {}
        [line] = made["lines"]
        assert (line["service_id"], line["amount"], line["is_hours"]) == (None, "120.00", False)
        admin.ok("delete", f"invoices/{made['id']}/lines/{line['id']}/", {"version": made["version"]})
        assert choices(budget)["expenses"]["amount"] == 120

    def test_what_it_comes_to_stays(self, admin, budget, buy):
        expense = buy(budget, 120, budget["lines"][0]["id"])
        draft(admin, budget)
        path, text = (
            f"expenses/{expense.id}/",
            "This expense is on a draft invoice for Bakery. Take it off the draft first.",
        )
        assert admin.refused("patch", path, {"amount": "10"})[0] == text
        assert admin.refused("delete", path)[0] == text
        # Words can change
        assert admin.ok("patch", path, {"vendor": "Studio Nord"})["vendor"] == "Studio Nord"

    def test_another_amount(self, admin, budget, buy):
        buy(budget, 120)
        made = draft(admin, budget)
        path = f"invoices/{made['id']}/lines/{made['lines'][0]['id']}/"
        changed = admin.ok("patch", path, {"amount": "100", "version": made["version"]})
        assert (changed["total"], changed["lines"][0]["is_custom"]) == ("100.00", True)
        again = admin.ok("patch", path, {"discount": "10", "amount": None, "version": changed["version"]})
        assert again["total"] == "108.00"
        assert InvoiceTime.objects.get().usual == 120
        assert "This is an expense" in admin.refused("patch", path, {"price": "5", "version": again["version"]})[0]


class TestOnceItsSent:
    def test_the_numbers_of_the_budget(self, admin, budget, buy):
        line_id = budget["lines"][0]["id"]
        buy(budget, 120, line_id)
        buy(budget, 30)
        made = draft(admin, budget)
        assert admin.budget(budget)["on_drafts"] == "150.00"
        send(made["id"])
        buy(budget, 50, line_id)
        after = admin.budget(budget)
        assert (after["invoiced"], after["to_invoice"], after["earned"]) == ("150.00", "50.00", "200.00")
        assert choices(budget)["expenses"]["count"] == 1

    @pytest.mark.parametrize("again", [True, False])
    def test_credited(self, admin, budget, buy, again):
        """Billed again, it's free. Given away, it was invoiced."""
        expense = buy(budget, 120)
        sent = send(draft(admin, budget)["id"])
        line = sent.lines.get()
        made = admin.ok(
            "post", f"invoices/{sent.id}/credit/", {"lines": [{"line_id": str(line.id), "bill_again": again}]}
        )
        assert InvoiceTime.objects.filter(expense=expense).count() == 2
        note = Invoice.objects.get(kind="credit_note")
        assert made
        send(note.id)
        assert ("expenses" in choices(budget)) is again
        assert admin.ok("get", f"expenses/{expense.id}/")["state"] == ("to_bill" if again else "invoiced")
        assert admin.budget(budget)["to_invoice"] == ("120.00" if again else "0.00")


def test_hours_and_expenses_together(books, admin, item, buy):
    budget = admin.make_budget([HOURS], project_id=str(item.project_id))
    books.line = Budget.objects.get(pk=budget["id"]).services.get()
    books.work(2 * HOUR)
    buy(budget, 120)
    made = draft(admin, budget, "hours", "expenses")
    assert [line["amount"] for line in made["lines"]] == ["200.00", "120.00"]
    # Another way to show the hours leaves the expense alone
    path = f"invoices/{made['id']}/group/"
    data = {"budget_id": budget["id"], "by": "week", "version": made["version"]}
    assert [line["amount"] for line in admin.ok("post", path, data)["lines"]] == ["200.00", "120.00"]


def test_whats_left_of_what_was_agreed(books, admin, item, buy):
    """What nobody agreed on comes on top, so it takes nothing off."""
    budget = admin.make_budget([FIXED, PHOTOS], project_id=str(item.project_id))
    buy(budget, 120)
    buy(budget, 200, budget["lines"][1]["id"])
    made = draft(admin, budget)
    facts = ("agreed", "invoiced", "this_invoice", "extra", "left")
    assert [made["budgets"][0][name] for name in facts] == ["6500.00", "0.00", "320.00", "120.00", "6300.00"]
    send(made["id"])
    after = admin.ok("get", f"invoices/{made['id']}/")["budgets"][0]
    assert [after[name] for name in facts] == ["6500.00", "0.00", "320.00", "120.00", "6300.00"]
    assert admin.budget(budget)["left"] == "6300.00"
