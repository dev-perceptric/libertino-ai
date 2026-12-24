# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Files that go along with an invoice."""

from unittest import mock

import pytest

from plane.db.models import FileAsset, Invoice, InvoiceKind
from plane.tests.contract.app.billing.test_budget_invoiced import HOURS, Books
from plane.tests.contract.app.billing.test_drafts import get, make, pick
from plane.tests.contract.app.billing.test_invoice_month import out
from plane.utils.invoice_files import file_refs

pytestmark = [pytest.mark.contract, pytest.mark.django_db]

TERMS = {"name": "Terms.pdf", "type": "application/pdf", "size": 48213}


@pytest.fixture
def storage():
    with mock.patch("plane.app.views.billing.file.S3Storage") as storage:
        storage.return_value.generate_presigned_post.return_value = {"url": "https://files.test", "fields": {}}
        storage.return_value.generate_presigned_url.return_value = "https://files.test/terms"
        storage.return_value.copy_object.return_value = {"CopyObjectResult": {}}
        with mock.patch("plane.app.views.billing.file.get_asset_object_metadata"):
            yield storage.return_value


@pytest.fixture
def draft(admin, item, bakery):
    books = Books(admin, item)
    books.budget(HOURS).work(60)
    return make(admin, bakery, pick(books))


def start(person, draft, **fields):
    return person.ok("post", f"invoices/{draft['id']}/files/", {**TERMS, **fields})["asset_id"]


def attach(person, draft, **fields):
    asset_id = start(person, draft, **fields)
    return asset_id, person.ok("patch", f"invoices/{draft['id']}/files/{asset_id}/")


def test_the_kept_file_has_another_key(admin, draft, storage):
    asset_id = start(admin, draft)
    first = FileAsset.objects.get(pk=asset_id).asset.name
    assert get(admin, draft)["files"] == []
    answer = admin.ok("patch", f"invoices/{draft['id']}/files/{asset_id}/")
    file = {"id": asset_id, "name": "Terms.pdf", "size": 48213}
    assert (answer["files"], answer["content"]["files"], answer["version"]) == ([file], [file], 2)
    asset = FileAsset.objects.get(pk=asset_id)
    assert asset.asset.name != first and asset.asset.name.endswith("Terms.pdf")
    assert asset.entity_type == "PRIVATE_INVOICE_FILE"
    storage.copy_object.assert_called_once_with(first, asset.asset.name)
    # Done is done
    assert admin.call("patch", f"invoices/{draft['id']}/files/{asset_id}/").status_code == 404
    assert admin.call("get", f"invoices/{draft['id']}/files/{asset_id}/").status_code == 302


def test_a_copy_that_fails(admin, draft, storage):
    storage.copy_object.return_value = None
    asset_id = start(admin, draft)
    path = f"invoices/{draft['id']}/files/{asset_id}/"
    assert admin.refused("patch", path)[0] == "The file didn't arrive. Try it again."
    assert get(admin, draft)["files"] == []
    assert admin.call("get", path).status_code == 404


def test_five_at_most(admin, draft, storage):
    for number in range(4):
        attach(admin, draft, name=f"{number}.pdf")
    late = [start(admin, draft), start(admin, draft)]
    admin.ok("patch", f"invoices/{draft['id']}/files/{late[0]}/")
    text = "An invoice takes five files at most."
    assert admin.refused("patch", f"invoices/{draft['id']}/files/{late[1]}/")[0] == text
    assert admin.refused("post", f"invoices/{draft['id']}/files/", TERMS)[0] == text
    # Taking one off makes room
    admin.ok("delete", f"invoices/{draft['id']}/files/{late[0]}/")
    assert len(admin.ok("patch", f"invoices/{draft['id']}/files/{late[1]}/")["files"]) == 5


@pytest.mark.parametrize("wrong", [{"type": "application/x-evil"}, {"size": 0}, {"size": "x"}, {"size": 10**12}])
def test_files_that_are_refused(admin, draft, storage, wrong):
    admin.refused("post", f"invoices/{draft['id']}/files/", {**TERMS, **wrong})
    assert not FileAsset.objects.exists()


def test_sending_while_a_file_uploads(admin, draft, storage):
    asset_id = start(admin, draft)

    def send_meanwhile(*args):
        out(draft)
        return {"CopyObjectResult": {}}

    storage.copy_object.side_effect = send_meanwhile
    answer = admin.call("patch", f"invoices/{draft['id']}/files/{asset_id}/")
    assert (answer.status_code, answer.data["code"]) == (409, "sent")
    assert not FileAsset.objects.filter(pk=asset_id, is_uploaded=True).exists()


def test_a_sent_invoice_keeps_its_files(admin, draft, storage):
    asset_id, _ = attach(admin, draft)
    late = start(admin, draft)
    out(draft)
    path = f"invoices/{draft['id']}/files/"
    for method, where, data in (
        *(("post", path, TERMS), ("patch", f"{path}{late}/", None), ("delete", f"{path}{asset_id}/", None)),
    ):
        answer = admin.call(method, where, data)
        assert (answer.status_code, answer.data["code"]) == (409, "sent")
    assert admin.call("get", f"{path}{asset_id}/").status_code == 302


def test_no_other_way_to_the_file(admin, draft, storage, web):
    asset_id, _ = attach(admin, draft)
    with mock.patch("plane.app.views.asset.v2.S3Storage"):
        for path in (
            f"/api/assets/v2/static/{asset_id}/",
            f"/api/assets/v2/workspaces/northside/{asset_id}/",
            f"/api/assets/v2/workspaces/northside/download/{asset_id}/",
            f"/api/assets/v2/workspaces/northside/projects/{web.id}/{asset_id}/",
            f"/api/assets/v2/workspaces/northside/projects/{web.id}/download/{asset_id}/",
        ):
            for method in ("get", "patch", "delete"):
                answer = getattr(admin, method)(path)
                assert answer.status_code in (400, 403, 404, 405), (method, path, answer.status_code)
    assert get(admin, draft)["files"][0]["id"] == asset_id


def test_a_file_of_another_invoice(admin, draft, storage, person, bakery, item, web):
    asset_id, _ = attach(admin, draft)
    books = Books(admin, item)
    books.budget(HOURS).work(60)
    other = make(admin, bakery, pick(books))
    for method in ("get", "patch", "delete"):
        assert admin.call(method, f"invoices/{other['id']}/files/{asset_id}/").status_code == 404
    # Someone who can't open the invoice
    for nobody, code in (
        (person(money="own", projects=[web]), 404),
        (person(projects=[web]), 404),
        (person(role=5), 403),
    ):
        assert nobody.call("get", f"invoices/{draft['id']}/files/{asset_id}/").status_code == code
        assert nobody.call("post", f"invoices/{draft['id']}/files/", TERMS).status_code == code


def test_a_deleted_draft_takes_its_files_along(admin, draft, storage):
    asset_id, _ = attach(admin, draft)
    admin.ok("delete", f"invoices/{draft['id']}/")
    assert not Invoice.objects.exists()
    assert not FileAsset.objects.filter(pk=asset_id, is_deleted=False).exists()


class TestAFix:
    """The new invoice has the files of the one it puts right."""

    @pytest.fixture
    def invoice(self, admin, draft, storage):
        self.asset_id, _ = attach(admin, draft)
        attach(admin, draft, name="Report.pdf")
        storage.copy_object.reset_mock()
        return out(draft)

    def test_has_its_own_copy_of_each(self, admin, invoice, storage):
        fixed = admin.ok("post", f"invoices/{invoice.id}/fix/")
        assert [(file["name"], file["size"]) for file in fixed["files"]] == [
            ("Terms.pdf", 48213),
            ("Report.pdf", 48213),
        ]
        first = FileAsset.objects.get(pk=self.asset_id)
        copy = FileAsset.objects.get(pk=fixed["files"][0]["id"])
        assert copy.pk != first.pk and copy.asset.name != first.asset.name
        assert (copy.entity_type, copy.created_by, copy.is_uploaded) == ("PRIVATE_INVOICE_FILE", admin.user, True)
        assert mock.call(first.asset.name, copy.asset.name) in storage.copy_object.call_args_list
        # The credit note has none
        assert get(admin, {"id": fixed["goes_with"]})["files"] == []
        admin.ok("delete", f"invoices/{fixed['id']}/files/{copy.pk}/")
        assert [file["name"] for file in get(admin, fixed)["files"]] == ["Report.pdf"]
        assert [file["name"] for file in file_refs(invoice)] == ["Terms.pdf", "Report.pdf"]

    def test_a_file_that_cannot_be_copied(self, admin, invoice, storage):
        """Better no draft than one that goes out without the terms."""
        storage.copy_object.side_effect = [{"CopyObjectResult": {}}, None]
        text, _ = admin.refused("post", f"invoices/{invoice.id}/fix/")
        assert text == "We couldn't copy Report.pdf to the new invoice. Try again in a minute."
        assert not Invoice.objects.exclude(pk=invoice.id).exists()
        [copied, _] = [call.args[1] for call in storage.copy_object.call_args_list]
        storage.delete_files.assert_called_with([copied])

    def test_no_copies_stay_behind(self, admin, invoice, storage):
        admin.ok("post", f"invoices/{invoice.id}/fix/")
        storage.copy_object.reset_mock()
        answer = admin.call("post", f"invoices/{invoice.id}/fix/")
        assert (answer.status_code, answer.data["code"]) == (409, "has_draft")
        copied = [call.args[1] for call in storage.copy_object.call_args_list]
        assert not copied or storage.delete_files.call_args.args == (copied,)
        assert Invoice.objects.filter(kind=InvoiceKind.CREDIT_NOTE).count() == 1
