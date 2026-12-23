# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Rules that wait for a day. ``tick`` runs every five minutes and starts whatever is due."""

# Python imports
from datetime import timedelta
from itertools import groupby

# Django imports
from django.db import transaction
from django.db.models import Exists, OuterRef, Q
from django.utils import timezone

# Module imports
from plane.bgtasks.cleanup_task import process_cleanup_task
from plane.db.models import Automation, AutomationMark, AutomationRun, AutomationState, RunState
from plane.utils.automations.conditions import is_not
from plane.utils.automations.content import missing_parts, problems
from plane.utils.automations.dates import last_slot
from plane.utils.automations.engine import is_stopped, pause, queue, start_run
from plane.utils.automations.marks import rows_and_line
from plane.utils.automations.matches import MAX_RECORDS
from plane.utils.automations.parts import CLOCK, Offer, all_triggers
from plane.utils.automations.runs import close_list, context, finish
from plane.utils.exception_logger import log_exception

# A rule that's later than this waits for its next time. Nobody wants the morning's list at night
TOO_LATE = timedelta(hours=6)
# Longer than any run takes
INTERRUPTED_AFTER = timedelta(minutes=15)
# Longer than a run waits in line on a busy day
LOST_AFTER = timedelta(minutes=10)
KEEP_RUNS = timedelta(days=90)


def tick(now=None):
    now = now or timezone.now()
    look_after_runs(now)
    for offer, automations in _by_workspace(Q(trigger_key=CLOCK) | Q(trigger_key__in=_waiting_keys())):
        if is_stopped(automations[0].workspace):
            continue
        found = problems(automations, offer)
        for automation in automations:
            try:
                if found[automation.id]:
                    pause(automation, found[automation.id])
                elif automation.trigger_key == CLOCK:
                    run_clock(automation, now)
                elif automation.trigger_key in offer.triggers:
                    check_marks(automation, offer, now)
            except Exception as error:
                log_exception(error)


def _waiting_keys():
    return [trigger.key for trigger in all_triggers() if trigger.over]


def _by_workspace(which):
    """Rules that are on, together with what their workspace offers."""
    automations = (
        Automation.objects.filter(which, state=AutomationState.ON)
        .select_related("workspace", "owner")
        .order_by("workspace_id", "created_at")
    )
    for _, rules in groupby(automations, key=lambda automation: automation.workspace_id):
        rules = list(rules)
        yield Offer(rules[0].workspace.slug), rules


# ----- Over a line -----


@transaction.atomic
def check_marks(automation, offer, now):
    """Start a waiting rule for every record that went over its line since the last time."""
    # As it is now: someone may have changed it since the round began. Whoever does so meanwhile waits
    automation = (
        Automation.objects.select_for_update(of=("self",))
        .select_related("workspace", "owner")
        .filter(pk=automation.pk, version=automation.version, state=AutomationState.ON)
        .first()
    )
    if automation is None:
        return
    ctx = context(automation, now=now)
    trigger = offer.triggers[automation.trigger_key]
    if now.astimezone(ctx.tz).hour < trigger.from_hour:
        return
    about, rows, line = rows_and_line(automation, offer, ctx)
    marks = AutomationMark.all_objects.filter(automation=automation)
    # Back on the good side, so it can go over the line again. Hidden records keep their mark
    marks.filter(Exists(rows.filter(is_not(line), pk=OuterRef("record_id")))).delete()
    new = rows.filter(line).filter(~Exists(marks.filter(record_id=OuterRef("pk"))))
    for record in new.order_by("created_at", "id")[:MAX_RECORDS]:
        mark = AutomationMark.objects.create(automation=automation, record_id=record.pk)
        start_run(
            automation,
            event_key=f"mark:{mark.id}",
            about=about,
            record=record,
            ctx=ctx,
            started_by={"kind": "mark"},
        )


# ----- On the clock -----


@transaction.atomic
def run_clock(automation, now):
    """Start a rule whose time has come. Once a day at most, whatever happens to the clock."""
    ctx = context(automation, now=now)
    slot = last_slot(automation.trigger["clock"], now, ctx.tz)
    is_new = Q(clock_done_on__isnull=True) | Q(clock_done_on__lt=slot.date())
    # Only the rule this round read. When someone just changed it, the next round looks again
    unchanged = Automation.objects.filter(pk=automation.pk, version=automation.version, state=AutomationState.ON)
    if not unchanged.filter(is_new).update(clock_done_on=slot.date()):
        return
    data = {
        "event_key": f"clock:{slot.date().isoformat()}",
        "about": None,
        "record": None,
        "ctx": ctx,
        "started_by": {"kind": "clock"},
    }
    if now - slot > TOO_LATE:
        data["reason"] = {"code": "too_late", "params": {}}
    start_run(automation, **data)


# ----- Runs that got stuck -----


def look_after_runs(now):
    """Runs a worker dropped halfway, and runs no worker ever picked up."""
    waiting = AutomationRun.objects.filter(state=RunState.WAITING).select_related("automation")
    children = AutomationRun.objects.filter(parent=OuterRef("pk"))
    dropped = waiting.filter(started_at__lt=now - INTERRUPTED_AFTER).annotate(is_list=Exists(children))
    for run in dropped[:MAX_RECORDS]:
        if run.is_list:
            # Goes on until the last one in it is done
            close_list(run.id)
            continue
        for step in run.steps:
            if step["state"] == RunState.WAITING:
                step |= {"state": RunState.FAILED, "code": "interrupted"}
        finish(run, RunState.FAILED, "interrupted")
    # Saved last when it was put in line, also for the second time
    lost = waiting.filter(started_at__isnull=True, updated_at__lt=now - LOST_AFTER)
    for run in lost.order_by("created_at")[:MAX_RECORDS]:
        if run.updated_at < now - TOO_LATE:
            finish(run, RunState.SKIPPED, "too_late")
        else:
            queue(run)


# ----- Every night -----


def _old_runs():
    old = AutomationRun.all_objects.filter(created_at__lt=timezone.now() - KEEP_RUNS)
    return old.values_list("id", flat=True).iterator(chunk_size=500)


def clean_up():
    """Forget old runs, and pause rules that lost a part or their owner. Nobody has to wait for one to fail."""
    process_cleanup_task(_old_runs, AutomationRun, "Automation runs")
    AutomationMark.all_objects.exclude(automation__in=Automation.objects.filter(state=AutomationState.ON)).delete()
    for offer, automations in _by_workspace(Q()):
        found = problems(automations, offer)
        for automation in automations:
            try:
                if found[automation.id]:
                    pause(automation, found[automation.id])
                elif missing := missing_parts(automation, offer):
                    pause(automation, "missing", missing=missing)
            except Exception as error:
                log_exception(error)
