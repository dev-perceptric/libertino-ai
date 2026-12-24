# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""A report as a PDF: the page as it looks now, in the agency's look."""

# Module imports
from plane.utils.documents import TOO_LONG, DocumentError, UnsupportedLetters, render_pdf
from plane.utils.reporting.catalog import THINGS
from plane.utils.reporting.periods import ReportError
from plane.utils.reporting.query import report_scope
from plane.utils.reporting.table import Table
from plane.utils.reporting.words import value_word

# Drawing more takes longer than anybody waits
MAX_PDF_ROWS = 1_000
TOO_MANY_ROWS = f"A PDF holds {MAX_PDF_ROWS:,} rows. Pick Excel or CSV for all of them."
TOO_LONG_FOR_PDF = "This report is too long for a PDF. Pick Excel or CSV."
NOT_NOW = "We can't make a PDF right now. Pick Excel or CSV, or try again in a while."

KINDS = {"count": "number", "hours": "number", **{kind: kind for kind in ("minutes", "share", "money", "date", "time")}}


def draw_report(workspace, data, language):
    """The PDF of ``report_data``. It can take half a minute, so call it outside a transaction."""
    try:
        return render_pdf(workspace, "report", data, language=language)
    except UnsupportedLetters as error:
        raise ReportError(str(error), "format")
    except DocumentError as error:
        raise ReportError(TOO_LONG_FOR_PDF if str(error) == TOO_LONG else NOT_NOW, "format")


def report_data(run, name, words):
    """What the ``report`` document in apps/live draws, with the reader's words."""
    tree = run.tree(MAX_PDF_ROWS) if run.groups else run.plain(MAX_PDF_ROWS + 1)
    rows = [row for row in tree if row["level"] == len(run.groups)] if run.groups else tree
    if len(rows) > MAX_PDF_ROWS:
        raise ReportError(TOO_MANY_ROWS, "format")
    table = Table(run, words)
    scope = report_scope(run)
    return {
        "name": name,
        "first": run.period and run.period.start,
        "last": run.period and run.period.end,
        "today": run.reader.today,
        # They can name another client, which nobody outside the team may read
        "filters": [_filter_data(run, row, words) for row in run.definition["filters"] if not run.reader.is_outside],
        "chart": _chart_data(run, run.chart(tree), words),
        "columns": _columns(run, table),
        "rows": [_cells(table.row(row)) for row in rows],
        "totals": _cells(table.total()),
        "scope": scope if scope["seen"] < scope["all"] and not run.reader.is_outside else None,
    }


def _columns(run, table):
    columns = []
    for key, kind, label in zip([*run.groups, *run.visible], table.kinds, table.header()):
        column = {"label": label, "kind": KINDS.get(kind, "text")}
        columns.append({**column, "unit": key} if kind == "time" else column)
    return columns


def _cells(values):
    return [value if value is None or isinstance(value, (str, int, float, list)) else float(value) for value in values]


def _filter_data(run, row, words):
    field, op, value = run.source.filter(row["field"]), row["op"], row["value"]
    if field.kind == "date":
        op = {"more": "after", "less": "before"}.get(op, op)
    if isinstance(value, list):
        value = ", ".join(_filter_word(run.reader, field.kind, item, words) for item in value)
    elif isinstance(value, bool):
        value = value_word(words, field.kind, value)
    return {"label": words[field.key], "op": op, "value": value}


def _filter_word(reader, kind, value, words):
    if value is None:
        return words.get(f"none.{kind}", words["none"])
    if kind in THINGS:
        # A filter someone else saved can name something this reader can't see
        return {str(id): name for id, name in reader.names(kind).items()}.get(value, words[f"hidden.{kind}"])
    return value_word(words, kind, value)


def _chart_data(run, chart, words):
    if chart is None or chart["is_too_long"]:
        return None
    asked = run.definition["chart"]
    number = run.source.number(asked["column"])
    kinds = [(group, run.source.fact(group).kind) for group in run.groups] or [(None, "record")]

    def bar(row, place=0):
        _, kind = kinds[place]
        label = words.get(f"none.{kind}", words["none"]) if row["key"] is None else row["name"]
        return {"label": label or value_word(words, kind, row["key"]), "value": row["value"]}

    data = {
        "kind": asked["kind"],
        "label": words[number.key],
        "unit": KINDS[number.kind],
        "total": chart["total"],
        "bars": [{**bar(row), "parts": [bar(part, 1) for part in row["parts"]]} for row in chart["rows"]],
    }
    if number.kind == "money":
        data["currency"] = run.own_currency
        if chart.get("others"):
            data["others"] = chart["others"]
    if kinds[0][1] == "time":
        data["time"] = kinds[0][0]
    if chart["rest"]:
        data["rest"] = chart["rest"]
    return data
