# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Writes a report as a CSV, Excel or PDF file."""

# Python imports
import csv
import io
from datetime import date
from decimal import Decimal
from functools import partial

# Third party imports
from openpyxl import Workbook
from openpyxl.cell import WriteOnlyCell
from openpyxl.cell.cell import ILLEGAL_CHARACTERS_RE

# Module imports
from plane.utils.csv_utils import sanitize_csv_row, sanitize_csv_value
from plane.utils.path_validator import sanitize_filename
from plane.utils.reporting.pdf import draw_report, report_data
from plane.utils.reporting.query import ReportRun, all_rows
from plane.utils.reporting.table import Table
from plane.utils.reporting.words import words_with

MAX_ROWS = 500_000

CONTENT_TYPES = {
    "csv": "text/csv; charset=utf-8",
    "xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    "pdf": "application/pdf",
}
EXCEL_FORMATS = {"minutes": "0.00", "money": "#,##0.00", "share": "0.00%", "date": "yyyy-mm-dd", "time": "yyyy-mm-dd"}
DATES = ("date", "time")


def make_file(definition, reader, *, format, name, labels, language="en"):
    """Reads a report as this reader sees it. Gives a call that returns (filename, content, content type).

    Drawing a PDF takes a while, so make that call when the database is free again.
    """
    run, words = ReportRun(definition, reader), words_with(labels)
    if format == "pdf":
        content = partial(draw_report, reader.workspace, report_data(run, name, words), language)
    else:
        write = _csv if format == "csv" else _excel
        written = write(Table(run, words), all_rows(run, MAX_ROWS))
        content = lambda: written  # noqa: E731
    return lambda: (file_name(name, format), content(), CONTENT_TYPES[format])


def file_name(name, format):
    # A slash would cut the name off there
    clean = sanitize_filename(name.replace("/", "-").replace("\\", "-"))
    return f"{clean or 'report'}.{format}"


def _hours(minutes):
    return round(minutes / 60, 2)


def _csv(table, rows):
    text = io.StringIO()
    # Excel reads accents only with this mark in front
    text.write("\ufeff")
    writer = csv.writer(text)
    writer.writerow(sanitize_csv_row(table.header()))
    for row in rows:
        writer.writerow(sanitize_csv_row([_text(kind, value) for kind, value in zip(table.kinds, table.row(row))]))
    return text.getvalue().encode("utf-8")


def _text(kind, value):
    if value is None:
        return ""
    if kind == "minutes":
        return f"{_hours(value):.2f}"
    if kind == "money":
        return ", ".join(f"{row['amount']} {row['currency']}" for row in value)
    return f"{value * 100:.2f}%" if kind == "share" else value


def _excel(table, rows):
    book = Workbook(write_only=True)
    sheet = book.create_sheet("Report")
    # Amounts have a column for each currency, so people can add them up
    currencies = [table.run.currencies(key) if kind == "money" else None for key, kind in table.shown]

    def cells(values):
        found = []
        for (_, kind), own, value in zip(table.shown, currencies, values):
            if own is None or isinstance(value, str):
                found.append(_cell(sheet, kind, value))
                found += [None] * (len(own or [0]) - 1)
                continue
            amounts = {row["currency"]: Decimal(row["amount"]) for row in value or ()}
            found += [_cell(sheet, kind, amounts.get(currency)) for currency in own]
        return found

    head = []
    for word, own in zip(table.header(), currencies):
        head += [_clean(f"{word} ({currency})") for currency in own] if own else [_clean(word)]
    sheet.append(head)
    for row in rows:
        sheet.append(cells(table.row(row)))
    # The first cell may hold the word for the total, whatever its column is about
    sheet.append(cells(table.total()))
    file = io.BytesIO()
    book.save(file)
    return file.getvalue()


def _cell(sheet, kind, value):
    if value is None or kind not in EXCEL_FORMATS:
        return _clean(value)
    if kind in DATES:
        try:
            value = date.fromisoformat(value)
        except ValueError:
            # A word, such as the one for none
            return _clean(value)
    elif isinstance(value, str):
        return _clean(value)
    cell = WriteOnlyCell(sheet, value=_hours(value) if kind == "minutes" else value)
    cell.number_format = EXCEL_FORMATS[kind]
    return cell


def _clean(value):
    """Text that Excel can keep and won't run as a formula."""
    if not isinstance(value, str):
        return value
    return sanitize_csv_value(ILLEGAL_CHARACTERS_RE.sub("", value))
