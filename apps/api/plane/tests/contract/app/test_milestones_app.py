# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Milestones: the dates of a project, the work behind them, and what a client sees of them."""

from datetime import date

import pytest
from django.db import IntegrityError, transaction
from rest_framework.test import APIClient

from plane.db.models import (
    ClientCompany,
    ClientCompanyProject,
    ClientContact,
    Issue,
    Milestone,
    MilestoneWorkItem,
    State,
)
from plane.tests.factories import (
    ProjectFactory,
    ProjectMemberFactory,
    UserFactory,
    WorkspaceFactory,
    WorkspaceMemberFactory,
)

pytestmark = [pytest.mark.contract, pytest.mark.django_db]


def _client(user):
    client = APIClient()
    client.force_authenticate(user=user)
    client.user = user
    return client


def _workspace(slug, first_name="Tess", last_name="Hill"):
    owner = UserFactory(first_name=first_name, last_name=last_name)
    workspace = WorkspaceFactory(name=slug.title(), slug=slug, owner=owner)
    WorkspaceMemberFactory(workspace=workspace, member=owner, role=20)
    return workspace


def _project(workspace, key, name=None):
    project = ProjectFactory(workspace=workspace, name=name or f"Project {key}", identifier=key)
    ProjectMemberFactory(project=project, workspace=workspace, member=workspace.owner, role=20)
    for group in ("unstarted", "started", "completed", "cancelled"):
        State.objects.create(
            name=group, group=group, project=project, workspace=workspace, default=group == "unstarted"
        )
    return project


@pytest.fixture
def ws(db):
    return _workspace("northside")


@pytest.fixture
def make_project(ws):
    return lambda key, name=None: _project(ws, key, name)


@pytest.fixture
def web(make_project):
    return make_project("WEB", "Website")


@pytest.fixture
def other_ws_project(db):
    """A project of another agency, with its own admin."""
    return _project(_workspace("southbank", "Sam", "Bell"), "SOUTH")


@pytest.fixture
def base(web):
    return f"/api/workspaces/northside/projects/{web.id}"


@pytest.fixture
def admin(ws):
    return _client(ws.owner)


@pytest.fixture
def member(ws, web):
    def add(project_role=15):
        user = UserFactory(first_name="Omar", last_name="Reyes")
        WorkspaceMemberFactory(workspace=ws, member=user, role=15)
        ProjectMemberFactory(project=web, workspace=ws, member=user, role=project_role)
        return _client(user)

    return add


@pytest.fixture
def make_client(ws):
    def make(name, *projects, workspace=None, **kwargs):
        company = ClientCompany.objects.create(workspace=workspace or ws, name=name, **kwargs)
        for project in projects:
            ClientCompanyProject.objects.create(company=company, project=project)
        user = UserFactory(first_name="Cleo", last_name="Park")
        ClientContact.objects.create(company=company, email=user.email, user=user)
        client = _client(user)
        client.company = company
        return client

    return make


def _issue(project, group="unstarted", name="Homepage", **kwargs):
    state = State.objects.get(project=project, group=group)
    return Issue.objects.create(project=project, workspace=project.workspace, name=name, state=state, **kwargs)


def test_a_milestone_links_a_work_item_once(web):
    milestone = Milestone.objects.create(project=web, name="Launch", date=date(2027, 2, 1))
    issue = _issue(web)
    link = MilestoneWorkItem.objects.create(project=web, milestone=milestone, issue=issue)
    with pytest.raises(IntegrityError), transaction.atomic():
        MilestoneWorkItem.objects.create(project=web, milestone=milestone, issue=issue)
    link.delete()
    MilestoneWorkItem.objects.create(project=web, milestone=milestone, issue=issue)
    assert (milestone.state, milestone.color, milestone.company) == ("planned", "#1d4ed8", None)
    assert milestone.workspace_id == web.workspace_id


def test_who_may_read_the_history_of_a_milestone(ws, admin, web, member, make_client, other_ws_project):
    milestone = Milestone.objects.create(project=web, name="Launch", date=date(2027, 2, 1))
    for client, reads in (
        (admin, True),
        (member(15), True),
        (member(5), False),
        (make_client("Acme", web), False),
        (_client(other_ws_project.workspace.owner), False),
    ):
        assert Milestone.readable_by(client.user, "northside").filter(pk=milestone.id).exists() is reads
    assert not Milestone.readable_by(ws.owner, "southbank").exists()


def test_what_other_systems_get(web, make_client):
    acme = make_client("Acme", web).company
    milestone = Milestone.objects.create(project=web, name="Launch", date=date(2027, 2, 1), company=acme)
    assert milestone.webhook_data() == {
        "id": str(milestone.id),
        "project_id": str(web.id),
        "name": "Launch",
        "date": "2027-02-01",
        "state": "planned",
        "client_id": str(acme.id),
    }
