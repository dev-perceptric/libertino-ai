# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Fixtures of the shared parts: a workspace with a team, and a second workspace next to it.

They work in every contract test of the app, without an import.
"""

import time
from threading import Thread

import pytest
from django.db import connection, transaction
from rest_framework.test import APIClient

from plane.bgtasks.event_task import publish_event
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


def while_open(first, second):
    """Run ``second`` in a thread while the transaction of ``first`` is still open, and return both answers.

    ``second`` has to run into a lock of ``first``. The test needs ``django_db(transaction=True)``.
    """
    answers = []

    def work():
        try:
            answers.append(second())
        except Exception as error:
            answers.append(error)
        finally:
            connection.close()

    thread, until = Thread(target=work), time.monotonic() + 30
    with transaction.atomic():
        answer = first()
        thread.start()
        with connection.cursor() as cursor:
            waits = False
            while not waits and not answers and time.monotonic() < until:
                time.sleep(0.05)
                cursor.execute(
                    "SELECT EXISTS (SELECT 1 FROM pg_stat_activity"
                    " WHERE datname = current_database() AND wait_event_type = 'Lock')"
                )
                [waits] = cursor.fetchone()
    thread.join(timeout=60)
    assert waits, f"The second one didn't wait: {answers}"
    return answer, answers[0]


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


@pytest.fixture
def events(monkeypatch, django_capture_on_commit_callbacks):
    """Run something and get the events it published: ``events(lambda: client.post(...))``."""

    def run(change):
        published = []
        monkeypatch.setattr(publish_event, "delay", published.append)
        with django_capture_on_commit_callbacks(execute=True):
            change()
        return published

    return run
