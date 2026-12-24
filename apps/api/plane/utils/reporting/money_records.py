# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""What's behind an amount in a report."""

# Django imports
from django.db.models import F

# Module imports
from plane.utils.reporting.behind import (
    NO_LIST,
    earned_behind,
    invoiced_behind,
    open_behind,
    profit_behind,
    ready_behind,
    spent_behind,
)
from plane.utils.reporting.catalog import DIVIDED
from plane.utils.reporting.money_columns import Amounts, Result
from plane.utils.reporting.money_rows import Spent, currencies_of
from plane.utils.reporting.periods import ReportError

BEHIND = {"earned": earned_behind, "invoiced": invoiced_behind, "to_invoice": ready_behind, "unpaid": open_behind}


def money_records(run, number, limit, offset) -> dict:
    """The rows of ``run`` are already those of one cell."""
    if number.key in DIVIDED:
        raise ReportError(NO_LIST, "column")
    found = _hours if run.source.key == "hours" else _results if number.who == "cost" else _records
    return {"column": number.key, "parts": None, **found(run, number.key, limit, offset)}


def _hours(run, key, limit, offset):
    hours, own = run.rows, run.reader.workspace.currency
    worths = hours.money.by_entry
    ids = [id for id in hours.rows.order_by(*hours.default_order).values_list("id", flat=True) if id in worths]
    page = hours.record_page(hours.rows.annotate(part=F("minutes"))).filter(id__in=ids[offset : offset + limit])
    return {
        "kind": "hours",
        "value": hours.money.level([])[()].data(own),
        "total": len(ids),
        "results": [
            {**data, "value": hours.money.of(row.id).data(own)} for row, data in zip(page, hours.record_data(page))
        ],
        "hidden": None,
    }


def _records(run, key, limit, offset):
    """Currency by currency, the workspace's own first."""
    pieces, total = run.rows.money.pieces(key), Amounts()
    for piece in pieces:
        total.put(piece.currency, piece.amount)
    rows = [piece.row for piece in pieces]
    lists = _lists(run, total, lambda currency: BEHIND[key](run.reader, rows, currency))
    return _one_after_the_other(lists, total.data(run.own_currency), limit, offset)


def _results(run, key, limit, offset):
    """What was spent, or what was earned with that below zero."""
    earned, spent = [], Spent()
    for rows, part in run.rows.money.result_cells.values():
        earned += rows
        spent.rows.extend(part.rows)
        spent.worked.extend(part.worked)
        spent.without.extend(part.without)
    value = Result.of(earned, spent).value(key, run.own_currency)
    if key == "cost":
        currencies = {row.currency for row in spent.rows}
        lists = _lists(run, currencies, lambda currency: spent_behind(run.reader, spent, currency))
    else:
        currencies = currencies_of(earned, spent)
        lists = _lists(run, currencies, lambda currency: profit_behind(run.reader, earned, spent, currency))
    return _one_after_the_other(lists, value, limit, offset)


def _lists(run, currencies, make) -> list:
    """A list for each currency. Without any there's nothing to list, and the kind of list is still known."""
    own = run.own_currency
    return [make(currency) for currency in sorted(currencies, key=lambda key: (key != own, key)) or [own]]


def _one_after_the_other(lists, value, limit, offset) -> dict:
    results, start = [], offset
    for one in lists:
        end = min(one.total, start + limit - len(results))
        if start < end:
            results += one.page(start, end)
        start = max(0, start - one.total)
    return {
        "kind": lists[0].kind,
        "value": value,
        "total": sum(one.total for one in lists),
        "results": [{**row, "value": [row["value"]]} for row in results],
        "hidden": _hidden([one.hidden for one in lists if one.hidden]),
    }


def _hidden(parts):
    if not parts:
        return None
    # What was spent never says how long it took
    minutes = {"minutes": sum(part["minutes"] for part in parts)} if "minutes" in parts[0] else {}
    return {
        "count": sum(part["count"] for part in parts),
        **minutes,
        "amount": [part["amount"] for part in parts],
    }
