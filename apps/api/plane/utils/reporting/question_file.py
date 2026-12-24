# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""The table of a question as a CSV file."""

# Python imports
import csv
import io

# Module imports
from plane.utils.csv_utils import sanitize_csv_row, sanitize_csv_value
from plane.utils.reporting.files import CONTENT_TYPES, file_name
from plane.utils.reporting.questions import Answer
from plane.utils.reporting.words import MAX_WORD

# English, for when the browser has no word of its own
WORDS = {
    "total": "Total",
    "currency": "Currency",
    # Columns
    "amount": "Amount",
    "billable_minutes": "Billable hours",
    "booked": "Booked",
    "budget": "Budget",
    "client": "Client",
    "cost": "Cost",
    "date": "Date",
    "days_late": "Days late",
    "due": "Due date",
    "earned": "Earned",
    "finished": "Finished on",
    "free": "Free",
    "left": "Left to pay",
    "left_minutes": "Hours left",
    "margin": "Margin",
    "maybe": "Maybe",
    "minutes": "Hours",
    "missing": "Missing",
    "number": "Number",
    "on_its_way": "On its way",
    "over": "Over",
    "people": "People",
    "person": "Person",
    "planned": "Planned",
    "planned_minutes": "Planned hours",
    "price_per_hour": "Price per hour",
    "problem": "What's missing",
    "profit": "Profit",
    "project": "Project",
    "reason": "Why",
    "room": "Working hours",
    "share": "Share",
    "used": "Used amount",
    "used_minutes": "Used hours",
    "work": "Work",
    "worked": "Worked",
    # "total" is the last row, so the column has its own word
    "column.total": "Total amount",
    # Values
    "reason.over": "Over",
    "reason.nearly": "Nearly used up",
    "reason.past_end": "Past its end",
    "problem.address": "No billing address",
    "problem.currencies": "Different currencies",
    "problem.recipient": "Nobody gets the invoices",
}


def words_with(labels: dict) -> dict:
    own = {
        key: word
        for key, word in labels.items()
        if key in WORDS and isinstance(word, str) and 0 < len(word.strip()) <= MAX_WORD
    }
    return {**WORDS, **own}


def question_file(answer: Answer, name: str, labels: dict) -> tuple[str, bytes, str]:
    """(filename, content, content type). Amounts are plain numbers, with their currency in the last column."""
    words, columns = words_with(labels), answer.columns
    has_money = any(column.kind == "money" for column in columns)
    text = io.StringIO()
    # Excel reads accents only with this mark in front
    text.write("\ufeff")
    writer = csv.writer(text)
    header = [words.get(f"column.{column.key}") or words[column.key] for column in columns]
    writer.writerow(sanitize_csv_row([*header, *([words["currency"]] if has_money else [])]))

    def write(cells, first=None):
        row = [_text(column, cells.get(column.key), words) for column in columns]
        if first:
            row[0] = first
        if has_money:
            row.append(next((cell["currency"] for cell in cells.values() if isinstance(cell, dict)), ""))
        writer.writerow(row)

    for row in answer.rows:
        write(row.cells)
    for total in answer.totals:
        write(total, sanitize_csv_value(words["total"]))
    return file_name(name, "csv"), text.getvalue().encode("utf-8"), CONTENT_TYPES["csv"]


def _text(column, value, words) -> str:
    if value is None:
        return ""
    if column.kind == "money":
        return value["amount"]
    if column.kind == "minutes":
        return f"{value / 60:.2f}"
    if column.kind == "percent":
        return f"{value}%"
    if column.kind == "number":
        return str(value)
    # What people typed never runs as a formula
    return sanitize_csv_value(words.get(f"{column.key}.{value}", value) if column.kind == "code" else value)
