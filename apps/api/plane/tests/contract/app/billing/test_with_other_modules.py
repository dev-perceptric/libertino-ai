# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Invoices next to approved hours, changing many hours at once, months by the day and deals."""

from decimal import Decimal

import pytest

from plane.db.models import ApprovalSetting, Budget, Deal, Invoice, Service, TimeEntry
from plane.tests.contract.app.billing.conftest import HOUR
from plane.tests.contract.app.billing.test_budget_invoiced import FIXED, HOURS, Books
from plane.tests.contract.app.billing.test_drafts import make, pick
from plane.tests.contract.app.billing.test_invoice_locks import HOURS_STAY, out
from plane.tests.contract.app.billing.test_invoice_month import HOSTING, Retainer
from plane.tests.contract.app.time_weeks.conftest import add, decide, send
from plane.utils.modules import turn_on

pytestmark = [pytest.mark.contract, pytest.mark.django_db]


@pytest.fixture
def books(admin, item):
    return Books(admin, item)


@pytest.fixture
def approving(ws):
    ApprovalSetting.objects.create(workspace=ws, kind="time", is_on=True)


def say(entry, approval):
    TimeEntry.objects.filter(pk=entry.pk).update(approval=approval)


class TestApprovedHours:
    def test_only_approved_hours_are_offered(self, approving, books, admin, bakery):
        books.budget(HOURS)
        say(books.work(3 * HOUR), "approved")
        for approval in ("open", "waiting", "sent_back"):
            say(books.work(HOUR), approval)
        [budget] = admin.ok("get", f"invoices/choices/?budget={books.line.budget_id}")["budgets"]
        [hours, _] = budget["choices"]
        assert (hours["minutes"], hours["amount"], hours["waiting_minutes"]) == (3 * HOUR, "300.00", 3 * HOUR)
        draft = make(admin, bakery, pick(books))
        assert draft["total"] == "300.00"
        assert draft["budgets"][0]["waiting_minutes"] == 3 * HOUR

    def test_a_fixed_price_does_not_wait_for_hours(self, approving, books, admin, bakery):
        """The hours on it wait for a yes. They aren't what's billed."""
        books.budget({**FIXED, "planned_minutes": 60 * HOUR})
        say(books.work(3 * HOUR), "waiting")
        sums = books.sums.lines[0]
        assert (sums.waiting_minutes, sums.waiting_to_bill) == (3 * HOUR, 0)
        draft = make(admin, bakery, pick(books, [{"key": "part", "percent": "50"}]))
        assert draft["budgets"][0]["waiting_minutes"] == 0

    def test_invoiced_hours_stay_approved(self, approving, books, admin, person, web, bakery):
        books.budget(HOURS)
        marco = person(projects=[web], name="Marco")
        ids = [
            add(marco, web, 2 * HOUR, "2026-12-15", issue_id=str(books.item.id), service_id=str(books.line.id)).data[
                "id"
            ]
            for _ in range(2)
        ]
        week_id = send(marco)
        assert decide(admin, week_id).status_code < 300
        # The second one goes out later
        TimeEntry.objects.filter(pk=ids[1]).update(date="2026-12-16")
        out(make(admin, bakery, pick(books, [{"key": "hours", "until": "2026-12-15"}])))
        answer = admin.call("post", f"time/entries/{ids[0]}/reopen/", {"note": "Oops"})
        assert (answer.status_code, answer.data["error"]) == (409, HOURS_STAY)
        assert admin.ok("post", f"time/weeks/{week_id}/reopen/", {"note": "Oops"}) == {"reopened": 1, "left": 1}
        assert [TimeEntry.objects.get(pk=pk).approval for pk in ids] == ["approved", "open"]
        assert (books.sums.invoiced, books.sums.to_invoice, books.sums.used) == (200, 0, 400)


class TestManyAtOnce:
    def test_invoiced_hours_are_left_out(self, books, admin, bakery):
        books.budget(HOURS)
        sent, free = books.work(HOUR), books.work(HOUR, day=20)
        out(make(admin, bakery, pick(books, [{"key": "hours", "until": "2026-12-10"}])))
        ids = [str(sent.id), str(free.id)]
        for data in ({"changes": {"is_billable": False}}, {"changes": {"service_id": None}}, {"delete": True}):
            answer = admin.ok("post", "time/entries/change/", {"entry_ids": ids, **data})
            assert answer["changed"] == 1
            assert [(row["entry_id"], row["text"]) for row in answer["left_out"]] == [(ids[0], HOURS_STAY)]
        assert TimeEntry.objects.get().id == sent.id


class TestTheFirstMonth:
    def test_a_piece_by_the_day(self, admin, item, bakery, clock):
        """An invoice bills what the budget says: 16 of 30 days."""
        clock("2026-06-20T10:00")
        care = Retainer(admin, item).start(HOSTING, starts_on="2026-06-15", is_first_by_day=True)
        [line] = admin.budget(care.data)["lines"]
        assert line["month"]["fee"] == "26.67"
        assert care.choices()["2026-06-15"]["fee"] == "26.67"
        choice = {"key": "month", "month": "2026-06-15"}
        out(make(admin, bakery, {"budget_id": care.id, "choices": [choice]}))
        assert Invoice.objects.get().lines.get().amount == Decimal("26.67")
        sums = admin.budget(care.data)
        assert (sums["invoiced"], sums["to_invoice"], sums["total"]) == ("26.67", "0.00", "26.67")


class TestDeals:
    @pytest.fixture
    def deal(self, ws, admin, bakery):
        turn_on(ws, "sales")
        deal = admin.ok("post", "deals/", {"name": "New website", "client_id": str(bakery.id)})
        lines = [{"name": "Build", "billing": "fixed", "unit": "piece", "quantity": "1", "price": "3000"}]
        admin.ok("post", f"budgets/{deal['budget_id']}/lines/", {"lines": lines})
        return deal

    def test_an_open_deal_has_nothing_to_bill(self, admin, bakery, deal):
        choice = {"budget_id": deal["budget_id"], "choices": [{"key": "part", "percent": "50"}]}
        path = f"invoices/choices/?budget={deal['budget_id']}"
        assert admin.call("get", path).status_code == 404
        data = {"client_id": str(bakery.id), "currency": "USD", "budgets": [choice]}
        assert admin.call("post", "invoices/", data).status_code == 404
        # Hours that landed on it some other way don't show up either
        assert admin.ok("get", "invoices/ready/?until=2026-12-22")["clients"] == []
        assert not Invoice.objects.exists()

    def test_a_billed_deal_stays_won(self, admin, bakery, deal):
        admin.ok("post", f"deals/{deal['id']}/win/", {"start": None})
        choice = {"budget_id": deal["budget_id"], "choices": [{"key": "part", "percent": "50"}]}
        draft = make(admin, bakery, choice)
        path = f"deals/{deal['id']}/"
        assert admin.ok("get", path)["can_reopen"] is False
        text = "This budget is on an invoice, so the deal stays won."
        assert admin.refused("post", f"{path}reopen/")[0] == text
        admin.ok("delete", f"invoices/{draft['id']}/")
        admin.ok("post", f"{path}reopen/")
        assert Budget.objects.get().state == "proposed" and Deal.objects.get().closed_at is None
        assert Service.objects.get().price == 3000
