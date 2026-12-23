# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""The history of a budget. Its lines and sections are in there too, with their name, so it can still be read
after a line is deleted.

A field of a line is called ``line_price``, ``line_quantity`` and so on, and its values look like
``{"id", "name", "value", "month"}``. ``month`` is the first day of the period a new price or rule starts in. Only
a retainer has it. A line or section that's new or deleted is ``line`` or ``section``, with nothing on one side.

Call these inside the transaction of the change, once for everything that's saved together.
"""

# Module imports
from plane.utils.activity import Change, changes_between, record_activity
from plane.utils.budget_periods import TERMS, first_day_changed
from plane.utils.client_portal import person_name

# What the budget's own answer hides from people who don't see money, it hides here too
MONEY_FACTS = {"price", "discount", "note", "po_number", "correction_note", "nothing_more_note"}


def _named(record, name=None):
    return {"id": str(record.pk), "name": name or record.name} if record else None


def _number(value):
    return None if value is None else f"{value:.2f}"


def budget_facts(budget) -> dict:
    """What can change on a budget, with the values people read."""
    owner = budget.owner
    return {
        "name": budget.name,
        "client": _named(budget.client),
        "project": _named(budget.project),
        "owner": _named(owner, person_name(owner)) if owner else None,
        "currency": budget.currency,
        "starts_on": budget.starts_on,
        "ends_on": budget.ends_on,
        "po_number": budget.po_number,
        "note": budget.note,
        "state": budget.state,
        "paused_from": budget.paused_from,
        "paused_until": budget.paused_until,
        "is_first_by_day": budget.is_first_by_day,
        "closes_after_days": budget.closes_after_days,
        "warn_first": budget.warn_first,
        "warn_second": budget.warn_second,
        "client_sees": budget.client_sees,
        "client_sees_names": budget.client_sees_names,
        "client_sees_notes": budget.notes_shared_since is not None,
        "tells_client": budget.tells_client,
        "client_sees_planned_hours": budget.client_sees_planned_hours,
        "finished_on": budget.finished_on,
        "nothing_more_on": budget.nothing_more_on,
        "nothing_more_note": budget.nothing_more_note,
    }


def line_facts(line) -> dict:
    """The same for a line. Without a price of its own, the price is empty."""
    return {
        "name": line.name,
        "text": line.text,
        "section": _named(line.section),
        "kind": _named(line.kind),
        "billing": line.billing,
        "has_ceiling": line.has_ceiling,
        "quantity": _number(line.quantity),
        "unit": line.unit,
        "price": _number(line.price),
        "discount": _number(line.discount),
        "planned_minutes": line.planned_minutes,
        "when_used_up": line.when_used_up,
        "unused": line.unused,
        "unused_lasts": line.unused_lasts,
        "extra": line.extra,
        "is_closed": line.closed_at is not None,
    }


def term_facts(terms: dict) -> dict:
    """Terms of one period, written the way ``line_facts`` does."""
    return {
        name: _number(value) if name in ("quantity", "price", "discount") else value for name, value in terms.items()
    }


def about_line(line, month=None) -> dict:
    return {**_named(line), **({"month": month} if month else {})}


def line_changes(line, before: dict, month=None) -> list[Change]:
    """What's different on a line since ``before``, which came from ``line_facts``."""
    return [
        Change(
            f"line_{change.field}",
            {**about, "value": change.old},
            {**about, "value": change.new},
            is_money=change.is_money,
        )
        for change in changes_between(before, line_facts(line), MONEY_FACTS)
        for about in [about_line(line, month if change.field in TERMS else None)]
    ]


def month_changed(line, applies_from, today):
    """The first day new terms of this line count, for its history. None in a one-off budget."""
    budget = line.budget
    return first_day_changed(budget, applies_from, today) if budget.every and budget.starts_on else None


def record_changes(budget, changes: list[Change], *, actor) -> None:
    """One event on the budget. Nothing is written without changes."""
    record_activity(budget, "updated", actor=actor, changes=changes)


def record_budget(budget, before: dict | None, *, actor) -> None:
    """``before`` came from ``budget_facts``. None: the budget is new."""
    if before is None:
        record_activity(budget, "created", actor=actor)
    else:
        record_changes(budget, changes_between(before, budget_facts(budget), MONEY_FACTS), actor=actor)


def record_new_lines(budget, lines, *, actor, month=None) -> None:
    record_changes(budget, [Change("line", None, about_line(line, month)) for line in lines], actor=actor)


def record_line(line, before: dict, *, actor, month=None) -> None:
    record_changes(line.budget, line_changes(line, before, month), actor=actor)


def record_moved_lines(budget, moved, *, actor) -> None:
    """``moved`` has each line that went to another section, with the old and the new one."""
    changes = [
        Change("line_section", *({**about_line(line), "value": _named(section)} for section in sections))
        for line, *sections in moved
    ]
    record_changes(budget, changes, actor=actor)


def record_deleted_line(line, *, actor) -> None:
    record_changes(line.budget, [Change("line", about_line(line), None)], actor=actor)


def record_moved_time(source, line, counts: tuple[int, int, int], *, actor) -> None:
    """``counts`` are the entries, their minutes and the expenses that went from ``source`` to this line. Both
    budgets say so: it's gone from one, and new on the other."""
    moved = {**about_line(line), "value": dict(zip(("entries", "minutes", "expenses"), counts))}
    if source.id != line.budget_id:
        record_changes(source, [Change("moved_time", moved, None)], actor=actor)
    record_changes(line.budget, [Change("moved_time", None, moved)], actor=actor)


def record_section(budget, before: dict | None, after: dict | None, *, actor) -> None:
    """Values from ``section_facts``. None on one side: it's new, or gone."""
    changes = []
    before_text, after_text = ((facts or {}).get("text") for facts in (before, after))
    names = [facts and {"id": facts["id"], "name": facts["name"]} for facts in (before, after)]
    if names[0] != names[1]:
        changes.append(Change("section", *names))
    if before and after and before_text != after_text:
        changes.append(Change("section_text", {**names[1], "value": before_text}, {**names[1], "value": after_text}))
    record_changes(budget, changes, actor=actor)


def section_facts(section) -> dict:
    return {**_named(section), "text": section.text}


def record_period(period, *, actor) -> None:
    """Someone opened a period early."""
    opened = {"starts_on": period.starts_on, "ends_on": period.ends_on}
    record_changes(period.budget, [Change("period", None, opened)], actor=actor)


def record_correction(row, before: tuple, *, actor) -> None:
    """``row`` is a ``ServicePeriod``, and ``before`` its minutes and note from before."""
    about = about_line(row.service, row.period.starts_on)
    after = (row.corrected_minutes, row.correction_note)
    changes = [
        Change(f"line_{field}", {**about, "value": old}, {**about, "value": new}, is_money=field in MONEY_FACTS)
        for field, old, new in zip(("correction", "correction_note"), before, after)
        if old != new
    ]
    record_changes(row.service.budget, changes, actor=actor)
