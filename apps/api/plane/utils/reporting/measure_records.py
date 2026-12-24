# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""What's behind a bar or a number on a dashboard, for the measures of ``plane.utils.reporting.measures``."""

# Python imports
from datetime import timedelta

# Module imports
from plane.utils.client_portal import person_name
from plane.utils.reporting.behind import (
    NO_LIST,
    Behind,
    budget_row,
    earned_behind,
    invoiced_behind,
    listed,
    not_there,
    open_behind,
    profit_behind,
    ready_behind,
    spent_behind,
)
from plane.utils.reporting.measures import MEASURES, MONTH, PERSON, WEEK, key_of
from plane.utils.reporting.money_rows import earned_rows
from plane.utils.reporting.periods import ReportError
from plane.utils.reporting.work_questions import Billed

# Stands for the whole number. None is a part of its own: what has no client, project or person
ALL = object()


def measure_records(data, measure: str, split: str, key, currency: str) -> tuple[str, Behind]:
    """The column that's added up, and the list. ``data`` is a ``plane.utils.dashboard.ChartData``."""
    if measure not in LISTS:
        raise ReportError(NO_LIST, "measure")
    if split == MONTH and key is not ALL and key not in {first.replace(day=1).isoformat() for first, _ in data.months}:
        raise not_there()
    column, find = LISTS[measure]
    behind = find(MEASURES[measure], data, split, key, currency)
    # A month or a week without anything has a bar too
    is_missing = key is not ALL and split not in (MONTH, WEEK) and not behind.total and not behind.hidden
    if is_missing:
        raise not_there()
    return column, behind


def only(key, rows, part_of) -> list:
    return [row for row in rows if key is ALL or key == ((own := part_of(row)) and str(own))]


def _earned(measure, data, split, key, currency):
    rows = earned_rows(measure.budgets(data), data.spans(split), data.today)
    return earned_behind(data.reader, only(key, rows, key_of(data, split)), currency)


def _only_of(measure, data, split, key, spent):
    part_of = measure.key_of(data, split)
    return spent if key is ALL else spent.only(lambda row: bool(only(key, [row], part_of)))


def _cost(measure, data, split, key, currency):
    return spent_behind(data.reader, _only_of(measure, data, split, key, measure.spent(data, split)), currency)


def _profit(measure, data, split, key, currency):
    earned, spent = measure.rows(data, split)
    earned = only(key, earned, measure.key_of(data, split))
    return profit_behind(data.reader, earned, _only_of(measure, data, split, key, spent), currency)


def _invoiced(measure, data, split, key, currency):
    return invoiced_behind(data.reader, only(key, measure.rows(data, split), key_of(data, split)), currency)


def _to_invoice(measure, data, split, key, currency):
    return ready_behind(data.reader, only(key, measure.rows(data), lambda row: row.budget.client_id), currency)


def _unpaid(measure, data, split, key, currency):
    return open_behind(data.reader, only(key, measure.rows(data), lambda row: row.invoice.client_id), currency)


def _busy(measure, data, split, key, currency):
    """The billed time in it."""
    [(first, last)] = data.spans(split)
    last = min(last, data.today)
    people = list(measure.people(data, first, last))
    if split == WEEK and key is not ALL:
        week = next((week for week in data.weeks if key == week.isoformat()), None)
        if week is None:
            raise not_there()
        first, last = max(first, week), min(last, week + timedelta(days=6))
    else:
        people = only(key, people, lambda user_id: user_id)
    return Billed().time_of(data.reader, first, last, people)


def _hours_left(measure, data, split, key, currency):
    rows = only(key, measure.rows(data), lambda row: measure.part(row[0], split)[0])
    rows.sort(key=lambda row: -row[1])
    shown = [budget_row(budget, data.slug, value=left) for budget, left in rows]
    return listed("budgets", shown, sum(left for _, left in rows))


def _open_deals(measure, data, split, key, currency):
    deals = only(key, measure.rows(data), lambda deal: deal.owner_id if split == PERSON else deal.client_id)
    rows = [
        {
            "id": str(deal.id),
            "name": deal.name,
            "client": deal.client.name,
            "person": person_name(deal.owner) if deal.owner_id else None,
            "url": f"/{data.slug}/deals/{deal.id}/",
            "value": 1,
        }
        for deal in deals
    ]
    return listed("deals", rows, len(rows))


# Not here: the budgets that need a look, which are the list themselves, and numbers that are divided by another
LISTS = {
    "earned": ("amount", _earned),
    "cost": ("amount", _cost),
    "profit": ("amount", _profit),
    "invoiced": ("amount", _invoiced),
    "to_invoice": ("amount", _to_invoice),
    "unpaid": ("left", _unpaid),
    "overdue": ("left", _unpaid),
    "busy": ("billable_minutes", _busy),
    "hours_left": ("left_minutes", _hours_left),
    "open_deals": ("deals", _open_deals),
}
