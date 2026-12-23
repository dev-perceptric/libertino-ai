# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""What people's hours cost, down to the last cent. Nothing here needs the database."""

from datetime import date
from decimal import Decimal
from uuid import uuid4

import pytest

from plane.utils.person_costs import CostRow, people_cost

pytestmark = pytest.mark.unit

LINE, NOOR, MARCO = uuid4(), uuid4(), uuid4()
DAY = date(2026, 6, 30)


def _row(minutes, cost, currency="USD", day=DAY, person=MARCO):
    amount = None if cost is None else minutes * Decimal(str(cost))
    return CostRow(LINE, day, person, currency if cost is not None else None, minutes, amount)


@pytest.mark.parametrize(
    ("rows", "amounts"),
    [
        ([_row(90, "45.00")], {"USD": "67.50"}),
        ([_row(600, "45.00"), _row(600, "50.00", day=date(2026, 7, 1))], {"USD": "950.00"}),
        # Added up first, and rounded once
        ([_row(50, "37.25"), _row(10, "41.10")], {"USD": "37.89"}),
        ([_row(60, "50.00")], {"USD": "50.00"}),
        ([_row(100, "5000", "JPY")], {"JPY": "8333"}),
        ([_row(60, "45"), _row(60, "50", "EUR")], {"USD": "45.00", "EUR": "50.00"}),
    ],
)
def test_minutes_times_what_an_hour_costs(rows, amounts):
    cost = people_cost(rows)
    assert {currency: str(amount) for currency, amount in cost.amounts.items()} == amounts
    assert cost.people_without == {}


def test_no_cost_is_zero_and_named():
    cost = people_cost([_row(60, None, person=NOOR), _row(60, None, person=NOOR), _row(60, "45")])
    assert (cost.amounts, cost.people_without) == ({"USD": 45}, {NOOR: 120})


def test_a_cost_of_zero_is_a_cost():
    assert people_cost([_row(60, "0")]).people_without == {}


def test_only_the_days_that_were_asked_for():
    rows = [_row(60, "10", day=date(2026, 6, day)) for day in (1, 2, 3, 4)]
    assert people_cost(rows, date(2026, 6, 2), date(2026, 6, 3)).amounts == {"USD": 20}
