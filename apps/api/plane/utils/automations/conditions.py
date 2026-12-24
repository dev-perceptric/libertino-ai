# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""The "if" of a rule: groups of comparisons, made into one database question.

One record and a list of thousands are asked the same way, so a test, an event and a rule on the clock always agree.
"""

# Python imports
from dataclasses import dataclass
from datetime import date, datetime, time, timedelta
from uuid import UUID

# Django imports
from django.db.models import BooleanField, Case, Q, Value, When

# Module imports
from plane.db.models import State

ALWAYS = ~Q(pk__in=[])
NEVER = Q(pk__in=[])
CHANGE_OPS = ("changed_from", "changed_to")
OPS = {
    "ids": ("is", "is_not", "empty", "not_empty"),
    "choice": ("is", "is_not", "empty", "not_empty"),
    "text": ("is", "is_not", "contains", "empty", "not_empty"),
    "number": ("is", "is_not", "more", "less", "empty", "not_empty"),
    "date": ("is", "is_not", "more", "less", "empty", "not_empty"),
    "yes_no": ("is",),
}
# How the history names what rules call something else
HISTORY_NAMES = {
    "state_id": "state",
    "assignees": "person",
    "assignee_ids": "person",
    "labels": "label",
    "label_ids": "label",
    "modules": "module",
    "module_ids": "module",
    "target_date": "due_date",
}


def ops_for(field):
    return OPS[field.kind] + (CHANGE_OPS if field.can_change else ())


def is_group(item):
    return "items" in item


# ----- What changed -----


def _plain(value):
    """The id of a value the history sends with its name."""
    if isinstance(value, dict):
        return str(value["id"]) if value.get("id") else value.get("name")
    if isinstance(value, (list, tuple)):
        return [_plain(item) for item in value]
    return value


def is_uuid(value):
    try:
        UUID(str(value))
    except ValueError:
        return False
    return True


def event_changes(event):
    """What an event changed, in the words of rules: ``[{field, old, new}]``. Amounts are left out."""
    changes = [
        {
            "field": HISTORY_NAMES.get(change["field"], change["field"]),
            "old": _plain(change.get("old")),
            "new": _plain(change.get("new")),
        }
        for change in event.get("changes") or ()
        if not change.get("is_money")
    ]
    moved = next((change for change in changes if change["field"] == "state"), None)
    if moved:
        ids = [value for value in (moved["old"], moved["new"]) if is_uuid(value)]
        states = State.all_state_objects.filter(workspace_id=event["workspace_id"], id__in=ids)
        groups = {str(state_id): group for state_id, group in states.values_list("id", "group")}
        old, new = groups.get(str(moved["old"])), groups.get(str(moved["new"]))
        if new and old != new:
            changes.append({"field": "state_group", "old": old, "new": new})
    return changes


def _values(value):
    items = value if isinstance(value, list) else [value]
    return {str(item) for item in items if item not in (None, "")}


def _has_changed(item, changes):
    wanted = _values(item["value"])
    for change in changes:
        if change["field"] == item["field"]:
            old, new = _values(change["old"]), _values(change["new"])
            if wanted & (new - old if item["op"] == "changed_to" else old - new):
                return True
    return False


# ----- One comparison -----


def day_of(value, ctx):
    """A date in a condition: a fixed one, or some days from today."""
    if isinstance(value, dict):
        return ctx.today + timedelta(days=value["days"])
    return date.fromisoformat(value)


def _is_empty(field, ctx):
    if field.match:
        return field.match("empty", None, ctx) if field.kind == "number" else field.match([], ctx)
    empty = Q(**{f"{field.path}__isnull": True})
    return empty | Q(**{field.path: ""}) if field.kind in ("text", "choice") else empty


def _on_day(field, op, day, ctx):
    if not field.is_moment:
        return Q(**{f"{field.path}{ {'is': '', 'more': '__gt', 'less': '__lt'}[op] }": day})
    start = datetime.combine(day, time.min, ctx.tz)
    end = datetime.combine(day + timedelta(days=1), time.min, ctx.tz)
    if op == "more":
        return Q(**{f"{field.path}__gte": end})
    if op == "less":
        return Q(**{f"{field.path}__lt": start})
    return Q(**{f"{field.path}__gte": start, f"{field.path}__lt": end})


def _is_true(field, op, value, ctx):
    """The comparison without its "not"."""
    if op == "empty":
        return _is_empty(field, ctx)
    if field.kind == "ids":
        return field.match(value, ctx) if field.match else Q(**{f"{field.path}__in": value})
    if field.kind == "choice":
        return Q(**{f"{field.path}__in": value})
    if field.kind == "yes_no":
        return field.match(ctx) if field.match else Q(**{field.path: True})
    if field.kind == "date":
        return _on_day(field, op, day_of(value, ctx), ctx)
    if field.kind == "number" and field.match:
        return field.match(op, value, ctx)
    lookup = {
        ("text", "is"): "__iexact",
        ("text", "contains"): "__icontains",
        ("number", "is"): "",
        ("number", "more"): "__gt",
        ("number", "less"): "__lt",
    }[(field.kind, op)]
    return Q(**{f"{field.path}{lookup}": value})


def is_not(condition):
    """True for everything ``condition`` isn't true for, empty values included."""
    yes_or_no = Case(When(condition, then=Value(True)), default=Value(False), output_field=BooleanField())
    return ~Q(yes_or_no)


def is_about_event(item, about):
    """Whether only the event can tell, so a test can't."""
    return item["op"] in CHANGE_OPS or bool(about.field(item["field"]).triggers)


def _one(item, about, ctx):
    field, op, value = about.field(item["field"]), item["op"], item.get("value")
    if op in CHANGE_OPS:
        return ALWAYS if _has_changed(item, ctx.changes) else NEVER
    if op == "is_not":
        return is_not(_is_true(field, "is", value, ctx))
    if op == "not_empty":
        return is_not(_is_true(field, "empty", value, ctx))
    if field.kind == "yes_no" and value is False:
        return is_not(_is_true(field, op, value, ctx))
    return _is_true(field, op, value, ctx)


# ----- Groups -----


def _live(group):
    """The items that ask something, with their place in the group."""
    return [(index, item) for index, item in enumerate(group.get("items", ())) if not is_group(item) or item["items"]]


def leaves(group, path=()):
    """Every comparison with its place, such as ``[1, 0]`` for the first one in the second item."""
    for index, item in enumerate(group.get("items", ())):
        if is_group(item):
            yield from leaves(item, (*path, index))
        else:
            yield [*path, index], item


def can_ask(group, about):
    """Whether every comparison is filled in and still exists."""
    return all(about.field(item.get("field")) and item.get("op") for _, item in leaves(group))


def matching_q(group, about, ctx):
    """The records a group of conditions is true for. A group that asks nothing is true for all."""
    result = Q()
    for _, item in _live(group):
        condition = matching_q(item, about, ctx) if is_group(item) else _one(item, about, ctx)
        result = result | condition if group["join"] == "any" else result & condition
    return result


@dataclass
class Checked:
    matches: bool
    # Why not: {code, params}
    reason: dict
    # Every comparison: [{path, is_true, cannot_tell}]
    items: list


def check(group, about, ctx, record, is_test=False):
    """Hold one record against a group of conditions, in one query.

    In a test nothing happened, so whatever only an event can tell counts as true and says so.
    """
    questions = []
    for path, item in leaves(group):
        cannot_tell = is_test and is_about_event(item, about)
        questions.append((path, item, cannot_tell, ALWAYS if cannot_tell else _one(item, about, ctx)))
    if not questions:
        return Checked(True, {}, [])
    answers = (
        about.base(ctx.slug)
        .filter(pk=record.pk)
        .annotate(
            **{
                f"answer_{index}": Case(
                    When(condition, then=Value(True)), default=Value(False), output_field=BooleanField()
                )
                for index, (_, _, _, condition) in enumerate(questions)
            }
        )
        .values_list(*(f"answer_{index}" for index in range(len(questions))))
        .first()
    )
    if answers is None:
        return Checked(False, {"code": "record_gone", "params": {}}, [])
    is_true = {tuple(path): answer for (path, *_), answer in zip(questions, answers, strict=True)}

    def ask(part, path=()):
        """The first item that is false, or None when the group is true."""
        false = None
        for index, item in _live(part):
            here = (*path, index)
            failed = ask(item, here) if is_group(item) else (None if is_true[here] else item)
            if failed is None and part["join"] == "any":
                return None
            if failed is not None and part["join"] != "any":
                return failed
            false = failed
        return part if false is not None else None

    failed = ask(group)
    if failed is None:
        reason = {}
    elif is_group(failed):
        reason = {"code": "none_true", "params": {}}
    else:
        field = about.field(failed["field"])
        if failed["op"] in CHANGE_OPS:
            # What it is now says nothing about what changed
            reason = {"code": f"not_{failed['op']}", "params": {"field": field.key}}
        else:
            value = field.show(record, ctx) if field.show and not field.is_money else ""
            reason = {"code": "condition", "params": {"field": field.key, "value": value or ""}}
    items = [
        {"path": path, "is_true": is_true[tuple(path)], "cannot_tell": cannot_tell}
        for path, _, cannot_tell, _ in questions
    ]
    return Checked(failed is None, reason, items)
