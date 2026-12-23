# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Whose time counts for which client, and who may see it."""

# Python imports
from collections import defaultdict
from datetime import timedelta

# Django imports
from django.db.models import F, OuterRef, Q, Subquery, UUIDField
from django.db.models.functions import Coalesce
from django.utils import timezone

# Module imports
from plane.app.permissions import ROLE
from plane.db.models import (
    Billing,
    ClientCompany,
    ClientCompanyProject,
    ClientWorkItem,
    ProjectMember,
    TimeEntry,
    Timer,
    WorkspaceMember,
)

MAX_MINUTES = 24 * 60

# Nobody pays for work that's included in a budget
IS_BILLED = Q(service__isnull=True) | ~Q(service__billing=Billing.NOT_BILLED)


def latest_date():
    """Today in the timezone that is furthest ahead, so nobody is told their today is in the future."""
    return (timezone.now() + timedelta(hours=14)).date()


def work_item_label(issue):
    return f"{issue.project.identifier}-{issue.sequence_id} {issue.name}"[:300]


class ProjectClients:
    """The client behind the work of each project in a workspace.

    A work item that was given to a client is for that client. Any other work is for the
    project's client, as long as there is only one. Time on a budget is for the client of
    that budget, see ``entries_with_client``.
    """

    def __init__(self, slug):
        self.companies = {
            row.id: row for row in ClientCompany.objects.filter(workspace__slug=slug).select_related("workspace")
        }
        links = ClientCompanyProject.objects.filter(company__in=self.companies)
        self.projects_of = defaultdict(set)
        clients_of = defaultdict(set)
        for company_id, project_id in links.values_list("company_id", "project_id"):
            self.projects_of[company_id].add(project_id)
            clients_of[project_id].add(company_id)
        self.only_client = {project: next(iter(ids)) for project, ids in clients_of.items() if len(ids) == 1}

    def client_id(self, item_client_id, project_id):
        return item_client_id or self.only_client.get(project_id)

    def filter(self, entries, client_id):
        """Entries for this client, or with no client when ``client_id`` is None."""
        if client_id is None:
            return entries.filter(item_client_id__isnull=True).exclude(project_id__in=self.only_client)
        projects = [project for project, company in self.only_client.items() if company == client_id]
        return entries.filter(Q(item_client_id=client_id) | Q(item_client_id__isnull=True, project_id__in=projects))


def entries_with_client(slug):
    return with_client(TimeEntry, slug)


def with_client(model, slug):
    """Time entries or timers, with the client of their budget line, or else the one their work item was given to."""
    client = Subquery(
        ClientWorkItem.objects.filter(issue_id=OuterRef("issue_id"), company__deleted_at__isnull=True).values(
            "company_id"
        )[:1]
    )
    # A timer gets its line when it's saved
    if model is TimeEntry:
        client = Coalesce(F("service__budget__client_id"), client, output_field=UUIDField())
    return model.objects.filter(workspace__slug=slug, project__deleted_at__isnull=True).annotate(item_client_id=client)


def work_item_client(issue, clients):
    """The client a work item is for, if there is one."""
    item = ClientWorkItem.objects.filter(issue=issue, company__deleted_at__isnull=True).first()
    return clients.companies.get(clients.client_id(item.company_id if item else None, issue.project_id))


def billed_minutes(entry, client):
    """What the client is billed. Nothing without a client, or for work that's included in a budget."""
    is_included = entry.service is not None and entry.service.billing == Billing.NOT_BILLED
    return 0 if client is None or is_included else entry.billable_minutes


def editable_entries(user, slug):
    """Entries this person can change: their own, and everyone's where they are an admin."""
    entries = TimeEntry.objects.filter(workspace__slug=slug)
    if is_workspace_admin(user, slug):
        return entries
    return entries.filter(
        Q(user=user, project_id__in=team_project_ids(user, slug)) | Q(project_id__in=admin_project_ids(user, slug))
    )


def running_timers(user, slug):
    """Their timer, running or paused. What waits under To finish isn't one of these."""
    return Timer.objects.filter(workspace__slug=slug, user=user, stopped_at__isnull=True)


def unfinished_timers(user, slug):
    """What waits under To finish: stopped before anyone said what it was for."""
    return Timer.objects.filter(workspace__slug=slug, user=user, stopped_at__isnull=False).filter(
        Q(project__isnull=True) | Q(project__deleted_at__isnull=True)
    )


def is_workspace_admin(user, slug):
    return WorkspaceMember.objects.filter(
        workspace__slug=slug, member=user, role=ROLE.ADMIN.value, is_active=True
    ).exists()


def admin_project_ids(user, slug):
    """Projects this person runs. Workspace admins run all of them, whether or not they joined."""
    return set(
        ProjectMember.objects.filter(
            workspace__slug=slug, member=user, role=ROLE.ADMIN.value, is_active=True
        ).values_list("project_id", flat=True)
    )


def team_project_ids(user, slug):
    """Projects where this person is on the team. Project guests never see time, unless they run the workspace."""
    projects = ProjectMember.objects.filter(member=user, workspace__slug=slug, is_active=True)
    if not is_workspace_admin(user, slug):
        projects = projects.filter(role__gte=ROLE.MEMBER.value)
    return set(projects.values_list("project_id", flat=True))
