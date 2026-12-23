# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""A budget that runs by the month: when months open and close, where time lands, and changing the terms."""

from datetime import date
from decimal import Decimal
from threading import Thread

import pytest
from django.db import connections, transaction
from django.utils import timezone
from freezegun import freeze_time

from plane.bgtasks.budget_task import run_retainers
from plane.db.models import Budget, BudgetPeriod, Service, TimeEntry
from plane.tests.contract.app.budget.conftest import HOUR
from plane.utils import budget_periods
from plane.utils.budget_periods import arrange_periods, first_terms, period_of, today_in
from plane.utils.modules import turn_off, turn_on

pytestmark = [pytest.mark.contract, pytest.mark.django_db]

# Every month that wasn't skipped
RAN = ("open", "closed")


@pytest.fixture
def retainer(ws, web, bakery):
    """A care plan of 40 hours a month, straight in the database."""

    def make(starts_on=date(2026, 6, 1), line=None, **fields):
        fields = {"kind": "retainer", "every": "month", "project": web, **fields}
        number = f"BUD-{Budget.objects.count() + 1:04}"
        budget = Budget.objects.create(
            workspace=ws, client=bakery, name="Care plan", number=number, currency="USD", starts_on=starts_on, **fields
        )
        Service.objects.create(budget=budget, name="Design", **{"quantity": 40, "price": 100, **(line or {})})
        arrange(budget)
        return budget

    return make


def arrange(budget, **options):
    with transaction.atomic():
        arrange_periods(budget, **options)


def months(budget, *states):
    """The months of a budget that are in one of these states, as numbers."""
    periods = BudgetPeriod.objects.filter(budget=budget).order_by("starts_on")
    return [period.starts_on.month for period in periods if not states or period.state in states]


def change(budget, **fields):
    Budget.objects.filter(pk=budget.pk).update(**fields)
    budget.refresh_from_db()
    arrange(budget)


def log(item, budget, day, hours=1):
    return TimeEntry.objects.create(
        **{"project": item.project, "issue": item, "user": budget.workspace.owner, "service": budget.services.first()},
        **{"date": day, "minutes": hours * HOUR},
    )


class TestTheCalendar:
    @pytest.mark.parametrize(
        ("every", "first", "last"),
        [
            ("week", date(2026, 6, 15), date(2026, 6, 21)),
            ("month", date(2026, 6, 1), date(2026, 6, 30)),
            ("quarter", date(2026, 4, 1), date(2026, 6, 30)),
            ("year", date(2026, 1, 1), date(2026, 12, 31)),
        ],
    )
    def test_weeks_months_quarters_and_years(self, every, first, last):
        assert period_of(date(2026, 6, 17), every) == (first, last)
        assert period_of(first, every) == period_of(last, every) == (first, last)

    def test_first_month_by_the_day(self, retainer):
        hours = first_terms(Decimal(40), Decimal(100), "hour", date(2026, 6, 15), "month")
        assert hours == (Decimal("21.33"), Decimal("2133"))
        quantity, fee = first_terms(Decimal(1), Decimal(200), "piece", date(2026, 6, 15), "month")
        assert (quantity, round(fee, 2)) == (1, Decimal("106.67"))
        with freeze_time("2026-07-05"):
            budget = retainer(starts_on=date(2026, 6, 15), is_first_by_day=True)
            in_full = retainer(starts_on=date(2026, 6, 15))
        june, july = budget.periods.all()
        assert (june.starts_on, june.ends_on) == (date(2026, 6, 15), date(2026, 6, 30))
        assert [period.lines.get().quantity for period in (june, july)] == [Decimal("21.33"), 40]
        assert [period.lines.get().quantity for period in in_full.periods.all()] == [40, 40]


class TestMonthsOpen:
    def test_midnight_is_the_workspaces(self, ws, retainer):
        ws.timezone = "America/New_York"
        ws.save()
        with freeze_time("2026-06-20"):
            budget = retainer()
        with freeze_time("2026-07-01T03:59:00Z"):
            assert today_in(ws) == date(2026, 6, 30)
            run_retainers()
            assert months(budget) == [6]
        with freeze_time("2026-07-01T04:00:00Z"):
            run_retainers()
            assert months(budget) == [6, 7]

    def test_twice_or_after_a_day_of_downtime(self, retainer):
        with freeze_time("2026-06-20"):
            budget = retainer()
            run_retainers()
        with freeze_time("2026-09-02"):
            run_retainers()
            run_retainers()
        assert months(budget) == [6, 7, 8, 9]
        assert {period.lines.count() for period in budget.periods.all()} == {1}

    def test_no_first_day_no_months(self, retainer):
        budget = retainer(starts_on=None)
        run_retainers()
        assert months(budget) == []

    def test_a_one_off_budget_has_none(self, retainer):
        budget = retainer(kind="one_off", every="")
        run_retainers()
        assert months(budget) == []

    def test_a_month_keeps_the_clients_rate_of_when_it_opened(self, retainer, bakery):
        with freeze_time("2026-06-20"):
            budget = retainer(line={"price": None})
        bakery.hourly_rate = 100
        bakery.save()
        with freeze_time("2026-07-01"):
            run_retainers()
        assert [period.lines.get().price for period in budget.periods.all()] == [90, 100]

    def test_module_off_then_on(self, ws, retainer):
        with freeze_time("2026-06-20"):
            budget = retainer()
        turn_off(ws, "budgets")
        with freeze_time("2026-08-05"):
            run_retainers()
            assert months(budget) == [6]
            turn_on(ws, "budgets")
            run_retainers()
        assert months(budget) == [6, 7, 8]

    def test_an_archived_client(self, admin, retainer, bakery):
        """Nothing ran while they were archived, so nobody owes a fee for it."""
        with freeze_time("2026-06-20"):
            budget = retainer()
        with freeze_time("2026-08-05"):
            bakery.archived_at = timezone.now()
            bakery.save()
            run_retainers()
            assert months(budget) == [6]
        with freeze_time("2026-12-10"):
            admin.ok("delete", f"clients/{bakery.id}/archive/")
            assert (months(budget, *RAN), months(budget, "skipped")) == ([6, 12], [7, 8, 9, 10, 11])
            run_retainers()
        assert months(budget, *RAN) == [6, 12]

    def test_one_that_fails_does_not_stop_the_others(self, retainer, monkeypatch):
        with freeze_time("2026-06-20"):
            broken, fine = retainer(), retainer()
        real = budget_periods.arrange_periods

        def fails(budget, *args, **kwargs):
            if budget.pk == broken.pk:
                raise RuntimeError("Something is wrong with this one")
            return real(budget, *args, **kwargs)

        monkeypatch.setattr(budget_periods, "arrange_periods", fails)
        with freeze_time("2026-07-05"):
            run_retainers()
        assert (months(broken), months(fine)) == ([6], [6, 7])


class TestPauseAndStop:
    def test_a_pause_stays_out_of_the_past(self, retainer):
        with freeze_time("2026-06-20"):
            budget = retainer(paused_from=date(2026, 7, 1), paused_until=date(2026, 8, 31))
        with freeze_time("2026-08-20"):
            run_retainers()
        assert (months(budget, *RAN), months(budget, "skipped")) == ([6], [7, 8])
        assert not budget.periods.get(starts_on=date(2026, 7, 1)).lines.exists()
        with freeze_time("2026-09-02"):
            change(budget, paused_from=date(2026, 10, 1), paused_until=None)
            assert (months(budget, *RAN), months(budget, "skipped")) == ([6, 9], [7, 8])

    def test_resuming_opens_this_month_again(self, retainer):
        with freeze_time("2026-06-20"):
            budget = retainer(paused_from=date(2026, 7, 1))
        with freeze_time("2026-08-20"):
            run_retainers()
            change(budget, paused_until=date(2026, 7, 31))
        assert (months(budget, *RAN), months(budget, "skipped")) == ([6, 8], [7])
        assert budget.periods.get(starts_on=date(2026, 8, 1)).lines.count() == 1

    def test_a_pause_over_a_month_that_was_opened_early(self, retainer):
        with freeze_time("2026-06-20"):
            budget = retainer()
            arrange(budget, through=date(2026, 8, 1))
            assert months(budget, *RAN) == [6, 7, 8]
            change(budget, paused_from=date(2026, 7, 1), paused_until=date(2026, 7, 31))
        assert (months(budget, *RAN), months(budget, "skipped")) == ([6, 8], [7])

    def test_stopping(self, retainer):
        with freeze_time("2026-07-20"):
            budget = retainer()
            arrange(budget, through=date(2026, 8, 1))
            change(budget, ends_on=date(2026, 7, 31))
        assert months(budget) == [6, 7]
        with freeze_time("2026-09-02"):
            run_retainers()
        assert months(budget) == [6, 7]

    def test_stopping_keeps_a_month_with_time(self, retainer, item):
        with freeze_time("2026-07-20"):
            budget = retainer()
            arrange(budget, through=date(2026, 8, 1))
            log(item, budget, date(2026, 8, 1))
            change(budget, ends_on=date(2026, 7, 31))
        assert months(budget) == [6, 7, 8]

    def test_finish_and_reopen(self, retainer):
        with freeze_time("2026-06-20"):
            budget = retainer()
            arrange(budget, through=date(2026, 8, 1))
            change(budget, state="finished")
            assert months(budget) == [6]
        with freeze_time("2026-09-05"):
            run_retainers()
            assert months(budget) == [6]
            Budget.objects.filter(pk=budget.pk).update(state="active")
            budget.refresh_from_db()
            arrange(budget, skip_missed=True)
        assert (months(budget, *RAN), months(budget, "skipped")) == ([6, 9], [7, 8])

    def test_another_first_day(self, retainer):
        with freeze_time("2026-07-20"):
            budget = retainer()
            change(budget, starts_on=date(2026, 7, 10))
            assert [period.starts_on for period in budget.periods.all()] == [date(2026, 7, 10)]
            change(budget, starts_on=date(2026, 5, 1))
        assert months(budget) == [5, 6, 7]


def not_in_june(period):
    return period.starts_on.month != 6


class TestMonthsClose:
    def _state(self, budget, month=6):
        return budget.periods.get(starts_on__month=month).state

    def test_a_month_closes_on_the_eleventh(self, retainer):
        with freeze_time("2026-06-20"):
            budget = retainer()
        for day, state in (("2026-07-10", "open"), ("2026-07-11", "closed")):
            with freeze_time(day):
                run_retainers()
            assert self._state(budget) == state
        assert self._state(budget, 7) == "open"

    def test_the_number_of_days_is_a_setting(self, retainer):
        with freeze_time("2026-06-20"):
            budget, patient = retainer(closes_after_days=0), retainer(closes_after_days=60)
        with freeze_time("2026-07-01"):
            run_retainers()
            assert (self._state(budget), self._state(patient)) == ("closed", "open")
        with freeze_time("2026-08-29"):
            run_retainers()
            assert self._state(patient) == "open"
        with freeze_time("2026-08-30"):
            run_retainers()
            assert self._state(patient) == "closed"

    def test_a_month_made_today_stays_open_ten_days(self, retainer):
        with freeze_time("2026-07-20"):
            budget = retainer(starts_on=date(2026, 1, 1))
            run_retainers()
            assert months(budget, "open") == [1, 2, 3, 4, 5, 6, 7]
        with freeze_time("2026-07-30T23:00Z"):
            run_retainers()
            assert self._state(budget, 1) == "open"
        with freeze_time("2026-07-31"):
            run_retainers()
            assert months(budget, "open") == [7]

    def test_a_check_can_keep_it_open(self, retainer, monkeypatch):
        monkeypatch.setattr(budget_periods, "PERIOD_CLOSE_CHECKS", [f"{__name__}.not_in_june"])
        with freeze_time("2026-06-20"):
            budget = retainer()
        for day in ("2026-07-01", "2026-08-20"):
            with freeze_time(day):
                run_retainers()
        assert (self._state(budget, 6), self._state(budget, 7)) == ("open", "closed")


@pytest.mark.django_db(transaction=True)
def test_two_runs_at_the_same_moment(retainer):
    with freeze_time("2026-06-20"):
        budget = retainer()
    with freeze_time("2026-08-05"):

        def run():
            run_retainers()
            connections.close_all()

        threads = [Thread(target=run) for _ in range(4)]
        for thread in threads:
            thread.start()
        for thread in threads:
            thread.join()
    assert months(budget) == [6, 7, 8]
    assert {period.lines.count() for period in budget.periods.all()} == {1}
