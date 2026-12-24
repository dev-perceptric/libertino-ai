# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""The amounts in a report about hours, clients or projects.

The rest of a report is added up in the database. What work is worth is worked out here, with the same functions
as the dashboards and the questions, so they can't disagree. ``Reader.sees`` says who gets these columns.
"""

# Python imports
from collections import defaultdict
from dataclasses import dataclass
from decimal import Decimal
from functools import cached_property

# Django imports
from django.db.models import DateField
from django.db.models.functions import Cast

# Module imports
from plane.db.models import Invoice
from plane.utils.budget import ZERO, approved_time, line_worths, round_money, unplaced_worth
from plane.utils.profit import add_profit
from plane.utils.reporting.catalog import DIVIDED, TIME_GROUPS
from plane.utils.reporting.money_now import open_invoices, ready_now
from plane.utils.reporting.money_rows import cells, currencies_of, earned_rows, invoiced_rows, profit_of, spent_rows


class Amounts(dict):
    """An amount for each currency. Different currencies are never added up."""

    def put(self, currency, amount):
        self[currency] = self.get(currency, ZERO) + amount

    def __add__(self, other):
        total = Amounts(self)
        for currency, amount in other.items():
            total.put(currency, amount)
        return total

    def __radd__(self, start):
        # What ``sum`` starts with
        return self

    def data(self, first) -> list[dict]:
        """As people get it: ``first`` is the workspace's own currency. Empty when there's nothing."""
        return [
            {"currency": currency, "amount": str(round_money(amount, currency))}
            for currency, amount in sorted(self.items(), key=lambda row: (row[0] != first, row[0]))
            if amount
        ]


class Result(dict):
    """What something earned and cost, as a ``Profit`` for each currency in it. A total is worked out from these too,
    so a margin is always that of everything together."""

    @classmethod
    def of(cls, earned, spent):
        return cls({currency: profit_of(earned, spent, currency) for currency in currencies_of(earned, spent)})

    def __add__(self, other):
        return Result(
            {
                currency: add_profit(currency, [part[currency] for part in (self, other) if currency in part])
                for currency in {**self, **other}
            }
        )

    def __radd__(self, start):
        # What ``sum`` starts with
        return self

    def value(self, key, first):
        """As people get it. ``first`` is the workspace's own currency. None: there's more than one currency, or
        nothing to divide by."""
        if key == "cost":
            return Amounts({currency: numbers.cost for currency, numbers in self.items()}).data(first)
        if len(self) > 1:
            return None
        if not self:
            return None if key in DIVIDED else []
        [(currency, numbers)] = self.items()
        if key == "margin":
            # A part of one, as every share
            return None if numbers.margin is None else float(numbers.margin / 100)
        amount = numbers.profit if key == "profit" else numbers.hour_brought_in
        return None if amount is None else [{"currency": currency, "amount": str(round_money(amount, currency))}]


def amount_in(currency, value) -> Decimal | None:
    """The amount in one currency of what ``Amounts.data`` gave. None when there's nothing at all."""
    if not value:
        return None
    return next((Decimal(row["amount"]) for row in value if row["currency"] == currency), ZERO)


def others_than(currency, value) -> list[dict]:
    return [row for row in value if row["currency"] != currency]


class HoursMoney:
    """What the time in ``HoursRows`` is worth."""

    def __init__(self, hours):
        self.hours = hours
        self.groups = ()
        # Each entry with the values of these groups, and more than once when it has more, such as labels
        self.places = None
        self.worths = None

    @property
    def by_entry(self) -> dict:
        """The currency and amount of each entry. Time nobody pays for, or that waits for a yes, isn't in it."""
        if self.worths is None:
            self.read(())
        return self.worths

    def read(self, groups):
        """Reads the entries once for both their worth and their groups, because there can be many."""
        rows, names = self.hours.rows.filter(approved_time()), [f"group_{place}" for place in range(len(groups))]
        for group, name in zip(groups, names):
            rows = self.hours.grouped(rows, group, name)
            if group in TIME_GROUPS:
                # The database gives a month as a moment, and reading those one by one is slow
                rows = rows.annotate(**{f"{name}_day": Cast(name, DateField())})
        read = [f"{name}_day" if group in TIME_GROUPS else name for group, name in zip(groups, names)]
        rows = list(rows.order_by().values_list("id", "service_id", "client_key", "billable_minutes", *read))
        self.groups, self.places = tuple(groups), [(entry_id, *keys) for entry_id, _, _, _, *keys in rows]
        if self.worths is not None:
            return
        found = line_worths({line_id for _, line_id, *_ in rows if line_id}, self.hours.reader.today)
        companies = self.hours.reader.clients.companies
        self.worths = {}
        for entry_id, line_id, client_id, billed, *_ in rows:
            if line_id:
                worth = found.get(entry_id)
            else:
                client = companies.get(client_id)
                worth = client and (client.pays_in, unplaced_worth(client, billed))
            if worth and worth[1]:
                self.worths[entry_id] = worth

    def of(self, entry_id) -> Amounts:
        worth = self.by_entry.get(entry_id)
        return Amounts([worth] if worth else ())

    def level(self, groups) -> dict:
        """The amounts for each value of the groups, with the keys of ``DatabaseRows.level``."""
        found, size = defaultdict(Amounts), len(groups)
        if not groups:
            for worth in self.by_entry.values():
                found[()].put(*worth)
            return found
        if self.groups[:size] != tuple(groups):
            self.read(groups)
        # A report asks for its lowest level first, and that holds the ones above
        places = self.places if len(self.groups) == size else {row[: size + 1] for row in self.places}
        for entry_id, *keys in places:
            worth = self.by_entry.get(entry_id)
            if worth:
                found[tuple(keys)].put(*worth)
        return found

    def currencies(self, key) -> set:
        return {currency for currency, _ in self.by_entry.values()}


@dataclass(frozen=True)
class Piece:
    """One budget, invoice or piece of work that counts in a cell."""

    client_id: object
    project_id: object
    currency: str
    amount: Decimal
    row: object


class RecordMoney:
    """The amounts of the clients or projects in ``RecordRows``."""

    def __init__(self, records):
        self.records = records
        self.reader = records.reader
        self.by = records.source.counts_by
        self.known = {}

    def pieces(self, key) -> list[Piece]:
        if key not in self.known:
            ids = {item["id"] for item in self.records.items}
            follows = self.records.source.number(key).follows
            filters = [row for row in self.records.page_filters if row["field"] in follows]
            self.known[key] = [
                piece
                for piece in getattr(self, key)()
                if self.place(piece) in ids and all(_fits(piece, row) for row in filters)
            ]
        return self.known[key]

    @cached_property
    def results(self) -> dict:
        """What each of them earned and cost."""
        return {id: Result.of(earned, spent) for id, (earned, spent) in self.result_cells.items()}

    @cached_property
    def result_cells(self) -> dict:
        """The rows they're made of. Only for someone with ``Money.sees_all``."""
        earned = [piece.row for piece in self.pieces("earned")]
        ids, by = {item["id"] for item in self.records.items}, f"{self.by}_id"
        follows = self.records.source.number("cost").follows
        filters = [row for row in self.records.page_filters if row["field"] in follows]
        spent = spent_rows(self.reader.workspace.slug, self.spans, self.reader.today).only(
            lambda row: getattr(row, by) in ids and all(_fits(row, one) for one in filters)
        )
        return cells(earned, spent, lambda row: getattr(row, by))

    def place(self, piece):
        return getattr(piece, f"{self.by}_id")

    def amounts(self, key) -> dict:
        found = defaultdict(Amounts)
        for piece in self.pieces(key):
            found[self.place(piece)].put(piece.currency, piece.amount)
        return found

    def currencies(self, key) -> set:
        if self.records.source.number(key).who == "cost":
            values = (result.value(key, self.reader.workspace.currency) or [] for result in self.results.values())
            return {row["currency"] for value in values for row in value}
        return {piece.currency for piece in self.pieces(key)}

    # The columns

    @property
    def spans(self):
        return [(self.records.period.start, self.records.period.end)]

    def earned(self):
        budgets = self.reader.money_budgets().filter(**{f"{self.by}__in": [item["id"] for item in self.records.items]})
        rows = earned_rows(budgets.select_related("client__workspace", "project"), self.spans, self.reader.today)
        return [Piece(row.client_id, row.project_id, row.currency, row.amount, row) for row in rows]

    def invoiced(self):
        rows = invoiced_rows(Invoice.readable_by(self.reader.user, self.reader.workspace.slug), self.spans)
        return [Piece(row.client_id, None, row.currency, row.amount, row) for row in rows]

    def to_invoice(self):
        return [
            Piece(row.budget.client_id, row.budget.project_id, row.budget.currency, row.amount, row)
            for row in ready_now(self.reader)
        ]

    def unpaid(self):
        return [
            Piece(row.invoice.client_id, None, row.invoice.currency, row.left, row)
            for row in open_invoices(self.reader)
        ]


def _fits(piece, row) -> bool:
    id = getattr(piece, f"{row['field']}_id")
    return (id and str(id)) in row["value"]
