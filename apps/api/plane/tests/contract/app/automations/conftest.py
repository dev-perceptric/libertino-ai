# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

# Python imports
from unittest import mock

# Third party imports
import pytest

# Django imports
from django.core import mail

# Module imports
from plane.bgtasks.issue_activities_task import issue_activity
from plane.celery import app as celery_app
from plane.tests.factories import ProjectMemberFactory, UserFactory, WorkspaceFactory, WorkspaceMemberFactory
from plane.utils.automations.engine import on_event

from .helpers import add_client, add_item, add_person, add_project, add_rule, publish_activity, turn_on_modules


@pytest.fixture(autouse=True)
def tasks_run_at_once():
    celery_app.conf.task_always_eager = True
    yield
    celery_app.conf.task_always_eager = False


@pytest.fixture(autouse=True)
def mailbox():
    """Emails to clients land in ``mail.outbox``."""
    config = ("localhost", "", "", "25", "0", "0", "Libertino <hello@libertino.test>")
    with (
        mock.patch("plane.bgtasks.client_portal_task.get_email_configuration", return_value=config),
        mock.patch(
            "plane.bgtasks.client_portal_task.get_connection",
            side_effect=lambda **_: mail.get_connection("django.core.mail.backends.locmem.EmailBackend"),
        ),
    ):
        yield mail


@pytest.fixture(autouse=True)
def told():
    """Every message to someone on the team, as ``(first name, text key, params)``."""
    messages = []

    def notify(receivers, *, text_key, params, **_):
        messages.extend((user.first_name, text_key, params) for user in receivers)

    with mock.patch("plane.utils.automations.notices.notify", side_effect=notify) as patched:
        messages_with_calls = Told(messages, patched)
        yield messages_with_calls


class Told:
    def __init__(self, messages, notify):
        self.messages, self.notify = messages, notify

    @property
    def names(self):
        return [name for name, _, _ in self.messages]

    @property
    def keys(self):
        return [key.rpartition(".")[2] for _, key, _ in self.messages]

    @property
    def texts(self):
        return [params.get("text") for _, _, params in self.messages]


@pytest.fixture
def ws(db):
    owner = UserFactory(first_name="Tess", last_name="Hill", display_name="tess")
    workspace = WorkspaceFactory(name="Northside", slug="northside", owner=owner)
    WorkspaceMemberFactory(workspace=workspace, member=owner, role=20)
    turn_on_modules(workspace)
    return workspace


@pytest.fixture
def tess(ws):
    return ws.owner


@pytest.fixture
def web(ws):
    return add_project(ws, "WEB")


@pytest.fixture
def shop(ws):
    return add_project(ws, "SHOP")


@pytest.fixture
def omar(ws, web):
    return add_person(ws, "Omar Reed", web=(web, 15))


@pytest.fixture
def lena(ws, web):
    """Runs one project, and is a plain member of the workspace."""
    return add_person(ws, "Lena Voss", web=(web, 20))


@pytest.fixture
def gina(ws, web):
    return add_person(ws, "Gina Lane", role=5, web=(web, 5))


@pytest.fixture
def acme(ws, web):
    return add_client(ws, "Acme", web, contact="Cleo Park")


@pytest.fixture
def bolt(ws, shop):
    return add_client(ws, "Bolt", shop, contact="Bo Lind")


@pytest.fixture
def other(db):
    """A second workspace with its own project, client, work and rule."""
    owner = UserFactory(first_name="Uma", last_name="Stone", display_name="uma")
    workspace = WorkspaceFactory(name="Southside", slug="southside", owner=owner)
    WorkspaceMemberFactory(workspace=workspace, member=owner, role=20)
    turn_on_modules(workspace)
    workspace.project = add_project(workspace, "SEA")
    workspace.client = add_client(workspace, "Coral", workspace.project, contact="Cora Finn")
    workspace.item = add_item(workspace.project, "Pier")
    workspace.rule = add_rule(owner, workspace, name="Theirs")
    return workspace


@pytest.fixture
def item(web):
    return add_item(web)


@pytest.fixture
def fire(django_capture_on_commit_callbacks):
    """Send events to the rules and run everything they start."""

    def send(*events):
        with django_capture_on_commit_callbacks(execute=True):
            for sent in events:
                on_event(sent)

    return send


@pytest.fixture
def history():
    """The history of work items sends events to the rules, as it will once both are joined."""
    with mock.patch.object(issue_activity, "delay", side_effect=lambda **kwargs: publish_activity(**kwargs)) as sent:
        yield sent


@pytest.fixture
def join(ws):
    """Add someone to one more project."""

    def add(user, project, role=15):
        return ProjectMemberFactory(project=project, workspace=ws, member=user, role=role)

    return add
