# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""The one shape of a report, for the builder, saved reports, files and emails."""

# Python imports
from datetime import date
from uuid import UUID

# Module imports
from plane.utils.reporting.catalog import CHARTS, CHOICES, OPS, SOURCES, THINGS, charts_for, is_about_now
from plane.utils.reporting.periods import ReportError, period_days

MAX_GROUPS, MAX_COLUMNS, MAX_FILTERS, MAX_VALUES, MAX_TEXT = 3, 12, 20, 50, 255
NO_ACCESS = "This report uses numbers you don't have access to."
PAGE_FILTERS = ("client", "project", "person")


def clean_definition(data, reader, kept=None):
    """A definition that can be worked out, or a ``ReportError`` that names the setting to change.

    ``kept`` is the report as it was saved. The ids in its filters stay, also when this person can't see them.
    """
    source = SOURCES.get(data.get("source")) if isinstance(data, dict) and _is_text(data.get("source")) else None
    if source is None:
        raise ReportError("Pick what your report is about.", "source")
    day, period = _date(data, source, reader)
    groups = _groups(data, source, reader, day)
    columns = _columns(data, source, groups)
    filters = _filters(data, source, reader, kept or {})
    if has_costs(source, columns):
        _refuse_people(source, groups, filters)
    return {
        "source": source.key,
        "date": day,
        "period": period,
        "filters": filters,
        "groups": groups,
        "columns": columns,
        "sort": _sort(data, source, reader, columns, kept or {}),
        "chart": _chart(data, source, reader, groups, columns, kept or {}),
    }


def has_costs(source, columns) -> bool:
    """Whether these columns say what your work costs, or what you make on it."""
    return any(number and number.who == "cost" for number in map(source.number, columns))


def _refuse_people(source, groups, filters):
    """Someone can be the only one on a project, and then its cost is theirs."""
    for field, keys in (("groups", groups), ("filters", [row["field"] for row in filters])):
        if any(source.fact(key) and source.fact(key).kind == "person" for key in keys):
            raise ReportError(
                "Costs can't be split or filtered by person. Take that out, or take out the costs.", field
            )


def _is_text(value):
    return isinstance(value, str)


def _keys(data, field):
    keys = data.get(field) or []
    if not isinstance(keys, list) or not all(_is_text(key) for key in keys):
        raise ReportError("We couldn't read this setting. Pick it again.", field)
    if len(set(keys)) < len(keys):
        raise ReportError("You picked the same thing twice. Take one out.", field)
    return keys


def _date(data, source, reader):
    day, period = data.get("date") or "", data.get("period") or {}
    if not day and len(source.dates) == 1:
        [day] = source.dates
    if not day:
        if period:
            raise ReportError("Pick which date the period is about.", "date")
        return "", {}
    if day not in source.dates:
        raise ReportError("Pick a date from the list.", "date")
    days = period_days(period, reader.today, reader.week_start)
    if period["key"] == "custom":
        return day, {"key": "custom", "start": days.start.isoformat(), "end": days.end.isoformat()}
    return day, {"key": period["key"]}


def _groups(data, source, reader, day):
    groups = _keys(data, "groups")
    if len(groups) > MAX_GROUPS:
        raise ReportError(f"You can split a report by up to {MAX_GROUPS} things.", "groups")
    for key in groups:
        fact = source.fact(key)
        if fact is None or not fact.can_group:
            raise ReportError("This report can't be split that way. Pick something from the list.", "groups")
        if not reader.sees(source, fact):
            raise ReportError(NO_ACCESS, "groups", status=403)
        if fact.kind == "time" and not day:
            raise ReportError("Pick a date and a period first, so there's something to split by.", "groups")
    return groups


def _columns(data, source, groups):
    columns = _keys(data, "columns")
    if not columns:
        raise ReportError("Pick at least one column.", "columns")
    if len(columns) > MAX_COLUMNS:
        raise ReportError(f"You can show up to {MAX_COLUMNS} columns.", "columns")
    for key in columns:
        if source.column(key) is None:
            raise ReportError("Pick columns from the list.", "columns")
        if groups and source.number(key) is None:
            raise ReportError("Once a report is split, its columns are numbers. Take out the others.", "columns")
    return columns


def _may_use(source, reader, column, kept):
    """An order or a chart says something about a number too. What was saved like that stays, and doesn't show."""
    return kept.get("column") == column or reader.sees(source, source.column(column))


def _sort(data, source, reader, columns, kept):
    sort = data.get("sort") or {}
    if not sort:
        return {}
    column = sort.get("column") if isinstance(sort, dict) else None
    if column not in columns:
        raise ReportError("Sort by one of the columns in your report.", "sort")
    if not _may_use(source, reader, column, kept.get("sort") or {}):
        raise ReportError(NO_ACCESS, "sort", status=403)
    descending = sort.get("descending", True)
    if not isinstance(descending, bool):
        raise ReportError("Pick which way to sort.", "sort")
    fact = source.fact(column)
    if fact and not fact.can_sort:
        raise ReportError("This column can hold more than one value, so it can't be sorted. Pick another.", "sort")
    return {"column": column, "descending": descending}


def _chart(data, source, reader, groups, columns, kept):
    chart = data.get("chart") or {"kind": "table"}
    kind = chart.get("kind") if isinstance(chart, dict) else None
    if kind == "table":
        return {"kind": "table"}
    if not _is_text(kind) or kind not in CHARTS:
        raise ReportError("Pick how to show your report.", "chart")
    column = chart.get("column")
    if column not in columns or source.number(column) is None:
        raise ReportError("Pick the number to show. It has to be a column in your report.", "chart")
    if not _may_use(source, reader, column, kept.get("chart") or {}):
        raise ReportError(NO_ACCESS, "chart", status=403)
    if kind not in charts_for(source, groups, column):
        raise ReportError("This chart doesn't fit your report. Pick another one.", "chart")
    return {"kind": kind, "column": column}


# Filters


def _filters(data, source, reader, kept):
    filters = data.get("filters") or []
    if not isinstance(filters, list) or not all(isinstance(row, dict) for row in filters):
        raise ReportError("We couldn't read your filters. Pick them again.", "filters")
    if len(filters) > MAX_FILTERS:
        raise ReportError(f"You can use up to {MAX_FILTERS} filters.", "filters")
    kept_ids = {
        (row["field"], value)
        for row in kept.get("filters") or []
        if isinstance(row["value"], list)
        for value in row["value"]
    }
    return [_filter(row, source, reader, kept_ids) for row in filters]


def _filter(row, source, reader, kept_ids):
    key, op, value = row.get("field"), row.get("op"), row.get("value")
    field = source.filter(key) if _is_text(key) else None
    if field is None or op not in OPS[field.kind]:
        raise ReportError("This report can't be filtered that way. Pick something from the list.", "filters")
    if not reader.sees(source, field):
        raise ReportError(NO_ACCESS, "filters", status=403)
    if op in ("is", "is_not") and field.kind != "bool":
        value = _values(field, value, reader, kept_ids)
    elif op in ("empty", "not_empty"):
        value = None
    else:
        value = _value(field, value)
    return {"field": key, "op": op, "value": value}


def _value(field, value):
    if field.kind == "bool":
        if isinstance(value, bool):
            return value
        raise ReportError("Pick yes or no.", "filters")
    if field.kind == "date":
        try:
            return date.fromisoformat(value).isoformat()
        except (TypeError, ValueError):
            raise ReportError("Pick a day.", "filters")
    if field.kind == "minutes":
        if isinstance(value, int) and not isinstance(value, bool) and 0 <= value < 10**9:
            return value
        raise ReportError("Type how long, such as 1:30.", "filters")
    if _is_text(value) and value.strip() and len(value) <= MAX_TEXT and "\x00" not in value:
        return value
    raise ReportError("Type the words to look for.", "filters")


def _values(field, values, reader, kept_ids):
    """The things to filter by, where None stands for nothing, such as work without a client."""
    if not isinstance(values, list) or not values:
        raise ReportError("Pick at least one thing to filter by.", "filters")
    if len(values) > MAX_VALUES:
        raise ReportError(f"You can filter by up to {MAX_VALUES} things at once.", "filters")
    if not all(
        value is None or (_is_text(value) and len(value) <= MAX_TEXT and "\x00" not in value) for value in values
    ):
        raise ReportError("Pick what to filter by from the list.", "filters")
    if field.kind in THINGS:
        values = [value and _id(value) for value in values]
        known = reader.names(field.kind)
        if any(value and (field.key, value) not in kept_ids and UUID(value) not in known for value in values):
            raise ReportError("One of these isn't there anymore, or you can't see it. Pick another.", "filters")
    elif field.kind in CHOICES and any(value and value not in CHOICES[field.kind] for value in values):
        raise ReportError("Pick what to filter by from the list.", "filters")
    return values


def _id(value):
    try:
        return str(UUID(value))
    except ValueError:
        raise ReportError("Pick what to filter by from the list.", "filters")


# Dashboards


def with_page(definition, page):
    """The definition with a dashboard's period and filters on top, and what of those it can't use."""
    source = SOURCES[definition["source"]]
    ignored = []
    definition = {**definition}
    chart_number = source.number(definition["chart"].get("column") or "")
    shown = [chart_number] if chart_number else [source.number(key) for key in definition["columns"]]
    amounts = [number for number in shown if number and number.who in ("money", "cost")]
    follows = bool(definition["date"]) and not (chart_number and is_about_now(source, chart_number))
    if page.get("period"):
        if definition["date"]:
            definition["period"] = page["period"]
        if not follows:
            ignored.append("period")
    for field in PAGE_FILTERS:
        if not page.get(field):
            continue
        if not source.filter(field):
            ignored.append(field)
            continue
        # A client has hours in more than one project, so there it's the hours that have to follow
        limits_numbers = source.counts_by and source.counts_by != field
        part = "page_filters" if limits_numbers else "filters"
        definition[part] = [
            *definition.get(part, []),
            {"field": field, "op": "is", "value": [value and str(value) for value in page[field]]},
        ]
        if limits_numbers and any(field not in number.follows for number in amounts):
            ignored.append(field)
    if page.get("compare") and (not follows or definition["chart"]["kind"] == "table"):
        ignored.append("compare")
    return definition, ignored
