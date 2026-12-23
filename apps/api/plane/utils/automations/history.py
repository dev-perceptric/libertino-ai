# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""What rules did: on their own page, on the record they did it to, and starting a failed run again."""

# Python imports
from collections import defaultdict

# Django imports
from django.db import transaction
from django.db.models import Count, Max

# Module imports
from plane.db.models import (
    Automation,
    AutomationRun,
    AutomationState,
    AutomationTrace,
    AutomationVersion,
    Issue,
    RunState,
)
from plane.utils.automations.access import is_workspace_admin, visible_automations
from plane.utils.automations.answers import visible_runs
from plane.utils.automations.engine import is_stopped, queue
from plane.utils.automations.errors import RuleError
from plane.utils.automations.parts import Offer
from plane.utils.time_tracking import team_project_ids

# What a second try depends on. A new name or the switch changes nothing about it
CONTENT = ["where", "when", "if", "then", "owner"]
STEP_FIELDS = ("do", "state", "code", "params", "notes")
MAX_ON_RECORD = 300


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
    closed = _closed_work(runs, editor)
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
            "steps": [_step_data(step, closed) for step in run.steps],
        }
        for run in runs
    ]


def _closed_work(runs, editor):
    """What these runs made in projects this person isn't on, as ids."""
    ids = {
        step["item_id"] for run in runs for step in run.steps if step["do"] == "make_work_item" and step.get("item_id")
    }
    if not ids:
        return ids
    open_work = Issue.all_objects.filter(id__in=ids, project_id__in=editor.open_ids).values_list("id", flat=True)
    return ids - {str(issue_id) for issue_id in open_work}


def _step_data(step, closed):
    data = {field: step.get(field) for field in STEP_FIELDS}
    # That something was made is no secret. What it is, is for who can open it
    return {**data, "params": {}} if step.get("item_id") in closed else data


# ----- On the record -----


def runs_on_record(user, slug, record_type, record_id):
    """What rules did with one record. None when this person can't open it."""
    about = Offer(slug).abouts.get(record_type)
    if about is None or not about.rows(user, slug).filter(pk=record_id).exists():
        return None
    traces = list(
        AutomationTrace.objects.filter(workspace__slug=slug, record_type=record_type, record_id=record_id).order_by(
            "-created_at"
        )[:MAX_ON_RECORD]
    )
    ids = {trace.automation_id for trace in traces}
    names = dict(visible_automations(user, slug).filter(id__in=ids).values_list("id", "name"))
    alive = set(Automation.objects.filter(id__in=ids).values_list("id", flat=True))
    is_admin = is_workspace_admin(user, slug)
    open_ids = {str(project_id) for project_id in team_project_ids(user, slug)}
    found = {}
    for trace in reversed(traces):
        is_gone = trace.automation_id not in alive
        if is_gone:
            # Who could see the rule when it did this
            if not (is_admin or trace.is_everywhere or open_ids & set(trace.project_ids)):
                continue
        elif trace.automation_id not in names:
            continue
        run = found.setdefault(
            trace.run_id,
            {
                "id": str(trace.run_id),
                "automation_id": str(trace.automation_id),
                "name": trace.rule_name if is_gone else names[trace.automation_id],
                "is_gone": is_gone,
                "at": trace.created_at,
                "epochs": [],
                "comment_ids": [],
                "steps": [],
            },
        )
        run["steps"].append(trace.do)
        run["epochs"] += [trace.epoch] if trace.epoch else []
        run["comment_ids"] += [str(trace.comment_id)] if trace.comment_id else []
    return list(reversed(found.values()))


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
