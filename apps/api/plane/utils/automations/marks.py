# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Marks: which records are over a rule's line, such as "late by two days". A rule runs once for each of them."""

# Django imports
from django.utils import timezone

# Module imports
from plane.db.models import Automation, AutomationMark, Project
from plane.utils.automations.conditions import can_ask, matching_q
from plane.utils.automations.dates import last_slot
from plane.utils.automations.parts import CLOCK, Offer
from plane.utils.automations.parts.base import Ctx
from plane.utils.time_tracking import team_project_ids


def look_again(automation, now=None):
    """The conditions changed. Whatever is over the line and fits them now is left alone too, as with a new rule."""
    offer = Offer(automation.workspace.slug)
    trigger = offer.triggers.get(automation.trigger_key)
    if trigger is None or trigger.over is None:
        return
    ctx = Ctx(workspace=automation.workspace, owner=automation.owner, now=now or timezone.now())
    about, rows, line = rows_and_line(automation, offer, ctx)
    if can_ask(automation.conditions, about):
        fits = rows.filter(line).filter(matching_q(automation.conditions, about, ctx))
        AutomationMark.objects.filter(automation=automation, is_open=True, record_id__in=fits.values("pk")).update(
            is_open=False
        )


def rows_and_line(automation, offer, ctx):
    """The records a waiting rule looks at, and the question whether one is over its line."""
    trigger = offer.triggers[automation.trigger_key]
    about = offer.abouts[trigger.about]
    rows = ctx.rows(about)
    if not automation.is_everywhere:
        rows = about.in_projects(rows, automation.project_ids)
    if trigger.looks_at:
        rows = rows.filter(trigger.looks_at(automation.trigger, ctx))
    return about, rows, trigger.over(automation.trigger, ctx)


def visible_projects(automation, ctx):
    """The live projects a rule looks at now, as text: those its owner is in, where the rule works."""
    ids = team_project_ids(ctx.owner, ctx.slug)
    live = Project.objects.filter(id__in=ids, archived_at__isnull=True).values_list("id", flat=True)
    found = {str(project_id) for project_id in live}
    return found if automation.is_everywhere else found & set(automation.project_ids)


def mark_all(automation, about, rows, ctx):
    """Leave these records alone. When the conditions aren't true for one, the rule still waits until they are.

    Gives back how many they're true for. When a part of them is missing, nobody can tell, and the next run finds out.
    """
    is_known = can_ask(automation.conditions, about)
    fits = rows.filter(matching_q(automation.conditions, about, ctx)) if is_known else rows.none()
    matching = set(fits.values_list("pk", flat=True))
    AutomationMark.objects.bulk_create(
        (
            AutomationMark(automation=automation, record_id=pk, is_open=is_known and pk not in matching)
            for pk in rows.values_list("pk", flat=True)
        ),
        batch_size=1000,
        ignore_conflicts=True,
    )
    return len(matching)


def seed(automation, now=None):
    """Leave alone what's already over the line, so turning a rule on doesn't start it for everything at once.

    Gives back how many it leaves alone. A rule on the clock starts with its next time.
    """
    offer = Offer(automation.workspace.slug)
    ctx = Ctx(workspace=automation.workspace, owner=automation.owner, now=now or timezone.now())
    AutomationMark.all_objects.filter(automation=automation).delete()
    automation.seen_projects = sorted(visible_projects(automation, ctx))
    if automation.trigger_key == CLOCK:
        day = last_slot(automation.trigger["clock"], ctx.now, ctx.tz).date()
        automation.clock_done_on = max(day, automation.clock_done_on or day)
        Automation.objects.filter(pk=automation.pk).update(
            clock_done_on=automation.clock_done_on, seen_projects=automation.seen_projects
        )
        return 0
    Automation.objects.filter(pk=automation.pk).update(seen_projects=automation.seen_projects)
    trigger = offer.triggers.get(automation.trigger_key)
    if trigger is None or trigger.over is None:
        return 0
    about, rows, line = rows_and_line(automation, offer, ctx)
    return mark_all(automation, about, rows.filter(line), ctx)
