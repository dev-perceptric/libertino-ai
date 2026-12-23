# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""What rules did: on their own page, on the record they did it to, and starting a failed run again."""

# Python imports
from collections import defaultdict

# Django imports
from django.db import transaction
from django.db.models import Count, Max, Q

# Module imports
from plane.db.models import AutomationRun, AutomationState, AutomationVersion, RunState
from plane.utils.automations.access import visible_automations
from plane.utils.automations.answers import visible_runs
from plane.utils.automations.engine import is_stopped, queue
from plane.utils.automations.errors import RuleError
from plane.utils.automations.parts import Offer

# What a second try depends on. A new name or the switch changes nothing about it
CONTENT = ["where", "when", "if", "then", "owner"]
STEP_FIELDS = ("do", "state", "code", "params", "notes")
MAX_ON_RECORD = 100


def _written_in(automation):
    """The version that wrote what the rule does now."""
    changes = AutomationVersion.objects.filter(automation=automation, changed__has_any_keys=CONTENT)
    return changes.aggregate(number=Max("number"))["number"] or 0


def runs_page(automation, editor, *, state=None, parent=None, limit, offset):
    rows = visible_runs(editor).filter(automation=automation, parent=parent)
    if state:
        rows = rows.filter(state=state)
    page = list(rows.order_by("-created_at", "-id")[offset : offset + limit])
    return {"results": runs_data(page, automation, editor), "total": rows.count()}


def runs_data(runs, automation, editor):
    can_edit, written_in = editor.can_edit(automation), _written_in(automation)
    counts = defaultdict(dict)
    children = visible_runs(editor).filter(parent__in=[run.id for run in runs if run.record_id is None])
    for row in children.order_by().values("parent_id", "state").annotate(total=Count("id")):
        counts[row["parent_id"]][row["state"]] = row["total"]
    return [
        {
            "id": str(run.id),
            "state": run.state,
            "at": run.created_at,
            "record_type": run.record_type,
            "record_id": str(run.record_id) if run.record_id else None,
            "record_name": run.record_name,
            "started_by": {key: run.started_by[key] for key in ("kind", "actor") if key in run.started_by},
            "reason": run.reason,
            "can_retry": can_edit and run.state == RunState.FAILED and run.version >= written_in,
            "counts": {state: counts[run.id].get(state, 0) for state in RunState.values} if counts[run.id] else None,
            "steps": [{field: step.get(field) for field in STEP_FIELDS} for step in run.steps],
        }
        for run in runs
    ]


# ----- On the record -----


def runs_on_record(user, slug, record_type, record_id):
    """What rules did with one record. None when this person can't open it."""
    about = Offer(slug).abouts.get(record_type)
    if about is None or not about.rows(user, slug).filter(pk=record_id).exists():
        return None
    record_id = str(record_id)
    runs = (
        AutomationRun.objects.filter(
            Q(record_type=record_type, record_id=record_id) | Q(touched__contains=[{"id": record_id}]),
            automation__in=visible_automations(user, slug),
        )
        .exclude(state=RunState.SKIPPED)
        .select_related("automation")
        .order_by("-created_at")[:MAX_ON_RECORD]
    )
    found = []
    for run in runs:
        is_own = run.record_type == record_type and str(run.record_id) == record_id
        # A step says which work item it changed. Without one it was about the record itself
        steps = [
            step
            for step in run.steps
            if step["state"] == RunState.DONE and (step["item_id"] == record_id if step.get("item_id") else is_own)
        ]
        if steps:
            found.append(
                {
                    "id": str(run.id),
                    "automation_id": str(run.automation_id),
                    "name": run.automation.name,
                    "at": run.created_at,
                    "epochs": [step["epoch"] for step in steps if step.get("epoch")],
                    "comment_ids": [step["comment_id"] for step in steps if step.get("comment_id")],
                    "steps": [step["do"] for step in steps],
                }
            )
    return found


# ----- Once more -----


def _again(run):
    run.state, run.reason, run.started_at, run.finished_at = RunState.WAITING, {}, None, None
    run.save()
    queue(run)


def _open_list(run):
    """A list goes on until its last one is done. It started already, so no worker picks it up."""
    run.state, run.reason, run.finished_at = RunState.WAITING, {}, None
    run.save()


@transaction.atomic
def retry(run):
    """Do the failed steps of a run again. Of a list, the ones that failed."""
    automation = run.automation
    if run.parent_id:
        # The list first, as when it closes: two at the same moment can't wait for each other
        parent = AutomationRun.objects.select_for_update().get(pk=run.parent_id)
    run = AutomationRun.objects.select_for_update().get(pk=run.pk)
    if run.state != RunState.FAILED:
        raise RuleError("This one didn't fail, so there's nothing to do again.")
    if run.version < _written_in(automation):
        raise RuleError("The rule changed since then, so this run can't start again. The next one uses the new rule.")
    if automation.state != AutomationState.ON:
        raise RuleError("Turn the rule on first, then try again.")
    if is_stopped(automation.workspace):
        raise RuleError("All rules are paused. Start them again first.")
    failed = list(run.children.select_for_update().filter(state=RunState.FAILED))
    if failed:
        _open_list(run)
        for child in failed:
            _again(child)
        return run
    if run.parent_id and parent.state != RunState.WAITING:
        _open_list(parent)
    _again(run)
    return run
