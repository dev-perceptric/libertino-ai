# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Who may see, make and change rules, and whether a rule's owner can still do what it does."""

# Python imports
from collections import defaultdict
from functools import cached_property

# Django imports
from django.db.models import Q

# Third party imports
from rest_framework.exceptions import PermissionDenied

# Module imports
from plane.app.permissions import ROLE
from plane.db.models import Automation, MoneyAccess, Project, ProjectMember, WorkspaceMember
from plane.utils.automations.errors import ContentError
from plane.utils.automations.parts import money_triggers
from plane.utils.money import Money
from plane.utils.time_tracking import is_workspace_admin, team_project_ids


def sees_money(user, slug):
    """Whether rules may use and tell this person amounts. A rule can meet any record, so some isn't enough."""
    return Money(user, slug).sees_all


def who_sees_money(user_ids, slug):
    """Those of these people that ``sees_money`` says yes to, in one query."""
    members = WorkspaceMember.objects.filter(workspace__slug=slug, member_id__in=user_ids, is_active=True)
    members = members.filter(Q(role=ROLE.ADMIN.value) | Q(role=ROLE.MEMBER.value, money_access=MoneyAccess.ALL))
    return set(members.values_list("member_id", flat=True))


def is_on_team(user, slug):
    return WorkspaceMember.objects.filter(
        workspace__slug=slug, member=user, role__gte=ROLE.MEMBER.value, is_active=True
    ).exists()


def admin_project_ids(user, slug):
    """Projects this person runs."""
    return set(
        ProjectMember.objects.filter(
            workspace__slug=slug, member=user, role=ROLE.ADMIN.value, is_active=True
        ).values_list("project_id", flat=True)
    )


def _as_text(ids):
    return {str(value) for value in ids}


def visible_automations(user, slug):
    """The rules this person can read: admins all of them, the team those that work where they do.

    A rule that starts at an amount gives it away with every budget it ran for. So it's only for people who see all
    of them, and for its owner.
    """
    automations = Automation.objects.filter(workspace__slug=slug)
    if is_workspace_admin(user, slug):
        return automations
    if not is_on_team(user, slug):
        return automations.none()
    automations = automations.filter(
        Q(is_everywhere=True) | Q(project_ids__has_any_keys=sorted(_as_text(team_project_ids(user, slug))))
    )
    if sees_money(user, slug):
        return automations
    return automations.filter(~Q(trigger_key__in=money_triggers()) | Q(owner=user))


class Editor:
    """What one person may do with rules. Made once per request, so a list of rules costs no more than one."""

    def __init__(self, user, slug):
        self.user, self.slug = user, slug
        self.is_admin = is_workspace_admin(user, slug)
        # The private records they can open, by kind. See ``answers.visible_runs``
        self.private_rows = {}

    @cached_property
    def open_ids(self):
        """Projects where they're on the team, as text."""
        return _as_text(team_project_ids(self.user, self.slug))

    @cached_property
    def project_ids(self):
        """Projects they can make rules for."""
        if self.is_admin:
            return self.open_ids
        return _as_text(admin_project_ids(self.user, self.slug)) if is_on_team(self.user, self.slug) else set()

    @cached_property
    def closed_ids(self):
        """Live projects of the workspace they aren't in. A deleted project never keeps anyone from its rules."""
        projects = Project.objects.filter(workspace__slug=self.slug).exclude(id__in=self.open_ids)
        return _as_text(projects.values_list("id", flat=True))

    def can_create(self, project_id=None):
        if self.is_admin:
            return True
        return str(project_id) in self.project_ids if project_id else bool(self.project_ids)

    def can_edit(self, automation):
        if self.is_admin:
            return automation.is_everywhere or not set(automation.project_ids) & self.closed_ids
        return (
            not automation.is_everywhere
            and len(automation.project_ids) == 1
            and automation.project_ids[0] in self.project_ids
        )

    def can_switch(self, automation):
        """Admins can stop and start every rule, also in projects they aren't in."""
        return self.is_admin or self.can_edit(automation)

    def check_where(self, is_everywhere, project_ids):
        if self.is_admin:
            if not is_everywhere and not set(project_ids) <= self.project_ids:
                raise ContentError("Pick projects you work in.", "where")
        elif is_everywhere or len(project_ids) != 1 or project_ids[0] not in self.project_ids:
            raise PermissionDenied({"error": "You can make rules for one project that you run."})


def can_create(user, slug, project_id=None):
    return Editor(user, slug).can_create(project_id)


def can_edit(user, automation):
    return Editor(user, automation.workspace.slug).can_edit(automation)


def can_switch(user, automation):
    return Editor(user, automation.workspace.slug).can_switch(automation)


def check_where(user, slug, is_everywhere, project_ids):
    Editor(user, slug).check_where(is_everywhere, project_ids)


def owner_problems(automations):
    """``{rule id: problem}`` for rules of one workspace: "" while the owner can still make this rule,
    ``owner_left``, or ``owner_lost_access``."""
    automations = list(automations)
    if not automations:
        return {}
    workspace_id = automations[0].workspace_id
    owner_ids = {automation.owner_id for automation in automations if automation.owner_id}
    roles = dict(
        WorkspaceMember.objects.filter(
            workspace_id=workspace_id,
            member_id__in=owner_ids,
            member__is_active=True,
            role__gte=ROLE.MEMBER.value,
            is_active=True,
        ).values_list("member_id", "role")
    )
    named = {project_id for automation in automations for project_id in automation.project_ids}
    # A project that was deleted is a missing part of the rule, and no reason to blame its owner
    live = _as_text(Project.objects.filter(workspace_id=workspace_id, id__in=named).values_list("id", flat=True))
    project_roles = defaultdict(dict)
    for member_id, project_id, role in ProjectMember.objects.filter(
        project_id__in=live, member_id__in=roles, is_active=True
    ).values_list("member_id", "project_id", "role"):
        project_roles[member_id][str(project_id)] = role

    def problem(automation):
        if automation.owner_id not in roles:
            return "owner_left"
        is_admin = roles[automation.owner_id] == ROLE.ADMIN.value
        if automation.is_everywhere:
            return "" if is_admin else "owner_lost_access"
        needed = 0 if is_admin else ROLE.ADMIN.value
        mine = project_roles[automation.owner_id]
        has_access = all(mine.get(project_id, -1) >= needed for project_id in set(automation.project_ids) & live)
        return "" if has_access else "owner_lost_access"

    return {automation.id: problem(automation) for automation in automations}


def owner_problem(automation):
    return owner_problems([automation])[automation.id]
