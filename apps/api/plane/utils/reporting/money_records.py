# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""What's behind an amount in a report."""

# Django imports
from django.db.models import F

# Module imports
from plane.utils.reporting.behind import earned_behind, invoiced_behind, open_behind, ready_behind
from plane.utils.reporting.money_columns import Amounts

BEHIND = {"earned": earned_behind, "invoiced": invoiced_behind, "to_invoice": ready_behind, "unpaid": open_behind}


def money_records(run, number, limit, offset) -> dict:
    """The rows of ``run`` are already those of one cell."""
    found = _hours if run.source.key == "hours" else _records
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
    own, pieces = run.reader.workspace.currency, run.rows.money.pieces(key)
    currencies = sorted({piece.currency for piece in pieces}, key=lambda currency: (currency != own, currency))
    # Without a currency there's nothing to list, and the kind of list is still known
    lists = [BEHIND[key](run.reader, [piece.row for piece in pieces], currency) for currency in currencies or [own]]
    results, start = [], offset
    for one in lists:
        end = min(one.total, start + limit - len(results))
        if start < end:
            results += one.page(start, end)
        start = max(0, start - one.total)
    total = Amounts()
    for piece in pieces:
        total.put(piece.currency, piece.amount)
    return {
        "kind": lists[0].kind,
        "value": total.data(own),
        "total": sum(one.total for one in lists),
        "results": [{**row, "value": [row["value"]]} for row in results],
        "hidden": _hidden([one.hidden for one in lists if one.hidden]),
    }


def _hidden(parts):
    if not parts:
        return None
    return {
        "count": sum(part["count"] for part in parts),
        "minutes": sum(part["minutes"] for part in parts),
        "amount": [part["amount"] for part in parts],
    }
