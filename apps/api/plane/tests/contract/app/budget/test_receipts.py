# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""The receipt of an expense: a photo or a PDF that only people who can open the expense get."""

from unittest.mock import patch

import pytest

from plane.db.models import Expense, FileAsset

pytestmark = [pytest.mark.contract, pytest.mark.django_db]

PHOTO = {"name": "CANARY.png", "type": "image/png", "size": 48211}
LINK = "https://files.example/link"


@pytest.fixture(autouse=True)
def storage():
    """In place of the real file storage."""
    with (
        patch("plane.app.views.budget.receipt.S3Storage") as storage,
        patch("plane.app.views.budget.receipt.get_asset_object_metadata"),
    ):
        storage.return_value.generate_presigned_post.return_value = {"url": "https://files.example"}
        storage.return_value.generate_presigned_url.return_value = LINK
        yield storage


@pytest.fixture
def omar(person, web, bakery):
    return person(projects=[web])


@pytest.fixture
def add():
    def add(someone, **fields):
        data = {"date": "2026-12-10", "text": "Photos", "payer": "us", "amount": "50", **fields}
        return someone.ok("post", "expenses/", data)

    return add


def _path(expense):
    return f"expenses/{expense['id']}/receipt/"


def _upload(someone, expense, **fields):
    started = someone.ok("post", _path(expense), {**PHOTO, **fields})
    return someone.ok("patch", _path(expense), {"asset_id": started["asset_id"]})


def test_upload_and_open(omar, add, storage):
    expense = add(omar)
    assert omar.refused_code("get", _path(expense)) == 404
    started = omar.ok("post", _path(expense), PHOTO)
    assert started["upload_data"] == {"url": "https://files.example"}
    assert omar.ok("get", f"expenses/{expense['id']}/")["has_receipt"] is False
    assert omar.ok("patch", _path(expense), {"asset_id": started["asset_id"]})["has_receipt"] is True
    opened = omar.call("get", _path(expense))
    assert (opened.status_code, opened.url) == (302, LINK)
    asset = FileAsset.objects.get()
    assert (asset.entity_type, asset.entity_identifier) == ("PRIVATE_EXPENSE_RECEIPT", expense["id"])
    assert storage.return_value.generate_presigned_url.call_args.kwargs["object_name"] == asset.asset.name


def test_a_new_one_replaces_it_and_it_can_go(omar, add):
    expense = add(omar)
    _upload(omar, expense)
    first = Expense.objects.get().receipt_id
    _upload(omar, expense, name="again.pdf", type="application/pdf")
    assert Expense.objects.get().receipt_id != first
    assert FileAsset.all_objects.get(pk=first).deleted_at is not None
    assert omar.ok("delete", _path(expense))["has_receipt"] is False
    assert omar.refused_code("get", _path(expense)) == 404
    assert omar.refused_code("delete", _path(expense)) == 404
    rows = omar.ok("get", f"activity/expense/{expense['id']}/")["results"]
    assert [(row["field"], row["old"], row["new"]) for row in rows if row["verb"] == "updated"] == [
        *(("receipt", True, False), ("receipt", True, True), ("receipt", False, True)),
    ]


def test_the_file_goes_with_its_expense(omar, add):
    expense = add(omar)
    _upload(omar, expense)
    omar.ok("delete", f"expenses/{expense['id']}/")
    assert not FileAsset.objects.exists()
    assert omar.refused_code("get", _path(expense)) == 404


def test_the_general_address_for_files_refuses_it(admin, omar, person, add, web):
    expense = add(omar)
    _upload(omar, expense)
    asset_id = FileAsset.objects.get().id
    paths = [
        f"/api/assets/v2/workspaces/northside/{asset_id}/",
        f"/api/assets/v2/workspaces/northside/projects/{web.id}/{asset_id}/",
        f"/api/assets/v2/workspaces/northside/download/{asset_id}/",
        f"/api/assets/v2/workspaces/northside/projects/{web.id}/download/{asset_id}/",
        f"/api/assets/v2/static/{asset_id}/",
    ]
    with patch("plane.app.views.asset.v2.S3Storage") as general:
        general.return_value.generate_presigned_url.return_value = LINK
        for someone in (admin, omar, person(role=5, projects=[web])):
            for path in paths:
                for method in ("get", "patch", "delete"):
                    answer = getattr(someone, method)(path, {}, format="json")
                    # 400: a kind of file that address doesn't know
                    assert answer.status_code in (400, 403, 404, 405), (path, method, answer.status_code)
                    assert LINK not in str(getattr(answer, "url", "")) + answer.content.decode()
    assert Expense.objects.get().receipt_id == asset_id
    assert FileAsset.objects.filter(pk=asset_id).exists()


def test_the_receipt_of_someone_else(admin, omar, person, southside, add, web):
    expense = add(admin)
    _upload(admin, expense)
    for someone in (omar, person(money="own", projects=[web])):
        for method in ("get", "post", "patch", "delete"):
            assert someone.call(method, _path(expense), PHOTO).status_code == 404, method
    assert southside.call("get", _path(expense)).status_code == 404
    assert person(role=5).call("get", _path(expense)).status_code == 403


def test_a_file_that_was_started_elsewhere(admin, omar, add):
    expense, other = add(omar), add(omar)
    strange = omar.ok("post", _path(other), PHOTO)["asset_id"]
    # Started by someone else, for the same expense
    by_admin = admin.ok("post", _path(expense), PHOTO)["asset_id"]
    for asset_id in (strange, by_admin, "nonsense", None):
        assert omar.refused_code("patch", _path(expense), {"asset_id": asset_id}) == 404
    assert not Expense.objects.filter(receipt__isnull=False).exists()


@pytest.mark.parametrize("file_type", ["text/html", "image/svg+xml", "application/zip", None])
def test_other_types(omar, add, file_type):
    text = "Use a photo or a PDF."
    assert omar.refused("post", _path(add(omar)), {**PHOTO, "type": file_type})[0] == text


@pytest.mark.parametrize("size", [0, -1, "5", None, True, 5 * 1024 * 1024 + 1])
def test_the_size(omar, add, size):
    is_big = type(size) is int and size > 5
    text = "This file is too big. The limit is 5 MB." if is_big else "This file is empty. Pick another one."
    assert omar.refused("post", _path(add(omar)), {**PHOTO, "size": size})[0] == text


def test_on_an_invoice(admin, web, bakery, add, invoices):
    budget = admin.make_budget([{"name": "Photos", "billing": "cost", "price": "100"}], project_id=str(web.id))
    expense = add(admin, payer="client", budget_id=budget["id"])
    _upload(admin, expense)
    started = admin.ok("post", _path(expense), PHOTO)["asset_id"]
    invoices.on_expenses[expense["id"]] = "50"
    text = "This expense is on an invoice, so it can't change anymore."
    assert admin.refused("post", _path(expense), PHOTO)[0] == text
    assert admin.refused("patch", _path(expense), {"asset_id": started})[0] == text
    assert admin.refused("delete", _path(expense))[0] == text
    assert admin.call("get", _path(expense)).status_code == 302
