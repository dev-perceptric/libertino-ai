# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""What a budget says once parts of it are invoiced. The values come from the tables that were agreed."""

import random
from datetime import date
from decimal import Decimal as D

import pytest
from django.db import connection
from django.test.utils import CaptureQueriesContext
from django.utils import timezone

from plane.db.models import Budget, Invoice, InvoiceLine, InvoiceTime, Payment, Service, TimeEntry
from plane.tests.contract.app.billing.conftest import HOUR
from plane.utils.budget import budget_sums, line_worths, price_of
from plane.utils.invoice_sums import split_amount
from plane.utils.payments import add_payment, client_credit, settled

pytestmark = [pytest.mark.contract, pytest.mark.django_db]

TODAY = date(2026, 12, 22)
HOURS = {"name": "Design", "quantity": "40", "price": "100"}
CEILING = {**HOURS, "has_ceiling": True}
FIXED = {"name": "Shop", "billing": "fixed", "unit": "piece", "quantity": "1", "price": "6000"}


class Books:
    """Writes rows of invoices straight into the tables, so these tests are about the sums of budgets alone."""

    def __init__(self, admin, item):
        self.admin = admin
        self.item = item

    def budget(self, line, **fields):
        data = self.admin.make_budget([line], project_id=str(self.item.project_id), **fields)
        self.line = Service.objects.get(pk=data["lines"][0]["id"])
        return self

    def work(self, minutes, day=1):
        return TimeEntry.objects.create(
            issue=self.item,
            project=self.item.project,
            work_item="WEB-1 Homepage",
            user=self.admin.user,
            date=date(2026, 12, day),
            minutes=minutes,
            service=self.line,
        )

    def price(self, price):
        Service.objects.filter(pk=self.line.pk).update(price=price)

    @property
    def sums(self):
        budget = Budget.objects.select_related("client__workspace").get(pk=self.line.budget_id)
        return budget_sums([budget], TODAY)[budget.id]

    @property
    def numbers(self):
        """Total, invoiced, to invoice and earned, as in the tables."""
        sums = self.sums
        return tuple(f"{value:.2f}" for value in (sums.total, sums.invoiced, sums.to_invoice, sums.earned))

    def _invoice(self, amount, usual, minutes, is_over=False, **fields):
        budget = self.line.budget
        invoice = Invoice.objects.create(
            workspace=budget.workspace, client=budget.client, currency=budget.currency, **fields
        )
        InvoiceLine.objects.create(
            invoice=invoice,
            budget=budget,
            service=self.line,
            minutes=minutes,
            usual=usual,
            amount=amount,
            is_over=is_over,
            group_by="line" if self.line.billing == "hours" else "",
        )
        return invoice

    @staticmethod
    def send(invoice):
        invoice.sent_at, invoice.state = timezone.now(), "sent"
        invoice.save()
        return invoice

    def bill(self, minutes, amount=None, sent=True, is_over=False):
        """The oldest hours that aren't on an invoice yet."""
        [line] = self.sums.lines
        usual = line.usual_for(minutes, after=line.room if is_over else 0)
        amount = usual if amount is None else D(amount)
        invoice = self._invoice(amount, usual, minutes, is_over)
        taken, left = [], minutes
        for entry in TimeEntry.objects.filter(service=self.line).order_by("date", "created_at", "id"):
            held = sum(entry.invoice_times.values_list("minutes", flat=True))
            part = min(entry.billable_minutes - held, left)
            if part > 0:
                taken.append((entry, part))
                left -= part
        assert not left
        weights = [part for _, part in taken]
        rows = zip(taken, split_amount(usual, weights, "USD"), split_amount(amount, weights, "USD"))
        for (entry, part), row_usual, row_amount in rows:
            InvoiceTime.objects.create(
                line=invoice.lines.get(),
                service=self.line,
                entry=entry,
                minutes=part,
                price=price_of(line.line) if sent else None,
                usual=row_usual,
                amount=row_amount,
            )
        return self.send(invoice) if sent else invoice

    def bill_part(self, usual, amount=None):
        invoice = self._invoice(D(amount or usual), D(usual), 0)
        InvoiceTime.objects.create(
            line=invoice.lines.get(), service=self.line, usual=D(usual), amount=D(amount or usual)
        )
        return self.send(invoice)

    def credit(self, invoice, amount=None):
        """Without an amount it's all of it, to bill again. With one, it's given away."""
        note = self._invoice(-D(amount or 0), 0, 0, kind="credit_note", credits=invoice)
        rows = list(InvoiceTime.objects.filter(line__invoice=invoice))
        amounts = split_amount(D(amount or 0), [row.amount for row in rows], "USD")
        for row, part in zip(rows, amounts):
            InvoiceTime.objects.create(
                line=note.lines.get(),
                service=self.line,
                entry=row.entry,
                price=row.price,
                minutes=0 if amount else -row.minutes,
                usual=0 if amount else -row.usual,
                amount=-part if amount else -row.amount,
            )
        return self.send(note)


@pytest.fixture
def books(admin, item):
    return Books(admin, item)


class TestHours:
    """Table A: $100 an hour, 40 hours planned."""

    def test_part_is_invoiced(self, books):
        books.budget(HOURS).work(20 * HOUR)
        books.bill(10 * HOUR)
        assert books.numbers == ("4000.00", "1000.00", "1000.00", "2000.00")

    def test_another_price_leaves_what_was_invoiced(self, books):
        books.budget(HOURS).work(25 * HOUR)
        books.bill(10 * HOUR)
        books.price(120)
        assert books.numbers == ("4600.00", "1000.00", "1800.00", "2800.00")
        assert books.sums.left == 1800

    def test_a_typed_amount(self, books):
        books.budget(HOURS).work(15 * HOUR)
        books.bill(10 * HOUR, amount="900")
        assert books.numbers == ("4000.00", "900.00", "500.00", "1400.00")
        assert books.sums.lines[0].adjusted == -100

    def test_a_credit_that_is_given_away(self, books):
        books.budget(HOURS).work(10 * HOUR)
        books.credit(books.bill(10 * HOUR), "200")
        assert books.numbers == ("4000.00", "800.00", "0.00", "800.00")

    def test_a_credit_to_bill_again(self, books):
        books.budget(HOURS).work(10 * HOUR)
        books.credit(books.bill(10 * HOUR))
        assert books.numbers == ("4000.00", "0.00", "1000.00", "1000.00")

    def test_a_price_change_then_bill_again(self, books):
        entry = books.budget(HOURS).work(10 * HOUR)
        invoice = books.bill(10 * HOUR)
        books.price(120)
        assert line_worths([books.line.id], TODAY)[entry.id] == ("USD", 1000)
        books.credit(invoice)
        assert books.numbers == ("4800.00", "0.00", "1200.00", "1200.00")
        assert line_worths([books.line.id], TODAY)[entry.id] == ("USD", 1200)

    def test_without_planned_hours(self, books):
        books.budget({"name": "Design", "price": "100"}).work(3 * HOUR)
        books.bill(HOUR)
        sums = books.sums
        assert (sums.total, sums.invoiced, sums.to_invoice, sums.earned, sums.used) == (None, 100, 200, 300, 300)

    @pytest.mark.parametrize(
        ("price", "minutes", "amounts"), [("100", 20, ["33.33", "33.34", "33.33"]), ("10000", 25, [4167, 4166, 4167])]
    )
    def test_no_cent_is_lost_over_three_invoices(self, books, bakery, price, minutes, amounts):
        """Table B."""
        currency = {"currency": "JPY"} if price == "10000" else {}
        books.budget({**HOURS, "price": price}, **currency)
        for amount in amounts:
            books.work(minutes)
            assert books.bill(minutes).lines.get().amount == D(amount)
        assert books.sums.to_invoice == 0
        assert books.sums.invoiced == sum(D(amount) for amount in amounts) == books.sums.earned

    def test_hours_that_wait_for_approval_cannot_be_invoiced(self, books):
        """They count as used, and they earn nothing until someone approved them."""
        from plane.utils.budget import LineSums

        books.budget(HOURS)
        sums = LineSums(books.line, 12 * HOUR, 12 * HOUR, TODAY, approved=10 * HOUR)
        assert (sums.to_invoice, sums.earned, sums.used, sums.waiting_minutes) == (1000, 1000, 1200, 2 * HOUR)


class TestACeiling:
    """Table C: 40 hours at $100, with 38, 5 and 9 hours."""

    @pytest.fixture
    def worked(self, books):
        books.budget(CEILING)
        return books, [books.work(hours * HOUR, day) for day, hours in enumerate((38, 5, 9), start=1)]

    def test_work_so_far(self, worked):
        books, entries = worked
        assert books.numbers == ("4000.00", "0.00", "4000.00", "4000.00")
        assert books.sums.lines[0].over_minutes == 12 * HOUR == books.sums.lines[0].given_away_minutes
        worths = line_worths([books.line.id], TODAY)
        assert [worths[entry.id][1] for entry in entries] == [3800, 200, 0]

    def test_part_was_invoiced_before(self, worked):
        books, _ = worked
        books.bill(30 * HOUR)
        assert books.numbers == ("4000.00", "3000.00", "1000.00", "4000.00")
        [line] = books.sums.lines
        assert (line.over_minutes, line.room) == (12 * HOUR, 10 * HOUR)
        assert (line.usual_for(10 * HOUR), line.usual_for(12 * HOUR, after=10 * HOUR)) == (1000, 1200)

    def test_billed_anyway(self, worked):
        books, entries = worked
        books.bill(40 * HOUR)
        books.bill(12 * HOUR, is_over=True)
        assert books.numbers == ("4000.00", "5200.00", "0.00", "5200.00")
        [line] = books.sums.lines
        assert (line.over_minutes, line.given_away_minutes, line.room) == (0, 0, 0)
        worths = line_worths([books.line.id], TODAY)
        assert [worths[entry.id][1] for entry in entries] == [3800, 500, 900]

    def test_a_gift_makes_no_room(self, worked):
        books, _ = worked
        books.credit(books.bill(40 * HOUR), "200")
        assert books.numbers == ("4000.00", "3800.00", "0.00", "3800.00")

    def test_hours_billed_anyway_make_no_room_at_a_new_price(self, worked):
        books, _ = worked
        books.bill(40 * HOUR)
        books.bill(12 * HOUR, is_over=True)
        books.price(120)
        books.work(5 * HOUR, 9)
        assert books.numbers == ("4000.00", "5200.00", "0.00", "5200.00")
        assert books.sums.lines[0].over_minutes == 5 * HOUR

    def test_two_drafts_share_a_ceiling(self, worked):
        books, _ = worked
        books.bill(30 * HOUR, sent=False)
        [line] = books.sums.lines
        assert (line.on_drafts, line.to_invoice, line.over_minutes) == (3000, 4000, 12 * HOUR)
        assert line.usual_for(10 * HOUR, after=30 * HOUR) == 1000


class TestAFixedPrice:
    """Table D: $6,000."""

    @pytest.fixture
    def shop(self, books):
        return books.budget(FIXED)

    def test_a_part_and_another(self, shop):
        shop.bill_part("2000")
        assert shop.numbers[:3] == ("6000.00", "2000.00", "4000.00")
        shop.bill_part("3000")
        assert shop.numbers[:3] == ("6000.00", "5000.00", "1000.00")

    def test_a_discount(self, shop):
        shop.bill_part("3000", amount="2700")
        assert shop.numbers[:3] == ("5700.00", "2700.00", "3000.00")

    def test_credits(self, shop):
        invoice = shop.bill_part("2000")
        shop.credit(invoice, "200")
        assert shop.numbers[:3] == ("5800.00", "1800.00", "4000.00")

    def test_a_credit_to_bill_again(self, shop):
        shop.credit(shop.bill_part("2000"))
        assert shop.numbers[:3] == ("6000.00", "0.00", "6000.00")

    def test_more_than_agreed(self, shop):
        shop.bill_part("6500")
        assert shop.numbers[:3] == ("6500.00", "6500.00", "0.00")

    def test_what_is_earned_follows_the_new_total(self, shop):
        shop.bill_part("3000", amount="2700")
        Budget.objects.update(state="finished")
        assert shop.numbers[3] == "5700.00"

    def test_other_lines_have_nothing_to_invoice(self, books):
        for billing, unit in (("cost", "piece"), ("not_billed", "hour")):
            sums = books.budget({**FIXED, "unit": unit, "billing": billing}).sums
            assert (sums.invoiced, sums.to_invoice) == (0, 0)


@pytest.mark.parametrize("line", [HOURS, CEILING, {**HOURS, "price": "99.99", "discount": "7.5"}])
@pytest.mark.parametrize("seed", range(2))
def test_earned_is_invoiced_plus_to_invoice_whatever_happens(books, line, seed):
    dice = random.Random(seed)
    books.budget(line)
    credited = set()
    for step in range(60):
        what = dice.choice(["work", "work", "bill", "price", "again", "gift"])
        if what == "work":
            books.work(dice.randint(1, 400), dice.randint(1, 20))
        elif what == "price":
            books.price(dice.choice([100, 120, D("99.99"), 80]))
        elif what == "bill":
            [sums] = books.sums.lines
            most = sums.free_minutes if sums.room is None else min(sums.free_minutes, sums.room)
            if most:
                books.bill(dice.randint(1, most), amount=dice.choice([None, None, "12.34"]))
        else:
            open_ones = [
                row for row in Invoice.objects.filter(kind="invoice").order_by("created_at") if row.id not in credited
            ]
            if open_ones:
                invoice = dice.choice(open_ones)
                credited.add(invoice.id)
                books.credit(invoice, None if what == "again" else str(invoice.lines.get().amount))
        sums = books.sums
        [row] = sums.lines
        assert sums.earned == sums.invoiced + sums.to_invoice, (step, what)
        assert row.to_invoice >= 0 and row.over_minutes >= 0
        worths = line_worths([books.line.id], TODAY)
        assert sum(amount for _, amount in worths.values()) == sums.earned, (step, what)
        if not row.budget.services.get().has_ceiling:
            # Whatever is left can be billed, to the cent
            assert row.usual_for(row.free_minutes) == row.to_invoice


def test_drafts_change_nothing_that_was_earned(books):
    books.budget(HOURS).work(20 * HOUR)
    before = books.numbers
    books.bill(10 * HOUR, amount="1", sent=False)
    assert books.numbers == before
    assert books.sums.on_drafts == 1


def test_ten_budgets_take_as_many_queries_as_one(books):
    def count():
        budgets = list(Budget.objects.select_related("client__workspace"))
        with CaptureQueriesContext(
            connection,
        ) as queries:
            budget_sums(budgets, TODAY)
        return len(queries)

    books.budget(HOURS).work(5 * HOUR)
    books.bill(2 * HOUR)
    assert count() == 3
    for _ in range(9):
        books.budget(HOURS).work(5 * HOUR)
        books.bill(2 * HOUR)
    assert count() == 3


class TestQuestionsAboutAPrice:
    """Ten hours are invoiced, ten are open, and the price goes from 100 to 120."""

    def test_on_the_line(self, books, admin):
        books.budget(HOURS).work(20 * HOUR)
        books.bill(10 * HOUR)
        line = books.line
        answer = admin.call(
            "patch", f"budgets/{line.budget_id}/lines/{line.id}/", {"version": line.version, "price": "120"}
        )
        assert answer.status_code == 409
        assert (answer.data["before"], answer.data["after"]) == ("2000.00", "2200.00")

    def test_of_the_client(self, books, admin, bakery):
        books.budget({**HOURS, "price": None}).work(20 * HOUR)
        books.bill(10 * HOUR)
        answer = admin.call("patch", f"clients/{bakery.id}/", {"hourly_rate": "100"})
        assert answer.status_code == 409
        [row] = answer.data["budgets"]
        assert (row["before"], row["after"]) == ("1800.00", "1900.00")


def test_the_budget_page_says_it(books, admin, person, web):
    books.budget(CEILING).work(42 * HOUR)
    books.bill(10 * HOUR)
    books.bill(5 * HOUR, sent=False)
    page = admin.budget({"id": books.line.budget_id})
    for data in (page, page["lines"][0]):
        assert (data["invoiced"], data["to_invoice"], data["on_drafts"]) == ("1000.00", "3000.00", "500.00")
    assert page["lines"][0]["over_minutes"] == 2 * HOUR
    seen = person(projects=[web]).budget({"id": books.line.budget_id})
    assert not {"invoiced", "to_invoice", "on_drafts"} & (set(seen) | set(seen["lines"][0]))


def test_the_client_sees_what_was_invoiced(books, bakery, contact):
    portal = contact(bakery, handles_invoices=True)
    books.budget(HOURS, client_sees="money")
    books.budget(FIXED, client_sees="money")
    fixed = books.line.budget_id
    books.bill_part("2000")
    draft = Invoice.objects.create(workspace=bakery.workspace, client=bakery, currency="USD")
    line = InvoiceLine.objects.create(invoice=draft, service=books.line)
    InvoiceTime.objects.create(line=line, service=books.line, usual=500, amount=500)
    seen = {row["id"]: portal.ok("get", f"budgets/{row['id']}/") for row in portal.ok("get", "budgets/")["results"]}
    [money] = [page["lines"][0]["money"] for key, page in seen.items() if key == str(fixed)]
    assert money == {"agreed": "6000.00", "invoiced": "2000.00"}
    [hours] = [page["lines"][0]["money"] for key, page in seen.items() if key != str(fixed)]
    assert "invoiced" not in hours


class TestPayments:
    @pytest.fixture
    def invoice(self, bakery):
        def make(total, currency="USD", **fields):
            return Invoice.objects.create(
                workspace=bakery.workspace,
                client=bakery,
                currency=currency,
                total=total,
                state="sent",
                sent_at=timezone.now(),
                **fields,
            )

        return make

    def test_a_payment_moves_the_state(self, invoice, admin):
        row = invoice(1000)
        first = add_payment(row, kind="payment", amount=D(400), date=TODAY, by=admin.user, how="transfer", note="Half")
        assert (row.state, first.created_by, first.workspace) == ("partly_paid", admin.user, row.workspace)
        add_payment(row, kind="payment", amount=D(600), date=TODAY, by=None)
        row.refresh_from_db()
        assert row.state == "paid"

    def test_only_what_arrived_counts(self, invoice):
        row = invoice(1000)
        for state in ("failed", "waiting"):
            add_payment(row, kind="payment", amount=D(1000), date=TODAY, by=None, state=state)
        assert (row.state, settled([row])[row.id].still_to_pay) == ("sent", 1000)

    def test_credits_that_were_sent_count(self, invoice):
        row = invoice(1000)
        invoice(-200, kind="credit_note", credits=row)
        Invoice.objects.create(
            workspace=row.workspace, client=row.client, currency="USD", total=-300, kind="credit_note", credits=row
        )
        assert settled([row])[row.id].still_to_pay == 800

    def test_client_credit_is_per_currency(self, invoice, bakery, make_client):
        usd, eur = invoice(1000), invoice(1000, currency="EUR")
        for row, kind, amount in (
            (usd, "moved_to_credit", 300),
            (usd, "credit_used", 100),
            (eur, "moved_to_credit", 50),
        ):
            add_payment(row, kind=kind, amount=D(amount), date=TODAY, by=None)
        Payment.objects.create(
            workspace=usd.workspace, invoice=usd, kind="moved_to_credit", amount=999, date=TODAY, state="failed"
        )
        other = make_client("Lumen")
        assert client_credit([bakery.id, other.id]) == {(bakery.id, "USD"): 200, (bakery.id, "EUR"): 50}

    def test_many_invoices_take_two_queries(self, invoice, django_assert_num_queries):
        rows = [invoice(100) for _ in range(5)]
        with django_assert_num_queries(2):
            settled(rows)
