# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Starts rules: finds the ones that wait for an event, and stops them from going round.

A rule acts as its owner. Everything it reads goes through what the owner can open, and everything it changes is
done in their name (see ``runs.py``). Three locks that don't lean on each other keep rules from going round:

1. At most three rules run one after the other, and a rule never answers to its own change.
2. A rule runs at most fifty times in ten minutes for the same record. People who are busy with one never get
   there, and it still stops rules that go round when the count of rules in a row got lost.
3. A rule that runs more than 200 times in ten minutes pauses.
"""

# Python imports
from dataclasses import replace
from datetime import timedelta

# Django imports
from django.db import IntegrityError, transaction
from django.utils import timezone

# Module imports
from plane.db.models import Automation, AutomationRun, AutomationSettings, AutomationState, RunState, User
from plane.utils.automations.conditions import can_ask, check, event_changes
from plane.utils.automations.content import problems
from plane.utils.automations.notices import say_about
from plane.utils.automations.parts import Offer, listening
from plane.utils.automations.parts.base import Ctx
from plane.utils.automations.rules import locked, write_version
from plane.utils.client_portal import person_name
from plane.utils.exception_logger import log_exception
from plane.utils.modules import module_on

MODULE = "automations"
# Events from a list of changes at once, an import or a template: only for rules that ask for them
MANY_SOURCES = ("bulk", "import", "template")
WINDOW = timedelta(minutes=10)
MAX_DEPTH = 3
MAX_FOR_RECORD = 50
MAX_IN_WINDOW = 200
# How the history of a run's own changes is named in an event
VERB_FIELDS = {"created": {"created"}, "commented": {"comment"}}


# ----- An event comes in -----


def on_event(event):
    """Start every rule that waits for this event. Whoever sent it never notices when that goes wrong."""
    try:
        _start_for(event)
    except Exception as error:
        log_exception(error)


def is_stopped(workspace):
    """Whether no rule runs in this workspace."""
    return (
        not module_on(workspace.slug, MODULE)
        or AutomationSettings.objects.filter(workspace=workspace, is_paused=True).exists()
    )


def _start_for(event):
    waiting = {trigger.key: trigger for trigger in listening(event["record_type"], event["verb"])}
    if not waiting:
        return
    automations = list(
        Automation.objects.filter(
            workspace_id=event["workspace_id"], state=AutomationState.ON, trigger_key__in=waiting
        ).select_related("workspace", "owner")
    )
    if event.get("source") in MANY_SOURCES:
        automations = [automation for automation in automations if automation.trigger.get("include_bulk")]
    if not automations or is_stopped(automations[0].workspace):
        return
    workspace = automations[0].workspace
    offer = Offer(workspace.slug)
    automations = [automation for automation in automations if automation.trigger_key in offer.triggers]
    found = problems(automations, offer)
    seen = _Seen(event, workspace, waiting, offer)
    for automation in automations:
        try:
            # One rule that breaks takes nothing away from the others
            with transaction.atomic():
                if found[automation.id]:
                    pause(automation, found[automation.id])
                else:
                    _start_one(automation, seen)
        except Exception as error:
            log_exception(error)


class _Seen:
    """What rules ask about the same event, asked once."""

    def __init__(self, event, workspace, waiting, offer):
        self.event, self.workspace, self.waiting, self.offer = event, workspace, waiting, offer
        self.now = timezone.now()
        self.changes = event_changes(event)
        actor_id = event.get("actor_id")
        self.actor = User.objects.filter(pk=actor_id).first() if actor_id else None
        self.meant, self.contexts, self.records = {}, {}, {}

    def ctx(self, owner):
        if owner.id not in self.contexts:
            self.contexts[owner.id] = Ctx(
                workspace=self.workspace, owner=owner, now=self.now, actor_id=self.event.get("actor_id")
            )
        return self.contexts[owner.id]

    def meaning(self, trigger, ctx):
        """The record this trigger means by the event, and what changed. None when it means something else."""
        if trigger.key not in self.meant:
            self.meant[trigger.key] = trigger.find(self.event, self.changes, ctx)
        return self.meant[trigger.key]

    def record(self, about, record_id, ctx):
        """The record as this owner can open it, or None."""
        key = ctx.owner.id, about.key
        if key not in self.records:
            self.records[key] = ctx.rows(about).filter(pk=record_id).first()
        return self.records[key]


def _start_one(automation, seen):
    trigger, ctx = seen.waiting[automation.trigger_key], seen.ctx(automation.owner)
    meaning = seen.meaning(trigger, ctx)
    if meaning is None:
        return
    record_id, changes = meaning
    watched = automation.trigger.get("field")
    if watched and not any(change["field"] == watched for change in changes):
        return
    about = seen.offer.abouts[trigger.about]
    record = seen.record(about, record_id, ctx)
    # Without a trace: a run would say that something is there
    if record is None or not works_for(automation, about, record):
        return
    start_run(
        automation,
        event_key=f"event:{seen.event['id']}",
        about=about,
        record=record,
        ctx=replace(ctx, changes=changes),
        started_by={"kind": "event", "actor": person_name(seen.actor)},
        depth=seen.event.get("depth") or 0,
        event=seen.event,
    )


def works_for(automation, about, record):
    """Whether the record lives where the rule works."""
    return automation.is_everywhere or bool(about.project_ids(record) & set(automation.project_ids))


# ----- One run -----


def start_run(automation, *, event_key, about, record, ctx, started_by, depth=0, event=None, reason=None):
    """Queue a run, or write down why there's none. None when this event already started the rule."""
    if record is not None:
        reason = _loop(automation, record, depth, event) or _is_false(automation, about, ctx, record)
    # A rule on the clock starts once for its whole list, which has a limit of its own
    if record is not None and not reason and _is_too_much(automation):
        pause(automation, "too_many")
        return None
    project = about.project(record) if about and record is not None else None
    run = AutomationRun(
        workspace=automation.workspace,
        automation=automation,
        version=automation.version,
        event_key=event_key,
        record_type=about.key if about and record is not None else "",
        record_id=record.pk if record is not None else None,
        record_name=about.name(record)[:300] if about and record is not None else "",
        project_id=project.id if project else None,
        started_by={**started_by, **({"actor_id": ctx.actor_id} if ctx.actor_id else {})},
        changes=list(ctx.changes),
        depth=depth,
    )
    if reason:
        run.state, run.reason, run.finished_at = RunState.SKIPPED, reason, timezone.now()
    try:
        with transaction.atomic():
            run.save(force_insert=True)
    except IntegrityError:
        # The same event came in twice
        return None
    if not reason:
        queue(run)
    return run


def queue(run):
    from plane.bgtasks.automations_task import run_automation

    run_id = str(run.id)
    transaction.on_commit(lambda: run_automation.delay(run_id))


def _recent(automation):
    return AutomationRun.objects.filter(automation=automation, created_at__gte=timezone.now() - WINDOW)


def _loop(automation, record, depth, event):
    """Why this run would go round in circles, or nothing."""
    code = ""
    if depth >= MAX_DEPTH:
        code = "three_in_a_row"
    elif event and event.get("source") == "rule" and _made_it_itself(automation, event):
        code = "itself"
    elif _recent(automation).filter(record_id=record.pk).exclude(state=RunState.SKIPPED).count() >= MAX_FOR_RECORD:
        code = "same_record_again"
    return {"code": code, "params": {}} if code else {}


def _is_false(automation, about, ctx, record):
    """Why the conditions aren't true now. They're asked again right before the first step."""
    if not can_ask(automation.conditions, about):
        # Something is missing. The run finds out what, and pauses the rule
        return {}
    return check(automation.conditions, about, ctx, record).reason


def _made_it_itself(automation, event):
    """Whether the event is about something this rule just did."""
    fields = VERB_FIELDS.get(event["verb"]) or {change["field"] for change in event_changes(event)}
    causes = _recent(automation).filter(
        depth=(event.get("depth") or 0) - 1, touched__contains=[{"id": str(event["record_id"])}]
    )
    return any(
        touched["id"] == str(event["record_id"]) and fields & set(touched["fields"])
        for run in causes.values_list("touched", flat=True)
        for touched in run
    )


def _is_too_much(automation):
    rows = _recent(automation).filter(parent__isnull=True).exclude(state=RunState.SKIPPED)
    if rows.count() < MAX_IN_WINDOW:
        return False
    # Turned on again after a pause: only what came after counts
    since = automation.versions.filter(changed__contains=["on"]).values_list("created_at", flat=True).first()
    return since is None or rows.filter(created_at__gte=since).count() >= MAX_IN_WINDOW


# ----- Stopping a rule -----


def pause(automation, reason, **detail):
    """Stop a rule, and tell whoever can fix it. Once, however many events come in at the same moment."""
    with transaction.atomic():
        rule = locked(automation)
        if rule.state != AutomationState.ON:
            return
        rule.state, rule.pause_reason, rule.pause_detail = AutomationState.PAUSED, reason, detail
        rule.version += 1
        rule.save()
        write_version(rule, ["off"], None, was=AutomationState.ON.value)
        transaction.on_commit(lambda: say_about(rule, reason))
