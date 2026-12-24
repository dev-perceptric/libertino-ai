# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""The people a rule means: someone by name, or "whoever is assigned"."""

# Module imports
from plane.app.permissions import ROLE
from plane.db.models import ClientCompanyProject, IssueAssignee, ProjectMember, ProjectUpdate
from plane.utils.automations.parts.base import on_team

MAX_PEOPLE = 50


def _assigned(about, record, ctx):
    return IssueAssignee.objects.filter(issue=about.work_item(record)).values_list("assignee_id", flat=True)


def _made_by(about, record, ctx):
    return [record.created_by_id]


def _lead(about, record, ctx):
    project = about.project(record)
    if project:
        return [project.project_lead_id]
    projects = ClientCompanyProject.objects.filter(
        company=about.client(record, ctx), project__deleted_at__isnull=True, project__archived_at__isnull=True
    )
    return projects.order_by("created_at").values_list("project__project_lead_id", flat=True)


def _project_admins(about, record, ctx):
    return ProjectMember.objects.filter(
        project=about.project(record), role=ROLE.ADMIN.value, is_active=True
    ).values_list("member_id", flat=True)


def _workspace_admins(about, record, ctx):
    return on_team(ctx.slug).filter(role=ROLE.ADMIN.value).values_list("member_id", flat=True)


def _author(about, record, ctx):
    update = ProjectUpdate.objects.filter(project=about.project(record)).order_by("-created_at").first()
    return [update.author_id] if update else []


ROLES = {
    "assigned": _assigned,
    "made_by": _made_by,
    "lead": _lead,
    "project_admins": _project_admins,
    "workspace_admins": _workspace_admins,
    "sent_by": lambda about, review, ctx: [review.sent_by_id],
    "author": _author,
    "person": lambda about, entry, ctx: [entry.user_id],
    "owner": lambda about, deal, ctx: [deal.owner_id],
    "invoice_owner": lambda about, invoice, ctx: [invoice.owner_id],
    "budget_owner": lambda about, budget, ctx: [budget.owner_id],
}
# Without a record there is nobody to be relative to
ROLES_WITHOUT_RECORD = ("workspace_admins",)


def active_people(user_ids, slug):
    """Those of these people who are on the team now, in the order they were asked for."""
    members = on_team(slug).filter(member_id__in=user_ids, member__is_bot=False).select_related("member")
    found = {str(member.member_id): member.member for member in members}
    return [found[key] for key in dict.fromkeys(str(user_id) for user_id in user_ids) if key in found]


def find(who, about, record, ctx):
    """Everyone meant by ``[{role}, {user}]``: never twice, never a guest, a bot or someone who left."""
    ids = []
    for person in who:
        ids.extend(ROLES[person["role"]](about, record, ctx) if "role" in person else [person["user"]])
    return active_people([user_id for user_id in ids if user_id], ctx.slug)[:MAX_PEOPLE]


def who_can_open(people, about, record, slug):
    """The ids of those who can open the record. Everyone, when the rule isn't about one."""
    if about is None:
        return {person.id for person in people}
    return about.readers(record, [person.id for person in people], slug)
