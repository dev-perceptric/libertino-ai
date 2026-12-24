# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""The services behind a proposal, exactly as they were when it was sent.

A deal goes on after its proposal went out: prices change, lines come and go. When the client says yes, what they
read is what counts, so ``restore`` puts everything back the way it was. A snapshot is plain JSON.
"""

# Python imports
from copy import copy
from datetime import date

# Module imports
from plane.db.models import BudgetKind, BudgetSection, KindOfWork, Milestone, Service
from plane.utils.activity import changes_between, record_activity
from plane.utils.budget import client_price_of
from plane.utils.budget_history import (
    budget_facts,
    line_facts,
    record_budget,
    record_deleted_line,
    record_line,
    record_new_lines,
    record_section,
    section_facts,
)
from plane.utils.deals import deal_facts, hold_budget
from plane.utils.payment_plans import kept_plans, put_plans_back

# Everything else on a line or a section is kept, so a column that's added later comes along by itself
NOT_KEPT = {"created_at", "updated_at", "created_by", "updated_by", "deleted_at", "budget", "version"}
# An open deal can still be sold another way, and an emptied budget can get another currency
BUDGET_FIELDS = ("currency", "hours_per_day", "kind", "every")


def _fields(model):
    return [field for field in model._meta.concrete_fields if field.name not in NOT_KEPT]


def _as_json(value):
    if value is None or isinstance(value, (bool, int, str, list, dict)):
        return value
    # To the microsecond, so the moment a line stopped is the same one again
    return value.isoformat() if isinstance(value, date) else str(value)


def _kept(record) -> dict:
    return {field.attname: _as_json(getattr(record, field.attname)) for field in _fields(type(record))}


def _kept_line(line, plan) -> dict:
    """With its price and its payment plan. A line without a price follows the client's hourly rate, and that may
    change."""
    price = client_price_of(line)
    return {**_kept(line), **({} if price is None else {"price": str(price)}), "plan": plan}


def take(deal) -> dict:
    """The services of a deal as they are now. Reads its budget with the client and workspace."""
    budget = deal.budget
    lines = list(budget.services.all())
    for line in lines:
        line.budget = budget
    plans = kept_plans(budget, [line.id for line in lines])
    return {
        "budget": {name: _as_json(getattr(budget, name)) for name in BUDGET_FIELDS},
        "deal": {"months": deal.months},
        "sections": [_kept(section) for section in budget.sections.all()],
        "lines": [_kept_line(line, plans.get(str(line.id), [])) for line in lines],
    }


def _values(model, row: dict) -> dict:
    return {field.attname: field.to_python(row[field.attname]) for field in _fields(model) if field.attname in row}


def budget_of(snapshot, budget):
    """This budget as it was then. It's never saved."""
    then = copy(budget)
    for name, value in snapshot["budget"].items():
        setattr(then, name, budget._meta.get_field(name).to_python(value))
    return then


def lines_of(snapshot, budget) -> list[Service]:
    """The lines a client pays for, as they were and not saved: a line of a retainer that stopped has no fee."""
    then = budget_of(snapshot, budget)
    lines = [Service(**_values(Service, row)) for row in snapshot["lines"]]
    for line in lines:
        line.budget = then
    return [line for line in lines if not (then.kind == BudgetKind.RETAINER and line.closed_at)]


def differ(then: dict, now: dict) -> bool:
    """Whether anything isn't what it was. A column that's newer than the snapshot says nothing."""
    if any({**now[name], **then[name]} != now[name] for name in ("budget", "deal")):
        return True
    for name in ("sections", "lines"):
        rows = {row["id"]: row for row in now[name]}
        if {row["id"] for row in then[name]} != set(rows):
            return True
        if any({**rows[row["id"]], **row} != rows[row["id"]] for row in then[name]):
            return True
    return False


def has_changed(deal, snapshot, now) -> bool:
    """Whether a yes would bring anything back. A milestone that's gone doesn't come back."""
    return differ({**snapshot, "lines": _without_gone_milestones(deal.budget, snapshot["lines"])}, now)


def _write(record, values: dict, *, by) -> bool:
    """Give a record these values and bring it back if it was deleted. Answers whether that changed anything."""
    if not _is_gone(record) and all(getattr(record, name) == value for name, value in values.items()):
        return False
    if isinstance(record, Service) and not record._state.adding:
        record.version += 1
    for name, value in values.items():
        setattr(record, name, value)
    record.deleted_at = None
    record.updated_by = by
    # Whoever is signed in can be the client
    record.save(disable_auto_set_user=True)
    return True


def _is_gone(record) -> bool:
    return record._state.adding or record.deleted_at is not None


def _held(model, budget, *links) -> dict:
    """All of them by id, also the deleted ones, until the end of the transaction."""
    records = model.all_objects.filter(budget=budget).select_related("budget", *links)
    held = {str(record.pk): record for record in records.select_for_update(of=("self",))}
    for record in held.values():
        record.budget = budget
    return held


def _restore_budget(deal, budget, snapshot, *, by):
    facts, before = deal_facts(deal), budget_facts(budget)
    then = budget_of(snapshot, budget)
    if any(getattr(budget, name) != getattr(then, name) for name in snapshot["budget"]):
        for name in snapshot["budget"]:
            setattr(budget, name, getattr(then, name))
        budget.save(update_fields=[*snapshot["budget"], "updated_at"], disable_auto_set_user=True)
        record_budget(budget, before, actor=by)
    if deal.months != snapshot["deal"]["months"]:
        deal.months = snapshot["deal"]["months"]
        deal.save(update_fields=["months", "updated_at"], disable_auto_set_user=True)
    record_activity(deal, "updated", actor=by, changes=changes_between(facts, deal_facts(deal), {"rough_value"}))


def _restore_sections(budget, rows, *, by) -> dict:
    """Answers the ones that count, by id."""
    held, kept = _held(BudgetSection, budget), {}
    for row in rows:
        # Deleted ones are cleaned up for good after a while
        section = kept[row["id"]] = held.pop(row["id"], None) or BudgetSection(budget=budget)
        before = None if _is_gone(section) else section_facts(section)
        if _write(section, _values(BudgetSection, row), by=by):
            record_section(budget, before, section_facts(section), actor=by)
    for section in held.values():
        if section.deleted_at is None:
            record_section(budget, section_facts(section), None, actor=by)
            section.delete()
    return kept


def _restore_lines(budget, rows, sections, kinds, *, by):
    held, plans = _held(Service, budget, "section", "kind"), []
    for row in rows:
        line = held.pop(row["id"], None) or Service(budget=budget)
        before = None if _is_gone(line) else line_facts(line)
        if _write(line, _values(Service, row), by=by):
            line.section, line.kind = sections.get(row["section_id"]), kinds.get(row["kind_id"])
            if before is None:
                record_new_lines(budget, [line], actor=by)
            else:
                record_line(line, before, actor=by)
        # Proposals from before payment plans say nothing about them
        if "plan" in row:
            plans.append((line, row["plan"]))
    put_plans_back(budget, plans, by=by)
    for line in held.values():
        if line.deleted_at is None:
            record_deleted_line(line, actor=by)
            line.delete()


def _without_gone_milestones(budget, rows) -> list[dict]:
    """These lines, with only milestones of the project of this budget in their plans."""
    wanted = {part["milestone_id"] for row in rows for part in row.get("plan", ()) if part["milestone_id"]}
    if not wanted:
        return rows
    there = Milestone.objects.filter(pk__in=wanted, project=budget.project_id).values_list("pk", flat=True)
    there = {str(pk) for pk in there}
    return [
        {
            **row,
            "plan": [
                {**part, "milestone_id": part["milestone_id"] if part["milestone_id"] in there else None}
                for part in row["plan"]
            ],
        }
        if "plan" in row
        else row
        for row in rows
    ]


def restore(deal, snapshot, *, by) -> dict | None:
    """Put the services back the way they were when the proposal was sent.

    Answers what they were until now, or None when nothing differed. The caller holds the deal, in a transaction.
    ``by`` is None when the client did it. A kind of work that's gone becomes empty, and so does the milestone a part
    of a payment plan waited for.
    """
    budget = hold_budget(deal)
    wanted = {row["kind_id"] for row in snapshot["lines"] if row["kind_id"]}
    kinds = {str(kind.pk): kind for kind in KindOfWork.objects.filter(pk__in=wanted)}
    lines = [{**row, "kind_id": row["kind_id"] if row["kind_id"] in kinds else None} for row in snapshot["lines"]]
    lines = _without_gone_milestones(budget, lines)
    snapshot, now = {**snapshot, "lines": lines}, take(deal)
    _restore_budget(deal, budget, snapshot, by=by)
    sections = _restore_sections(budget, snapshot["sections"], by=by)
    _restore_lines(budget, lines, sections, kinds, by=by)
    return now if differ(snapshot, now) else None
