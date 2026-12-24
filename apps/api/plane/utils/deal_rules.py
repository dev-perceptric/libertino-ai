# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""What every change of a deal checks first."""

# Python imports
from typing import NamedTuple

# Django imports
from django.core.cache import cache

# Module imports
from plane.app.permissions import ROLE
from plane.db.models import InvoiceLine, MoneyAccess, StageKind, TimeEntry, WorkspaceMember
from plane.utils.client_portal import person_name
from plane.utils.project_template_jobs import BuildJob

CLOSED = {StageKind.WON: "This deal is won.", StageKind.LOST: "This deal is lost. Reopen it first."}


class DealError(Exception):
    """Why something can't be done, in words for the person who tried. The views answer with ``payload``."""

    def __init__(self, message, *, field=None, code=None, status=400, **extra):
        super().__init__(message)
        self.status = status
        named = {"field": field, "code": code}
        self.payload = {"error": message, **{name: value for name, value in named.items() if value}, **extra}


def check_open(deal):
    if deal.stage.kind != StageKind.OPEN:
        raise DealError(CLOSED[deal.stage.kind])


def check_client(client, field=None):
    if client.archived_at:
        raise DealError(f"{client.name} is archived. Restore the client first.", field=field)


# While a template is built for a deal, nobody changes the deal
KEEP_START = 15 * 60


class RunningStart(NamedTuple):
    workspace_id: str
    job_id: str
    user_id: str


def start_key(deal_id):
    return f"deal-start:{deal_id}"


def running_start(deal_id) -> RunningStart | None:
    """The job that's starting the work on this deal. One that failed or got stuck doesn't count."""
    found = cache.get(start_key(deal_id))
    if found is None:
        return None
    running = RunningStart(*found)
    job = BuildJob(running.workspace_id, running.user_id, running.job_id)
    row = job.read()
    return running if row and row["state"] in ("waiting", "working") and not job.is_stuck(row) else None


def forget_start(deal_id, job_id):
    found = cache.get(start_key(deal_id))
    if found and RunningStart(*found).job_id == str(job_id):
        cache.delete(start_key(deal_id))


def check_not_starting(deal_id):
    if running_start(deal_id):
        raise DealError(
            "Someone is starting the work on this deal. Try again in a moment.", code="starting", status=409
        )


def check_not_started(deal):
    if deal.started_at:
        raise DealError("The work on this deal has started already.", code="already_started", status=409)


def has_time(budget):
    return TimeEntry.objects.filter(service__budget=budget).exists()


def why_it_stays_won(budget) -> str:
    """Once someone worked on it or billed it, a won deal can't be reopened."""
    if has_time(budget):
        return "There's already time on this budget, so the deal stays won."
    if budget.expenses.exists():
        return "There's already an expense on this budget, so the deal stays won."
    if InvoiceLine.objects.filter(budget=budget).exists():
        return "This budget is on an invoice, so the deal stays won."
    return ""


def team_of(workspace):
    """Who works here now."""
    return WorkspaceMember.objects.filter(
        workspace=workspace,
        role__gte=ROLE.MEMBER.value,
        is_active=True,
        member__is_active=True,
        member__is_bot=False,
    )


def sees_amounts(member):
    return member.role == ROLE.ADMIN.value or member.money_access != MoneyAccess.NONE


def people_with_money(workspace, user_ids, *, field):
    """These people, if each of them is on the team and sees amounts. Otherwise the deal wouldn't open for them."""
    members = team_of(workspace).filter(member_id__in=[user_id for user_id in user_ids if user_id])
    found = {member.member_id: member for member in members.select_related("member")}
    if set(found) != set(user_ids):
        raise DealError("Pick someone from the team.", field=field)
    for member in found.values():
        if not sees_amounts(member):
            raise DealError(
                f"{person_name(member.member)} can't see amounts yet. An admin can change that on the Members page.",
                field=field,
            )
    return [found[user_id].member for user_id in user_ids]
