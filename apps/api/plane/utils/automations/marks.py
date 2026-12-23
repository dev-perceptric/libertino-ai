# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Marks: which records are over a rule's line, such as "late by two days". A rule runs once for each of them."""

# Django imports
from django.utils import timezone

# Module imports
from plane.db.models import Automation, AutomationMark
from plane.utils.automations.conditions import can_ask, matching_q
from plane.utils.automations.dates import last_slot
from plane.utils.automations.parts import CLOCK, Offer
from plane.utils.automations.parts.base import Ctx


def rows_and_line(automation, offer, ctx):
    """The records a waiting rule looks at, and the question whether one is over its line."""
    trigger = offer.triggers[automation.trigger_key]
    about = offer.abouts[trigger.about]
    rows = ctx.rows(about)
    if not automation.is_everywhere:
        rows = about.in_projects(rows, automation.project_ids)
    return about, rows, trigger.over(automation.trigger, ctx)


def seed(automation, now=None):
    """Leave alone what's already over the line, so turning a rule on doesn't start it for everything at once.

    Gives back how many it leaves alone. A rule on the clock starts with its next time.
    """
    offer = Offer(automation.workspace.slug)
    ctx = Ctx(workspace=automation.workspace, owner=automation.owner, now=now or timezone.now())
    AutomationMark.all_objects.filter(automation=automation).delete()
    if automation.trigger_key == CLOCK:
        day = last_slot(automation.trigger["clock"], ctx.now, ctx.tz).date()
        automation.clock_done_on = max(day, automation.clock_done_on or day)
        Automation.objects.filter(pk=automation.pk).update(clock_done_on=automation.clock_done_on)
        return 0
    trigger = offer.triggers.get(automation.trigger_key)
    if trigger is None or trigger.over is None:
        return 0
    about, rows, line = rows_and_line(automation, offer, ctx)
    over = rows.filter(line)
    AutomationMark.objects.bulk_create(
        (AutomationMark(automation=automation, record_id=pk) for pk in over.values_list("pk", flat=True)),
        batch_size=1000,
        ignore_conflicts=True,
    )
    if not can_ask(automation.conditions, about):
        return 0
    return over.filter(matching_q(automation.conditions, about, ctx)).count()
