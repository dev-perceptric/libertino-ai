# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""What a deal is worth, down to the last cent."""

from datetime import date, datetime
from decimal import Decimal

import pytest

from plane.db.models import Budget, ClientCompany, Deal, DealStage, Service, Workspace
from plane.tests.factories import UserFactory, WorkspaceFactory
from plane.utils.deal_value import DealValue, column_totals, days_since, deal_value, last_day

pytestmark = pytest.mark.unit

TODAY = date(2026, 12, 15)
AS_THEY_COME = {"price": 100}
FIXED = {"billing": "fixed", "unit": "piece", "quantity": 1}


def number(value):
    return None if value is None else Decimal(str(value))


def deal_of(lines=(), rough="10000.00", currency="USD", rate=None, kind="one_off", months=None):
    client = ClientCompany(workspace=Workspace(currency="USD"), currency=currency, hourly_rate=number(rate))
    budget = Budget(client=client, currency=currency, hours_per_day=Decimal(8), kind=kind, state="proposed")
    services = []
    for line in lines:
        line = {
            key: number(value) if key in ("quantity", "price", "discount") else value for key, value in line.items()
        }
        services.append(Service(budget=budget, **line))
    budget._prefetched_objects_cache = {"services": services}
    return Deal(client=client, budget=budget, rough_value=number(rough), months=months)


def value_of(*args, **fields):
    return deal_value(deal_of(*args, **fields), TODAY)


@pytest.mark.parametrize(
    ("lines", "fields", "amount", "comes_from", "has_open_hours"),
    [
        ([], {}, "10000.00", "rough", False),
        ([{"quantity": 40}], {}, "10000.00", "rough", False),
        ([{"quantity": 40}], {"rate": 90}, "3600.00", "services", False),
        ([AS_THEY_COME], {}, "10000.00", "rough", True),
        ([{"billing": "not_billed", "quantity": 10}], {}, "10000.00", "rough", False),
        ([{"quantity": 40, "price": 100}], {}, "4000.00", "services", False),
        ([{"quantity": 40, "price": 100}, {**FIXED, "price": 8000}], {}, "12000.00", "services", False),
        ([{**FIXED, "price": 6000}, AS_THEY_COME], {}, "6000.00", "services", True),
        (
            [{"billing": "cost", "unit": "piece", "quantity": 3, "price": "33.33", "discount": 10}],
            {},
            "89.99",
            "services",
            False,
        ),
        ([{**FIXED, "price": 0}], {}, "0.00", "services", False),
        ([{"quantity": "2.5", "price": 3333}], {"currency": "JPY"}, "8333", "services", False),
        ([], {"rough": None}, None, "", False),
    ],
)
def test_a_one_off_deal(lines, fields, amount, comes_from, has_open_hours):
    value = value_of(lines, **fields)
    # As text, so 8333 and 8333.00 aren't the same
    assert [None if part is None else str(part) for part in (value.amount, value.total, value.counts_as)] == [
        amount
    ] * 3
    assert (value.comes_from, value.has_open_hours) == (comes_from, has_open_hours)


@pytest.mark.parametrize(
    ("lines", "fields", "months", "amount", "total", "counts_as"),
    [
        ([{"quantity": 30, "price": 100}], {}, 12, "3000.00", "36000.00", "36000.00"),
        ([{"quantity": 30, "price": 100}], {}, None, "3000.00", None, "36000.00"),
        ([{"quantity": "12.5", "price": "98.76"}], {}, 6, "1234.50", "7407.00", "7407.00"),
        ([], {"rough": "2500.00"}, 3, "2500.00", "7500.00", "7500.00"),
        ([{"quantity": "2.5", "price": 3333}], {"currency": "JPY"}, 12, "8333", "99996", "99996"),
        ([], {"rough": None}, 12, None, None, None),
    ],
)
def test_a_retainer(lines, fields, months, amount, total, counts_as):
    value = value_of(lines, kind="retainer", months=months, **fields)
    shown = [None if part is None else str(part) for part in (value.amount, value.total, value.counts_as)]
    assert shown == [amount, total, counts_as]


def test_a_line_that_stopped_has_no_fee_next_month():
    lines = [{"quantity": 30, "price": 100}, {"quantity": 5, "price": 100, "closed_at": datetime(2026, 12, 1)}]
    assert value_of(lines, kind="retainer").amount == 3000
    assert value_of(lines).amount == 3500


def test_rounding_happens_per_line():
    assert value_of([{"quantity": "2.5", "price": "33.33"}] * 3).amount == Decimal("249.99")


def test_the_top_of_a_column():
    def value(currency, counts_as):
        return DealValue(currency, None, None, number(counts_as), "rough", False)

    values = [
        value("USD", 12000),
        value("USD", 36000),
        value("JPY", 99996),
        value("EUR", "5000.50"),
        value("USD", None),
    ]
    assert column_totals(values, "USD") == [
        {"currency": "USD", "amount": "48000.00"},
        {"currency": "EUR", "amount": "5000.50"},
        {"currency": "JPY", "amount": "99996"},
    ]
    assert column_totals([value("CHF", 1), value("AUD", 2)], "USD") == [
        {"currency": "AUD", "amount": "2.00"},
        {"currency": "CHF", "amount": "1.00"},
    ]


@pytest.mark.parametrize(
    ("starts_on", "months", "ends_on"),
    [
        ("2027-01-01", 12, "2027-12-31"),
        ("2027-01-15", 12, "2027-12-31"),
        ("2027-01-31", 1, "2027-01-31"),
        ("2027-11-15", 3, "2028-01-31"),
        ("2028-02-10", 1, "2028-02-29"),
        ("2027-06-01", 120, "2037-05-31"),
    ],
)
def test_the_last_day_of_a_retainer(starts_on, months, ends_on):
    assert last_day(date.fromisoformat(starts_on), months) == date.fromisoformat(ends_on)
    assert last_day(date.fromisoformat(starts_on), None) is None


def test_days_are_the_ones_of_the_workspace():
    moved, now = datetime.fromisoformat("2026-12-01T03:30Z"), datetime.fromisoformat("2026-12-15T12:00Z")
    assert days_since(moved, now, "America/New_York") == 15
    assert days_since(moved, now, "UTC") == 14
    assert days_since(now, now, "UTC") == 0


@pytest.mark.django_db
def test_it_makes_no_queries(django_assert_num_queries):
    workspace = WorkspaceFactory(owner=UserFactory())
    client = ClientCompany.objects.create(workspace=workspace, name="Bakery", hourly_rate=90)
    budget = Budget.objects.create(workspace=workspace, client=client, name="Website", number="1", currency="USD")
    for _ in range(3):
        Service.objects.create(budget=budget, name="Design", quantity=1)
    stage = DealStage.objects.create(workspace=workspace)
    Deal.objects.create(workspace=workspace, client=client, budget=budget, stage=stage, opened_on=TODAY)
    [deal] = Deal.objects.select_related("budget__client__workspace").prefetch_related("budget__services")
    with django_assert_num_queries(0):
        assert deal_value(deal, TODAY).amount == 270
