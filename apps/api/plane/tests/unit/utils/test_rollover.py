# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""The hours and money of a retainer, month by month. Only the last class needs the database."""

from calendar import monthrange
from datetime import date
from decimal import Decimal

import pytest
from django.db.models import Q

from plane.db.models import (
    Budget,
    BudgetPeriod,
    BudgetState,
    ClientCompany,
    Expense,
    Issue,
    Service,
    ServicePeriod,
    TimeEntry,
    Workspace,
)
from plane.tests.factories import ProjectFactory, UserFactory, WorkspaceFactory
from plane.utils.budget import budget_sums, line_worths
from plane.utils.budget_periods import MonthSums, PeriodSums, line_months, retainer_periods, shown_period
from plane.utils.expense_sums import ExpenseSums
from plane.utils.rollover import Terms, carry_on

HOUR = 60
LATER = date(2027, 6, 1)


def hours(used, own=40, unused="end", lasts=None, extra="given_away", corrected=()):
    """The hours of each month. ``own`` is one number, or one for each month."""
    owns = own if isinstance(own, (list, tuple)) else [own] * len(used)
    corrected = dict(corrected)
    return carry_on(
        [
            Terms(
                own=owns[index] * HOUR,
                used=minutes * HOUR,
                unused=unused,
                lasts=lasts,
                extra=extra,
                corrected=corrected.get(index),
            )
            for index, minutes in enumerate(used)
        ]
    )


def available(months):
    return [month.available / HOUR for month in months]


@pytest.mark.unit
class TestHoursThatRollOver:
    def test_the_example_in_the_spec(self):
        june, july, august = months = hours([30, 55, 0], unused="roll_over", extra="from_next")
        assert available(months) == [40, 50, 35]
        assert (june.sources, july.sources, august.sources) == ((), ((0, 10 * HOUR),), ((1, -5 * HOUR),))
        assert (july.own, july.rolled, july.extra) == (40 * HOUR, 10 * HOUR, 5 * HOUR)
        assert (august.own, august.rolled, august.worked_out) == (40 * HOUR, -5 * HOUR, -5 * HOUR)

    @pytest.mark.parametrize(
        ("june", "expected"), [(35, [40, 45, 30]), (45, [40, 35, 20])], ids=["35 in June", "45 in June"]
    )
    def test_june_changed_in_august(self, june, expected):
        assert available(hours([june, 55, 0], unused="roll_over", extra="from_next")) == expected

    def test_extra_hours_that_are_given_away(self):
        months = hours([30, 55, 0], unused="roll_over")
        assert available(months) == [40, 50, 40]
        assert months[1].extra == 5 * HOUR

    def test_hours_that_end(self):
        months = hours([30, 55, 0])
        assert available(months) == [40, 40, 40]
        assert months[1].extra == 15 * HOUR

    @pytest.mark.parametrize(("by_hand", "expected"), [(4, [40, 44, 84]), (-4, [40, 36, 76])])
    def test_a_correction_by_hand(self, by_hand, expected):
        months = hours([30, 0, 0], unused="roll_over", corrected={1: by_hand * HOUR})
        assert available(months) == expected
        assert (months[1].rolled, months[1].worked_out) == (by_hand * HOUR, 10 * HOUR)

    def test_a_correction_to_nothing_is_a_correction_too(self):
        months = hours([30, 0], unused="roll_over", corrected={1: 0})
        assert (available(months), months[1].sources) == ([40, 40], ())

    def test_a_correction_in_the_very_first_month(self):
        (june,) = hours([0], unused="roll_over", corrected={0: 12 * HOUR})
        assert (june.available, june.worked_out, june.sources) == (52 * HOUR, 0, ((-1, 12 * HOUR),))

    def test_more_hours_from_july(self):
        assert available(hours([30, 0, 0], own=[40, 50, 50], unused="roll_over")) == [40, 60, 110]

    @pytest.mark.parametrize(
        ("lasts", "expected"),
        [(1, [80, 80, 80]), (2, [85, 120, 120]), (3, [85, 125, 160]), (None, [85, 125, 165])],
        ids=["one month", "two months", "three months", "no end"],
    )
    def test_how_long_hours_last(self, lasts, expected):
        unused = "roll_over_for" if lasts else "roll_over"
        assert available(hours([30, 5, 0, 0, 0], unused=unused, lasts=lasts))[2:] == expected

    def test_more_taken_than_a_month_has(self):
        rules = {"own": 10, "extra": "from_next"}
        assert available(hours([35, 0, 0, 0], **rules)) == [10, 0, 0, 5]
        assert available(hours([35, 4, 0, 0], **rules)) == [10, 0, 0, 1]

    def test_a_pause_does_not_use_up_hours(self):
        # July and August were skipped, so September is the month after June
        assert available(hours([30, 0], unused="roll_over_for", lasts=1)) == [40, 50]


def _budget(currency="USD", hours_per_day=8, rate=None, **fields):
    workspace = Workspace(currency="USD")
    client = ClientCompany(workspace=workspace, currency=currency, hourly_rate=rate)
    return Budget(
        **{"kind": "retainer", "every": "month", "workspace": workspace, "client": client},
        **{"currency": currency, "hours_per_day": hours_per_day, **fields},
    )


def _months(used, today, start=date(2026, 6, 1), rows=None, budget=None, **fields):
    """One line over the months from ``start``. ``used`` are hours, and ``rows`` what is different in a month."""
    values = {"billing": "hours", "unit": "hour", "quantity": 40, "price": 100, **fields}
    line = Service(budget=budget or _budget(), name="Design", **values)
    periods, minutes = [], {}
    for index, worked in enumerate(used):
        year, month = start.year + (start.month - 1 + index) // 12, (start.month - 1 + index) % 12 + 1
        first = start if index == 0 else date(year, month, 1)
        period = BudgetPeriod(
            budget=line.budget, starts_on=first, ends_on=date(year, month, monthrange(year, month)[1])
        )
        terms = {
            **{"quantity": line.quantity, "price": line.price, "discount": line.discount},
            **{"unused": line.unused, "unused_lasts": line.unused_lasts, "extra": line.extra},
            **(rows or {}).get(index, {}),
        }
        for name in ("quantity", "price", "discount"):
            terms[name] = None if terms[name] is None else Decimal(str(terms[name]))
        periods.append(ServicePeriod(service=line, period=period, **terms))
        minutes[period.id] = (round(worked * HOUR),) * 3
    return line_months(periods, minutes, today)


@pytest.mark.unit
class TestTheMoneyOfAMonth:
    @pytest.mark.parametrize(("day", "earned"), [(10, "1333.33"), (30, "4000.00")])
    def test_a_fee_is_earned_by_the_day(self, day, earned):
        (june,) = _months([12], date(2026, 6, day))
        assert (june.fee, june.total, june.earned, june.used) == (4000, 4000, Decimal(earned), Decimal(earned))

    def test_other_months_and_currencies(self):
        (february,) = _months([0], date(2027, 2, 9), start=date(2027, 2, 1), price=25)
        assert february.earned == Decimal("321.43")
        (december,) = _months(
            [0], date(2026, 12, 10), start=date(2026, 12, 1), budget=_budget("JPY"), quantity=10, price=10000
        )
        assert december.earned == 32258

    def test_a_first_month_that_starts_halfway(self):
        half = date(2026, 6, 15)
        (full,) = _months([0], date(2026, 6, 20), start=half)
        assert (full.fee, full.earned) == (4000, 1500)
        (by_day,) = _months([0], date(2026, 6, 20), start=half, rows={0: {"quantity": "21.33"}})
        assert (by_day.own_minutes, by_day.fee, by_day.earned) == (1280, 2133, Decimal("799.88"))

    def test_nothing_is_earned_before_the_first_day(self):
        july = _months([0, 0], date(2026, 6, 10))[1]
        assert (july.fee, july.earned, july.left) == (4000, 0, 4000)

    def test_hours_over_the_limit(self):
        for extra, earned, amount in (("billed", 4500, 500), ("given_away", 4000, 0), ("from_next", 4000, 0)):
            july = _months([30, 55], LATER, unused="roll_over", extra=extra)[1]
            assert (july.extra_minutes, july.extra, july.earned) == (5 * HOUR, amount, earned), extra
            assert (july.planned_minutes, july.left_minutes) == (50 * HOUR, -5 * HOUR)
            assert july.given_away_minutes == (5 * HOUR if extra == "given_away" else 0)

    def test_a_line_in_days(self):
        (june,) = _months([44], LATER, unit="day", quantity=5, price=800, extra="billed")
        assert (june.fee, june.extra) == (4000, 400)

    def test_a_price_change_leaves_may_as_it_was(self):
        may, june = _months([40, 0], LATER, start=date(2026, 5, 1), rows={1: {"quantity": 50, "price": 110}})
        assert (may.fee, june.fee) == (4000, 5500)

    def test_a_new_client_rate_leaves_open_months(self):
        # The rate in each month is what it was when the month opened, whatever the client pays now
        budget = _budget(rate=100)
        june, july, no_rate = _months(
            [0, 0, 0], LATER, budget=budget, price=None, rows={0: {"price": 90}, 1: {"price": 100}}
        )
        assert (june.fee, july.fee, no_rate.fee) == (3600, 4000, 0)

    def test_a_cost_line_earns_nothing_by_the_day(self):
        (june,) = _months([0], LATER, billing="cost", unit="piece", quantity=1, price=800)
        assert (june.fee, june.earned, june.used) == (800, 0, 0)

    def test_the_fee_of_a_month_leaves_costs_out(self):
        budget = _budget()
        (design,) = _months([0], LATER, budget=budget)
        (photos,) = _months([0], LATER, budget=budget, billing="cost", unit="piece", quantity=1, price=800)
        june = MonthSums(budget, [design, photos], LATER, period=design.period)
        assert (june.fee, june.total, photos.fee) == (4000, 4800, 800)

    def test_a_cost_line_over_its_plan_needs_a_look(self):
        budget, today = _budget(), date(2026, 6, 20)
        (photos,) = _months([0], today, budget=budget, billing="cost", unit="piece", quantity=1, price=500)
        over = PeriodSums(
            photos.line, today=today, period=photos.period, row=photos.row, expenses=ExpenseSums(600, 500)
        )
        month = MonthSums(budget, [over], today, period=photos.period)
        assert (month.attention(with_money=True), month.attention(with_money=False)) == ("over", "")
        assert over.share_out([60, 60]) == [0, 0]

    def test_a_fixed_fee_and_work_that_is_included(self):
        (hosting,) = _months([3], date(2026, 6, 15), billing="fixed", unit="piece", quantity=1, price=200)
        assert (hosting.fee, hosting.earned, hosting.extra_minutes, hosting.rolled_minutes) == (200, 100, 0, 0)
        (calls,) = _months([3], LATER, billing="not_billed", quantity=2, extra="billed")
        assert (calls.fee, calls.earned, calls.used_minutes, calls.planned_minutes) == (0, 0, 3 * HOUR, 2 * HOUR)

    def test_a_month_that_began_in_a_finished_budget_earned_its_fee(self):
        june, july = _months([0, 0], date(2026, 6, 10), budget=_budget(state=BudgetState.FINISHED))
        assert (june.earned, july.earned) == (4000, 0)

    def test_only_approved_extra_hours_are_billed(self):
        # 55 worked, 52 of them approved: two are extra so far. The bar still counts them all
        line = Service(budget=_budget(), billing="hours", unit="hour", quantity=Decimal(50), extra="billed")
        period = BudgetPeriod(budget=line.budget, starts_on=date(2026, 7, 1), ends_on=date(2026, 7, 31))
        row = ServicePeriod(service=line, period=period, quantity=Decimal(50), price=Decimal(80), extra="billed")
        (july,) = line_months([row], {period.id: (55 * HOUR, 55 * HOUR, 52 * HOUR)}, LATER)
        assert (july.extra_minutes, july.extra, july.earned) == (5 * HOUR, 160, 4160)


@pytest.mark.unit
class TestWhatEachEntryIsWorth:
    ENTRIES = [30 * HOUR, 15 * HOUR, 10 * HOUR]

    @pytest.mark.parametrize(("extra", "worth"), [("billed", [2400, 1200, 900]), ("given_away", [2400, 1200, 400])])
    def test_parts_add_up_to_what_the_line_earned(self, extra, worth):
        july = _months([30, 55], LATER, unused="roll_over", extra=extra)[1]
        parts = july.share_out(self.ENTRIES)
        assert parts == worth
        assert sum(parts) == july.earned

    def test_thirds_of_a_fee(self):
        (june,) = _months([1], LATER)
        assert june.share_out([20, 20, 20]) == [Decimal("1333.33"), Decimal("1333.33"), Decimal("1333.34")]

    def test_a_currency_without_cents(self):
        (june,) = _months([1], LATER, budget=_budget("JPY"), quantity=1, price=10000)
        parts = june.share_out([20, 20, 20])
        assert parts == [3333, 3333, 3334]

    @pytest.mark.parametrize("extra", ["billed", "from_next"])
    def test_a_month_with_nothing_available(self, extra):
        # June took everything July had
        july = _months([80, 10], LATER, rows={0: {"extra": "from_next"}, 1: {"extra": extra}})[1]
        assert july.planned_minutes == 0
        parts = july.share_out([6 * HOUR, 4 * HOUR])
        assert sum(parts) == july.earned == (5000 if extra == "billed" else 4000)


@pytest.mark.unit
class TestTheMonthThatIsShown:
    def _sums(self, *starts):
        periods = [BudgetPeriod(starts_on=day, ends_on=date(day.year, day.month, 28)) for day in starts]
        return [MonthSums(_budget(), [], LATER, period=period) for period in periods]

    def test_today_or_the_last_that_began_or_the_first_to_come(self):
        months = self._sums(date(2026, 6, 1), date(2026, 7, 1), date(2026, 10, 1))
        for day, expected in ((date(2026, 7, 5), 1), (date(2026, 9, 5), 1), (date(2026, 5, 1), 0)):
            assert shown_period(months, day) is months[expected]
        assert shown_period([], LATER) is None


@pytest.mark.unit
class TestAttention:
    def _attention(self, used, **budget):
        (line,) = _months([used], date(2026, 6, 20), budget=_budget(**budget))
        return MonthSums(line.budget, [line], date(2026, 6, 20), period=line.period).attention(with_money=True)

    def test_a_retainer_only_looks_at_hours(self):
        assert [self._attention(used) for used in (31, 32, 40, 41)] == ["", "nearly", "nearly", "over"]

    def test_from_the_percentage_of_the_budget(self):
        assert [self._attention(used, warn_first=50) for used in (19, 20)] == ["", "nearly"]


@pytest.mark.unit
@pytest.mark.django_db
class TestFromTheDatabase:
    @pytest.fixture
    def make(self):
        user = UserFactory()
        workspace = WorkspaceFactory(owner=user)
        project = ProjectFactory(workspace=workspace)
        issue = Issue.objects.create(name="Homepage", project=project, workspace=workspace)
        client = ClientCompany.objects.create(workspace=workspace, name="Bakery", hourly_rate=100)

        def make(number, used=(30, 55, 0), kind="retainer", **line_fields):
            fields = {"kind": kind, "every": "month" if kind == "retainer" else "", "starts_on": date(2026, 6, 1)}
            budget = Budget.objects.create(
                workspace=workspace, client=client, currency="USD", number=f"BUD-{number}", name="Care plan", **fields
            )
            terms = {"unused": "roll_over", "extra": "from_next", **line_fields}
            line = Service.objects.create(budget=budget, name="Design", quantity=40, price=100, **terms)
            # How it's billed is the same in every month
            terms = {name: value for name, value in terms.items() if name not in ("billing", "unit")}
            for month, minutes in enumerate(used, start=6):
                if kind == "retainer":
                    last = monthrange(2026, month)[1]
                    dates = {"starts_on": date(2026, month, 1), "ends_on": date(2026, month, last)}
                    period = BudgetPeriod.objects.create(budget=budget, **dates)
                    ServicePeriod.objects.create(service=line, period=period, quantity=40, price=100, **terms)
                if minutes:
                    TimeEntry.objects.create(
                        **{"project": project, "issue": issue, "user": user, "service": line},
                        **{"date": date(2026, month, 10), "minutes": minutes * HOUR},
                    )
            return budget

        return make

    def test_the_months_with_their_time(self, make):
        budget = make(1)
        months = retainer_periods([budget], date(2026, 8, 5))[budget.id]
        assert [month.period.starts_on.month for month in months] == [6, 7, 8]
        assert [(month.planned_minutes // HOUR, month.used_minutes // HOUR) for month in months] == [
            (40, 30),
            (50, 55),
            (35, 0),
        ]
        shown = budget_sums([budget], date(2026, 8, 5))[budget.id]
        assert (shown.period.starts_on, shown.planned_minutes) == (date(2026, 8, 1), 35 * HOUR)

    def test_a_skipped_month_and_what_was_deleted_are_left_out(self, make):
        budget = make(1, used=(30, 0, 0))
        july = budget.periods.get(starts_on=date(2026, 7, 1))
        BudgetPeriod.objects.filter(pk=july.pk).update(state="skipped")
        months = retainer_periods([budget], date(2026, 8, 5))[budget.id]
        assert [(month.period.starts_on.month, month.planned_minutes // HOUR) for month in months] == [(6, 40), (8, 50)]
        # Rows that belong to a deleted line follow it later, so they're left out by themselves
        Service.objects.filter(budget=budget).update(deleted_at="2026-08-01T00:00Z")
        assert [month.lines for month in retainer_periods([budget], date(2026, 8, 5))[budget.id]] == [[], []]

    def test_a_retainer_without_months(self, make):
        budget = make(1, used=())
        sums = budget_sums([budget], date(2026, 8, 5))[budget.id]
        assert (sums.period, sums.total, sums.used_minutes) == (None, None, 0)
        assert [line.line.name for line in sums.absent] == ["Design"]

    def test_ten_budgets_take_as_many_queries_as_one(self, make, django_assert_num_queries):
        today = date(2026, 8, 5)
        retainers = [make(number) for number in range(10)]
        one_offs = [make(number, kind="one_off") for number in range(10, 14)]
        for budgets, queries in ((retainers[:1], 6), (retainers, 6), (retainers + one_offs, 7)):
            with django_assert_num_queries(queries):
                sums = budget_sums(budgets, today)
            assert {sums[budget.id].used_minutes // HOUR for budget in budgets} <= {0, 85}
        for budgets in (one_offs[:1], one_offs):
            with django_assert_num_queries(4):
                budget_sums(budgets, today)
        with django_assert_num_queries(5):
            retainer_periods(retainers, today)

    def _spend(self, budget, line, day, amount, **fields):
        fields = {"payer": "client", "billable_amount": amount, "currency": "USD", "text": "Photos", **fields}
        return Expense.objects.create(
            **{"workspace": budget.workspace, "budget": budget, "service": line, "date": day, **fields},
            **{"number": f"EXP-{Expense.all_objects.count()}", "amount": amount, "net_amount": amount},
        )

    def test_expenses_count_in_the_month_of_their_day(self, make):
        budget = make(1, used=(0, 0, 0), billing="cost", unit="piece")
        line = budget.services.get()
        self._spend(budget, line, date(2026, 7, 10), 600)
        self._spend(budget, line, date(2026, 8, 2), 100)
        self._spend(budget, None, date(2026, 8, 31), 7)
        # Never by the day, as a fee is
        for today in (date(2026, 8, 2), date(2026, 8, 20), LATER):
            june, july, august = retainer_periods([budget], today)[budget.id]
            assert (june.earned, july.earned, august.earned) == (0, 600, 107)
            assert (july.used, july.left, july.lines[0].earned) == (600, 3400, 600)
        shown = budget_sums([budget], date(2026, 8, 2))[budget.id]
        assert (shown.earned, shown.off_lines.billed) == (107, 7)

    def test_expenses_of_a_one_off_budget(self, make):
        budget = make(1, used=(0,), kind="one_off", billing="cost", unit="piece")
        line = budget.services.get()
        for own, amount in ((line, 600), (line, 50), (None, 7)):
            self._spend(budget, own, date(2020, 1, 1), amount)
        self._spend(budget, line, date(2026, 6, 1), 1000).delete()
        self._spend(budget, line, date(2026, 6, 1), 30, payer="us", billable_amount=0)
        sums = budget_sums([budget], date(2026, 8, 5))[budget.id]
        assert (sums.earned, sums.lines[0].earned, sums.lines[0].expenses.net) == (657, 650, 680)

    def test_worths_by_month(self, make):
        budget = make(1, extra="billed")
        line = budget.services.get()
        outside = TimeEntry.objects.filter(service=line).first()
        TimeEntry.objects.create(
            **{"project": outside.project, "issue": outside.issue, "user": outside.user, "service": line},
            **{"date": date(2026, 5, 31), "minutes": 60},
        )
        worths = line_worths([line.id], date(2026, 12, 1))
        by_day = {entry.date.month: worths[entry.id] for entry in TimeEntry.objects.filter(service=line)}
        assert by_day == {5: ("USD", 0), 6: ("USD", 4000), 7: ("USD", 4500)}

    def test_which_time_counts_can_be_narrowed(self, make):
        budget = make(1)
        sums = retainer_periods([budget], date(2026, 8, 5), entries=Q(date__month=7))[budget.id]
        assert [month.used_minutes // HOUR for month in sums] == [0, 55, 0]
