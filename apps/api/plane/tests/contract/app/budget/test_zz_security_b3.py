"""Throwaway: what the access review of budgets-3 tried."""

from unittest.mock import patch

import pytest

from plane.db.models import ClientWorkItem, Expense, FileAsset, Issue
from plane.tests.contract.app.budget.test_portal_budget import contact  # noqa: F401

pytestmark = [pytest.mark.contract, pytest.mark.django_db]

LINK = "https://files.example/link"
LINES = [{"name": "Design", "quantity": "40", "price": "100"}, {"name": "Photos", "billing": "cost", "price": "800"}]
PHOTO = {"name": "r.png", "type": "image/png", "size": 4821}


@pytest.fixture(autouse=True)
def storage():
    with (
        patch("plane.app.views.budget.receipt.S3Storage") as storage,
        patch("plane.app.views.budget.receipt.get_asset_object_metadata"),
    ):
        storage.return_value.generate_presigned_post.return_value = {"url": "https://files.example"}
        storage.return_value.generate_presigned_url.side_effect = lambda **kw: f"{LINK}?{kw['object_name']}"
        yield storage


@pytest.fixture
def budget(admin, web, bakery):
    return admin.make_budget(LINES, project_id=str(web.id), client_sees="money")


def _add(someone, budget=None, **fields):
    data = {"date": "2026-12-10", "text": "Photos", "payer": "client", "amount": "500", **fields}
    return someone.ok("post", "expenses/", {**data, **({"budget_id": budget["id"]} if budget else {})})


def _upload(someone, expense, name):
    path = f"expenses/{expense['id']}/receipt/"
    started = someone.ok("post", path, {**PHOTO, "name": name})
    someone.ok("patch", path, {"asset_id": started["asset_id"]})


def test_markup_of_someone_elses_budget_is_read_by_taking_it_off(admin, person, web, budget):
    mia = person(money="own", projects=[web])
    own = _add(mia, budget)
    path = f"expenses/{own['id']}/"
    admin.ok("patch", path, {"markup": "37"})
    assert "markup" not in mia.ok("get", path)
    seen = mia.ok("patch", path, {"budget_id": None})
    rows = mia.ok("get", f"activity/expense/{own['id']}/")["results"]
    money = [(r["field"], r["old"], r["new"]) for r in rows if r["field"] in ("markup", "billable_amount")]
    print("SEEN", seen.get("markup"), money)
    assert "markup" not in seen or seen["markup"] != "37.00"


def test_history_shows_it_too(admin, person, web, budget):
    mia = person(money="own", projects=[web])
    own = _add(mia, budget)
    path = f"expenses/{own['id']}/"
    admin.ok("patch", path, {"markup": "37"})
    mia.ok("patch", path, {"budget_id": None})
    rows = mia.ok("get", f"activity/expense/{own['id']}/")["results"]
    assert not [r for r in rows if r["field"] == "billable_amount" and "685.00" in (r["old"], r["new"])]


def test_a_markup_goes_onto_a_budget_they_may_not_price(admin, person, web, budget):
    mia = person(money="own", projects=[web])
    assert mia.call("post", "expenses/", {
        "date": "2026-12-10", "text": "x", "payer": "client", "amount": "5", "budget_id": budget["id"], "markup": "900"
    }).status_code == 403
    own = _add(mia, markup="900")
    mia.ok("post", "expenses/place/", {"expense_ids": [own["id"]], "budget_id": budget["id"]})
    row = admin.ok("get", f"expenses/{own['id']}/")
    print("ROW", row["markup"], row["billable_amount"])
    assert row["billable_amount"] == "500.00"


def test_a_tick_goes_onto_a_budget_they_may_not_open_up(admin, person, web, bakery, budget, contact):  # noqa: F811
    mia = person(money="own", projects=[web])
    mine = mia.make_budget(LINES, project_id=str(web.id), name="Mine")
    own = _add(mia, mine, show_client=True)
    _upload(mia, own, "mia.png")
    mia.ok("patch", f"expenses/{own['id']}/", {"budget_id": budget["id"]})
    cleo = contact(bakery, handles_invoices=True)
    assert cleo.ok("get", f"budgets/{budget['id']}/")["receipts"] == []


def test_a_new_file_of_someone_without_money_goes_to_the_client(
    admin, person, web, bakery, budget, contact  # noqa: F811
):
    omar = person(projects=[web])
    own = _add(omar, budget)
    _upload(omar, own, "first.png")
    admin.ok("patch", f"expenses/{own['id']}/", {"show_client": True})
    # They may not do it themselves
    assert omar.call("patch", f"expenses/{own['id']}/", {"show_client": True}).status_code == 403
    _upload(omar, own, "PRIVATE-second.png")
    assert "show_client" not in omar.ok("get", f"expenses/{own['id']}/")
    cleo = contact(bakery, handles_invoices=True)
    answer = cleo.call("get", f"budgets/{budget['id']}/receipts/{own['id']}/")
    print("CLIENT", answer.status_code, getattr(answer, "url", ""))
    assert "PRIVATE-second" not in getattr(answer, "url", "")


def test_planned_hours_of_another_client(admin, web, bakery, budget, item, make_item, make_client, contact):  # noqa: F811
    lumen = make_client("Lumen", web)
    ClientWorkItem.objects.create(issue=item, project=web, company=bakery, is_shared=True)
    theirs = make_item(web, client=lumen, parent=item, name="For Lumen")
    admin.ok("patch", f"budgets/{budget['id']}/", {"client_sees_planned_hours": True})
    admin.ok("put", f"projects/{web.id}/issues/{item.id}/line/", {"service_id": budget["lines"][0]["id"]})
    for issue, minutes in ((item, 60), (theirs, 2400)):
        admin.ok("put", f"projects/{web.id}/issues/{issue.id}/hours/", {"planned_minutes": minutes})
    cleo = contact(bakery)
    shared = ClientWorkItem.objects.get(issue=item)
    seen = cleo.ok("get", f"items/{shared.id}/")["planned_minutes"]
    print("PLANNED", seen)
    assert seen == 60


def test_duplicate_asset_refuses_a_receipt(admin, person, web, budget):
    omar = person(projects=[web])
    own = _add(omar, budget)
    _upload(omar, own, "a.png")
    asset = FileAsset.objects.get()
    for someone in (admin, omar):
        answer = someone.post(
            f"/api/assets/v2/workspaces/northside/duplicate-assets/{asset.id}/",
            {"entity_type": "WORKSPACE_LOGO", "entity_id": str(asset.workspace_id)}, format="json",
        )
        assert answer.status_code in (400, 403, 404), answer.status_code
        for method in ("get", "delete"):
            answer = getattr(someone, method)(f"/api/assets/file-assets/{asset.asset.name}/")
            assert answer.status_code in (400, 403, 404), (method, answer.status_code)
    assert Expense.objects.get().receipt_id == asset.id and Issue.objects.count() == 0


def test_someone_without_money_wipes_the_markup(admin, person, web, budget):
    omar = person(projects=[web])
    own = _add(omar, budget)
    path = f"expenses/{own['id']}/"
    admin.ok("patch", path, {"markup": "20"})
    omar.ok("patch", path, {"payer": "us"})
    omar.ok("patch", path, {"payer": "client"})
    row = admin.ok("get", path)
    print("WIPED", row["markup"], row["billable_amount"])
    assert row["billable_amount"] == "600.00"
