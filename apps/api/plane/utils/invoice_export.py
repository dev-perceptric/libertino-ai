# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Everything a bookkeeper needs of a period, in one zip: lists for a spreadsheet, and the invoices themselves."""

# Python imports
import csv
import re
import tempfile
import zipfile
from collections import defaultdict
from datetime import date, timedelta
from decimal import Decimal
from io import TextIOWrapper
from uuid import uuid4

# Django imports
from django.utils import timezone

# Module imports
from plane.bgtasks.invoice_task import document_of
from plane.db.models import ExportState, FileAsset, Invoice, InvoiceExport, Payment, PaymentKind, PaymentState
from plane.settings.storage import S3Storage
from plane.utils.billing import address_line
from plane.utils.budget import ZERO, round_money
from plane.utils.csv_utils import sanitize_csv_row
from plane.utils.documents import DocumentError, document_bytes
from plane.utils.exception_logger import log_exception
from plane.utils.invoices import InvoiceRefusal
from plane.utils.payments import settled

# Private: it only opens through its export
PRIVATE_INVOICE_EXPORT = "PRIVATE_INVOICE_EXPORT"
LINK_DAYS = 7
LINK_SECONDS = 60
# One that takes longer than this was cut off
MOST_TIME = timedelta(hours=1)
# How long we remember that a file was there
KEPT_DAYS = 30
AT_A_TIME = 200

# These come in or go out as money. The others move credit, or say that nobody has to pay
PAYMENT_WORDS = {
    PaymentKind.PAYMENT: "Payment",
    PaymentKind.REFUND: "Refund",
    PaymentKind.CREDIT_USED: "Credit used",
    PaymentKind.MOVED_TO_CREDIT: "Kept as credit",
    PaymentKind.WRITTEN_OFF: "Written off",
}
HOW_WORDS = {"transfer": "Bank transfer", "card": "Card", "bank_debit": "Bank debit", "cash": "Cash", "other": "Other"}


def _year_later(day: date) -> date:
    try:
        return day.replace(year=day.year + 1)
    except ValueError:
        return date(day.year + 1, 3, 1)


def start_export(workspace, first_day, last_day, *, by) -> InvoiceExport:
    """Make it in the background. A second click gets the one that's being made."""
    from plane.bgtasks.invoice_export_task import make_invoice_export

    if last_day < first_day:
        raise InvoiceRefusal("Pick a last day that's after the first.", field="to")
    if last_day >= _year_later(first_day):
        raise InvoiceRefusal("Pick a year or less.", field="to")
    asked = {"workspace": workspace, "made_by": by, "first_day": first_day, "last_day": last_day}
    making = InvoiceExport.objects.filter(**asked, state=ExportState.MAKING, created_at__gt=timezone.now() - MOST_TIME)
    export = making.first()
    if export is None:
        export = InvoiceExport.objects.create(**asked)
        make_invoice_export.delay(str(export.id))
    return export


def state_of(export) -> str:
    is_cut_off = export.state == ExportState.MAKING and export.created_at < timezone.now() - MOST_TIME
    return ExportState.FAILED if is_cut_off else export.state


def finish_export(export) -> None:
    asset, count = None, 0
    try:
        with tempfile.TemporaryFile() as file:
            count = write_zip(file, export.workspace, export.first_day, export.last_day)
            asset = _store(export, file)
    except Exception as error:
        log_exception(error)
    state = ExportState.READY if asset else ExportState.FAILED
    making = InvoiceExport.objects.filter(pk=export.pk, state=ExportState.MAKING)
    if not making.update(state=state, asset=asset, invoice_count=count, updated_at=timezone.now()) and asset:
        # The same job ran twice, and the other one was first
        _throw_away(asset)


# What's in it


def write_zip(file, workspace, first_day, last_day) -> int:
    """Fill the file, and answer how many invoices are in it. Nothing is kept in memory but one invoice."""
    invoices = Invoice.objects.filter(
        workspace=workspace, sent_at__isnull=False, date__range=(first_day, last_day)
    ).order_by("date", "sent_at", "id")
    payments = Payment.objects.filter(
        workspace=workspace, state=PaymentState.DONE, date__range=(first_day, last_day)
    ).order_by("date", "created_at", "id")
    with zipfile.ZipFile(file, "w", zipfile.ZIP_DEFLATED) as found:
        _write(found, "invoices.csv", INVOICE_COLUMNS, _invoice_rows(invoices))
        _write(found, "lines.csv", LINE_COLUMNS, _line_rows(invoices))
        tax_sums = defaultdict(lambda: [ZERO, ZERO])
        _write(found, "tax.csv", TAX_COLUMNS, _tax_rows(invoices, tax_sums))
        _write(found, "tax-totals.csv", TAX_TOTAL_COLUMNS, ([*key, *sums] for key, sums in sorted(tax_sums.items())))
        _write(found, "payments.csv", PAYMENT_COLUMNS, _payment_rows(payments))
        return _add_documents(found, invoices)


INVOICE_COLUMNS = [
    *("Number", "Kind", "Date", "Due date", "Client", "Address", "Tax number", "Reference", "PO number"),
    *("Corrects", "Currency", "Without tax", "Tax", "Total", "Still to pay", "State", "Paid on"),
]
LINE_COLUMNS = [
    *("Invoice", "Date", "Client", "Text", "Quantity", "Unit", "Price", "Discount %", "Tax %", "Currency"),
    "Without tax",
]
TAX_COLUMNS = ["Invoice", "Date", "Client", "Tax number", "Tax rate", "Tax %", "Note", "Currency", "Without tax", "Tax"]
TAX_TOTAL_COLUMNS = ["Currency", "Tax rate", "Tax %", "Without tax", "Tax"]
PAYMENT_COLUMNS = ["Date", "Invoice", "Client", "What", "How", "Note", "Currency", "Money", "Not money"]


def _write(found, name, columns, rows) -> None:
    with found.open(name, "w") as raw, TextIOWrapper(raw, encoding="utf-8", newline="") as text:
        # The mark that makes a spreadsheet read accents
        text.write("\ufeff")
        writer = csv.writer(text)
        writer.writerow(columns)
        # Amounts are numbers here, so a minus stays a minus. Only texts can hold a formula
        writer.writerows(sanitize_csv_row(["" if value is None else value for value in row]) for row in rows)


def _pages(rows):
    """A few hundred at a time, so what they need more is asked once for all of them."""
    page = []
    for row in rows.iterator(chunk_size=AT_A_TIME):
        page.append(row)
        if len(page) == AT_A_TIME:
            yield page
            page = []
    if page:
        yield page


def _invoice_rows(invoices):
    for page in _pages(invoices.select_related("client", "credits")):
        stands = settled([invoice for invoice in page if not invoice.is_credit])
        for invoice in page:
            buyer, stand = invoice.content["buyer"], stands.get(invoice.id)
            yield [
                invoice.number,
                "Credit note" if invoice.is_credit else "Invoice",
                invoice.date,
                invoice.due_date,
                buyer["name"],
                address_line(buyer["address"]),
                buyer.get("tax_number"),
                invoice.reference,
                invoice.po_number,
                invoice.credits.number if invoice.credits else "",
                invoice.currency,
                *(round_money(value, invoice.currency) for value in (invoice.subtotal, invoice.tax, invoice.total)),
                round_money(stand.still_to_pay, invoice.currency) if stand else None,
                STATE_WORDS.get(invoice.state, "") if stand else "",
                invoice.paid_on,
            ]


STATE_WORDS = {"sent": "Open", "partly_paid": "Partly paid", "paid": "Paid", "credited": "Credited"}


def _signed(invoice, value) -> Decimal | None:
    """The document of a credit note says how much comes off. In a list that's below zero."""
    return None if value is None else round_money(Decimal(value) * (-1 if invoice.is_credit else 1), invoice.currency)


def _line_rows(invoices):
    for invoice in invoices.iterator(chunk_size=AT_A_TIME):
        for line in invoice.content["lines"]:
            yield [
                *(invoice.number, invoice.date, invoice.content["buyer"]["name"], line["text"]),
                *(_number(line["quantity"]), line["unit"], _number(line["price"]), _number(line["discount"])),
                *(_number(line["tax_percent"]), invoice.currency, _signed(invoice, line["amount"])),
            ]


def _number(value) -> Decimal | None:
    return Decimal(value) if value else None


def _tax_rows(invoices, sums):
    """Adds each to ``sums`` too, by currency and rate."""
    for invoice in invoices.iterator(chunk_size=AT_A_TIME):
        buyer, rest = invoice.content["buyer"], invoice.subtotal
        rows = []
        for tax in invoice.content["taxes"]:
            subtotal, amount = _signed(invoice, tax["subtotal"]), _signed(invoice, tax["amount"])
            rest -= subtotal
            rows.append((tax["name"], _number(tax["percent"]) or ZERO, tax["note"], subtotal, amount))
        if rest:
            rows.append(("No tax", ZERO, "", round_money(rest, invoice.currency), round_money(ZERO, invoice.currency)))
        for name, percent, note, subtotal, amount in rows:
            both = sums[invoice.currency, name, percent]
            both[0] += subtotal
            both[1] += amount
            who = (invoice.number, invoice.date, buyer["name"], buyer.get("tax_number"))
            yield [*who, name, percent, note, invoice.currency, subtotal, amount]


def _payment_rows(payments):
    for row in payments.select_related("invoice__client").iterator(chunk_size=AT_A_TIME):
        invoice = row.invoice
        out = row.kind in (PaymentKind.REFUND, PaymentKind.MOVED_TO_CREDIT)
        amount = round_money(-row.amount if out else row.amount, invoice.currency)
        is_money = row.kind in (PaymentKind.PAYMENT, PaymentKind.REFUND)
        yield [
            *(row.date, invoice.number, invoice.content["buyer"]["name"], PAYMENT_WORDS[row.kind]),
            *(HOW_WORDS.get(row.how, ""), row.note, invoice.currency),
            *((amount, None) if is_money else (None, amount)),
        ]


def _add_documents(found, invoices) -> int:
    count, missing, names = 0, [], set()
    for invoice in invoices.select_related("workspace", "sent_by").iterator(chunk_size=AT_A_TIME):
        count += 1
        try:
            pdf = document_bytes(document_of(invoice))
        except DocumentError:
            missing.append(invoice.number)
            continue
        name = re.sub(r"[^\w.-]", "-", invoice.number)
        name = f"{name}-{count}" if name in names else name
        names.add(name)
        found.writestr(f"pdf/{name}.pdf", pdf, compress_type=zipfile.ZIP_STORED)
    if missing:
        text = "These couldn't be added. You can download them from their own page:\n"
        found.writestr("missing.txt", text + "\n".join(missing) + "\n")
    return count


# The file


def _store(export, file) -> FileAsset | None:
    """A file nobody can reach through the pages for files. Its export checks who asks."""
    size, name = file.tell(), f"Invoices {export.first_day} to {export.last_day}.zip"
    file.seek(0)
    key = f"{export.workspace_id}/{uuid4().hex}-invoices.zip"
    # Without extra_args of our own, calls share one
    if not S3Storage().upload_file(file, key, "application/zip", extra_args={}):
        return None
    asset = FileAsset(
        workspace_id=export.workspace_id,
        asset=key,
        attributes={"name": name, "type": "application/zip", "size": size},
        size=size,
        entity_type=PRIVATE_INVOICE_EXPORT,
        entity_identifier=str(export.id),
        is_uploaded=True,
    )
    # It's nobody's upload, so nobody gets the rights of an uploader
    asset.save(disable_auto_set_user=True)
    return asset


def _throw_away(asset) -> None:
    """One that can't be deleted now is tried again tomorrow."""
    if S3Storage().delete_files([str(asset.asset)]):
        asset.delete(soft=False)


def download_link(export, request) -> str:
    asset = export.asset
    return S3Storage(request=request).generate_presigned_url(
        str(asset.asset), expiration=LINK_SECONDS, disposition="attachment", filename=asset.attributes["name"]
    )


def clean_up_exports() -> None:
    """Deletes files after their week."""
    now = timezone.now()
    old = InvoiceExport.objects.filter(created_at__lt=now - timedelta(days=LINK_DAYS), asset__isnull=False)
    for export in old.select_related("asset"):
        _throw_away(export.asset)
    InvoiceExport.objects.filter(created_at__lt=now - timedelta(days=KEPT_DAYS), asset=None).delete(soft=False)
