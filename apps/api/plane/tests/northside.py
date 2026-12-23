# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""A small agency for tests: import the fixtures you need. ``web`` is Bakery's project, ``brand`` is Lumen's."""

from contextlib import contextmanager
from datetime import date
from threading import Barrier, Thread
from unittest import mock
from uuid import uuid4

import pytest
from django.core import mail
from django.db import connection
from django.utils import timezone
from rest_framework.test import APIClient

from plane.celery import app as celery_app
from plane.db.models import (
    ClientCompany,
    ClientCompanyProject,
    ClientContact,
    ClientWorkItem,
    FileAsset,
    Issue,
    IssueComment,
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

BASE = "/api/workspaces/northside"
PORTAL = "/api/portal/northside"
STATES = (
    ("Backlog", "backlog"), ("Todo", "unstarted"), ("Doing", "started"), ("Done", "completed"),
    ("Cancelled", "cancelled"),
)  # fmt: skip


def client_for(user):
    client = APIClient()
    client.force_authenticate(user=user)
    return client


@contextmanager
def eager_mail():
    """Run background tasks right away and keep the emails in the outbox."""
    celery_app.conf.task_always_eager = True
    config = ("localhost", "", "", "25", "0", "0", "Libertino <hello@libertino.test>")
    try:
        with (
            mock.patch("plane.bgtasks.client_portal_task.get_email_configuration", return_value=config),
            mock.patch(
                "plane.bgtasks.client_portal_task.get_connection",
                side_effect=lambda **_: mail.get_connection("django.core.mail.backends.locmem.EmailBackend"),
            ),
        ):
            yield
    finally:
        celery_app.conf.task_always_eager = False


@pytest.fixture
def eager():
    with eager_mail():
        yield


def at_once(*calls):
    """Run the calls at the same moment, each on its own connection. Needs ``django_db(transaction=True)``."""
    barrier, results = Barrier(len(calls)), [None] * len(calls)

    def run(index, call):
        try:
            barrier.wait(10)
            results[index] = call()
        except Exception as error:
            results[index] = error
        finally:
            connection.close()

    threads = [Thread(target=run, args=pair) for pair in enumerate(calls)]
    for thread in threads:
        thread.start()
    for thread in threads:
        thread.join(30)
    return results


@pytest.fixture
def ws(db):
    owner = UserFactory(first_name="Tess", last_name="Hill", display_name="tess")
    workspace = WorkspaceFactory(name="Northside", slug="northside", owner=owner)
    WorkspaceMemberFactory(workspace=workspace, member=owner, role=20)
    return workspace


@pytest.fixture
def admin(ws):
    return client_for(ws.owner)


@pytest.fixture
def person(ws):
    """Add someone to the workspace and to projects."""

    def add(role=15, projects=(), project_role=None, **fields):
        user = UserFactory(**fields)
        WorkspaceMemberFactory(workspace=ws, member=user, role=role)
        for project in projects:
            ProjectMemberFactory(project=project, workspace=ws, member=user, role=project_role or role)
        return user

    return add


def add_project(workspace, key, name=None, member=None):
    project = ProjectFactory(workspace=workspace, name=name or f"Project {key}", identifier=key)
    ProjectMemberFactory(project=project, workspace=workspace, member=member or workspace.owner, role=20)
    for state, group in STATES:
        State.objects.create(name=state, group=group, project=project, workspace=workspace, default=state == "Backlog")
    return project


@pytest.fixture
def make_project(ws):
    return lambda key, name=None: add_project(ws, key, name)


@pytest.fixture
def web(make_project):
    return make_project("WEB", "Website")


@pytest.fixture
def brand(make_project):
    return make_project("BRAND", "Brand identity")


@pytest.fixture
def ops(make_project):
    return make_project("OPS", "Operations")


def state_of(project, group):
    return State.all_state_objects.get(project=project, group=group)


def by_user(row, user):
    """Saving outside of a request empties who made it."""
    type(row).objects.filter(pk=row.pk).update(created_by=user)
    row.created_by = user
    return row


def add_item(project, name="Homepage", group="backlog", by=None, **fields):
    issue = Issue.objects.create(
        name=name, project=project, workspace=project.workspace, state=state_of(project, group), **fields
    )
    return by_user(issue, by or project.workspace.owner)


@pytest.fixture
def item(web):
    return add_item(web)


@pytest.fixture
def make_company(ws):
    def make(name, *projects, **fields):
        company = ClientCompany.objects.create(workspace=ws, name=name, **fields)
        for project in projects:
            ClientCompanyProject.objects.create(company=company, project=project)
        return company

    return make


@pytest.fixture
def bakery(make_company, web):
    return make_company("Bakery", web, request_project=web)


@pytest.fixture
def lumen(make_company, brand):
    return make_company("Lumen", brand, request_project=brand)


def add_contact(company, name="Cleo Park", user=None):
    first, last = name.split(" ")
    user = user or UserFactory(first_name=first, last_name=last, display_name=first.lower(), is_email_verified=True)
    ClientContact.objects.create(company=company, email=user.email, user=user, name=name, invited_at=timezone.now())
    return user


@pytest.fixture
def cleo(bakery):
    return add_contact(bakery)


@pytest.fixture
def dana(lumen):
    return add_contact(lumen, "Dana Lee")


def share(issue, company, **fields):
    return ClientWorkItem.objects.create(project=issue.project, issue=issue, company=company, **fields)


def send_review(client_item, version=1, **fields):
    return ReviewRound.objects.create(
        project=client_item.project, client_item=client_item, version=version, note="Have a look", **fields
    )


def log_hours(issue, user=None, minutes=60, **fields):
    return TimeEntry.objects.create(
        issue=issue,
        project=issue.project,
        work_item=f"{issue.project.identifier}-{issue.sequence_id} {issue.name}",
        user=user or issue.workspace.owner,
        date=date(2026, 12, 10),
        minutes=minutes,
        **fields,
    )


def add_comment(issue, user, text="Hello", access="INTERNAL"):
    return IssueComment.objects.create(
        issue=issue, project=issue.project, actor=user, comment_html=f"<p>{text}</p>", access=access
    )


def add_file(issue, user, name="design.png", entity_type="ISSUE_ATTACHMENT", **fields):
    asset = FileAsset.objects.create(
        attributes={"name": name, "type": "image/png", "size": 100},
        asset=f"{issue.workspace_id}/{uuid4().hex}-{name}",
        size=100,
        workspace=issue.workspace,
        project=issue.project,
        issue=issue,
        entity_type=entity_type,
        **{"is_uploaded": True, **fields},
    )
    return by_user(asset, user)


@pytest.fixture
def other_ws(db):
    """Another agency with a project, a client and an item of its own."""
    owner = UserFactory(first_name="Omar", last_name="Diaz")
    workspace = WorkspaceFactory(name="Southside", slug="southside", owner=owner)
    WorkspaceMemberFactory(workspace=workspace, member=owner, role=20)
    workspace.project = add_project(workspace, "SEA", "Seaside")
    workspace.company = ClientCompany.objects.create(workspace=workspace, name="Harbor")
    ClientCompanyProject.objects.create(company=workspace.company, project=workspace.project)
    workspace.item = add_item(workspace.project, "Secret launch")
    return workspace
