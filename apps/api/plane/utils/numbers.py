# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Running numbers for documents, such as INV-0042: no gaps, and never the same one twice."""

# Python imports
import re
from dataclasses import dataclass
from datetime import date

# Django imports
from django.db import connection, transaction

# Module imports
from plane.db.models import NumberSeries
from plane.utils.activity import changes_between, record_activity

HIGHEST = 999_999_999


@dataclass(frozen=True)
class Series:
    """How a series starts out. ``in_use`` once something takes numbers from it, so it's on the settings page."""

    prefix: str
    module: str
    name: str
    has_year: bool = False
    restarts_yearly: bool = False
    in_use: bool = False


SERIES = {
    "invoice": Series("INV", "billing", "Invoices", in_use=True),
    "credit_note": Series("CN", "billing", "Credit notes", has_year=True, restarts_yearly=True, in_use=True),
    "proposal": Series("PRO", "sales", "Proposals", in_use=True),
    "expense": Series("EXP", "budgets", "Expenses", in_use=True),
    "budget": Series("BUD", "budgets", "Budgets", in_use=True),
}


class SeriesError(Exception):
    """A change that would break a series. The text is for the person making it."""


def ensure_series(workspace, keys) -> None:
    """Create the rows that are missing. Two people doing this at once is fine."""
    there = set(NumberSeries.objects.filter(workspace=workspace, series__in=keys).values_list("series", flat=True))
    NumberSeries.objects.bulk_create(
        [
            NumberSeries(
                workspace=workspace,
                series=key,
                prefix=SERIES[key].prefix,
                has_year=SERIES[key].has_year,
                restarts_yearly=SERIES[key].restarts_yearly,
            )
            for key in keys
            if key not in there
        ],
        ignore_conflicts=True,
    )


def _locked(workspace, series):
    rows = NumberSeries.objects.select_for_update().filter(workspace=workspace, series=series)
    row = rows.first()
    if row is None:
        ensure_series(workspace, [series])
        row = rows.get()
    return row


def lock_series(workspace, *keys: str) -> None:
    """Hold more than one series, for documents that go out together. In the order ``change_series`` takes them."""
    ensure_series(workspace, keys)
    rows = NumberSeries.objects.select_for_update().filter(workspace=workspace, series__in=keys).order_by("id")
    # Reading them is what takes the locks
    list(rows.values_list("id", flat=True))


def _counts_alone(row, year) -> bool:
    return row.restarts_yearly and year > row.restarts_from


def next_of(row, year: int) -> int:
    """The number that comes next for a document of this year."""
    return row.next_by_year.get(str(year), 1) if _counts_alone(row, year) else row.next_number


def _set_next(row, year, number):
    if _counts_alone(row, year):
        row.next_by_year = {**row.next_by_year, str(year): number}
    else:
        row.next_number = number


def _text(row, year, number):
    return f"{row.prefix}-{year}-{number:04}" if row.has_year else f"{row.prefix}-{number:04}"


def example(row, year: int) -> str:
    """How the next number of this year looks."""
    return _text(row, year, next_of(row, year))


def next_number(workspace, series: str, on: date) -> str:
    """Take the next number of a series for a document dated ``on``.

    Call it in the transaction that saves the document, as late as you can: others wait for their number until
    it's done. If the save fails, the number goes to the next one.
    """
    if series not in SERIES:
        raise KeyError(series)
    if not connection.in_atomic_block:
        raise RuntimeError("Take a number in the transaction that saves the document.")
    row = _locked(workspace, series)
    number = next_of(row, on.year)
    _set_next(row, on.year, number + 1)
    if row.has_year and not row.restarts_yearly:
        # A restart turned on later has to leave the years alone that were counted together
        row.restarts_from = max(row.restarts_from, on.year)
    if row.prefix not in row.used_prefixes:
        row.used_prefixes = [*row.used_prefixes, row.prefix]
    row.save(update_fields=["next_number", "next_by_year", "restarts_from", "used_prefixes", "updated_at"])
    return _text(row, on.year, number)


def _values(row, year):
    return {
        "prefix": row.prefix,
        "next_number": next_of(row, year),
        "has_year": row.has_year,
        "restarts_yearly": row.restarts_yearly,
    }


def _check_prefix(others, prefix):
    if not re.fullmatch(r"[A-Z0-9]{1,8}", prefix):
        raise SeriesError("Use up to 8 letters and digits.")
    for row in others:
        name = SERIES[row.series].name
        if row.prefix == prefix:
            raise SeriesError(f"{name} already use {prefix}. Pick other letters.")
        if prefix in row.used_prefixes:
            raise SeriesError(f"{name} already have numbers with {prefix}. Pick other letters.")


@transaction.atomic
def change_series(workspace, series, data: dict, *, by, year: int) -> NumberSeries:
    """Change ``prefix``, ``next_number`` (the one of ``year``), ``has_year`` or ``restarts_yearly``."""
    ensure_series(workspace, list(SERIES))
    # All of them, so two people can't give the same letters to two series
    rows = list(NumberSeries.objects.select_for_update().filter(workspace=workspace).order_by("id"))
    row = next(row for row in rows if row.series == series)
    before = _values(row, year)

    if "prefix" in data:
        row.prefix = data["prefix"].strip().upper()
        _check_prefix([other for other in rows if other is not row], row.prefix)
    row.has_year = data.get("has_year", row.has_year)
    restarts = data.get("restarts_yearly", row.restarts_yearly)
    if restarts and not row.has_year:
        name = SERIES[series].name.lower()
        raise SeriesError(f"Add the year to the number first. Otherwise two {name} could share a number.")
    if restarts and not row.restarts_yearly:
        # What was given out this year, or for a later one, keeps its count
        row.restarts_from = max(row.restarts_from, year)
    if row.restarts_yearly and not restarts:
        row.next_number = max(row.next_number, *row.next_by_year.values(), 1)
        row.restarts_from = max(row.restarts_from, *map(int, row.next_by_year), 0)
        row.next_by_year = {}
    row.restarts_yearly = restarts

    if "next_number" in data:
        now = next_of(row, year)
        if data["next_number"] < now:
            raise SeriesError(f"The next number can only go up. It's {now} now.")
        if data["next_number"] > HIGHEST:
            raise SeriesError("That number is too long.")
        _set_next(row, year, data["next_number"])
    row.save()
    record_activity(row, "updated", actor=by, changes=changes_between(before, _values(row, year)))
    return row
