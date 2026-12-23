# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""What every change of a deal checks first."""

# Module imports
from plane.app.permissions import ROLE
from plane.db.models import MoneyAccess, StageKind, TimeEntry, WorkspaceMember
from plane.utils.client_portal import person_name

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


def has_time(budget):
    """Once someone worked on it, a won deal stays won."""
    return TimeEntry.objects.filter(service__budget=budget).exists()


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
