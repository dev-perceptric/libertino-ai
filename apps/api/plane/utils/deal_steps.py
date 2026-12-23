# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""The next steps of deals: who they're for now, and the email on the morning they're due.

A step is for the person it was given to, as long as they can open the deal. After that it's for the owner of
the deal, and then for the admins. That follows from who is there today, so nothing has to be handed over when
someone leaves, and it's right again when they come back.
"""

# Python imports
from collections import defaultdict
from datetime import date
from zoneinfo import ZoneInfo

# Django imports
from django.db import transaction
from django.db.models import Prefetch, Q
from django.utils import timezone

# Third party imports
from rest_framework.exceptions import PermissionDenied

# Module imports
from plane.app.permissions import ROLE
from plane.db.models import START_WORK, DealMember, DealStep, StageKind
from plane.utils.activity import Change, record_activity
from plane.utils.client_portal import person_name
from plane.utils.deal_rules import DealError, check_open, sees_amounts, team_of
from plane.utils.money import Money
from plane.utils.notify import notify
from plane.utils.working_time import WorkCalendar

# The hour the email goes out, in the timezone of whoever gets it
MORNING = 8
MOST_IN_EMAIL = 10
# On open deals, and what waits after a win
WAITING = Q(done_at__isnull=True, deal__deleted_at__isnull=True) & (
    Q(deal__stage__kind=StageKind.OPEN) | Q(deal__stage__kind=StageKind.WON, kind=START_WORK)
)
MEMBERS = Prefetch("deal__members", queryset=DealMember.objects.all())


def step_order(step):
    """The earliest day first. Steps without one come after that, the oldest first."""
    return (step.due_on is None, step.due_on or date.max, step.created_at)


def next_step(steps):
    return min((step for step in steps if step.done_at is None), key=step_order, default=None)


class DealTeam:
    """Who can open which deal. Looks up the team once, so ask it about as many deals as you like."""

    def __init__(self, workspace):
        self.members = {row.member_id: row for row in team_of(workspace).select_related("member")}
        self.admins = [row.member for row in self.members.values() if row.role == ROLE.ADMIN.value]

    def opens(self, user, deal):
        """The same rule as ``Money.deals``, for someone who isn't asking themselves."""
        member = self.members.get(user.id) if user else None
        if member is None or not sees_amounts(member):
            return False
        is_on_it = user.id == deal.owner_id or any(row.user_id == user.id for row in deal.members.all())
        return member.role == ROLE.ADMIN.value or is_on_it

    def responsible(self, step, deal):
        """The one person this step is for now, or None when it fell to the admins."""
        return next((user for user in (step.person, deal.owner) if self.opens(user, deal)), None)

    def people_for(self, step, deal):
        person = self.responsible(step, deal)
        return [person] if person else self.admins


def steps_of(user, workspace) -> list[DealStep]:
    """What waits for this person, the earliest first."""
    steps = DealStep.objects.filter(WAITING, deal__in=Money(user, workspace.slug).deals())
    team = DealTeam(workspace)
    theirs = [
        step
        for step in steps.select_related("person", "deal__owner", "deal__client").prefetch_related(MEMBERS)
        if any(person.id == user.id for person in team.people_for(step, step.deal))
    ]
    return sorted(theirs, key=step_order)


def add_step(deal, *, text, by, person_id=None, due_on=None, kind="") -> DealStep:
    """The caller holds the deal. Without a ``person_id`` it's for the owner of the deal."""
    if not kind:
        check_open(deal)
    person = _person_for(deal, person_id) if person_id else deal.owner
    return DealStep.objects.create(deal=deal, text=text, person=person, due_on=due_on, kind=kind)


def change_step(step, *, by, can_change_all, data) -> None:
    """Someone who was only added to the deal ticks their own steps, or moves the day."""
    deal = step.deal
    if not can_change_all:
        is_theirs = DealTeam(deal.workspace).responsible(step, deal) == by
        if not is_theirs or set(data) - {"is_done", "due_on"}:
            raise PermissionDenied("Only the owner of this deal and admins can change this step.")
    if data.get("person_id"):
        step.person = _person_for(deal, data["person_id"])
    elif "person_id" in data:
        step.person = deal.owner
    step.text = data.get("text", step.text)
    if data.get("due_on", step.due_on) != step.due_on:
        step.due_on, step.reminded_at, step.reminded = data["due_on"], None, []
    was_done = step.done_at is not None
    if data.get("is_done", was_done) != was_done:
        step.done_at, step.done_by = (None, None) if was_done else (timezone.now(), by)
        about = (step.text, None) if was_done else (None, step.text)
        record_activity(deal, "updated", actor=by, changes=[Change("step", *about)])
    step.save()


def _person_for(deal, user_id):
    team = DealTeam(deal.workspace)
    member = team.members.get(user_id)
    if member is None:
        raise DealError("Pick someone from the team.", field="person_id")
    if not team.opens(member.member, deal):
        raise DealError(f"{person_name(member.member)} can't open this deal. Add them to it first.", field="person_id")
    return member.member


@transaction.atomic
def remind(workspace, now) -> None:
    """Email everyone here for whom it's morning on a working day, if a step of theirs became due.

    Each person hears about a step once. Their email names everything that's due by then, so it's never a list of
    many emails.
    """
    team = DealTeam(workspace)
    days = {}
    for user_id, member in team.members.items():
        local = now.astimezone(ZoneInfo(member.member.user_timezone))
        if local.hour == MORNING:
            days[user_id] = local.date()
    if not days:
        return
    first, last = min(days.values()), max(days.values())
    calendar = WorkCalendar(workspace, days, first, last)
    days = {user_id: day for user_id, day in days.items() if calendar.working(user_id, day)}
    due = DealStep.objects.filter(WAITING, deal__workspace=workspace, due_on__lte=last)
    # Another worker can be at it already. What it holds is left to it
    new = set(
        due.filter(reminded_at__isnull=True)
        .select_for_update(skip_locked=True, of=("self",))
        .values_list("id", flat=True)
    )
    if not new:
        return
    theirs, waiting_for, changed = defaultdict(list), {}, {}
    for step in due.select_related("person", "deal__owner", "deal__client").prefetch_related(MEMBERS):
        people = team.people_for(step, step.deal)
        waiting_for[step.id] = {person.id for person in people} - set(step.reminded) if step.id in new else set()
        for person in people:
            if step.due_on <= days.get(person.id, date.min):
                theirs[person].append(step)
    for person, steps in theirs.items():
        # The email names the ones they heard about before too
        if unheard := [step for step in steps if person.id in waiting_for[step.id]]:
            _tell(workspace, person, sorted(steps, key=step_order))
            for step in unheard:
                waiting_for[step.id].discard(person.id)
                step.reminded.append(person.id)
                step.reminded_at = None if waiting_for[step.id] else now
                changed[step.id] = step
    DealStep.objects.bulk_update(changed.values(), ["reminded", "reminded_at"])


def _tell(workspace, person, steps):
    first, count = steps[0], len(steps)
    lines = [f"{step.text} ({step.deal.name}, {step.deal.client.name})." for step in steps[:MOST_IN_EMAIL]]
    if count > MOST_IN_EMAIL:
        lines.append(f"And {count - MOST_IN_EMAIL} more.")
    page = f"/{workspace.slug}/deals"
    title = f"Next step: {first.text}" if count == 1 else f"{count} next steps are due"
    notify(
        [person],
        workspace=workspace,
        module="sales",
        record=first.deal,
        text_key="deals.notify.steps_due",
        params={"count": count, "text": first.text, "deal": first.deal.name},
        url=f"{page}/{first.deal_id}" if count == 1 else page,
        email={
            "subject": title,
            "heading": title,
            "body": " ".join(lines),
            "button": "Open the deal" if count == 1 else "Open your deals",
        },
    )
