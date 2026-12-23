# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Closing a project, archiving a client, and what keeps either of them from being deleted."""

# Django imports
from django.db import transaction
from django.db.models import Q
from django.utils import timezone

# Module imports
from plane.app.permissions import ROLE
from plane.db.models import ClientCompany, Project, ProjectClosing, ProjectMember, TimeEntry
from plane.utils import registry
from plane.utils.time_tracking import ProjectClients, entries_with_client, is_workspace_admin

OPEN_AGAIN_REFUSED = "Only a project admin can open a closed project again."
CANT_DELETE = {
    Project: "This project has hours on it, so it can't be deleted. "
    "Close it instead: the hours stay, and it leaves your list.",
    ClientCompany: "This client has hours, so they can't be deleted. "
    "Archive them instead: the hours stay, and their people lose access.",
}


class CantDelete(Exception):
    def __init__(self, record, blocked_by):
        super().__init__(CANT_DELETE[type(record)])
        self.payload = {"error": str(self), "blocked_by": blocked_by}


class CloseCheck:
    """Something that can still be open in a project or at a client, or that keeps them from being deleted."""

    key = ""
    # What it knows how to count. Anything else counts zero
    records = (Project,)
    blocks_delete = False

    def count(self, record, reader):
        return 0


class LoggedHours(CloseCheck):
    key = "hours"
    records = (Project, ClientCompany)
    blocks_delete = True

    def count(self, record, reader=None):
        if isinstance(record, Project):
            return TimeEntry.objects.filter(project=record).count()
        slug = record.workspace.slug
        return ProjectClients(slug).filter(entries_with_client(slug), record.id).count()


def close_checks():
    return [check() for check in registry.load(registry.CLOSE_CHECKS)]


def blocked_by(record, reader=None):
    """The keys of the checks that keep this record from being deleted."""
    return [
        check.key
        for check in close_checks()
        if check.blocks_delete and isinstance(record, check.records) and check.count(record, reader)
    ]


def lock(record):
    """Hold the record, and wait for hours that are being saved right now.

    Saving hours holds their project for a moment, so the projects of a client are locked too.
    """
    if isinstance(record, ClientCompany):
        projects = Project.objects.filter(
            Q(id__in=record.company_projects.values("project_id")) | Q(id__in=record.client_items.values("project_id"))
        )
        list(projects.select_for_update().order_by("id").values_list("id"))
    return type(record).objects.select_for_update().get(pk=record.pk)


def delete_record(record, *, reader=None, before=None):
    """Delete a project or client, unless something has to stay. ``before`` removes what goes along with it."""
    with transaction.atomic():
        lock(record)
        keys = blocked_by(record, reader)
        if keys:
            raise CantDelete(record, keys)
        if before:
            before()
        record.delete()


def is_lead(user, project):
    """Whether this person decides about the project: an admin of the project or of the workspace."""
    return (
        is_workspace_admin(user, project.workspace.slug)
        or ProjectMember.objects.filter(member=user, project=project, role=ROLE.ADMIN.value, is_active=True).exists()
    )


def open_closing(project):
    return ProjectClosing.objects.filter(project=project, reopened_at__isnull=True).first()


def may_unarchive(user, project):
    """What a lead closed, only a lead opens. A client may have lost access to it on purpose."""
    return open_closing(project) is None or is_lead(user, project)


def unarchive_project(project, *, actor):
    with transaction.atomic():
        project = lock(project)
        ProjectClosing.objects.filter(project=project, reopened_at__isnull=True).update(
            reopened_at=timezone.now(), reopened_by=actor
        )
        project.archived_at = None
        project.save()
