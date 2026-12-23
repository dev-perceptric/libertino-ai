# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Trying rules out: what a rule would do with a real record, and how a message would read.

Later steps depend on what earlier ones change, so a test makes the changes for real and takes all of them back.
Nothing is sent, and no other rule starts.
"""

# Django imports
from django.db import transaction
from django.template.defaultfilters import linebreaksbr
from django.utils import timezone

# Third party imports
from rest_framework.exceptions import NotFound

# Module imports
from plane.bgtasks.client_portal_task import _send as send_portal_email
from plane.db.models import Automation, RunState
from plane.utils.automations.actions import ACTIONS, Fail, RunCtx, Skip, depends_on
from plane.utils.automations.conditions import check
from plane.utils.automations.content import draft_content, is_list, unfinished_list
from plane.utils.automations.errors import RuleError
from plane.utils.automations.matches import MAX_RECORDS, matching
from plane.utils.automations.parts import Offer
from plane.utils.automations.parts.base import Ctx
from plane.utils.automations.runs import as_owner, condition_groups, context
from plane.utils.exception_logger import log_exception

WOULD = "would"
MAX_FOUND = 20


def _not_found():
    return NotFound({"error": "We can't find this record. Pick another one."})


def records_for(automation, user):
    """The records someone can try a rule with: they and the owner can both open them, and the rule works there."""
    about = Offer(automation.workspace.slug).about(automation.trigger)
    if about is None or is_list(automation.trigger):
        return about, None
    ctx = context(automation)
    rows = ctx.rows(about)
    if user.id != automation.owner_id:
        rows = rows.filter(pk__in=about.rows(user, ctx.slug).values("pk"))
    if not automation.is_everywhere:
        rows = about.in_projects(rows, automation.project_ids)
    return about, rows


def find_records(automation, user, text=""):
    about, rows = records_for(automation, user)
    if rows is None:
        return {"needs_record": False, "records": []}
    if text:
        rows = about.search(rows, text)
    found = []
    for record in rows.order_by("-created_at")[:MAX_FOUND]:
        project = about.project(record)
        found.append({"id": str(record.pk), "name": about.name(record), "detail": project.name if project else ""})
    return {"needs_record": True, "records": found}


def _start(automation, user, record_id):
    """A test run for one record, or for the whole list."""
    about, rows = records_for(automation, user)
    work = RunCtx(ctx=context(automation), automation=automation, about=about, record=None, asker=user)
    if rows is not None:
        work.record = rows.filter(pk=record_id).first() if record_id else None
        if work.record is None:
            raise _not_found()
    elif about:
        work.records = _list_of(work)
    return work


def _list_of(work):
    automation = work.automation
    rows = matching(
        work.about,
        condition_groups(automation),
        work.ctx,
        is_everywhere=automation.is_everywhere,
        project_ids=automation.project_ids,
    )
    if work.asker.id != automation.owner_id:
        # Whoever tries it reads along, so only what they can open themselves
        rows = rows.filter(pk__in=work.about.rows(work.asker, work.slug).values("pk"))
    return list(rows.order_by("created_at", "id")[:MAX_RECORDS])


def try_rule(automation, user, record_id=None):
    """Step by step what would happen, whether or not the conditions are true."""
    work = _start(automation, user, record_id)
    each = automation.trigger.get("each") or {}
    asked = {"list_conditions": each.get("conditions"), "conditions": automation.conditions}
    answer = {"matches": True, "reason": {}, "list_conditions": [], "conditions": []}
    if work.record is not None:
        for name, group in asked.items():
            checked = check(group or {}, work.about, work.ctx, work.record, is_test=True)
            answer[name] = checked.items
            if not checked.matches and answer["matches"]:
                answer |= {"matches": False, "reason": checked.reason}
    elif work.records == []:
        answer |= {"matches": False, "reason": {"code": "nothing_matched", "params": {}}}
    return {**answer, "steps": [_step(planned) for planned in _walk_steps(work)]}


def _walk_steps(work):
    """``[(action, state, code, params, plan)]``. Changes are made, read by the next steps, and taken back."""
    steps = []
    with transaction.atomic(), as_owner(work.ctx):
        for index, action in enumerate(work.automation.actions):
            work.index = index
            needed = depends_on(work.automation.actions, index)
            if needed is not None and steps[needed][1] != WOULD:
                steps.append((action, RunState.SKIPPED, "step_before_failed", {}, None))
                continue
            steps.append((action, *_plan(work, action)))
        transaction.set_rollback(True)
    return steps


def _plan(work, action, *, with_limits=True):
    doing = ACTIONS[action["do"]]
    try:
        with transaction.atomic():
            plan = doing.plan(action, work)
            if with_limits:
                doing.check(plan, work)
            if doing.changes_record:
                doing.do(plan, work)
                work.refresh()
        return WOULD, "", {}, plan
    except (Skip, Fail) as error:
        state = RunState.FAILED if isinstance(error, Fail) else RunState.SKIPPED
        return state, error.code, error.params, None
    except Exception as error:
        log_exception(error)
        return RunState.FAILED, "unexpected", {}, None


def _step(planned):
    action, state, code, params, plan = planned
    return {
        "do": action["do"],
        "state": state,
        "code": code,
        "params": params,
        "notes": plan.notes if plan else [],
        "changes": plan.changes if plan else [],
        "messages": plan.messages if plan else [],
    }


def send_to_me(automation, user, record_id, index):
    """Email the message of one step to the person who asks, exactly as its first reader would get it."""
    steps = _walk_steps(_start(automation, user, record_id))
    is_step = isinstance(index, int) and not isinstance(index, bool) and 0 <= index < len(steps)
    plan = steps[index][4] if is_step else None
    if not plan or not plan.messages:
        raise RuleError("There's no message to send here. Pick a step that would send one.")
    message = plan.messages[0]
    # Everyone at the client has a link of their own
    path = plan.data["paths"][0] if "paths" in plan.data else plan.data.get("url")
    subject = message["subject"] or automation.name
    try:
        send_portal_email(
            [user.email],
            automation.workspace,
            path=path or f"/{automation.workspace.slug}/",
            subject=subject,
            heading=subject,
            body=linebreaksbr(message["text"]),
            button=plan.data.get("button", "Open the portal"),
        )
    except Exception as error:
        log_exception(error)
        raise RuleError("We couldn't send the email. Check your email settings, then try again.") from error


def preview(data, user, workspace):
    """How one action would read, for a rule that may not be saved yet. Limits and conditions don't count here."""
    content = draft_content({**data, "actions": [data.get("action")]}, user, workspace)
    trigger = content["trigger"]
    if not trigger:
        raise RuleError("Pick when the rule starts first.")
    automation = Automation(workspace=workspace, owner=user, **content)
    offer = Offer(workspace.slug)
    about = offer.about(trigger)
    ctx = Ctx(workspace=workspace, owner=user, now=timezone.now())
    work = RunCtx(ctx=ctx, automation=automation, about=about, record=None, asker=user)
    record_id = data.get("record_id")
    answer = {"record": None, "code": "", "params": {}, "notes": [], "changes": [], "messages": []}
    if is_list(trigger):
        work.records = [] if unfinished_list(content, offer) else _list_of(work)
        if not work.records:
            return {**answer, "code": "nothing_matched"}
    elif about:
        rows = records_for(automation, user)[1]
        work.record = rows.filter(pk=record_id).first() if record_id else rows.order_by("-created_at").first()
        if work.record is None:
            if record_id:
                raise _not_found()
            return answer
        answer["record"] = {"id": str(work.record.pk), "name": about.name(work.record)}
    with transaction.atomic(), as_owner(ctx):
        planned = (content["actions"][0], *_plan(work, content["actions"][0], with_limits=False))
        transaction.set_rollback(True)
    step = _step(planned)
    return {**answer, **{key: step[key] for key in ("code", "params", "notes", "changes", "messages")}}
