# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""On which days the reminders of an invoice go out. The invoice is due on Friday, January 15, 2027."""

from datetime import date

import pytest

from plane.db.models import Holiday, HolidayCalendar, ReminderPlan
from plane.tests.contract.app.billing.test_payments import at_once
from plane.utils.reminders import default_plan, planned_days, working_day

pytestmark = [pytest.mark.contract, pytest.mark.django_db]

SENT, DUE = date(2026, 12, 22), date(2027, 1, 15)
EXAMPLE = [(-3, date(2027, 1, 12)), (1, date(2027, 1, 18)), (7, date(2027, 1, 22)), (14, date(2027, 1, 29))]


@pytest.fixture
def free(ws):
    """Days nobody works."""
    calendar = HolidayCalendar.objects.create(workspace=ws, name="Ours", country="US", is_default=True)

    def add(day, calendar=calendar, **fields):
        Holiday.objects.create(workspace=ws, calendar=calendar, date=day, name="A day off", **fields)

    return add


def days(ws, sent_on=SENT, due_on=DUE, steps=None):
    plan = default_plan(ws.id)
    plan.steps = plan.steps if steps is None else [{"days": step} for step in steps]
    return planned_days(plan, sent_on=sent_on, due_on=due_on, workspace_id=ws.id)


def test_the_days_of_the_example(ws, free):
    assert days(ws) == EXAMPLE
    free(date(2027, 1, 18))
    assert days(ws)[1] == (1, date(2027, 1, 19))


def test_what_is_a_working_day(ws, free):
    free(date(2027, 1, 18), is_half_day=True)
    free(date(2027, 1, 19), is_removed=True)
    other = HolidayCalendar.objects.create(workspace=ws, name="Theirs", country="DE")
    free(date(2027, 1, 20), calendar=other)
    for day in (18, 19, 20):
        assert working_day(ws.id, date(2027, 1, day)) == date(2027, 1, day)
    free(date(2027, 1, 22))
    # Friday is off, then there's the weekend
    assert working_day(ws.id, date(2027, 1, 22)) == date(2027, 1, 25)


@pytest.mark.parametrize("sent_on, first", [(11, -3), (12, 1), (13, 1), (16, 7), (30, None)])
def test_a_day_that_passed_is_not_planned(ws, sent_on, first):
    found = days(ws, sent_on=date(2027, 1, sent_on))
    assert (found[0][0] if found else None) == first


def test_one_before_the_due_date_never_goes_after_it(ws):
    """Due on Sunday: the day before is a Saturday, and on Monday it's too late to say "is due"."""
    assert days(ws, due_on=date(2027, 1, 17), steps=[-1, 0]) == [(0, date(2027, 1, 18))]


def test_the_plan_is_there_from_the_start(ws):
    plan = default_plan(ws.id)
    assert [step["days"] for step in plan.steps] == [-3, 1, 7, 14]
    assert plan.steps[0]["subject"] == "Invoice {number} is due on {due}"
    assert (plan.is_default, plan.asks_first) == (True, False)
    assert default_plan(ws.id).id == plan.id


@pytest.mark.django_db(transaction=True)
def test_two_who_need_it_first(ws):
    found = at_once(lambda: default_plan(ws.id).id, lambda: default_plan(ws.id).id)
    assert found[0] == found[1] == ReminderPlan.objects.get().id
