# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""The sums of a budget, down to the last cent. Nothing here needs the database."""

import re
from datetime import date, timedelta
from decimal import Decimal
from pathlib import Path

import pytest

from plane.db.models import Budget, ClientCompany, Service, Workspace
from plane.utils.budget import (
    NO_CENTS,
    BudgetSums,
    LineSums,
    pace_per_week,
    round_money,
    runs_out_on,
    use_per_week,
    usual_price,
)
from plane.utils.expense_sums import ExpenseSums, billed_of, net_of

pytestmark = pytest.mark.unit

HOUR = 60
TODAY = date(2026, 12, 15)


def _budget(currency="USD", rate=None, client_currency="", hours_per_day=8, **fields):
    workspace = Workspace(currency="USD")
    client = ClientCompany(workspace=workspace, currency=client_currency or currency, hourly_rate=rate)
    return Budget(workspace=workspace, client=client, currency=currency, hours_per_day=hours_per_day, **fields)


def _line(budget=None, **fields):
    for field in ("quantity", "price", "discount"):
        if fields.get(field) is not None:
            fields[field] = Decimal(str(fields[field]))
    return Service(budget=budget or _budget(), name="Design", **{"billing": "hours", "unit": "hour", **fields})


def _sums(worked=0, billed=None, today=TODAY, **fields):
    return LineSums(_line(**fields), worked=worked, billed=worked if billed is None else billed, today=today)


def _money(sums):
    return sums.total, sums.used, sums.earned


class TestTheExampleInTheSpec:
    def sums(self, design=10 * HOUR, building=30 * HOUR, **budget_fields):
        budget = _budget(**budget_fields)
        lines = [
            LineSums(_line(budget, quantity=40, price=100), worked=design, billed=design, today=TODAY),
            LineSums(
                _line(budget, billing="fixed", unit="piece", quantity=1, price=6000, planned_minutes=60 * HOUR),
                worked=building,
                billed=building,
                today=TODAY,
            ),
        ]
        return lines, BudgetSums(budget, lines, TODAY)

    def test_totals_and_what_is_used(self):
        (design, building), together = self.sums()
        assert _money(design) == (4000, 1000, 1000)
        assert _money(building) == (6000, 3000, 3000)
        assert _money(together) == (10000, 4000, 4000)
        assert (together.left, together.left_minutes) == (6000, 60 * HOUR)
        assert together.attention(with_money=True) == ""

    def test_building_takes_80_hours(self):
        (_, building), _ = self.sums(building=80 * HOUR)
        assert building.earned == 6000
        assert building.used == 8000
        assert building.left == -2000
        assert building.left_minutes == -20 * HOUR

    def test_the_rest_of_a_fixed_price_is_earned_when_the_budget_is_finished(self):
        (design, building), together = self.sums(state="finished")
        assert (building.used, building.earned) == (3000, 6000)
        assert design.earned == 1000
        assert together.earned == 7000


class TestRounding:
    def test_the_web_app_writes_amounts_with_the_same_digits(self):
        helper = Path(__file__).parents[6] / "apps/web/helpers/currency.helper.ts"
        if not helper.exists():
            pytest.skip("Only the API is here")
        listed = helper.read_text().split("NO_CENTS = new Set(", 1)[1].split(");", 1)[0]
        assert set(re.findall(r'"([A-Z]{3})"', listed)) == NO_CENTS

    def test_thirds_of_hours_add_up_and_the_last_part_takes_the_leftover_cent(self):
        sums = _sums(quantity=40, price=100, worked=60)
        assert sums.used == Decimal("100.00")
        assert sums.share_out([20, 20, 20]) == [Decimal("33.33"), Decimal("33.33"), Decimal("33.34")]

    def test_every_part_stays_within_a_cent_however_many_there_are(self):
        sums = _sums(quantity=400, price=100, worked=500 * 20)
        parts = sums.share_out([20] * 500)
        assert sum(parts) == sums.used == Decimal("16666.67")
        assert set(parts) == {Decimal("33.33"), Decimal("33.34")}

    def test_a_currency_without_cents(self):
        sums = _sums(budget=_budget("JPY"), quantity=10, price=8500, worked=7 * 20)
        assert sums.used == 19833
        parts = sums.share_out([20] * 7)
        assert sum(parts) == 19833
        assert all(part == part.to_integral_value() for part in parts)

    def test_time_that_is_not_billed_gets_nothing_of_the_leftover(self):
        sums = _sums(quantity=40, price=100, worked=80, billed=60)
        assert sums.share_out([20, 20, 20, 0])[-1] == 0

    def test_each_line_is_rounded_before_they_are_added(self):
        budget = _budget()
        lines = [
            LineSums(_line(budget, quantity=10, price="0.99"), worked=20, billed=20, today=TODAY) for _ in range(3)
        ]
        # A third of 0.99 is 0.33, and three times that is what people add up by hand
        assert BudgetSums(budget, lines, TODAY).used == Decimal("0.99")
        assert round_money(Decimal("2.345"), "USD") == Decimal("2.35")
        assert round_money(Decimal("2.5"), "JPY") == 3


class TestHours:
    def test_days_with_a_discount(self):
        sums = _sums(unit="day", quantity=5, price=800, discount=10, worked=12 * HOUR)
        assert sums.total == 3600
        assert sums.used == 1080
        assert (sums.planned_minutes, sums.left_minutes) == (40 * HOUR, 28 * HOUR)

    def test_a_budget_with_shorter_days(self):
        budget = _budget(hours_per_day=Decimal("7.5"))
        sums = _sums(budget=budget, unit="day", quantity=2, price=750, worked=15 * HOUR)
        assert (sums.used, sums.left, sums.planned_minutes) == (1500, 0, 15 * HOUR)
        # What the workspace says today is for new budgets
        budget.workspace.hours_per_day = Decimal(6)
        assert _sums(budget=budget, unit="day", quantity=2, price=750, worked=15 * HOUR).used == 1500

    def test_a_ceiling_stops_the_billing_and_not_the_work(self):
        fields = {"quantity": 40, "price": 100, "worked": 50 * HOUR}
        capped = _sums(has_ceiling=True, **fields)
        assert _money(capped) == (4000, 5000, 4000)
        assert (capped.left, capped.given_away_minutes) == (-1000, 10 * HOUR)
        # The first hours are worth their price, and those past the ceiling nothing
        assert capped.share_out([30 * HOUR, 15 * HOUR, 5 * HOUR]) == [3000, 1000, 0]
        assert _money(_sums(**fields)) == (4000, 5000, 5000)
        assert _sums(**fields).given_away_minutes == 0

    def test_billed_hours_count_and_worked_ones_do_not(self):
        sums = _sums(quantity=10, price=100, worked=2 * HOUR, billed=90)
        assert (sums.used, sums.used_minutes, sums.left_minutes) == (150, 90, 510)

    def test_hours_as_we_go_have_no_total(self):
        sums = _sums(quantity=None, price=100, worked=3 * HOUR)
        assert (sums.total, sums.left, sums.planned_minutes, sums.left_minutes) == (None, None, None, None)
        assert (sums.used, sums.earned) == (300, 300)

    def test_without_a_price_an_hour_costs_what_the_client_usually_pays(self):
        sums = _sums(budget=_budget(rate=Decimal(90)), quantity=10, worked=HOUR)
        assert (*_money(sums), sums.left_minutes) == (900, 90, 90, 9 * HOUR)
        assert sums.share_out([20, 20, 20]) == [30, 30, 30]
        day = _sums(budget=_budget(rate=Decimal(90)), unit="day", quantity=2, discount=10, worked=8 * HOUR)
        assert _money(day) == (1296, 648, 648)
        # A price of zero is a price
        assert _sums(budget=_budget(rate=Decimal(90)), quantity=10, price=0, worked=HOUR).used == 0

    def test_without_any_price_only_the_hours_count(self):
        # A rate in dollars says nothing about euros
        for budget in (_budget(), _budget("EUR", rate=Decimal(90), client_currency="USD")):
            sums = _sums(budget=budget, quantity=10, worked=HOUR)
            assert (*_money(sums), sums.left_minutes) == (0, 0, 0, 9 * HOUR)

    def test_a_new_line_starts_with_the_clients_hourly_rate(self):
        budget = _budget(rate=Decimal(90))
        assert [usual_price(budget, unit) for unit in ("hour", "day", "piece")] == [90, 720, None]
        assert usual_price(_budget("EUR", rate=Decimal(90), client_currency="USD"), "hour") is None
        assert usual_price(_budget(), "hour") is None

    @pytest.mark.parametrize(
        "quantity, minutes, total",
        [
            # Rounded up to whole minutes, and rounded down
            *[("33.33", 2000, "3333.00"), ("0.33", 20, "33.00")],
            *[("1.67", 100, "167.00"), ("0.34", 20, "34.00"), ("2.67", 160, "267.00")],
        ],
    )
    @pytest.mark.parametrize("has_ceiling", [True, False])
    def test_a_line_that_is_exactly_full_is_not_over(self, quantity, minutes, total, has_ceiling):
        budget = _budget()
        fields = {"budget": budget, "quantity": quantity, "price": 100, "has_ceiling": has_ceiling}
        sums = _sums(worked=minutes, **fields)
        assert (sums.left_minutes, sums.left, sums.used) == (0, 0, Decimal(total))
        assert BudgetSums(budget, [sums], TODAY).attention(with_money=True) == "nearly"
        assert sum(sums.share_out([minutes - 7, 7])) == Decimal(total)
        # A minute more is over, and an hour still costs what was agreed
        assert _sums(worked=minutes + 1, **fields).left < 0
        assert _sums(worked=10, **fields).used == Decimal("16.67")

    def test_a_line_shorter_than_half_a_minute_costs_nothing_before_it_is_worked(self):
        assert _sums(quantity="0.005", price=100, worked=0).used == 0


class TestLinesWithAndWithoutATotal:
    def test_total_less_what_is_used_of_it_is_left(self):
        budget = _budget()
        lines = [
            LineSums(
                _line(budget, billing="fixed", unit="piece", quantity=1, price=10000, planned_minutes=100 * HOUR),
                *(40 * HOUR, 40 * HOUR, TODAY),
            ),
            LineSums(_line(budget, price=100), 50 * HOUR, 50 * HOUR, TODAY),
        ]
        sums = BudgetSums(budget, lines, TODAY)
        assert (sums.total, sums.used, sums.left) == (10000, 9000, 6000)
        assert (sums.used_of_total, sums.used_open) == (4000, 5000)
        assert (sums.planned_minutes, sums.used_minutes, sums.left_minutes) == (100 * HOUR, 90 * HOUR, 60 * HOUR)
        assert (sums.used_of_planned_minutes, sums.used_open_minutes) == (40 * HOUR, 50 * HOUR)

    def test_a_price_without_planned_hours_has_a_total_and_no_plan(self):
        budget = _budget(starts_on=date(2026, 12, 1), ends_on=date(2026, 12, 30))
        fixed = LineSums(_line(budget, billing="fixed", unit="piece", quantity=1, price=3000), 60, 60, TODAY)
        sums = BudgetSums(budget, [fixed], TODAY)
        assert (sums.used_of_total, sums.used_open) == (1500, 0)
        assert (sums.used_of_planned_minutes, sums.used_open_minutes) == (0, 60)


class TestOtherLines:
    def test_a_fixed_price_without_planned_hours_is_earned_day_by_day(self):
        dates = {"starts_on": date(2026, 12, 1), "ends_on": date(2026, 12, 30)}
        fixed = {"billing": "fixed", "unit": "piece", "quantity": 1, "price": 3000, "worked": 5 * HOUR}
        assert _sums(budget=_budget(**dates), **fixed).earned == 1500
        assert _sums(budget=_budget(**dates), **fixed, today=date(2026, 11, 1)).earned == 0
        assert _sums(budget=_budget(**dates), **fixed, today=date(2027, 2, 1)).earned == 3000
        assert _sums(budget=_budget(), **fixed).earned == 0
        assert _sums(budget=_budget(state="finished"), **fixed).earned == 3000
        # What's earned is shared out over the hours
        assert _sums(budget=_budget(**dates), **fixed).share_out([60, 240]) == [300, 1200]

    def test_a_cost_only_has_a_plan_so_far(self):
        cost = _sums(billing="cost", unit="piece", quantity=2, price=250, worked=HOUR)
        assert (*_money(cost), cost.left) == (500, 0, 0, 500)
        assert cost.share_out([60]) == [0]

    def test_work_that_is_not_billed_shows_hours_and_no_amount(self):
        sums = _sums(billing="not_billed", quantity=10, price=100, worked=4 * HOUR, billed=0)
        assert _money(sums) == (0, 0, 0)
        assert (sums.used_minutes, sums.left_minutes) == (4 * HOUR, 6 * HOUR)


class TestAttention:
    def attention(self, worked, with_money=True, today=TODAY, line=None, **fields):
        budget = _budget(**fields)
        sums = LineSums(_line(budget, **(line or {"quantity": 10, "price": 100})), worked, worked, today)
        return BudgetSums(budget, [sums], today).attention(with_money)

    def test_over_nearly_used_up_and_past_its_end(self):
        assert self.attention(11 * HOUR) == "over"
        assert self.attention(8 * HOUR) == "nearly"
        assert self.attention(7 * HOUR) == ""
        assert self.attention(HOUR, ends_on=TODAY - timedelta(days=1)) == "past_end"
        assert self.attention(HOUR, ends_on=TODAY) == ""
        assert self.attention(11 * HOUR, state="finished") == ""

    def test_amounts_never_show_through_for_people_without_them(self):
        budget = _budget()
        lines = [
            LineSums(_line(budget, quantity=1, price=1000), 2 * HOUR, 2 * HOUR, TODAY),
            LineSums(_line(budget, quantity=9, price=10), 0, 0, TODAY),
        ]
        sums = BudgetSums(budget, lines, TODAY)
        assert (sums.attention(with_money=True), sums.attention(with_money=False)) == ("over", "")


class TestExpenses:
    """Without tax, plus the markup, rounded once."""

    @pytest.mark.parametrize(
        ("amount", "tax", "markup", "currency", "net", "billed"),
        [
            ("500", "0", "20", "USD", "500.00", "600.00"),
            ("121", "21", "10", "EUR", "100.00", "110.00"),
            ("33.33", "0", "15", "USD", "33.33", "38.33"),
            ("999", "0", "12.5", "JPY", "999", "1124"),
            # $108 with $8 tax, and someone typed what it came to in euros
            ("92.40", "0", "20", "EUR", "92.40", "110.88"),
        ],
    )
    def test_what_the_client_pays(self, amount, tax, markup, currency, net, billed):
        came_to = net_of(Decimal(amount), Decimal(tax), currency)
        assert str(came_to) == net
        assert str(billed_of(came_to, Decimal(markup), "client", currency)) == billed

    @pytest.mark.parametrize("payer", ["included", "us"])
    def test_only_what_the_client_pays_is_billed(self, payer):
        assert billed_of(Decimal(500), Decimal(20), payer, "USD") == 0

    def _cost(self, budget=None, billed=600, net=500, **fields):
        line = _line(budget, **{"billing": "cost", "quantity": 1, "unit": "piece", "price": 800, **fields})
        return LineSums(line, 120, 120, TODAY, expenses=ExpenseSums(Decimal(billed), Decimal(net)))

    def test_a_cost_line_uses_what_its_expenses_bill(self):
        sums = self._cost()
        assert (sums.total, sums.used, sums.earned, sums.left) == (800, 600, 600, 200)

    def test_time_on_a_cost_line_is_worth_nothing(self):
        assert self._cost().share_out([60, 60]) == [0, 0]

    def test_an_expense_of_our_own_changes_nothing_on_an_hours_line(self):
        line = _line(quantity=10, price=100)
        sums = LineSums(line, 60, 60, TODAY, expenses=ExpenseSums(Decimal(0), Decimal(50)))
        assert _money(sums) == (1000, 100, 100)

    def test_expenses_without_a_line_count_in_the_budget(self):
        budget = _budget()
        lines = [LineSums(_line(budget, quantity=10, price=100), 60, 60, TODAY)]
        before = BudgetSums(budget, lines, TODAY)
        sums = BudgetSums(budget, lines, TODAY, off_lines=ExpenseSums(Decimal(110), Decimal(100)))
        assert (sums.used - before.used, sums.earned - before.earned) == (110, 110)
        assert (sums.total, sums.left, sums.used_of_total, sums.used_open) == (1000, 900, 100, 110)

    def test_a_cost_line_over_its_plan_needs_a_look_with_money(self):
        sums = BudgetSums(_budget(), [self._cost(price=500)], TODAY)
        assert (sums.attention(with_money=True), sums.attention(with_money=False)) == ("over", "")

    @pytest.mark.parametrize("fields", [{}, {"planned_minutes": 100 * HOUR}])
    def test_a_full_cost_line_is_not_nearly(self, fields):
        assert BudgetSums(_budget(), [self._cost(price=600, **fields)], TODAY).attention(with_money=True) == ""


def test_a_missing_cost_never_passes_for_zero():
    budget = _budget()
    line = LineSums(_line(budget, quantity=10, price=100), 60, 60, TODAY)
    for sums in (line, BudgetSums(budget, [line], TODAY)):
        for name in ("cost", "people_cost", "other_costs", "profit", "margin"):
            with pytest.raises(RuntimeError, match="Load the cost first"):
                getattr(sums, name)


class TestPace:
    def test_the_day_the_hours_run_out(self):
        days = [(TODAY - timedelta(days=back), 60) for back in range(28)]
        assert runs_out_on(days, left_minutes=10 * 60, today=TODAY) == TODAY + timedelta(days=10)
        # Two weeks of time are needed to say something about the next ones
        assert runs_out_on(days[:10], left_minutes=600, today=TODAY) is None
        assert runs_out_on(days, left_minutes=0, today=TODAY) is None
        assert runs_out_on([], left_minutes=600, today=TODAY) is None
        # Nobody worked on it for a month
        assert runs_out_on([(TODAY - timedelta(days=60), 60)], left_minutes=600, today=TODAY) is None

    def test_use_per_week_next_to_an_even_pace(self):
        budget = _budget(starts_on=date(2026, 12, 1), ends_on=date(2026, 12, 28))
        assert pace_per_week(budget, planned_minutes=40 * HOUR) == 10 * HOUR
        assert pace_per_week(_budget(), planned_minutes=40 * HOUR) is None
        days = [(date(2026, 12, 2), 60), (date(2026, 12, 6), 30), (date(2026, 12, 14), 45)]
        assert use_per_week(days, TODAY, week_start=1) == [
            {"start": date(2026, 11, 30), "minutes": 90},
            {"start": date(2026, 12, 7), "minutes": 0},
            {"start": date(2026, 12, 14), "minutes": 45},
        ]
        assert use_per_week(days, TODAY, week_start=0)[0] == {"start": date(2026, 11, 29), "minutes": 60}
        assert use_per_week([], TODAY, week_start=1) == []
