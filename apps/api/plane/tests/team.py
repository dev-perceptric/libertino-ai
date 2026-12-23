# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Fixtures of the shared parts: a workspace with a team, and a second workspace next to it.

Use them with ``from plane.tests.team import admin, person, ws``.
"""

import pytest
from rest_framework.test import APIClient

from plane.db.models import WorkspaceMember
from plane.tests.factories import (
    ProjectFactory,
    ProjectMemberFactory,
    UserFactory,
    WorkspaceFactory,
    WorkspaceMemberFactory,
)

BASE = "/api/workspaces/northside"
OTHER = "/api/workspaces/southside"


def client_for(user):
    client = APIClient()
    client.force_authenticate(user=user)
    return client


def member_of(workspace, user):
    return WorkspaceMember.objects.get(workspace=workspace, member=user)


@pytest.fixture
def ws(db):
    owner = UserFactory(first_name="Tess", last_name="Hill")
    workspace = WorkspaceFactory(name="Northside", slug="northside", owner=owner)
    WorkspaceMemberFactory(workspace=workspace, member=owner, role=20)
    return workspace


@pytest.fixture
def other_ws(db):
    owner = UserFactory(first_name="Olga", last_name="Other")
    workspace = WorkspaceFactory(name="Southside", slug="southside", owner=owner)
    WorkspaceMemberFactory(workspace=workspace, member=owner, role=20)
    return workspace


@pytest.fixture
def admin(ws):
    return client_for(ws.owner)


@pytest.fixture
def person(ws):
    """Add someone to the workspace: ``person("Mia Diaz", role=5)``."""

    def add(name="Marco Ruiz", role=15, workspace=None, projects=(), manager=None, **fields):
        first_name, _, last_name = name.partition(" ")
        user = UserFactory(first_name=first_name, last_name=last_name, **fields)
        WorkspaceMemberFactory(workspace=workspace or ws, member=user, role=role, manager=manager)
        for project in projects:
            ProjectMemberFactory(project=project, workspace=project.workspace, member=user, role=role)
        return user

    return add


@pytest.fixture
def project(ws):
    row = ProjectFactory(workspace=ws, name="Website", identifier="WEB")
    ProjectMemberFactory(project=row, workspace=ws, member=ws.owner, role=20)
    return row
