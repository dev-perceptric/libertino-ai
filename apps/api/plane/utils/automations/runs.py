# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Carries out runs: looks the rule over once more, takes its steps as its owner, and writes down what happened."""

# Python imports
from collections import Counter
from contextlib import contextmanager

# Third party imports
from crum import impersonate

# Django imports
from django.db import transaction
from django.utils import timezone

# Module imports
from plane.db.models import Automation, AutomationRun, AutomationState, AutomationTrace, Issue, RunState
from plane.utils.automations.actions import ACTIONS, Fail, NewWork, RunCtx, Skip, depends_on
from plane.utils.automations.conditions import check
from plane.utils.automations.content import missing_parts, problems
from plane.utils.automations.engine import is_stopped, pause, queue, works_for
from plane.utils.automations.matches import MAX_RECORDS, matching
from plane.utils.automations.notices import say_about
from plane.utils.automations.parts import Offer, money_triggers
from plane.utils.automations.parts.base import Ctx
from plane.utils.exception_logger import log_exception

WARN_AFTER = 3
PAUSE_AFTER = 10


def context(automation, run=None, now=None):
    """Whose eyes a run looks through."""
    return Ctx(
        workspace=automation.workspace,
        owner=automation.owner,
        now=now or timezone.now(),
        changes=run.changes if run else [],
        actor_id=run.started_by.get("actor_id") if run else None,
        record_id=run.record_id if run else None,
    )


def is_ready(automation, offer):
    """Look the rule over once more, right before it does something. Pauses it when it can't go on."""
    if automation.deleted_at or automation.state != AutomationState.ON or is_stopped(automation.workspace):
        return False
    if problem := problems([automation], offer)[automation.id]:
        pause(automation, problem)
        return False
    if missing := missing_parts(automation, offer):
        pause(automation, "missing", missing=missing)
        return False
    return True


def execute(run_id):
    """Carry out one run. Of two workers that pick up the same one, one does it."""
    claimed = AutomationRun.objects.filter(pk=run_id, state=RunState.WAITING, started_at__isnull=True)
    if not claimed.update(started_at=timezone.now()):
        return
    run = AutomationRun.objects.select_related("workspace", "automation__workspace", "automation__owner", "parent").get(
        pk=run_id
    )
    run.attempts += 1
    automation = run.automation
    offer = Offer(automation.workspace.slug)
    if not is_ready(automation, offer):
        return finish(run, RunState.SKIPPED, "turned_off")
    run.version = automation.version
    ctx, about = context(automation, run), offer.about(automation.trigger)
    work = RunCtx(ctx=ctx, automation=automation, about=about, record=None, run=run)
    if run.record_id is None:
        return go_through(work) if about else run_steps(work)
    work.record = ctx.rows(about).filter(pk=run.record_id).first()
    if work.record is None or not works_for(automation, about, work.record):
        return finish(run, RunState.SKIPPED, "record_gone")
    # A second try goes on where the first one stopped, whatever the first steps changed
    for group in condition_groups(automation) if run.attempts == 1 else ():
        checked = check(group, about, ctx, work.record)
        if not checked.matches:
            return finish(run, RunState.SKIPPED, **checked.reason)
    run_steps(work)


def condition_groups(automation):
    """What has to be true: the filter of the list, when there is one, and the conditions."""
    each = automation.trigger.get("each") or {}
    return [group for group in (each.get("conditions"), automation.conditions) if group]


def go_through(work):
    """A rule on the clock with a list: one message about all of it, or a run for each record."""
    run, automation, about = work.run, work.automation, work.about
    rows = matching(
        about,
        condition_groups(automation),
        work.ctx,
        is_everywhere=automation.is_everywhere,
        project_ids=automation.project_ids,
    ).order_by("created_at", "id")
    records = list(rows[: MAX_RECORDS + 1])
    if not records:
        return finish(run, RunState.SKIPPED, "nothing_matched")
    if len(records) > MAX_RECORDS:
        records = records[:MAX_RECORDS]
        run.reason = {"code": "only_first", "params": {"limit": MAX_RECORDS, "total": rows.count()}}
    if automation.trigger["each"]["as"] == "list":
        work.records = records
        return run_steps(work)
    children = [_child(run, about, record) for record in records]
    with transaction.atomic():
        run.save()
        AutomationRun.objects.bulk_create(children, batch_size=100, ignore_conflicts=True)
        for child in children:
            queue(child)


def _child(parent, about, record):
    project = about.project(record)
    return AutomationRun(
        workspace_id=parent.workspace_id,
        automation_id=parent.automation_id,
        version=parent.version,
        event_key=f"{parent.event_key}:{record.pk}",
        parent=parent,
        record_type=about.key,
        record_id=record.pk,
        record_name=about.name(record)[:300],
        project_id=project.id if project else None,
        started_by=parent.started_by,
    )


@contextmanager
def as_owner(ctx):
    """Whatever is saved here is saved by the owner of the rule, on the workspace's day."""
    with impersonate(ctx.owner), timezone.override(ctx.tz):
        yield


def run_steps(work):
    """Every step in its turn. A step that fails stops only the ones that need it."""
    run, automation = work.run, work.automation
    done_before = run.steps or []
    run.steps = list(done_before)
    with as_owner(work.ctx):
        for index, action in enumerate(automation.actions):
            before = done_before[index] if index < len(done_before) else {}
            if before.get("state") == RunState.DONE:
                _remember(work, index, before)
                continue
            work.index, work.before = index, before
            step = {"do": action["do"], "state": RunState.WAITING, "code": "", "params": {}, "notes": []}
            run.steps = [*run.steps[:index], step, *run.steps[index + 1 :]]
            _do_step(work, index, action, step)
            run.save()
            leave_trace(run, automation, step)
    states = {step["state"] for step in run.steps}
    if RunState.FAILED in states:
        finish(run, RunState.FAILED, "step")
    else:
        finish(run, *((RunState.DONE,) if RunState.DONE in states else (RunState.SKIPPED, "step")))


def leave_trace(run, automation, step):
    """What this step did, for the history of the record it did it to."""
    # A step says which work item it changed. Without one it was about the record itself
    record_type, record_id = ("work_item", step["item_id"]) if step.get("item_id") else (run.record_type, run.record_id)
    if step["state"] != RunState.DONE or not record_id:
        return
    # Once the rule is deleted, this says who could read its name. For one about money that's only admins
    is_open = automation.trigger_key not in money_triggers()
    AutomationTrace.objects.create(
        workspace_id=run.workspace_id,
        automation_id=automation.id,
        run_id=run.id,
        rule_name=automation.name,
        is_everywhere=automation.is_everywhere and is_open,
        project_ids=automation.project_ids if is_open else [],
        record_type=record_type,
        record_id=record_id,
        do=step["do"],
        epoch=step.get("epoch"),
        comment_id=step.get("comment_id"),
    )


def _remember(work, index, step):
    """On a second try, later steps can still name what was made the first time."""
    if step["do"] == "make_work_item":
        issue = Issue.objects.filter(pk=step.get("item_id")).select_related("project").first()
        if issue:
            work.made[index] = NewWork.of(issue, work.slug)


def _do_step(work, index, action, step):
    run = work.run
    needed = depends_on(work.automation.actions, index)
    if needed is not None and run.steps[needed]["state"] != RunState.DONE:
        step |= {"state": RunState.SKIPPED, "code": "step_before_failed"}
        return
    kept = (run.client, run.client_messages, run.touched)
    doing = ACTIONS[action["do"]]
    try:
        if doing.in_transaction:
            with transaction.atomic():
                _carry_out(doing, work, action, step)
                run.save()
        else:
            _carry_out(doing, work, action, step)
    except (Skip, Fail) as error:
        if doing.in_transaction:
            run.client, run.client_messages, run.touched = kept
        state = RunState.FAILED if isinstance(error, Fail) else RunState.SKIPPED
        step |= {"state": state, "code": error.code, "params": error.params, "notes": []}
    except Exception as error:
        log_exception(error)
        if doing.in_transaction:
            run.client, run.client_messages, run.touched = kept
        step |= {"state": RunState.FAILED, "code": "unexpected", "params": {}, "notes": []}


def _carry_out(doing, work, action, step):
    plan = doing.plan(action, work)
    result = doing.do(plan, work)
    if doing.changes_record:
        work.refresh()
    step |= {"state": RunState.DONE, "code": "", "notes": plan.notes, **result}


def finish(run, state, code="", params=None):
    """The run is over. Failures in a row are counted, so a broken rule stops by itself."""
    run.state, run.finished_at = state, timezone.now()
    if code:
        run.reason = {"code": code, "params": params or {}}
    run.save()
    if run.parent_id:
        close_list(run.parent_id)
    else:
        count_failures(run.automation, state)


def close_list(run_id):
    """The run of a list is over when the last one in it is. However many of them failed, it counts as one."""
    with transaction.atomic():
        # Two that finish at the same moment wait for each other, so the second one sees both
        run = AutomationRun.objects.select_for_update(of=("self",)).select_related("automation").get(pk=run_id)
        states = Counter(run.children.values_list("state", flat=True))
        if run.state != RunState.WAITING or states[RunState.WAITING]:
            return
        if states[RunState.FAILED]:
            finish(run, RunState.FAILED, "step")
        else:
            finish(run, RunState.DONE if states[RunState.DONE] else RunState.SKIPPED)


def count_failures(automation, state):
    """A skipped run says nothing: neither that the rule works nor that it's broken."""
    if state == RunState.SKIPPED:
        return
    with transaction.atomic():
        rule = Automation.objects.select_for_update().filter(pk=automation.pk).first()
        if rule is None or (state == RunState.DONE and not rule.failures):
            return
        rule.failures = 0 if state == RunState.DONE else rule.failures + 1
        rule.save(update_fields=["failures"])
    if rule.failures >= PAUSE_AFTER:
        pause(automation, "failing")
    elif rule.failures == WARN_AFTER:
        say_about(automation, "failing_soon")
