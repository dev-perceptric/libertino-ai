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
from plane.db.models import Automation, AutomationMark, AutomationRun, AutomationState, AutomationTrace, RunState
from plane.utils.automations.conditions import can_ask, is_not, matching_q
from plane.utils.automations.content import missing_parts, problems
from plane.utils.automations.dates import last_slot
from plane.utils.automations.engine import is_stopped, pause, queue, start_run
from plane.utils.automations.marks import mark_all, rows_and_line, seed, visible_projects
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
            _rest(automations)
            continue
        # Without the module it's about, a rule waits too
        _rest([rule for rule in automations if rule.trigger_key != CLOCK and rule.trigger_key not in offer.triggers])
        found = problems(automations, offer)
        for automation in automations:
            try:
                if found[automation.id]:
                    pause(automation, found[automation.id])
                elif automation.trigger_key != CLOCK and automation.trigger_key not in offer.triggers:
                    continue
                elif automation.seen_projects is None:
                    start_over(automation, now)
                elif automation.trigger_key == CLOCK:
                    run_clock(automation, now)
                else:
                    check_marks(automation, offer, now)
            except Exception as error:
                log_exception(error)


def _rest(automations):
    """These can't run now. Once they can, they start from there: what happened meanwhile is over."""
    ids = [automation.id for automation in automations if automation.seen_projects is not None]
    if ids:
        Automation.objects.filter(id__in=ids).update(seen_projects=None)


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


def _as_now(automation):
    """The rule as it is now, or None when someone changed it since the round began. Whoever does so meanwhile waits."""
    return (
        Automation.objects.select_for_update(of=("self",))
        .select_related("workspace", "owner")
        .filter(pk=automation.pk, version=automation.version, state=AutomationState.ON)
        .first()
    )


@transaction.atomic
def start_over(automation, now):
    """The first round after a stop."""
    if automation := _as_now(automation):
        seed(automation, now)


# ----- Over a line -----


@transaction.atomic
def check_marks(automation, offer, now):
    """Start a waiting rule for every record that went over its line since the last time."""
    automation = _as_now(automation)
    if automation is None:
        return
    ctx = context(automation, now=now)
    about, rows, line = rows_and_line(automation, offer, ctx)
    leave_new_projects_alone(automation, about, rows.filter(line), ctx)
    if now.astimezone(ctx.tz).hour < offer.triggers[automation.trigger_key].from_hour:
        return
    marks = AutomationMark.all_objects.filter(automation=automation)
    # Back on the good side, so it can go over the line again. Hidden records keep their mark
    marks.filter(Exists(rows.filter(is_not(line), pk=OuterRef("record_id")))).delete()
    over = rows.filter(line)
    # Whether the conditions are true. When a part of them is missing, the run finds out
    is_known = can_ask(automation.conditions, about)
    fits = matching_q(automation.conditions, about, ctx) if is_known else Q()
    marked = marks.filter(record_id=OuterRef("pk"))
    new = list(over.filter(~Exists(marked)).order_by("created_at", "id")[:MAX_RECORDS])
    fitting = set(over.filter(fits, pk__in=[record.pk for record in new]).values_list("pk", flat=True))
    changed = list(
        over.filter(fits).filter(Exists(marked.filter(is_open=True))).order_by("created_at", "id")[:MAX_RECORDS]
    )
    shared = {"about": about, "ctx": ctx, "started_by": {"kind": "mark"}}
    for record in new:
        mark = AutomationMark.objects.create(
            automation=automation, record_id=record.pk, is_open=record.pk not in fitting
        )
        if start_run(automation, event_key=f"mark:{mark.id}", record=record, **shared) is None:
            # Too much at once, so it's paused now
            return
    for record in changed:
        mark = marks.get(record_id=record.pk)
        mark.is_open = False
        mark.save(update_fields=["is_open"])
        # Skipped before, so this is its first real run
        if start_run(automation, event_key=f"mark:{mark.id}:again", record=record, **shared) is None:
            return


def leave_new_projects_alone(automation, about, over, ctx):
    """A project the owner joined, or one that came back, can hold years of late work. Only what's new counts there."""
    seen, visible = set(automation.seen_projects), visible_projects(automation, ctx)
    if seen == visible:
        return
    if joined := visible - seen:
        mark_all(automation, about, about.in_projects(over, joined), ctx)
    automation.seen_projects = sorted(visible)
    automation.save(update_fields=["seen_projects"])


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
    # Lines in the history of a work item keep the name of the rule that made them
    old = AutomationTrace.all_objects.filter(created_at__lt=timezone.now() - KEEP_RUNS)
    old.filter(epoch__isnull=True, comment_id__isnull=True).delete()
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
