# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Questions with an answer that's ready: one sentence, a chart, a table and what to do next.

A sentence is a key and the numbers in it. The browser has the texts, so there's one for every language, and the same
numbers always give the same words. What each question works out is in ``work_questions`` and ``money_questions``.
"""

# Python imports
from dataclasses import dataclass, field
from datetime import date
from decimal import ROUND_HALF_UP, Decimal
from functools import cache

# Module imports
from plane.utils.budget import round_money
from plane.utils.reporting.periods import Period, ReportError, add_months, period_days

MAX_YEARS = 3
NO_NUMBER = "You don't have access to this number."
# In a chart, the longest ones say enough
MAX_BARS = 12

# The order on the page
ORDER = (
    *("profit", "budgets", "ready", "owes"),
    *("client_profit", "longer", "client_hours", "client_work"),
    *("workload", "billed", "missing", "own_time"),
)


def money_data(amount, currency) -> dict:
    return {"amount": str(round_money(amount, currency)), "currency": currency}


def percent_text(part, whole) -> str | None:
    """With one decimal, such as "47.8". None when there's nothing to compare with."""
    return str((Decimal(part) * 100 / Decimal(whole)).quantize(Decimal("0.1"))) if whole else None


def whole_percent(part, whole) -> int:
    """Half a percent goes up."""
    return int((Decimal(part) * 100 / Decimal(whole)).quantize(Decimal(1), ROUND_HALF_UP)) if whole else 0


@dataclass
class Sentence:
    key: str
    params: dict = field(default_factory=dict)


@dataclass
class Note:
    key: str
    params: dict = field(default_factory=dict)
    url: str | None = None


@dataclass
class Action:
    key: str
    url: str


@dataclass
class Column:
    key: str
    # text, date, minutes, number, percent, money, or code for a word the app has a text for
    kind: str = "minutes"


@dataclass
class Row:
    key: str
    # What isn't known, or isn't theirs to see, is left out
    cells: dict
    url: str | None = None
    # Why it stands out, such as "over"
    flag: str | None = None


@dataclass
class Chart:
    # columns: one for each month. bars: one for each row
    kind: str
    unit: str
    series: list[dict]
    currency: str | None = None
    # Of amounts: what there is in other currencies, which has no bar
    others: list[dict] = field(default_factory=list)


@dataclass
class Answer:
    sentence: Sentence
    columns: list[Column] = field(default_factory=list)
    rows: list[Row] = field(default_factory=list)
    # One for each currency
    totals: list[dict] = field(default_factory=list)
    notes: list[Note] = field(default_factory=list)
    actions: list[Action] = field(default_factory=list)
    chart: Chart | None = None
    # The same thing as a report, for whoever wants to change it
    builder: dict | None = None
    # More lists under the table
    more: dict = field(default_factory=dict)


def bars(rows: list[Row], name: str, number: str, unit="minutes", currency=None, keeps_zero=False) -> Chart | None:
    """A bar for each of the first rows that has this number. None when all of them are zero."""
    if not any(row.cells.get(number) for row in rows):
        return None
    points = [
        {"key": row.key, "name": row.cells.get(name), "value": row.cells[number]}
        for row in rows
        if row.cells.get(number) or (keeps_zero and number in row.cells)
    ]
    return Chart("bars", unit, [{"key": number, "points": points[:MAX_BARS]}], currency)


class Question:
    """One of the questions. ``reader`` is a ``plane.utils.reporting.query.Reader`` everywhere."""

    key: str
    # money, clients or team
    group: str
    # The parts of the app it can't be answered without
    needs: tuple[str, ...] = ()
    needs_client = False
    # Without one it's about now
    has_period = True
    period = "this_month"
    # The columns that have a list behind them
    records: tuple[str, ...] = ()

    def is_on(self, reader) -> bool:
        return {"reports", *self.needs} <= reader.modules

    def may_see(self, reader) -> bool:
        return True

    def scope(self, reader) -> dict:
        """How many projects it could look at."""
        return reader.scope()

    def answer(self, reader, first: date | None, last: date | None, client=None) -> Answer:
        raise NotImplementedError

    def behind(self, reader, first, last, client, row: str, column: str, currency: str):
        """What a number of the table is made of, as a ``plane.utils.reporting.behind.Behind``. Only for columns with
        ``has_records``. ``row`` is the key of a row, or empty for the total."""
        raise NotImplementedError


@cache
def all_questions() -> dict[str, Question]:
    from plane.utils.reporting.money_questions import MONEY_QUESTIONS
    from plane.utils.reporting.profit_questions import PROFIT_QUESTIONS
    from plane.utils.reporting.work_questions import WORK_QUESTIONS

    found = {question.key: question() for question in (*MONEY_QUESTIONS, *PROFIT_QUESTIONS, *WORK_QUESTIONS)}
    return {key: found[key] for key in ORDER if key in found}


def questions_for(reader) -> list[Question]:
    return [question for question in all_questions().values() if question.is_on(reader) and question.may_see(reader)]


def find_question(key: str, reader) -> Question:
    question = all_questions().get(key)
    if question is None or not question.is_on(reader):
        raise ReportError("There's no question here.", status=404)
    if not question.may_see(reader):
        raise ReportError(NO_NUMBER, status=403)
    return question


def asked_period(question: Question, reader, asked: dict) -> Period | None:
    """The days someone picked, or the ones this question starts with."""
    if not question.has_period:
        return None
    period = period_days({"key": question.period, **asked}, reader.today, reader.week_start)
    if period.end >= add_months(period.start, MAX_YEARS * 12):
        raise ReportError("Pick three years at most.", "period")
    return period


def asked_client(question: Question, reader, client_id):
    """The client it's about. None when nobody said, and the question needs one."""
    if not question.needs_client or client_id is None:
        return None
    if client_id not in reader.client_ids:
        raise ReportError("There's no client here that you can open.", status=404)
    return reader.clients.companies[client_id]


def clients_to_pick(reader) -> list[dict]:
    names = sorted(reader.names("client").items(), key=lambda row: row[1].casefold())
    return [{"id": str(client_id), "name": name} for client_id, name in names]


def answer_data(question: Question, reader, period: Period | None, answer: Answer) -> dict:
    chart = answer.chart
    return {
        "key": question.key,
        "period": {"start": period.start.isoformat(), "end": period.end.isoformat()} if period else None,
        "is_now": not question.has_period,
        "scope": question.scope(reader),
        "sentence": {"key": f"{question.key}.{answer.sentence.key}", "params": answer.sentence.params},
        "notes": [{"key": note.key, "params": note.params, "url": note.url} for note in answer.notes],
        "chart": {
            **{"kind": chart.kind, "unit": chart.unit, "currency": chart.currency},
            **{"series": chart.series, "others": chart.others},
        }
        if chart
        else None,
        "columns": [
            {"key": column.key, "kind": column.kind, "has_records": column.key in question.records}
            for column in answer.columns
        ],
        "rows": [{"key": row.key, "url": row.url, "flag": row.flag, "cells": row.cells} for row in answer.rows],
        "totals": answer.totals,
        "actions": [{"key": action.key, "url": action.url} for action in answer.actions],
        "builder": answer.builder,
        **answer.more,
    }
