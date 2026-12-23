# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Putting people on a project because work there was given to them."""

# Django imports
from django.conf import settings
from django.db import transaction
from django.db.models import Min

# Module imports
from plane.app.permissions import ROLE
from plane.bgtasks.project_add_user_email_task import project_add_user_email
from plane.db.models import ProjectMember, ProjectUserProperty, User, WorkspaceMember
from plane.utils.client_portal import person_name


def missing_from(project, user_ids) -> list[User]:
    """Who isn't on the project, by name. A guest of the project counts as missing: they can't log time there."""
    there = ProjectMember.objects.filter(
        project=project, member_id__in=user_ids, is_active=True, role__gte=ROLE.MEMBER.value
    ).values("member_id")
    return sorted(
        User.objects.filter(id__in=user_ids).exclude(id__in=there), key=lambda user: person_name(user).lower()
    )


def add_to_project(project, user_ids, *, actor) -> None:
    """Make these people members of the project. Admins of the workspace become admins there, as everywhere.

    Someone who was there before gets their old row back, with the role of a member. Two people can add the same
    person at the same moment. Call it inside a transaction, and check first that ``actor`` may do this.
    """
    admins = set(
        WorkspaceMember.objects.filter(
            workspace_id=project.workspace_id, member_id__in=user_ids, role=ROLE.ADMIN.value, is_active=True
        ).values_list("member_id", flat=True)
    )

    def role_of(user_id):
        return ROLE.ADMIN.value if user_id in admins else ROLE.MEMBER.value

    known = {
        row.member_id: row
        for row in ProjectMember.objects.select_for_update()
        .filter(project=project, member_id__in=user_ids)
        .order_by("id")
    }
    added = []
    for user_id, row in known.items():
        if row.is_active and row.role >= ROLE.MEMBER.value:
            continue
        row.role, row.is_active, row.updated_by = role_of(user_id), True, actor
        row.save(update_fields=["role", "is_active", "updated_by", "updated_at"], disable_auto_set_user=True)
        added.append(row.id)
    shared = {"project": project, "workspace_id": project.workspace_id, "created_by": actor}
    new = [
        ProjectMember(member_id=user_id, role=role_of(user_id), **shared)
        for user_id in user_ids
        if user_id not in known
    ]
    first = dict(
        ProjectUserProperty.objects.filter(
            workspace_id=project.workspace_id, user_id__in=[row.member_id for row in new]
        )
        .order_by()
        .values_list("user_id")
        .annotate(first=Min("sort_order"))
    )
    # Whoever adds them at the same moment wins, and this waits for it
    ProjectMember.objects.bulk_create(new, ignore_conflicts=True)
    ProjectUserProperty.objects.bulk_create(
        [
            # On top of their list of projects
            ProjectUserProperty(user_id=row.member_id, sort_order=first.get(row.member_id, 75535) - 10000, **shared)
            for row in new
        ],
        ignore_conflicts=True,
    )
    added += ProjectMember.objects.filter(id__in=[row.id for row in new]).values_list("id", flat=True)
    site = settings.APP_BASE_URL or settings.WEB_URL
    for member_id in added:
        transaction.on_commit(
            lambda member_id=member_id: project_add_user_email.delay(site, str(member_id), str(actor.id)), robust=True
        )
