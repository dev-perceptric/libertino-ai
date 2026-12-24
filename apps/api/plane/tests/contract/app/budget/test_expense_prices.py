# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""The markup, what the client pays and whether they see the receipt, when an expense or its file changes places."""

from unittest.mock import patch

import pytest

from plane.db.models import Budget, Expense
from plane.tests.contract.app.budget.test_portal_budget import contact  # noqa: F401

pytestmark = [pytest.mark.contract, pytest.mark.django_db]

LINES = [{"name": "Design", "quantity": "40", "price": "100"}, {"name": "Photos", "billing": "cost", "price": "800"}]
PHOTO = {"type": "image/png", "size": 4821}


@pytest.fixture(autouse=True)
def storage():
    with (
        patch("plane.app.views.budget.receipt.S3Storage") as storage,
        patch("plane.app.views.budget.receipt.get_asset_object_metadata"),
    ):
        storage.return_value.generate_presigned_post.return_value = {"url": "https://files.example"}
        storage.return_value.generate_presigned_url.side_effect = lambda **asked: asked["object_name"]
        yield storage


@pytest.fixture
def budget(admin, web, bakery):
    """Of the admin."""
    return admin.make_budget(LINES, project_id=str(web.id), client_sees="money")


@pytest.fixture
def mia(person, web):
    """Sees the money of her own budgets."""
    return person(money="own", projects=[web], name="Mia")


@pytest.fixture
def omar(person, web, bakery):
    return person(projects=[web])


@pytest.fixture
def cleo(bakery, contact):  # noqa: F811
    return contact(bakery, handles_invoices=True)


def _add(someone, budget=None, **fields):
    data = {"date": "2026-12-10", "text": "Photos", "payer": "client", "amount": "500", **fields}
    return someone.ok("post", "expenses/", {**data, **({"budget_id": budget["id"]} if budget else {})})


def _path(expense):
    return f"expenses/{expense['id']}/"


def _upload(someone, expense, name):
    started = someone.ok("post", f"{_path(expense)}receipt/", {**PHOTO, "name": name})
    return someone.ok("patch", f"{_path(expense)}receipt/", {"asset_id": started["asset_id"]})


def _billing(someone, expense):
    """What their history of it says about the client's side."""
    rows = someone.ok("get", f"activity/expense/{expense['id']}/")["results"]
    return {
        (row["field"], row["old"], row["new"])
        for row in rows
        if row["field"] in ("markup", "billable_amount", "show_client")
    }


class TestOffABudgetOfSomeoneElse:
    @pytest.fixture
    def marked_up(self, admin, mia, budget):
        expense = _add(mia, budget)
        admin.ok("patch", _path(expense), {"markup": "37"})
        assert "markup" not in mia.ok("get", _path(expense))
        return expense

    def _is_hidden(self, mia, expense):
        text = str(_billing(mia, expense))
        return "37.00" not in text and "685.00" not in text

    def test_taken_off(self, mia, marked_up):
        assert mia.ok("patch", _path(marked_up), {"budget_id": None})["markup"] == "0.00"
        assert self._is_hidden(mia, marked_up)

    def test_taken_off_by_the_admin(self, admin, mia, marked_up):
        admin.ok("patch", _path(marked_up), {"budget_id": None})
        assert mia.ok("get", _path(marked_up))["markup"] == "0.00"
        assert self._is_hidden(mia, marked_up)

    def test_put_on_their_own(self, mia, web, marked_up):
        own = mia.make_budget(LINES, project_id=str(web.id), name="Mine")
        moved = mia.ok("patch", _path(marked_up), {"budget_id": own["id"]})
        assert (moved["markup"], moved["billable_amount"]) == ("0.00", "500.00")
        assert self._is_hidden(mia, marked_up)
        # What happens from here on is theirs to read
        mia.ok("patch", _path(marked_up), {"markup": "10"})
        assert ("billable_amount", "500.00", "550.00") in _billing(mia, marked_up)

    def test_the_budget_is_deleted(self, admin, mia, budget, marked_up):
        admin.ok("delete", f"budgets/{budget['id']}/")
        assert mia.ok("get", _path(marked_up))["markup"] == "0.00"
        assert self._is_hidden(mia, marked_up)

    def test_their_own_history_stays_readable(self, mia, web, bakery):
        own = mia.make_budget(LINES, project_id=str(web.id), name="Mine")
        expense = _add(mia, markup="20")
        mia.ok("patch", _path(expense), {"budget_id": own["id"]})
        assert {("markup", None, "20.00"), ("billable_amount", "0.00", "600.00")} <= _billing(mia, expense)


class TestOntoABudgetOfSomeoneElse:
    @pytest.mark.parametrize("is_many", [False, True])
    def test_a_markup_stays_behind(self, admin, mia, bakery, budget, is_many):
        expense = _add(mia, markup="900")
        if is_many:
            placed = {"expense_ids": [expense["id"]], "budget_id": budget["id"]}
            assert mia.ok("post", "expenses/place/", placed)["placed"] == [expense["id"]]
        else:
            mia.ok("patch", _path(expense), {"budget_id": budget["id"]})
        row = admin.ok("get", _path(expense))
        assert (row["markup"], row["billable_amount"]) == ("0.00", "500.00")

    def test_a_tick_stays_behind(self, mia, web, budget, cleo):
        own = mia.make_budget(LINES, project_id=str(web.id), name="Mine")
        expense = _add(mia, own, show_client=True)
        _upload(mia, expense, "mia.png")
        mia.ok("patch", _path(expense), {"budget_id": budget["id"]})
        assert cleo.ok("get", f"budgets/{budget['id']}/")["receipts"] == []

    def test_someone_who_sees_both_keeps_them(self, admin, web, budget):
        other = admin.make_budget(LINES, project_id=str(web.id), name="Phase two")
        expense = _add(admin, budget, markup="20", show_client=True)
        moved = admin.ok("patch", _path(expense), {"budget_id": other["id"]})
        assert (moved["billable_amount"], moved["show_client"]) == ("600.00", True)


class TestWithoutMoney:
    def test_another_payer_and_back_keeps_the_price(self, admin, omar, budget):
        expense = _add(omar, budget)
        admin.ok("patch", _path(expense), {"markup": "20"})
        omar.ok("patch", _path(expense), {"payer": "us"})
        assert admin.ok("get", _path(expense))["billable_amount"] == "0.00"
        omar.ok("patch", _path(expense), {"payer": "client"})
        assert admin.ok("get", _path(expense))["billable_amount"] == "600.00"

    @pytest.mark.parametrize("is_first", [False, True])
    def test_a_new_file_isnt_shown_to_the_client(self, admin, omar, budget, cleo, is_first):
        """The tick was for the file that was there, or for none."""
        expense = _add(omar, budget)
        path = f"budgets/{budget['id']}/receipts/{expense['id']}/"
        if not is_first:
            _upload(omar, expense, "first.png")
        admin.ok("patch", _path(expense), {"show_client": True})
        assert is_first or cleo.call("get", path).status_code == 302
        _upload(omar, expense, "private.png")
        assert cleo.call("get", path).status_code == 404
        assert ("show_client", True, False) in _billing(admin, expense)
        admin.ok("patch", _path(expense), {"show_client": True})
        assert cleo.call("get", path).url.endswith("private.png")

    def test_someone_who_may_keeps_the_tick(self, admin, budget, cleo):
        expense = _add(admin, budget, show_client=True)
        _upload(admin, expense, "a.png")
        _upload(admin, expense, "b.png")
        assert cleo.call("get", f"budgets/{budget['id']}/receipts/{expense['id']}/").url.endswith("b.png")


class TestMany:
    def test_one_for_another_client_stays(self, admin, web, bakery, make_client, budget):
        lumen = make_client("Lumen", web)
        theirs = _add(admin, client_id=str(lumen.id))
        others = [_add(admin, client_id=str(bakery.id)), _add(admin)]
        ids = [theirs["id"], *(row["id"] for row in others)]
        answer = admin.ok("post", "expenses/place/", {"expense_ids": ids, "budget_id": budget["id"]})
        assert answer["placed"] == ids[1:]
        text = (
            "This expense is for Lumen. Pick one of their budgets, or open the expense to change who it's for."
        )
        assert answer["refused"] == [{"id": theirs["id"], "reason": "client", "error": text}]
        assert Expense.objects.get(pk=theirs["id"]).client_id == lumen.id
        # One by one somebody picked it, so there it goes
        admin.ok("patch", _path(theirs), {"budget_id": budget["id"]})


class TestOnAnInvoice:
    TEXT = "An expense of this budget is on an invoice"

    def test_its_budget_stays(self, admin, budget, invoices):
        expense = _add(admin, budget)
        invoices.on_expenses[expense["id"]] = "500"
        path = f"budgets/{budget['id']}/"
        assert admin.refused("delete", path)[0] == f"{self.TEXT}, so the budget stays. You can finish it."
        assert Budget.objects.filter(pk=budget["id"]).exists()
        invoices.on_expenses.clear()
        admin.ok("delete", path)

    def test_so_does_the_client(self, admin, web, budget, make_client, invoices):
        lumen = make_client("Lumen", web)
        expense = _add(admin, budget)
        invoices.on_expenses[expense["id"]] = "500"
        assert admin.refused("patch", f"budgets/{budget['id']}/", {"client_id": str(lumen.id)}) == (
            f"{self.TEXT} for Bakery, so its client stays. Make a new budget for Lumen.",
            "client_id",
        )


@pytest.mark.parametrize("field", ["amount", "tax", "net_amount"])
@pytest.mark.parametrize(
    ("value", "text"),
    [("99999999999999", "This amount is too big. Check the number."), ("5.123", "Use up to two decimals.")],
)
def test_a_number_that_cannot_be_kept(admin, field, value, text):
    data = {"date": "2026-12-10", "text": "Photos", "payer": "us", "amount": "500", field: value}
    assert admin.refused("post", "expenses/", data) == (text, field)
