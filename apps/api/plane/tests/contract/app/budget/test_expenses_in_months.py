# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""A month or a line of a retainer with only an expense on it isn't empty: leaving it out would lose money."""

import pytest

from plane.db.models import Budget, BudgetPeriod
from plane.utils.budget_periods import arrange_periods

pytestmark = [pytest.mark.contract, pytest.mark.django_db]

DESIGN = {"name": "Design", "quantity": "40", "price": "100"}
PHOTOS = {"name": "Photos", "billing": "cost"}
IN_JULY = "July has expenses on it. Move them first, or pick a later month."


@pytest.fixture
def care(admin, web, bakery, clock):
    """Since June 1, and it's July 10."""
    clock("2026-07-10 12:00:00")
    return admin.make_retainer([DESIGN, PHOTOS], project_id=str(web.id))


def _add(admin, care, date, **fields):
    data = {"date": date, "text": "Shoot", "payer": "client", "amount": "500", "budget_id": care["id"], **fields}
    return admin.ok("post", "expenses/", data)


def _cost(admin, care):
    return admin.ok("get", f"budgets/{care['id']}/profit/?period=all")["total"]["expense_cost"]


@pytest.mark.parametrize("payer", ["client", "us"])
@pytest.mark.parametrize(
    ("day", "change", "text"),
    [
        ("2026-07-05", {"paused_from": "2026-07-01"}, IN_JULY),
        ("2026-07-05", {"ends_on": "2026-06-30"}, IN_JULY),
        (
            *("2026-06-05", {"starts_on": "2026-07-01"}),
            "This retainer has expenses on it already. Move them first, then change its start.",
        ),
    ],
)
def test_new_dates_leave_no_expense_out(admin, care, day, change, text, payer):
    saved = _add(admin, care, day, payer=payer)
    path = f"budgets/{care['id']}/"
    [field] = change
    assert admin.refused("patch", path, change) == (text, field)
    assert _cost(admin, care) == "500.00"
    # Without it they're free to change
    admin.ok("delete", f"expenses/{saved['id']}/")
    admin.ok("patch", path, change)


def test_a_month_with_an_expense_never_goes(admin, care):
    """Whoever asks for it, such as the job at midnight after a pause that began before the expense was there."""
    _add(admin, care, "2026-07-05")
    Budget.objects.filter(pk=care["id"]).update(paused_from="2026-07-01")
    arrange_periods(Budget.objects.get(pk=care["id"]))
    assert BudgetPeriod.objects.filter(budget_id=care["id"], starts_on="2026-07-01", state="open").exists()
    assert _cost(admin, care) == "500.00"


def test_a_closed_line_stays_in_a_month_with_its_expenses(admin, care):
    admin.ok("post", f"budgets/{care['id']}/periods/", {})
    _add(admin, care, "2026-08-05")
    photos = next(line for line in admin.budget(care)["lines"] if line["name"] == "Photos")
    path = f"budgets/{care['id']}/lines/{photos['id']}/"
    admin.ok("patch", path, {"is_closed": True, "version": photos["version"]})
    total = admin.ok("get", f"budgets/{care['id']}/profit/?period=all")["total"]
    assert (total["earned"], total["expense_cost"]) == ("5790.32", "500.00")
