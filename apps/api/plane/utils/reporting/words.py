# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""English words for files and emails. The browser sends its own words along with a download."""

# Module imports
from plane.utils.reporting.catalog import CHOICES, SOURCES

MAX_WORD = 100

WORDS = {
    # Sources
    "hours": "Hours",
    "work_items": "Work items",
    "projects": "Projects",
    "clients": "Clients",
    # What a record is
    "date": "Date",
    "client": "Client",
    "project": "Project",
    "person": "Person",
    "project_lead": "Project lead",
    "made_by": "Made by",
    "work_item": "Work item",
    "note": "Note",
    "is_billable": "Billable",
    "is_late": "Late",
    "is_shared": "Shared with the client",
    "is_archived": "Archived",
    "state": "State",
    "state_group": "Kind of state",
    "priority": "Priority",
    "label": "Labels",
    "health": "Health",
    "start_date": "Start date",
    "due_date": "Due date",
    "created_at": "Created on",
    "completed_at": "Completed on",
    "monthly_hours": "Hours a month",
    "day": "Day",
    "week": "Week",
    "month": "Month",
    "quarter": "Quarter",
    "year": "Year",
    # Numbers
    "minutes": "Hours",
    "billable_minutes": "Billable hours",
    "billable_share": "Billable share",
    "entries": "Time entries",
    "open_count": "Open",
    "done_count": "Done",
    "done_share": "Done share",
    "late_count": "Late",
    "waiting_count": "Waiting for the client",
    "worth": "Worth",
    "earned": "Earned",
    "cost": "Cost",
    "profit": "Profit",
    "margin": "Margin",
    "price_per_hour": "Price per hour",
    "invoiced": "Invoiced",
    "to_invoice": "Ready to invoice",
    "unpaid": "Unpaid",
    # Values
    "none": "None",
    "none.client": "Without a client",
    "none.project": "Without a project",
    "none.person": "Nobody",
    "none.work_item": "No work item",
    "hidden.client": "A client you can't see",
    "hidden.project": "A project you can't see",
    "hidden.person": "A person you can't see",
    "yes": "Yes",
    "no": "No",
    "total": "Total",
    "priority.urgent": "Urgent",
    "priority.high": "High",
    "priority.medium": "Medium",
    "priority.low": "Low",
    "priority.none": "None",
    "state_group.backlog": "Backlog",
    "state_group.unstarted": "Unstarted",
    "state_group.started": "Started",
    "state_group.completed": "Completed",
    "state_group.cancelled": "Cancelled",
    "health.on_track": "On track",
    "health.at_risk": "At risk",
    "health.off_track": "Off track",
}

KNOWN = {
    *SOURCES,
    *(column.key for source in SOURCES.values() for column in (*source.facts, *source.numbers)),
    *(f"{kind}.{choice}" for kind, choices in CHOICES.items() for choice in choices),
    "none",
    "none.client",
    "none.project",
    "none.person",
    "none.work_item",
    "hidden.client",
    "hidden.project",
    "hidden.person",
    "yes",
    "no",
    "total",
}


def words_with(labels):
    """Our words, with the reader's own on top. Anything we don't know is left out."""
    own = {
        key: word
        for key, word in labels.items()
        if key in KNOWN and isinstance(word, str) and 0 < len(word.strip()) <= MAX_WORD
    }
    return {**WORDS, **own}


def value_word(words, kind, value):
    """A value as people read it: yes or no, or the name of a choice."""
    if isinstance(value, bool):
        return words["yes" if value else "no"]
    if isinstance(value, list) and kind != "money":
        return ", ".join(value)
    return words.get(f"{kind}.{value}", value) if kind in CHOICES else value


# Written out, for emails


def duration(minutes):
    hours, rest = divmod(minutes, 60)
    parts = [f"{hours}h"] if hours else []
    return " ".join([*parts, f"{rest}m"] if rest or not hours else parts)


def day_text(day):
    return f"{day.day} {day:%B} {day.year}"


def dates_text(start, end):
    if start == end:
        return day_text(start)
    if start.year != end.year:
        return f"{day_text(start)} – {day_text(end)}"
    return f"{start.day}{'' if start.month == end.month else f' {start:%B}'} – {day_text(end)}"


def time_text(group, first_day):
    """The name of a week, month or other part of time, by its first day."""
    return {
        "day": day_text(first_day),
        "week": f"Week of {day_text(first_day)}",
        "month": f"{first_day:%B} {first_day.year}",
        "quarter": f"Q{(first_day.month + 2) // 3} {first_day.year}",
        "year": str(first_day.year),
    }[group]
