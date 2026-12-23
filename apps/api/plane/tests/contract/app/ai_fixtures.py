# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""What the AI tests share: a workspace, projects, people, clients, and a model that answers what a test says."""

from decimal import Decimal
from unittest import mock

import pytest
from django.core.cache import cache
from django.utils import timezone
from rest_framework.test import APIClient

from plane.db.models import (
    AISettings,
    ClientCompany,
    ClientCompanyProject,
    ClientContact,
    ClientWorkItem,
    Issue,
    IssueComment,
    State,
)
from plane.license.utils.encryption import encrypt_data
from plane.tests.factories import (
    ProjectFactory,
    ProjectMemberFactory,
    UserFactory,
    WorkspaceFactory,
    WorkspaceMemberFactory,
)
from plane.utils.modules import turn_on as turn_on_module
from plane.utils.ai.providers import Answer

AI = "/api/workspaces/northside/ai"
KEY = "sk-secret"


def client_of(user):
    client = APIClient()
    client.force_authenticate(user=user)
    return client


class Model:
    """Stands in for ``providers.ask``. ``says`` is the next answer, or an error to raise."""

    def __init__(self):
        self.says = {}
        self.tokens = 1000, 200
        self.calls = []

    def __call__(self, provider, key, model, *, system, data, schema, seconds):
        self.calls.append(
            {"provider": provider, "key": key, "model": model, "system": system, "data": data, "seconds": seconds}
        )
        answer = self.says(data) if callable(self.says) else self.says
        if isinstance(answer, Exception):
            raise answer
        return Answer(answer, *self.tokens)

    @property
    def sent(self):
        """Everything the last question carried, as one text."""
        return str(self.calls[-1]["data"])


@pytest.fixture
def model():
    cache.clear()
    fake = Model()
    with mock.patch("plane.utils.ai.providers.ask", new=fake):
        yield fake


@pytest.fixture
def make_workspace(db):
    def make(name):
        owner = UserFactory(first_name="Tess", last_name="Hill")
        workspace = WorkspaceFactory(name=name, slug=name.lower(), owner=owner)
        WorkspaceMemberFactory(workspace=workspace, member=owner, role=20)
        turn_on_module(workspace, "ai")
        return workspace

    return make


@pytest.fixture
def ws(make_workspace):
    return make_workspace("Northside")


@pytest.fixture
def make_project(ws):
    def make(key, workspace=None):
        workspace = workspace or ws
        project = ProjectFactory(workspace=workspace, name=f"Project {key}", identifier=key)
        ProjectMemberFactory(project=project, workspace=workspace, member=workspace.owner, role=20)
        for group in ("unstarted", "started", "completed", "cancelled"):
            State.objects.create(
                name=group, group=group, project=project, workspace=workspace, default=group == "unstarted"
            )
        return project

    return make


@pytest.fixture
def web(make_project):
    return make_project("WEB")


@pytest.fixture
def admin(ws):
    return client_of(ws.owner)


@pytest.fixture
def add_person(ws):
    """Someone in the workspace, and in these projects."""

    def add(name, *projects, role=15):
        first, _, last = name.partition(" ")
        user = UserFactory(first_name=first, last_name=last, display_name=first.lower())
        WorkspaceMemberFactory(workspace=ws, member=user, role=role)
        for project in projects:
            ProjectMemberFactory(project=project, workspace=ws, member=user, role=role)
        return user

    return add


@pytest.fixture
def make_client(ws):
    def make(name, *projects, workspace=None, **kwargs):
        company = ClientCompany.objects.create(workspace=workspace or ws, name=name, **kwargs)
        for project in projects:
            ClientCompanyProject.objects.create(company=company, project=project)
        user = UserFactory(first_name="Cleo", last_name=name)
        ClientContact.objects.create(company=company, email=user.email, user=user, invited_at=timezone.now())
        return company, user

    return make


@pytest.fixture
def ai_on(ws):
    return turn_on(ws)


def turn_on(workspace):
    return AISettings.objects.create(
        workspace=workspace,
        is_on=True,
        provider="claude",
        api_key=encrypt_data(KEY),
        key_added_at=timezone.now(),
        quick_model="quick-1",
        strong_model="strong-1",
        quick_input_price=Decimal(1),
        quick_output_price=Decimal(5),
        strong_input_price=Decimal(1),
        strong_output_price=Decimal(5),
    )


def make_issue(project, name="Homepage", group="unstarted", **kwargs):
    state = State.objects.get(project=project, group=group)
    return Issue.objects.create(project=project, workspace=project.workspace, name=name, state=state, **kwargs)


def share(issue, company, **kwargs):
    return ClientWorkItem.objects.create(project=issue.project, issue=issue, company=company, **kwargs)


def comment(issue, author, text, access="INTERNAL", **kwargs):
    return IssueComment.objects.create(
        project=issue.project, issue=issue, actor=author, comment_html=f"<p>{text}</p>", access=access, **kwargs
    )
