# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Everything a report can be about: the sources, their fields, and who may see each one.

A fact says what a record is, such as its client. A number adds up, such as its minutes.
A new number is one line here. The table, charts, files and emails follow by themselves.
"""

# Python imports
from dataclasses import dataclass

# Module imports
from plane.db.models import Issue, ProjectHealth, StateGroup

TIME_GROUPS = ("day", "week", "month", "quarter", "year")
CHARTS = ("table", "number", "bars", "line", "stacked", "donut")
# What's left of what work earned, divided by something else
DIVIDED = ("margin", "price_per_hour")

# Kinds with a fixed list of values, in the order people expect them
CHOICES = {
    "state_group": [group for group in StateGroup.values if group != StateGroup.TRIAGE],
    "priority": [key for key, _ in Issue.PRIORITY_CHOICES],
    "health": ProjectHealth.values,
}
# Kinds whose values are the ids of records
THINGS = ("client", "project", "person")

OPS = {
    **{kind: ("is", "is_not") for kind in (*THINGS, *CHOICES, "label", "state")},
    "text": ("contains",),
    "work_item": ("contains",),
    "date": ("more", "less", "empty", "not_empty"),
    "minutes": ("more", "less"),
    "bool": ("is",),
}


@dataclass(frozen=True)
class Fact:
    key: str
    kind: str
    can_group: bool = False
    can_filter: bool = True
    is_column: bool = True
    # A record can have more than one, so rows can add up to more than the total
    has_many: bool = False
    who: str = "team"

    @property
    def can_sort(self):
        return self.is_column and not self.has_many


@dataclass(frozen=True)
class Borrowed:
    """A number of another source, counted for this record."""

    source: str
    number: str
    by: str
    # The date the period limits. None: it's about now
    date: str | None


@dataclass(frozen=True)
class Number:
    key: str
    kind: str
    who: str = "team"
    can_filter: bool = False
    # (part, whole). Divided after adding up, so a group's share is its total by its total
    share_of: tuple[str, str] | None = None
    borrowed: Borrowed | None = None
    # Whether it's about today, whatever the period
    is_now: bool = False
    # Of an amount: the modules it takes, and the filters of a dashboard it can follow
    needs: tuple = ()
    follows: tuple = ()
    # Below zero there's no part of a whole to draw
    can_be_below_zero: bool = False

    @property
    def adds_up(self) -> bool:
        """Whether two rows can be added up. A share and a price per hour are divided again for each total."""
        return self.share_of is None and self.key not in DIVIDED


@dataclass(frozen=True)
class Source:
    key: str
    facts: tuple
    numbers: tuple
    dates: tuple
    # Starting points: (key, definition)
    starts: tuple
    can_be_now: bool = False
    # Each row is something with a name, so it can be a bar without a group
    names_rows: bool = False

    @property
    def counts_by(self):
        """What the borrowed numbers are counted for, when each row is a client or a project."""
        return next((number.borrowed.by for number in self.numbers if number.borrowed), None)

    def fact(self, key):
        return next((fact for fact in self.facts if fact.key == key), None)

    def number(self, key):
        return next((number for number in self.numbers if number.key == key), None)

    def column(self, key):
        fact = self.fact(key)
        return fact if fact and fact.is_column else self.number(key)

    def filter(self, key):
        field = self.fact(key) or self.number(key)
        return field if field and field.can_filter else None


TIMES = tuple(Fact(key, "time", can_group=True, can_filter=False, is_column=False) for key in TIME_GROUPS)


def _start(source, columns, groups=(), filters=(), sort=None, chart=("table", None), date="date", period="this_month"):
    kind, column = chart
    return {
        "source": source,
        "date": date,
        "period": {"key": period} if date else {},
        "filters": [{"field": field, "op": op, "value": value} for field, op, value in filters],
        "groups": list(groups),
        "columns": list(columns),
        "sort": sort or {},
        "chart": {"kind": kind, **({"column": column} if column else {})},
    }


HOURS_COLUMNS = ("minutes", "billable_minutes", "billable_share")
IS_OPEN = ("state_group", "is_not", ["completed", "cancelled"])
IS_IN_USE = ("is_archived", "is", False)


def _of_hours(key, kind, by, **kwargs):
    return Number(key, kind, borrowed=Borrowed("hours", key, by, "date"), **kwargs)


def _of_work(key, by, date=None):
    return Number(key, "count", borrowed=Borrowed("work_items", key, by, date))


def _money(key, needs=("budgets",), follows=(), is_now=False):
    """See ``plane.utils.reporting.money_columns``."""
    return Number(key, "money", who="money", needs=needs, follows=follows, is_now=is_now)


def _result(key, follows, kind="money", **kwargs):
    """What work cost, and what's left of what it earned. Only for people who see all money, and never for someone
    outside the team."""
    return Number(key, kind, who="cost", needs=("budgets",), follows=follows, **kwargs)


def _results(*follows):
    return (
        _result("cost", follows),
        _result("profit", follows, can_be_below_zero=True),
        _result("margin", follows, "share"),
        _result("price_per_hour", follows),
    )


HOURS = Source(
    key="hours",
    dates=("date",),
    facts=(
        Fact("date", "date"),
        Fact("client", "client", can_group=True),
        Fact("project", "project", can_group=True),
        Fact("person", "person", can_group=True),
        Fact("work_item", "work_item", can_group=True),
        Fact("note", "text"),
        Fact("is_billable", "bool", can_group=True),
        Fact("project_lead", "person", can_group=True),
        Fact("state", "state", can_group=True),
        Fact("state_group", "state_group", can_group=True),
        Fact("priority", "priority", can_group=True),
        Fact("label", "label", can_group=True, has_many=True),
        *TIMES,
    ),
    numbers=(
        Number("minutes", "minutes", can_filter=True),
        Number("billable_minutes", "minutes"),
        Number("billable_share", "share", share_of=("billable_minutes", "minutes")),
        Number("entries", "count"),
        _money("worth"),
    ),
    starts=(
        ("by_client", _start("hours", HOURS_COLUMNS, ["client"], chart=("bars", "minutes"))),
        ("by_person", _start("hours", HOURS_COLUMNS, ["person"], chart=("bars", "minutes"))),
        ("by_project", _start("hours", HOURS_COLUMNS, ["project"], chart=("bars", "minutes"))),
        ("by_week", _start("hours", HOURS_COLUMNS, ["week"], chart=("line", "minutes"))),
        (
            "every_entry",
            _start("hours", ["date", "person", "client", "project", "work_item", "note", "is_billable", "minutes"]),
        ),
    ),
)

WORK_ITEMS = Source(
    key="work_items",
    dates=("created_at", "start_date", "due_date", "completed_at"),
    can_be_now=True,
    facts=(
        Fact("work_item", "work_item"),
        Fact("project", "project", can_group=True),
        Fact("client", "client", can_group=True),
        Fact("person", "person", can_group=True, has_many=True),
        Fact("made_by", "person", can_group=True),
        Fact("state", "state", can_group=True),
        Fact("state_group", "state_group", can_group=True),
        Fact("priority", "priority", can_group=True),
        Fact("label", "label", can_group=True, has_many=True),
        Fact("is_late", "bool", can_group=True),
        Fact("is_shared", "bool", can_group=True),
        Fact("start_date", "date"),
        Fact("due_date", "date"),
        Fact("completed_at", "date"),
        Fact("created_at", "date"),
        *TIMES,
    ),
    numbers=(
        Number("work_items", "count"),
        Number("open_count", "count"),
        Number("done_count", "count"),
        Number("late_count", "count"),
        Number("waiting_count", "count"),
        Number("done_share", "share", share_of=("done_count", "work_items")),
    ),
    starts=(
        (
            "open_by_person",
            _start("work_items", ["open_count", "late_count"], ["person"], [IS_OPEN], None, ("bars", "open_count"), ""),
        ),
        (
            "open_by_project",
            _start(
                "work_items", ["open_count", "late_count"], ["project"], [IS_OPEN], None, ("bars", "open_count"), ""
            ),
        ),
        (
            "late_list",
            _start(
                "work_items",
                ["work_item", "client", "project", "person", "due_date", "priority"],
                filters=[("is_late", "is", True)],
                sort={"column": "due_date", "descending": False},
                date="",
            ),
        ),
        (
            "done_by_month",
            _start(
                "work_items",
                ["done_count"],
                ["month"],
                [("state_group", "is", ["completed"])],
                chart=("line", "done_count"),
                date="completed_at",
                period="last_12_months",
            ),
        ),
    ),
)

PROJECTS = Source(
    key="projects",
    # Limits the hours and the finished work
    dates=("date",),
    names_rows=True,
    facts=(
        Fact("project", "project"),
        Fact("client", "client", has_many=True),
        Fact("project_lead", "person", can_group=True),
        Fact("health", "health", can_group=True),
        Fact("start_date", "date"),
        Fact("due_date", "date"),
        Fact("created_at", "date"),
        Fact("is_archived", "bool"),
    ),
    numbers=(
        Number("projects", "count"),
        _of_hours("minutes", "minutes", "project"),
        _of_hours("billable_minutes", "minutes", "project"),
        Number("billable_share", "share", share_of=("billable_minutes", "minutes")),
        _of_work("done_count", "project", "completed_at"),
        _of_work("open_count", "project"),
        _of_work("late_count", "project"),
        _money("earned", follows=("client",)),
        *_results("client"),
        _money("to_invoice", ("budgets", "billing"), ("client",), is_now=True),
    ),
    starts=(
        (
            "all_projects",
            _start(
                "projects",
                [
                    "project",
                    "client",
                    "project_lead",
                    "health",
                    "due_date",
                    "minutes",
                    "done_count",
                    "open_count",
                    "late_count",
                ],
                filters=[IS_IN_USE],
            ),
        ),
        (
            "by_lead",
            _start(
                "projects",
                ["projects", "minutes", "open_count", "late_count"],
                ["project_lead"],
                [IS_IN_USE],
                chart=("bars", "open_count"),
            ),
        ),
    ),
)

CLIENTS = Source(
    key="clients",
    dates=("date",),
    names_rows=True,
    facts=(
        Fact("client", "client"),
        Fact("project", "project", has_many=True),
        Fact("created_at", "date"),
        Fact("monthly_hours", "hours", can_filter=False),
    ),
    numbers=(
        _of_hours("minutes", "minutes", "client"),
        _of_hours("billable_minutes", "minutes", "client"),
        Number("billable_share", "share", share_of=("billable_minutes", "minutes")),
        _of_work("done_count", "client", "completed_at"),
        _of_work("open_count", "client"),
        _of_work("late_count", "client"),
        _of_work("waiting_count", "client"),
        _money("earned", follows=("project",)),
        *_results("project"),
        _money("invoiced", ("billing",)),
        _money("to_invoice", ("budgets", "billing"), ("project",), is_now=True),
        _money("unpaid", ("billing",), is_now=True),
    ),
    starts=(
        (
            "all_clients",
            _start(
                "clients",
                ["client", "monthly_hours", "minutes", "billable_minutes", "open_count", "late_count", "waiting_count"],
                chart=("bars", "minutes"),
            ),
        ),
    ),
)

SOURCES = {source.key: source for source in (HOURS, WORK_ITEMS, PROJECTS, CLIENTS)}


def is_about_now(source, number):
    """Whether a period leaves this number as it is."""
    if number.share_of:
        return any(is_about_now(source, source.number(key)) for key in number.share_of)
    return number.is_now or number.borrowed is not None and number.borrowed.date is None


def charts_for(source, groups, column):
    """The ways to show a report that make sense for what's in it."""
    facts = [source.fact(key) for key in groups]
    number = source.number(column)
    has_parts = number.adds_up and not number.can_be_below_zero
    fits = {
        "table": True,
        "number": True,
        "bars": bool(facts) or source.names_rows,
        "line": bool(facts) and facts[0].kind == "time",
        "stacked": len(facts) > 1 and has_parts and not facts[1].has_many,
        "donut": bool(facts) and has_parts and facts[0].kind != "time" and not facts[0].has_many,
    }
    return [kind for kind in CHARTS if fits[kind]]


def catalog_for(reader):
    """What this person can build a report with, and the things to pick from."""
    return {
        "sources": [_source_data(source, reader) for source in SOURCES.values() if reader.has(source)],
        "values": {**reader.values(), **CHOICES},
    }


def _source_data(source, reader):
    facts = [fact for fact in source.facts if reader.sees(source, fact)]
    numbers = [number for number in source.numbers if reader.sees(source, number)]
    return {
        "key": source.key,
        "dates": list(source.dates),
        "can_be_now": source.can_be_now,
        "names_rows": source.names_rows,
        "groups": [fact.key for fact in facts if fact.can_group],
        "charts": [
            kind for kind in CHARTS if kind in ("table", "number", "bars") or any(fact.can_group for fact in facts)
        ],
        "columns": [
            {
                "key": fact.key,
                "kind": fact.kind,
                "is_number": False,
                "is_share": False,
                "is_now": False,
                "can_sort": fact.can_sort,
            }
            for fact in facts
            if fact.is_column
        ]
        + [
            {
                "key": number.key,
                "kind": number.kind,
                "is_number": True,
                # Whether rows can't be added up
                "is_share": not number.adds_up,
                "is_now": is_about_now(source, number),
                "can_sort": True,
            }
            for number in numbers
        ],
        "filters": [
            {"key": field.key, "kind": field.kind, "ops": list(OPS[field.kind])}
            for field in (*facts, *numbers)
            if field.can_filter
        ],
        "starts": [{"key": key, "definition": definition} for key, definition in source.starts],
    }
