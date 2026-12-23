# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Writes a report as a CSV or Excel file."""

# Python imports
import csv
import io
from datetime import date

# Third party imports
from openpyxl import Workbook
from openpyxl.cell import WriteOnlyCell
from openpyxl.cell.cell import ILLEGAL_CHARACTERS_RE

# Module imports
from plane.utils.csv_utils import sanitize_csv_row, sanitize_csv_value
from plane.utils.path_validator import sanitize_filename
from plane.utils.reporting.query import ReportRun, all_rows
from plane.utils.reporting.words import value_word, words_with

MAX_ROWS = 500_000

CONTENT_TYPES = {
    "csv": "text/csv; charset=utf-8",
    "xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
}
EXCEL_FORMATS = {"minutes": "0.00", "share": "0.00%", "date": "yyyy-mm-dd", "time": "yyyy-mm-dd"}
DATES = ("date", "time")


def make_file(definition, reader, *, format, name, labels):
    """(filename, content, content type) of a report, as this reader sees it."""
    table = Table(ReportRun(definition, reader), words_with(labels))
    rows = all_rows(definition, reader, MAX_ROWS)
    content = (_csv if format == "csv" else _excel)(table, rows)
    return file_name(name, format), content, CONTENT_TYPES[format]


def file_name(name, format):
    # A slash would cut the name off there
    clean = sanitize_filename(name.replace("/", "-").replace("\\", "-"))
    return f"{clean or 'report'}.{format}"


class Table:
    """The columns of a file: first what it's split by, then the columns of the report."""

    def __init__(self, run, words):
        self.run = run
        self.words = words
        self.groups = [(key, run.source.fact(key).kind) for key in run.groups]
        self.columns = [(key, run.source.column(key).kind) for key in run.visible]
        self.kinds = [kind for _, kind in (*self.groups, *self.columns)]

    def header(self):
        return [self.words[key] for key, _ in (*self.groups, *self.columns)]

    def row(self, row):
        return [
            *(self.group_value(*group, row, place) for place, group in enumerate(self.groups)),
            *(value_word(self.words, kind, row["values"][key]) for key, kind in self.columns),
        ]

    def group_value(self, key, kind, row, place):
        found = row["keys"][place]
        if found is None:
            return self.words.get(f"none.{kind}", self.words["none"])
        return row["names"][place] or value_word(self.words, kind, found)

    def total(self):
        numbers = [self.run.totals.get(key) for key, _ in self.columns]
        cells = [*(None for _ in self.groups), *numbers]
        if cells and cells[0] is None:
            cells[0] = self.words["total"]
        return cells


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
    return f"{value * 100:.2f}%" if kind == "share" else value


def _excel(table, rows):
    book = Workbook(write_only=True)
    sheet = book.create_sheet("Report")
    sheet.append([_clean(word) for word in table.header()])
    for row in rows:
        sheet.append([_cell(sheet, kind, value) for kind, value in zip(table.kinds, table.row(row))])
    # The first cell may hold the word for the total, whatever its column is about
    sheet.append([_cell(sheet, kind, value) for kind, value in zip(table.kinds, table.total())])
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
