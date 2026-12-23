# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""An agency with two clients, for the tests of reports."""

from datetime import date

import pytest
from rest_framework.test import APIClient

from plane.db.models import (
    ClientCompany,
    ClientCompanyProject,
    ClientWorkItem,
    Issue,
    IssueAssignee,
    IssueLabel,
    Label,
    ReviewRound,
    State,
    TimeEntry,
)
from plane.tests.factories import (
    ProjectFactory,
    ProjectMemberFactory,
    UserFactory,
    WorkspaceFactory,
    WorkspaceMemberFactory,
)

# A Tuesday
TODAY = date(2026, 12, 22)
REPORTS = "/api/workspaces/northside/reports/"


def client_for(user):
    client = APIClient()
    client.force_authenticate(user=user)
    return client


def make_workspace(slug, owner):
    workspace = WorkspaceFactory(name=slug.title(), slug=slug, owner=owner)
    WorkspaceMemberFactory(workspace=workspace, member=owner, role=20)
    return workspace


def make_member(workspace, first_name, last_name="Reyes", role=15, projects=()):
    user = UserFactory(first_name=first_name, last_name=last_name)
    WorkspaceMemberFactory(workspace=workspace, member=user, role=role)
    for project in projects:
        ProjectMemberFactory(project=project, workspace=workspace, member=user, role=role)
    return user


def make_project_in(workspace, key, member=None, **kwargs):
    project = ProjectFactory(workspace=workspace, name=f"Project {key}", identifier=key, **kwargs)
    if member:
        ProjectMemberFactory(project=project, workspace=workspace, member=member, role=20)
    for group in ("unstarted", "started", "completed", "cancelled"):
        State.objects.create(
            name=group, group=group, project=project, workspace=workspace, default=group == "unstarted"
        )
    return project


def make_company(workspace, name, *projects, **kwargs):
    company = ClientCompany.objects.create(workspace=workspace, name=name, **kwargs)
    for project in projects:
        ClientCompanyProject.objects.create(company=company, project=project)
    return company


def make_issue(project, group="unstarted", due=None, people=(), labels=(), done=None, created=None, **kwargs):
    kwargs.setdefault("name", "Homepage")
    state = State.objects.get(project=project, group=group)
    issue = Issue.objects.create(project=project, workspace=project.workspace, state=state, target_date=due, **kwargs)
    for person in people:
        IssueAssignee.objects.create(issue=issue, assignee=person, project=project, workspace=project.workspace)
    for name in labels:
        label, _ = Label.objects.get_or_create(name=name, project=project, workspace=project.workspace)
        IssueLabel.objects.create(issue=issue, label=label, project=project, workspace=project.workspace)
    # Saving sets both to now
    dates = {"completed_at": done, "created_at": created}
    if any(dates.values()):
        Issue.objects.filter(pk=issue.pk).update(**{field: value for field, value in dates.items() if value})
        issue.refresh_from_db()
    return issue


def give_to_client(issue, company, is_shared=True):
    return ClientWorkItem.objects.create(project=issue.project, issue=issue, company=company, is_shared=is_shared)


def ask_for_review(issue, company):
    item = give_to_client(issue, company)
    return ReviewRound.objects.create(project=issue.project, client_item=item, note="Have a look")


def log_time(issue, user, minutes, day=TODAY, billable=True, note=""):
    return TimeEntry.objects.create(
        issue=issue,
        project=issue.project,
        user=user,
        minutes=minutes,
        date=day,
        is_billable=billable,
        note=note,
        work_item=f"{issue.project.identifier}-{issue.sequence_id} {issue.name}",
    )


@pytest.fixture
def ws(db):
    return make_workspace("northside", UserFactory(first_name="Tess", last_name="Hill"))


@pytest.fixture
def tess(ws):
    return ws.owner


@pytest.fixture
def web(ws):
    return make_project_in(ws, "WEB", ws.owner)


@pytest.fixture
def shop(ws):
    return make_project_in(ws, "SHOP", ws.owner)


@pytest.fixture
def omar(ws, web):
    """On the team of the website, and nothing else."""
    return make_member(ws, "Omar", projects=[web])


@pytest.fixture
def riverside(ws, web):
    return make_company(ws, "Riverside", web)


@pytest.fixture
def harbor(ws, shop):
    return make_company(ws, "Harbor", shop)


@pytest.fixture
def admin(ws):
    return client_for(ws.owner)


@pytest.fixture
def member(omar):
    return client_for(omar)
