# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""The zip for a bookkeeper: what's in it, who gets it, and that it goes away again."""

import csv
import io
import re
import zipfile
from collections import defaultdict
from decimal import Decimal as D
from unittest import mock

import pytest

from plane.bgtasks import invoice_export_task
from plane.db.models import FileAsset, Invoice, InvoiceExport, SentDocument, TaxRate
from plane.tests.contract.app.billing.conftest import draft_with, send_draft
from plane.tests.contract.app.billing.test_payment_account import southside  # noqa: F401
from plane.tests.contract.app.billing.test_payments import typed
from plane.tests.contract.app.test_document_app import PDF
from plane.utils import invoice_export
from plane.utils.documents import DocumentError
from plane.utils.invoice_credits import CreditPick, make_credit

pytestmark = [pytest.mark.contract, pytest.mark.django_db]

DECEMBER = {"from": "2026-12-01", "to": "2026-12-31"}


@pytest.fixture
def store(files, monkeypatch):
    """Files in memory, also for the export."""
    links = mock.Mock(return_value="https://files.test/zip")
    files.generate_presigned_url = links
    monkeypatch.setattr("plane.utils.invoice_export.S3Storage", files)
    return files


@pytest.fixture
def export(admin, later, store):
    """Make one, and answer the files in it."""

    def make(person=admin, **period):
        answer = person.call("post", "invoice-exports/", period or DECEMBER)
        assert (answer.status_code, answer.data["state"]) == (202, "making"), answer.data
        while later:
            name, about = later.pop(0)
            if name == "export":
                invoice_export_task.make_invoice_export(about)
        done = person.ok("get", f"invoice-exports/{answer.data['id']}/")
        assert done["state"] == "ready"
        [name] = [name for name in store.files if name.endswith("-invoices.zip")]
        found = zipfile.ZipFile(io.BytesIO(store.files.pop(name)))
        assert found.testzip() is None
        return done, {name: found.read(name) for name in found.namelist()}

    return make


def table(found, name):
    text = found[name].decode("utf-8")
    assert text[0] == "\ufeff"
    return list(csv.DictReader(io.StringIO(text[1:])))


def pay(admin, invoice, amount, **fields):
    return admin.ok("post", f"invoices/{invoice.id}/payments/", typed(amount, **fields))


@pytest.fixture
def taxed(ws, bakery, admin, ready):
    """1,000 with 21% tax, 500 with 9%, and 10 without."""

    def make():
        draft = draft_with(bakery, "10.00", by=admin.user)
        for name, percent, amount in (("High", 21, 1000), ("Low", 9, 500)):
            rate, _ = TaxRate.objects.get_or_create(workspace=ws, name=name, percent=percent)
            draft.lines.create(text=name, usual=amount, amount=amount, tax_rate=rate, sort_order=percent)
        return send_draft(draft, by=admin.user, total="1765.00")

    return make


class TestWhatIsInIt:
    def test_the_lists(self, admin, export, sent_invoice, bakery):
        invoice = sent_invoice(reference="Zoë's café", po_number="PO-9")
        pay(admin, invoice, "400")
        note = make_credit(invoice.id, [CreditPick(invoice.lines.get().id, 200)], by=admin.user)
        send_draft(note, by=admin.user, total="-200")
        draft_with(bakery, by=admin.user)
        done, found = export()
        assert done["invoice_count"] == 2
        assert set(found) == {
            *("invoices.csv", "lines.csv", "tax.csv", "tax-totals.csv", "payments.csv"),
            *("pdf/INV-0001.pdf", "pdf/CN-2026-0001.pdf"),
        }
        assert found["pdf/INV-0001.pdf"] == PDF
        first, second = table(found, "invoices.csv")
        assert (first["Number"], first["Client"], first["Reference"], first["PO number"]) == (
            *("INV-0001", "Bakery", "Zoë's café", "PO-9"),
        )
        assert (first["Total"], first["Still to pay"], first["State"]) == ("1000.00", "400.00", "Partly paid")
        # A minus stays a number, so a spreadsheet can add it up
        assert (second["Kind"], second["Total"], second["Corrects"]) == ("Credit note", "-200.00", "INV-0001")
        assert [row["Without tax"] for row in table(found, "lines.csv")] == ["1000.00", "-200.00"]

    def test_payments_add_up(self, admin, export, sent_invoice, bakery, clock):
        clock("2026-11-20T10:00")
        old = sent_invoice(due_date="2026-12-20")
        clock("2026-12-22T10:00")
        pay(admin, old, "1200", date="2026-12-05")
        sent_invoice(total="300")
        pay(admin, old, "150", kind="refund")
        pay(admin, old, "100", date="2026-11-30")
        _, found = export()
        rows = table(found, "payments.csv")
        # Also of an invoice from before, and not what came in before
        assert "INV-0001" in {row["Invoice"] for row in rows}
        assert [row["Number"] for row in table(found, "invoices.csv")] == ["INV-0002"]
        assert sum(D(row["Money"]) for row in rows if row["Money"]) == 1050
        kinds = {row["What"]: (row["Money"], row["Not money"]) for row in rows}
        assert kinds["Payment"] == ("1200.00", "")
        assert kinds["Refund"] == ("-150.00", "")
        assert kinds["Credit used"] == ("", "200.00")
        assert all(row["Not money"].startswith("-") for row in rows if row["What"] == "Kept as credit")

    def test_tax_totals_match_the_invoices(self, admin, export, taxed, sent_invoice):
        invoice = taxed()
        sent_invoice(total="50", currency="EUR")
        note = make_credit(invoice.id, [CreditPick(invoice.lines.get(tax_rate__name="High").id, D(100))], by=admin.user)
        send_draft(note, by=admin.user, total="-121.00")
        _, found = export()
        sums = defaultdict(lambda: [D(0), D(0)])
        for row in table(found, "tax.csv"):
            sums[row["Currency"], row["Tax rate"]][0] += D(row["Without tax"])
            sums[row["Currency"], row["Tax rate"]][1] += D(row["Tax"])
        expected = {
            **{("USD", "High"): [D(900), D(189)], ("USD", "Low"): [D(500), D(45)]},
            **{("USD", "No tax"): [D(10), D(0)], ("EUR", "No tax"): [D(50), D(0)]},
        }
        assert sums == expected
        together = {
            (row["Currency"], row["Tax rate"]): [D(row["Without tax"]), D(row["Tax"])]
            for row in table(found, "tax-totals.csv")
        }
        assert together == expected
        invoices = [row for row in table(found, "invoices.csv") if row["Currency"] == "USD"]
        assert sum(D(row["Tax"]) for row in invoices) == 234
        assert sum(D(row["Without tax"]) for row in invoices) == 1410

    def test_formulas_in_names(self, admin, export, bakery, sent_invoice):
        type(bakery).objects.filter(pk=bakery.pk).update(name="=1+1")
        bakery.refresh_from_db()
        invoice = sent_invoice(bakery, reference="@SUM(A1)")
        pay(admin, invoice, "10", note="+31 20")
        _, found = export()
        [row] = table(found, "invoices.csv")
        assert (row["Client"], row["Reference"]) == ("'=1+1", "'@SUM(A1)")
        assert table(found, "payments.csv")[0]["Note"] == "'+31 20"

    def test_a_missing_pdf(self, admin, export, sent_invoice, monkeypatch):
        gone, there = sent_invoice(), sent_invoice()
        real = invoice_export.document_bytes

        def read(document):
            if document.record_id == gone.id:
                raise DocumentError("Gone")
            return real(document)

        monkeypatch.setattr(invoice_export, "document_bytes", read)
        done, found = export()
        assert done["invoice_count"] == 2
        assert re.findall(r"INV-\d+", found["missing.txt"].decode()) == [gone.number]
        assert [name for name in found if name.startswith("pdf/")] == [f"pdf/{there.number}.pdf"]
        assert SentDocument.objects.filter(record_id=there.id).exists()

    def test_nothing_in_it(self, export):
        done, found = export(**{"from": "2026-01-01", "to": "2026-01-31"})
        assert (done["invoice_count"], table(found, "invoices.csv")) == (0, [])


class TestAsking:
    def test_longer_than_a_year(self, admin):
        def ask(first, last):
            return admin.call("post", "invoice-exports/", {"from": first, "to": last})

        for first, last in (("2026-01-01", "2027-01-01"), ("2024-02-29", "2025-03-01")):
            answer = ask(first, last)
            assert (answer.status_code, answer.data) == (400, {"error": "Pick a year or less.", "field": "to"})
        assert ask("2026-01-01", "2026-12-31").status_code == ask("2024-02-29", "2025-02-28").status_code == 202
        assert ask("2026-02-01", "2026-01-31").status_code == 400
        assert admin.refused("post", "invoice-exports/", {"to": "2026-01-31"})[1] == "from"

    def test_a_second_click_makes_no_second_one(self, admin, later, person):
        first, second = (admin.ok("post", "invoice-exports/", DECEMBER)["id"] for _ in range(2))
        assert (first == second, len(later)) == (True, 1)
        assert person(money="all").ok("post", "invoice-exports/", DECEMBER)["id"] != first

    def test_one_that_was_cut_off(self, admin, clock, later):
        first = admin.ok("post", "invoice-exports/", DECEMBER)["id"]
        clock("2026-12-22T11:01")
        assert admin.ok("get", f"invoice-exports/{first}/")["state"] == "failed"
        assert admin.ok("post", "invoice-exports/", DECEMBER)["id"] != first

    def test_storage_is_down(self, admin, store, later):
        made = admin.ok("post", "invoice-exports/", DECEMBER)["id"]
        store.fails = True
        invoice_export_task.make_invoice_export(made)
        assert admin.ok("get", f"invoice-exports/{made}/")["state"] == "failed"
        assert not FileAsset.objects.filter(entity_type="PRIVATE_INVOICE_EXPORT").exists()

    def test_who_may_download(self, admin, person, southside, export, sent_invoice, store):  # noqa: F811
        sent_invoice()
        done, _ = export()
        path = f"invoice-exports/{done['id']}/"
        for someone in (admin, person(money="all")):
            answer = someone.call("get", f"{path}file/")
            assert (answer.status_code, answer.url) == (302, "https://files.test/zip")
        assert store.generate_presigned_url.call_args.kwargs["expiration"] == 60
        for money, role in (("own", 15), ("none", 15), ("none", 5)):
            someone = person(money=money, role=role)
            for method, where in (("get", path), ("get", f"{path}file/"), ("post", "invoice-exports/")):
                assert someone.call(method, where, DECEMBER).status_code == 403
        for where in (path, f"{path}file/"):
            assert southside.call("get", where).status_code == 404
        # Nor through the pages for files
        asset = FileAsset.objects.get(entity_type="PRIVATE_INVOICE_EXPORT")
        for someone in (admin, person(role=5)):
            assert someone.get(f"/api/assets/v2/workspaces/northside/{asset.id}/").status_code in (403, 404)

    def test_only_their_own_workspace_is_in_it(self, southside, export, sent_invoice):  # noqa: F811
        sent_invoice()
        done, found = export(southside)
        assert done["invoice_count"] == 0
        assert "INV" not in b"".join(found.values()).decode("utf-8")

    def test_it_goes_away_after_a_week(self, admin, export, clock, store):
        done, _ = export()
        path = f"invoice-exports/{done['id']}/"
        clock("2026-12-28T10:00")
        invoice_export_task.delete_old_invoice_exports()
        assert admin.ok("get", path)["has_file"] is True
        clock("2026-12-29T11:00")
        store.delete_files = lambda names: False
        invoice_export_task.delete_old_invoice_exports()
        assert admin.ok("get", path)["has_file"] is True
        del store.delete_files
        invoice_export_task.delete_old_invoice_exports()
        assert admin.ok("get", path)["has_file"] is False
        assert admin.refused("get", f"{path}file/")[0].startswith("This file is gone.")
        clock("2027-01-22T10:00")
        invoice_export_task.delete_old_invoice_exports()
        assert admin.call("get", path).status_code == 404
        assert not InvoiceExport.all_objects.exists()
        assert Invoice.objects.count() == 0
