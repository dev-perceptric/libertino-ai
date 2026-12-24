# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""What was earned on which day. The values are tables A and B of the plan, worked out by hand."""

from collections import defaultdict
from datetime import date, timedelta
from decimal import Decimal as D

import pytest
from django.db import connection
from django.db.models import QuerySet
from django.test.utils import CaptureQueriesContext

from plane.bgtasks.budget_task import run_retainers
from plane.db.models import ApprovalSetting, Budget, ClientCompany, Invoice, Service, TimeEntry
from plane.tests.contract.app.billing.test_budget_invoiced import Books
from plane.utils.budget import budget_sums
from plane.utils.budget_periods import retainer_periods
from plane.utils.reporting.money_rows import earned_rows, invoiced_rows, months

pytestmark = [pytest.mark.contract, pytest.mark.django_db]

HOUR = 60
NOVEMBER, DECEMBER, JANUARY = (
    (date(2026, 11, 1), date(2026, 11, 30)),
    (date(2026, 12, 1), date(2026, 12, 31)),
    (date(2027, 1, 1), date(2027, 1, 31)),
)
BY_HOUR = {"name": "Design", "quantity": "40", "price": "100"}
SHOP = {"name": "Shop", "billing": "fixed", "unit": "piece", "quantity": "1", "price": "6000"}
PLANNED = {**SHOP, "planned_minutes": 60 * HOUR}


def budgets():
    return list(Budget.objects.select_related("client__workspace"))


def total(rows, name=None):
    names = {budget.id: budget.name for budget in Budget.objects.all()}
    return sum((row.amount for row in rows if name in (None, names[row.budget_id])), D(0))


def by_span(spans, today):
    amounts = defaultdict(lambda: D(0))
    for row in earned_rows(budgets(), spans, today):
        amounts[row.span] += row.amount
    return [str(amounts[index]) for index in range(len(spans))]


class TestTableA:
    def test_without_costs(self, agency):
        rows = earned_rows(budgets(), [DECEMBER], date(2026, 12, 31))
        assert [str(total(rows, name)) for name in ("Website", "Care plan", "Launch")] == [
            *("2600.00", "4400.00", "3100.00"),
        ]
        assert total(rows) == D("10100.00")
        assert total(
            earned_rows(budgets(), [(date(2026, 11, 1), date(2026, 12, 31))], date(2026, 12, 31)), "Website"
        ) == (D("4000.00"))
        assert total(earned_rows(budgets(), [DECEMBER], date(2026, 12, 10)), "Launch") == D("1000.00")

    def test_what_a_row_says(self, agency):
        rows = earned_rows(budgets(), [NOVEMBER, DECEMBER], date(2026, 12, 31))
        design = agency.lines["design"]
        [row] = [row for row in rows if row.line_id == design.id and row.span == 0]
        entry = TimeEntry.objects.get(service=design, date=date(2026, 11, 10))
        assert (row.what, row.source, row.source_id, row.day) == ("earned", "time", entry.id, date(2026, 11, 10))
        assert (row.amount, row.currency, row.minutes) == (D("400.00"), "USD", 4 * HOUR)
        assert (row.client_id, row.project_id) == (agency.bakery.id, agency.web.id)
        assert row.budget_id == design.budget_id
        [fee, extra] = [row for row in rows if row.client_id == agency.lumen.id]
        assert (fee.source, fee.source_id, fee.minutes, fee.day, fee.amount) == (
            *("fee", None, 0, date(2026, 12, 1), D("4000.00")),
        )
        assert (extra.source, extra.minutes, extra.amount) == ("extra", 4 * HOUR, D("400.00"))


@pytest.fixture
def make(ws, admin, item, clock):
    """One budget with one line, the entries on it, and a day to look from."""

    def build(line, entries=(), today="2026-12-31", retainer=False, **fields):
        clock(f"{fields.get('starts_on') or '2026-07-01'}T12:00")
        book = Books(admin, item)
        if retainer:
            made = admin.make_retainer([line], project_id=str(item.project_id), **fields)
            book.line = Service.objects.get(budget=made["id"])
        else:
            book.budget(line, **fields)
        clock(f"{today}T12:00")
        run_retainers()
        for day, hours in entries:
            add(book, day, hours * HOUR)
        return book

    return build


def add(book, day, minutes, **fields):
    line = book.line
    values = {"minutes": minutes, "billable_minutes": minutes, "service": line, "date": day, **fields}
    return TimeEntry.objects.create(
        user=book.admin.user, project=book.item.project, workspace=line.budget.workspace, **values
    )


def dated(invoice, day):
    # Nothing in the app can change one that went out
    QuerySet(Invoice).filter(pk=invoice.pk).update(date=day)
    return invoice


class TestTableB:
    def test_a_third_of_an_hour_three_times(self, make):
        spans = months(date(2026, 12, 31), 3)
        make(BY_HOUR, [(first, D(1) / 3) for first, _ in spans], starts_on="2026-10-01")
        assert by_span(spans, date(2026, 12, 31)) == ["33.33", "33.33", "33.34"]

    @pytest.fixture
    def care(self, make):
        entries = [(date(2026, 7, 6), 30), (date(2026, 7, 14), 15), (date(2026, 7, 23), 10)]
        line = {**BY_HOUR, "extra": "billed", "unused": "roll_over"}
        # Ten hours were left in June
        entries.append((date(2026, 6, 10), 30))
        return make(line, entries, today="2026-07-31", retainer=True, starts_on="2026-06-01")

    @pytest.mark.parametrize(
        "days, amounts",
        [
            ([1, 15], ["1806.45", "2693.55"]),
            ([1, 6, 13, 20, 27], ["645.16", "903.23", "903.22", "1403.23", "645.16"]),
        ],
    )
    def test_a_retainer(self, care, days, amounts):
        lasts = [day - 1 for day in days[1:]] + [31]
        spans = [(date(2026, 7, first), date(2026, 7, last)) for first, last in zip(days, lasts)]
        assert by_span(spans, date(2026, 7, 31)) == amounts

    def test_by_the_day_over_two_months(self, make):
        make({**SHOP, "price": "1000"}, starts_on="2026-11-16", ends_on="2026-12-15")
        assert by_span([NOVEMBER, DECEMBER], date(2026, 12, 31)) == ["500.00", "500.00"]

    def test_yen(self, make, bakery):
        ClientCompany.objects.filter(pk=bakery.pk).update(currency="JPY")
        make({**SHOP, "price": "100000"}, starts_on="2026-11-16", ends_on="2027-01-10", today="2027-01-31")
        assert by_span([NOVEMBER, DECEMBER, JANUARY], date(2027, 1, 31)) == ["26786", "55357", "17857"]

    def test_a_ceiling(self, make):
        entries = [(date(2026, 11, 10), 38), (date(2026, 12, 2), 5), (date(2026, 12, 9), 9)]
        make({**BY_HOUR, "has_ceiling": True}, entries)
        spans = [NOVEMBER, (date(2026, 12, 2), date(2026, 12, 2)), (date(2026, 12, 9), date(2026, 12, 9))]
        assert [D(amount) for amount in by_span(spans, date(2026, 12, 31))] == [3800, 200, 0]

    def test_an_entry_that_was_deleted_after_it_was_invoiced(self, make):
        book = make(BY_HOUR, [(date(2026, 11, 10), 5)])
        dated(book.bill(5 * HOUR), date(2026, 12, 22))
        TimeEntry.objects.all().delete()
        assert by_span([NOVEMBER, DECEMBER], date(2026, 12, 31)) == ["0", "500.00"]
        [row] = earned_rows(budgets(), [NOVEMBER, DECEMBER], date(2026, 12, 31))
        invoice = Invoice.objects.get()
        assert (row.source, row.source_id, row.day) == ("invoice", invoice.id, date(2026, 12, 22))

    def test_finished_without_hours(self, make):
        book = make({**SHOP, "price": "2000"}, ends_on="2026-12-20")
        Budget.objects.filter(pk=book.line.budget_id).update(state="finished")
        [row] = earned_rows(budgets(), [NOVEMBER, DECEMBER], date(2026, 12, 31))
        assert (row.source, row.day, row.amount) == ("rest", date(2026, 12, 20), D("2000.00"))

    def test_a_credit_note(self, bakery, make_invoice):
        make_invoice(bakery, "INV-1", "2026-12-22")
        make_invoice(bakery, "CN-1", "2027-01-05", kind="credit_note", subtotal="-200.00", total="-242.00")
        rows = invoiced_rows(Invoice.objects.all(), [DECEMBER, JANUARY])
        assert [(row.span, str(row.amount), row.what) for row in rows] == [
            *((0, "4000.00", "invoiced"), (1, "-200.00", "invoiced")),
        ]
        assert (rows[0].client_id, rows[0].source, rows[0].currency) == (bakery.id, "invoice", "USD")


def test_waiting_hours(ws, make):
    """Time earns something once it's approved."""
    book = make(BY_HOUR, [(date(2026, 12, 1), 10)])
    TimeEntry.objects.update(approval="approved")
    ApprovalSetting.objects.create(workspace=ws, kind="time", is_on=True)
    add(book, date(2026, 12, 2), 8 * HOUR)
    assert by_span([DECEMBER], date(2026, 12, 31)) == ["1000.00"]
    assert book.sums.waiting_minutes == 8 * HOUR


def test_drafts_and_planned_invoices_do_not_count(bakery, make_invoice):
    for number, state in enumerate(("draft", "scheduled", "sent", "partly_paid", "paid", "credited")):
        sent = {} if number > 1 else {"sent_at": None}
        make_invoice(bakery, f"INV-{number}", "2026-12-22", state=state, **sent)
    assert len(invoiced_rows(Invoice.objects.all(), [DECEMBER])) == 4


def test_months():
    assert months(date(2027, 1, 15), 3) == [NOVEMBER, DECEMBER, JANUARY]
    assert len(months(date(2027, 1, 15))) == 6


# A line that was worked on from October to the middle of January


WORK = [
    (date(2026, 10, 5) + timedelta(days=number * 9), hours) for number, hours in enumerate([4, 7, 3, 9, 2, 6, 11, 5])
]


def _credited(book):
    invoice = dated(book.bill(9 * HOUR), date(2026, 11, 2))
    dated(book.credit(invoice, amount=130), date(2026, 12, 3))


def _by_hand(book):
    dated(book.bill(10 * HOUR, amount="777.77"), date(2026, 11, 2))


def _without_entry(book):
    dated(book.bill(9 * HOUR), date(2026, 11, 2))
    TimeEntry.objects.filter(service=book.line).order_by("date").first().delete()


def _finish(book):
    Budget.objects.filter(pk=book.line.budget_id).update(state="finished")


def _stop(book):
    """Nothing more gets invoiced, so it's worth what was."""
    day = date(2026, 12, 20)
    Budget.objects.filter(pk=book.line.budget_id).update(state="finished", finished_on=day, nothing_more_on=day)


def _stop_after_an_invoice(book):
    dated(book.bill(9 * HOUR), date(2026, 11, 2))
    _stop(book)


def _all_deleted(book):
    TimeEntry.objects.filter(service=book.line).delete()
    _finish(book)


def _yen(book):
    ClientCompany.objects.update(currency="JPY")


DAYS = {"starts_on": "2026-10-01", "ends_on": "2026-12-20"}
CARE = {**BY_HOUR, "quantity": "7", "extra": "billed", "unused": "roll_over"}
LINES = {
    "hours": (BY_HOUR, {}, None),
    "a_third": ({**BY_HOUR, "price": "33.33"}, {}, None),
    "ceiling": ({**BY_HOUR, "has_ceiling": True, "quantity": "20"}, {}, None),
    "fixed_hours": ({**PLANNED, "planned_minutes": 30 * HOUR}, {}, None),
    "fixed_by_day": (SHOP, DAYS, None),
    "retainer": (CARE, {"retainer": True}, None),
    "weekly_retainer": ({**CARE, "quantity": "3"}, {"retainer": True, "every": "week"}, None),
    "retainer_of_a_piece": (SHOP, {"retainer": True}, None),
    "finished_retainer": (CARE, {"retainer": True}, _finish),
    "finished": (PLANNED, {}, _finish),
    "finished_by_day": (SHOP, DAYS, _finish),
    "finished_without_hours": (PLANNED, DAYS, _all_deleted),
    "finished_without_dates": (SHOP, {}, _all_deleted),
    "invoiced_by_hand": (BY_HOUR, {}, _by_hand),
    "invoiced_without_entry": (BY_HOUR, {}, _without_entry),
    "credited": (BY_HOUR, {}, _credited),
    "stopped": (BY_HOUR, {}, _stop_after_an_invoice),
    "stopped_with_nothing_invoiced": (BY_HOUR, {}, _stop),
    "stopped_by_day": (SHOP, DAYS, _stop),
    "stopped_retainer": (CARE, {"retainer": True}, _stop),
}


@pytest.mark.parametrize("name", LINES)
def test_months_add_up_to_the_budget(make, name):
    """However the time is cut, together it's what the page of the budget says, and so is each month of a retainer."""
    line, fields, happens = LINES[name]
    today = date(2026, 12, 23)
    book = make(line, WORK, today=str(today), **{"starts_on": "2026-10-01", **fields})
    if happens:
        happens(book)
    [budget] = budgets()
    if budget.has_months:
        periods = retainer_periods([budget], today)[budget.id]
        everything = sum((month.earned for month in periods), D(0))
        spans = [(month.period.starts_on, month.period.ends_on) for month in periods]
        assert [D(amount) for amount in by_span(spans, today)] == [month.earned for month in periods]
    else:
        everything = budget_sums([budget], today)[budget.id].earned
    assert everything > 0 or happens is _stop
    first, last = date(2026, 6, 1), date(2027, 6, 30)
    days = [first + timedelta(days=number) for number in range((last - first).days + 1)]
    weeks = [(day, min(day + timedelta(days=6), last)) for day in days[::7]]
    for spans in ([(first, last)], [(day, day) for day in days], weeks, months(last, 13)):
        assert sum(D(amount) for amount in by_span(spans, today)) == everything


def test_twenty_budgets_take_as_many_queries_as_one(admin, make, item):
    def count():
        with CaptureQueriesContext(connection) as queries:
            earned_rows(rows, [DECEMBER], date(2026, 12, 31))
        return len(queries)

    make(BY_HOUR, [(date(2026, 12, 1), 10)])
    make(CARE, [(date(2026, 12, 1), 10)], retainer=True, starts_on="2026-12-01")
    rows = budgets()
    one = count()
    for number in range(10):
        make(BY_HOUR, [(date(2026, 12, 1), 10)])
        make(CARE, [(date(2026, 12, 1), 10)], retainer=True, starts_on="2026-12-01")
    rows = budgets()
    assert len(rows) == 22
    assert count() == one
