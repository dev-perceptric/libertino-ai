# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Billing a retainer: its fee, and the hours past it, each month once."""

from datetime import date

import pytest
from django.utils import timezone

from plane.db.models import Budget, BudgetPeriod, Invoice, InvoiceTime, Service, TimeEntry
from plane.tests.contract.app.billing.conftest import HOUR
from plane.tests.contract.app.billing.test_drafts import change, get, make
from plane.utils.budget_periods import close_periods
from plane.utils.modules import turn_off, turn_on

pytestmark = [pytest.mark.contract, pytest.mark.django_db]

CARE = {"name": "Care", "quantity": "40", "price": "100", "extra": "billed"}
HOSTING = {"name": "Hosting", "billing": "fixed", "unit": "piece", "quantity": "1", "price": "50"}


class Retainer:
    """A care plan of 40 hours a month since June. It's July 15."""

    def __init__(self, admin, item):
        self.admin, self.item = admin, item

    def start(self, *lines, **fields):
        fields = {"project_id": str(self.item.project_id), **fields}
        self.data = self.admin.make_retainer(list(lines) or [CARE], **fields)
        self.id = self.data["id"]
        self.line = Service.objects.filter(budget=self.id).first()
        return self

    def work(self, hours, day):
        return TimeEntry.objects.create(
            issue=self.item,
            project=self.item.project,
            work_item="WEB-1 Homepage",
            user=self.admin.user,
            date=date.fromisoformat(f"2026-{day}"),
            minutes=round(hours * HOUR),
            service=self.line,
        )

    def pick(self, *months, **fields):
        choices = [{"key": "month", "month": f"2026-{month}-01", **fields} for month in months]
        return {"budget_id": self.id, "choices": choices}

    def choices(self, query=""):
        [budget] = self.admin.ok("get", f"invoices/choices/?budget={self.id}{query}")["budgets"]
        return {choice.pop("month"): choice for choice in budget["choices"]}

    def money(self, month):
        period = BudgetPeriod.objects.get(budget=self.id, starts_on=f"2026-{month}-01")
        sums = self.admin.budget({"id": self.id}, period=period.id)
        return sums["invoiced"], sums["to_invoice"], sums["total"]


@pytest.fixture
def care(admin, item, clock):
    clock("2026-07-15T10:00")
    return Retainer(admin, item)


def out(draft, number="INV-0001"):
    """Mark a draft as sent."""
    InvoiceTime.objects.filter(line__invoice=draft["id"], entry__isnull=False).update(price=100)
    Invoice.objects.filter(pk=draft["id"]).update(
        **{"number": number, "sent_at": timezone.now(), "state": "sent", "date": "2026-07-15"},
        **{"subtotal": draft["subtotal"], "tax": 0, "total": draft["total"]},
    )
    return Invoice.objects.get(pk=draft["id"])


class TestBilling:
    def test_the_fee_is_billed_once(self, care, admin, bakery):
        care.start()
        nothing = {"extra_minutes": 0, "extra_amount": "0.00", "waiting_minutes": 0}
        fee = {"key": "month", "fee": "4000.00", **nothing, "is_suggested": True}
        assert care.choices() == {"2026-06-01": fee, "2026-07-01": fee}
        draft = make(admin, bakery, care.pick("06"))
        [line] = draft["lines"]
        assert (line["text"], line["amount"], line["month"]) == ("Care, June 2026", "4000.00", "2026-06-01")
        assert (line["is_hours"], line["minutes"]) == (False, 0)
        assert set(care.choices()) == {"2026-07-01"}
        data = {"client_id": str(bakery.id), "currency": "USD", "budgets": [care.pick("06")]}
        assert admin.refused("post", "invoices/", data)[0] == "There's nothing to bill here yet."
        out(draft)
        assert set(care.choices()) == {"2026-07-01"}
        assert care.money("06") == ("4000.00", "0.00", "4000.00")
        assert care.money("07") == ("0.00", "4000.00", "4000.00")

    def test_fee_and_extra(self, care, admin, bakery):
        care.start().work(38, "07-02")
        last = care.work(7, "07-10")
        assert care.choices()["2026-07-01"] == {
            **{"key": "month", "fee": "4000.00", "extra_minutes": 300, "extra_amount": "500.00"},
            **{"waiting_minutes": 0, "is_suggested": True},
        }
        draft = make(admin, bakery, care.pick("07"))
        assert [(line["text"], line["amount"], line["minutes"]) for line in draft["lines"]] == [
            *(("Care, July 2026", "4000.00", 0), ("Care, extra hours, July 2026", "500.00", 300)),
        ]
        # Only the part of the last entry that's past the fee is on it
        assert InvoiceTime.objects.get(entry__isnull=False).entry == last
        assert (draft["budgets"][0]["agreed"], draft["budgets"][0]["left"]) == ("4500.00", "0.00")
        TimeEntry.objects.filter(pk=last.pk).update(minutes=480, billable_minutes=480)
        found = get(admin, draft)
        assert (found["total"], found["lines"][1]["changed"]["minutes_before"]) == ("4600.00", 300)
        out(change(admin, found, "seen/", "post"))
        assert "2026-07-01" not in care.choices()
        # An earlier entry makes others go past the fee. Nothing is billed twice
        care.work(2, "07-01")
        assert care.choices()["2026-07-01"]["extra_amount"] == "200.00"
        assert care.money("07") == ("4600.00", "200.00", "4800.00")
        assert make(admin, bakery, care.pick("07"))["total"] == "200.00"
        assert "2026-07-01" not in care.choices()

    def test_only_a_part(self, care, admin, bakery):
        care.start().work(45, "06-10")
        assert make(admin, bakery, care.pick("06", parts=["extra"]))["total"] == "500.00"
        assert care.choices()["2026-06-01"]["extra_amount"] == "0.00"
        draft = make(admin, bakery, care.pick("06", "07", parts=["fee"]))
        assert draft["total"] == "8000.00"

    def test_extra_hours_that_are_given_away(self, care):
        care.start({**CARE, "extra": "given_away"}).work(45, "06-10")
        assert care.choices()["2026-06-01"]["extra_minutes"] == 0

    def test_until(self, care):
        care.start().work(41, "07-02")
        care.work(2, "07-12")
        assert set(care.choices("&until=2026-06-30")) == {"2026-06-01"}
        assert care.choices("&until=2026-07-10")["2026-07-01"]["extra_minutes"] == 60
        assert care.choices("&until=2026-07-12")["2026-07-01"]["extra_minutes"] == 180

    def test_two_lines(self, care, admin, bakery):
        care.start(CARE, HOSTING)
        draft = make(admin, bakery, care.pick("06"))
        assert [(line["text"], line["amount"]) for line in draft["lines"]] == [
            *(("Care, June 2026", "4000.00"), ("Hosting, June 2026", "50.00")),
        ]

    def test_grouping_the_extra_hours(self, care, admin, bakery):
        care.start().work(45, "06-10")
        care.work(42, "07-10")
        draft = make(admin, bakery, care.pick("06", "07"))
        draft = change(admin, draft, "group/", "post", budget_id=care.id, by="week")
        assert [(line["text"], line["amount"]) for line in draft["lines"]] == [
            ("Care, June 2026", "4000.00"),
            ("Week of June 8", "500.00"),
            ("Week of July 6", "200.00"),
            ("Care, July 2026", "4000.00"),
        ]
        draft = change(admin, draft, "group/", "post", budget_id=care.id, by="total")
        assert {line["text"] for line in draft["lines"] if line["is_hours"]} == {
            *("Care plan, extra hours, June 2026", "Care plan, extra hours, July 2026"),
        }
        assert draft["total"] == "8700.00"

    def test_another_part_of_the_fee(self, care, admin, bakery):
        care.start()
        draft = make(admin, bakery, care.pick("06"))
        path = f"lines/{draft['lines'][0]['id']}/"
        draft = change(admin, draft, path, amount="3000")
        assert care.choices()["2026-06-01"]["fee"] == "1000.00"
        data = {"version": draft["version"], "amount": "4100"}
        answer = admin.call("patch", f"invoices/{draft['id']}/{path}", data)
        assert (answer.status_code, answer.data["over"]) == (409, "100.00")

    @pytest.mark.parametrize(
        "every, starts_on, month, text",
        [
            ("week", "2026-07-06", "2026-07-06", "Care, the week of July 6, 2026"),
            ("quarter", "2026-07-01", "2026-07-01", "Care, July to September 2026"),
            ("year", "2026-01-01", "2026-01-01", "Care, 2026"),
        ],
    )
    def test_other_rhythms(self, care, admin, bakery, every, starts_on, month, text):
        care.start(every=every, starts_on=starts_on)
        care.work(42, "07-08")
        assert care.choices()[month]["extra_amount"] == "200.00"
        choices = [{"key": "month", "month": month}]
        draft = make(admin, bakery, {"budget_id": care.id, "choices": choices})
        assert (draft["lines"][0]["text"], draft["total"]) == (text, "4200.00")

    def test_what_is_refused(self, care, admin, bakery):
        care.start()
        for choices in (
            [{"key": "month"}],
            [{"key": "month", "month": "2026-06-01"}] * 2,
            [{"key": "month", "month": "2026-06-01", "parts": []}],
            [{"key": "month", "month": "2026-06-01", "parts": ["x"]}],
        ):
            data = {"client_id": str(bakery.id), "currency": "USD"}
            data["budgets"] = [{"budget_id": care.id, "choices": choices}]
            assert admin.call("post", "invoices/", data).status_code == 400
        # A month that isn't there
        data["budgets"][0]["choices"] = [{"key": "month", "month": "2026-08-01"}]
        assert admin.refused("post", "invoices/", data)[0] == "There's nothing to bill here yet."


class TestWhatStays:
    def change_price(self, care, applies_from):
        line = Service.objects.get(pk=care.line.pk)
        data = {"version": line.version, "price": "110", "applies_from": applies_from, "is_confirmed": True}
        return care.admin.call("patch", f"budgets/{care.id}/lines/{line.id}/", data)

    def test_terms_of_an_invoiced_month(self, care, admin, bakery):
        care.start()
        draft = make(admin, bakery, care.pick("07"))
        out(draft)
        answer = self.change_price(care, "current")
        assert answer.status_code == 400
        assert answer.data["error"] == "July is invoiced, so its price stays. Change it from August."
        assert care.money("07") == ("4000.00", "0.00", "4000.00")
        assert self.change_price(care, "next").status_code == 200

    def test_terms_of_a_month_on_a_draft(self, care, admin, bakery):
        care.start()
        make(admin, bakery, care.pick("07"))
        assert self.change_price(care, "current").status_code == 200
        assert care.choices()["2026-07-01"]["fee"] == "400.00"

    @pytest.mark.parametrize(
        "data, field",
        [
            ({"starts_on": "2026-07-01"}, "starts_on"),
            ({"paused_from": "2026-07-01"}, "paused_from"),
            ({"ends_on": "2026-06-30"}, "ends_on"),
        ],
    )
    def test_an_invoiced_month_is_never_removed(self, care, admin, bakery, data, field):
        care.start()
        draft = make(admin, bakery, care.pick("06", "07"))
        path = f"budgets/{care.id}/"
        month = "June" if field == "starts_on" else "July"
        assert admin.refused("patch", path, data) == (
            *(f"{month} is on a draft invoice, so it stays. Delete the draft first.", field),
        )
        out(draft)
        assert admin.refused("patch", path, data) == (
            *(f"{month} is invoiced, so it stays. Credit the invoice first.", field),
        )
        assert BudgetPeriod.objects.filter(budget=care.id, state="open").count() == 2

    def test_a_month_ahead_that_is_invoiced(self, care, admin, bakery, clock):
        """Finishing a budget removes the months to come, except one that's on an invoice."""
        care.start()
        admin.ok("post", f"budgets/{care.id}/periods/")
        clock("2026-08-02T10:00")
        out(make(admin, bakery, care.pick("08")))
        clock("2026-07-20T10:00")
        admin.ok("patch", f"budgets/{care.id}/", {"state": "finished"})
        assert BudgetPeriod.objects.filter(budget=care.id, starts_on="2026-08-01").exists()


class TestClosing:
    @pytest.fixture
    def june(self, care, clock):
        care.start()
        clock("2026-07-31T10:00")

        def closes():
            BudgetPeriod.objects.filter(budget=care.id).update(state="open", created_at="2026-06-01T00:00Z")
            return close_periods(Budget.objects.get(pk=care.id).workspace) == 1

        return closes

    def test_when_a_month_closes(self, june, care, admin, bakery, ws):
        # Nothing of this budget was ever invoiced here
        assert june()
        out(make(admin, bakery, care.pick("07")))
        assert not june()
        turn_off(ws, "billing")
        assert june()
        turn_on(ws, "billing")
        make(admin, bakery, care.pick("06"))
        assert not june()
        out(admin.ok("get", "invoices/?state=draft")["results"][0], "INV-0002")
        assert june()

    def test_without_a_fee(self, june, care, admin, bakery):
        out(make(admin, bakery, care.pick("07")))
        BudgetPeriod.objects.get(budget=care.id, starts_on="2026-06-01").lines.update(price=0)
        assert june()


def test_extra_hours_up_to_a_day(care, admin, bakery):
    care.start({**CARE, "quantity": "1"}).work(3, "07-02")
    care.work(4, "07-14")
    shown = care.choices("&until=2026-07-05")["2026-07-01"]
    assert (shown["fee"], shown["extra_amount"]) == ("100.00", "200.00")
    draft = make(admin, bakery, care.pick("07", until="2026-07-05"))
    assert [line["amount"] for line in draft["lines"]] == ["100.00", "200.00"]
