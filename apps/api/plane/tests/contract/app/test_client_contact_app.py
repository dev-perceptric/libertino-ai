# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""The people at a client: who gets into the portal, who can approve, and who handles invoices."""

import importlib
import json
import uuid
from pathlib import Path
from unittest import mock
from urllib.parse import parse_qs, urlparse

import pytest
from django.apps import apps
from django.core import mail
from django.core.cache import cache
from django.test import Client
from django.urls import reverse
from django.utils import timezone
from rest_framework.test import APIClient

from plane.bgtasks.client_portal_task import client_invitation_email
from plane.celery import app as celery_app
from plane.db.models import ClientCompany, ClientCompanyProject, ClientContact, State, User
from plane.license.models import Instance
from plane.settings.redis import redis_instance
from plane.tests.factories import (
    ProjectFactory,
    ProjectMemberFactory,
    UserFactory,
    WorkspaceFactory,
    WorkspaceMemberFactory,
)

pytestmark = [pytest.mark.contract, pytest.mark.django_db]

PASSWORD = "a-Much-Stronger-Pass-2024!"
CLIENTS = "/api/workspaces/northside/clients/"


@pytest.fixture
def eager():
    """Run the background tasks right away, so emails can be checked."""
    celery_app.conf.task_always_eager = True
    config = ("localhost", "", "", "25", "0", "0", "Libertino <hello@libertino.test>")
    with (
        mock.patch("plane.bgtasks.client_portal_task.get_email_configuration", return_value=config),
        mock.patch(
            "plane.bgtasks.client_portal_task.get_connection",
            side_effect=lambda **_: mail.get_connection("django.core.mail.backends.locmem.EmailBackend"),
        ),
    ):
        yield
    celery_app.conf.task_always_eager = False


@pytest.fixture
def instance(db):
    cache.delete_pattern("throttle_authentication_*")
    yield Instance.objects.create(
        instance_name="Test",
        instance_id=str(uuid.uuid4()),
        current_version="1.0.0",
        domain="http://localhost:8000",
        last_checked_at=timezone.now(),
        is_setup_done=True,
    )
    cache.delete_pattern("throttle_authentication_*")


def _client(user):
    client = APIClient()
    client.force_authenticate(user=user)
    return client


def _workspace(name, slug):
    """A workspace with its admin and one project."""
    admin = UserFactory(first_name="Tess", last_name="Hill", display_name="tess")
    workspace = WorkspaceFactory(name=name, slug=slug, owner=admin)
    WorkspaceMemberFactory(workspace=workspace, member=admin, role=20)
    project = ProjectFactory(workspace=workspace, name="Website", identifier="WEB")
    ProjectMemberFactory(project=project, workspace=workspace, member=admin, role=20)
    for state, group in (("Todo", "unstarted"), ("Doing", "started"), ("Done", "completed")):
        State.objects.create(name=state, group=group, project=project, workspace=workspace, default=state == "Todo")
    return workspace


def _company(workspace, name):
    project = workspace.workspace_project.first()
    company = ClientCompany.objects.create(workspace=workspace, name=name, request_project=project)
    ClientCompanyProject.objects.create(company=company, project=project)
    return company


def _joined(company, user=None, name="Cleo Park", **kwargs):
    """Someone who was invited and uses the portal."""
    if user is None:
        first, last = name.split(" ")
        user = UserFactory(first_name=first, last_name=last, display_name=first.lower(), is_email_verified=True)
    now = timezone.now()
    return ClientContact.objects.create(
        company=company, email=user.email, user=user, name=name, invited_at=now, joined_at=now, **kwargs
    )


def _saved(company, email="cleo@riverside.test", **kwargs):
    """Someone who's only on the list."""
    return ClientContact.objects.create(company=company, email=email, **kwargs)


def _sign_in(email, password=PASSWORD):
    client = Client(HTTP_USER_AGENT="Mozilla/5.0")
    response = client.post(reverse("sign-in"), {"email": email, "password": password})
    assert "error_code" not in response.url, response.url
    return client


def _account(email):
    user = UserFactory(email=email, is_email_verified=True)
    user.set_password(PASSWORD)
    user.save()
    return user


def _error_code(response):
    return parse_qs(urlparse(response.url).query).get("error_code", [None])[0]


@pytest.fixture
def ws(db):
    return _workspace("Northside", "northside")


@pytest.fixture
def team(ws):
    return _client(ws.owner)


@pytest.fixture
def acme(ws):
    return _company(ws, "Acme")


@pytest.fixture
def bakery(ws):
    return _company(ws, "Bakery")


class TestOnlyInvitedContactsGetIn:
    def test_a_saved_contact_signs_in_and_gets_no_portal(self, instance, acme):
        contact = _saved(acme)
        _account(contact.email)

        browser = _sign_in(contact.email)

        contact.refresh_from_db()
        assert contact.user is None and contact.joined_at is None
        assert browser.get("/api/portal/").json() == []
        assert browser.get("/api/portal/northside/").status_code == 404

    def test_an_invited_contact_joins_at_sign_in(self, instance, acme):
        contact = _saved(acme, invited_at=timezone.now())
        user = _account(contact.email)

        browser = _sign_in(contact.email)

        contact.refresh_from_db()
        assert contact.user == user and contact.joined_at
        assert [portal["workspace_slug"] for portal in browser.get("/api/portal/").json()] == ["northside"]
        assert browser.get("/api/portal/northside/").status_code == 200

    def test_a_saved_contact_changes_nothing_for_someone_with_a_portal(self, instance, acme, bakery):
        cleo = _account("cleo@riverside.test")
        _joined(acme, cleo)
        elsewhere = _company(_workspace("Southside", "southside"), "Diner")
        saved = [_saved(bakery, cleo.email), _saved(elsewhere, cleo.email)]

        browser = _sign_in(cleo.email)

        assert [contact.user_id for contact in ClientContact.objects.filter(id__in=[c.id for c in saved])] == [None] * 2
        assert len(browser.get("/api/portal/").json()) == 1
        assert [c["name"] for c in browser.get("/api/portal/northside/").json()["companies"]] == ["Acme"]
        assert browser.get("/api/portal/southside/").status_code == 404

    def test_the_link_of_a_saved_contact_does_not_open(self, acme):
        contact = _saved(acme)
        user = _account(contact.email)
        join = "/api/portal/northside/join/"

        assert APIClient().get(f"{join}?token={contact.token}").status_code == 404
        assert _client(user).post(join, {"token": contact.token}, format="json").status_code == 404
        contact.refresh_from_db()
        assert contact.user is None

    def test_a_user_on_an_uninvited_contact_still_gets_nothing(self, acme):
        user = UserFactory()
        _saved(acme, user.email, user=user, joined_at=timezone.now())
        client = _client(user)

        assert client.get("/api/portal/").json() == []
        nowhere = uuid.uuid4()
        for path in ("", "items/", f"items/{nowhere}/", "updates/", "files/", f"files/{nowhere}/"):
            assert client.get(f"/api/portal/northside/{path}").status_code == 404, path
        for path in ("items/", f"items/{nowhere}/comments/", f"items/{nowhere}/reviews/{nowhere}/", "files/"):
            assert client.post(f"/api/portal/northside/{path}", {}, format="json").status_code == 404, path

    def test_a_saved_contact_does_not_open_sign_up(self, instance, acme, monkeypatch):
        monkeypatch.setenv("ENABLE_SIGNUP", "0")
        contact = _saved(acme)

        assert _error_code(self._sign_up_with_link(contact)) == "5015"
        assert _error_code(self._sign_up_with_code(contact.email)) == "5015"
        assert not User.objects.filter(email=contact.email).exists()

        ClientContact.objects.filter(pk=contact.pk).update(invited_at=timezone.now())
        assert _error_code(self._sign_up_with_link(contact)) is None
        assert User.objects.filter(email=contact.email).exists()

    def test_an_invited_contact_signs_up_with_a_code(self, instance, acme, monkeypatch):
        monkeypatch.setenv("ENABLE_SIGNUP", "0")
        contact = _saved(acme, invited_at=timezone.now())

        assert _error_code(self._sign_up_with_code(contact.email)) is None
        contact.refresh_from_db()
        assert contact.user.email == contact.email

    @staticmethod
    def _sign_up_with_link(contact):
        return Client(HTTP_USER_AGENT="Mozilla/5.0").post(
            reverse("sign-up"),
            {
                "email": contact.email,
                "password": PASSWORD,
                "next_path": f"/portal/northside/join/?token={contact.token}",
            },
        )

    @staticmethod
    def _sign_up_with_code(email):
        ri = redis_instance()
        ri.delete(f"magic_{email}", f"magic_{email}:issued")
        with mock.patch("plane.bgtasks.magic_link_code_task.magic_link.delay"):
            Client().post(reverse("magic-generate"), {"email": email}, content_type="application/json")
        code = json.loads(ri.get(f"magic_{email}"))["token"]
        return Client(HTTP_USER_AGENT="Mozilla/5.0").post(reverse("magic-sign-up"), {"email": email, "code": code})

    def test_no_invitation_email_for_a_saved_contact(self, ws, acme, eager):
        contact = _saved(acme)
        client_invitation_email(str(contact.id), str(ws.owner.id))
        assert mail.outbox == []

        ClientContact.objects.filter(pk=contact.pk).update(invited_at=timezone.now())
        client_invitation_email(str(contact.id), str(ws.owner.id))
        assert [message.to for message in mail.outbox] == [[contact.email]]

    def test_inviting_through_the_team_api_opens_the_portal(self, instance, team, acme):
        for url, data, email in (
            (f"{CLIENTS}{acme.id}/contacts/", {"email": "dana@acme.test"}, "dana@acme.test"),
            (CLIENTS, {"name": "Diner", "email": "ed@diner.test"}, "ed@diner.test"),
        ):
            assert team.post(url, data, format="json").status_code == 201
            _account(email)
            assert _sign_in(email).get("/api/portal/northside/").status_code == 200

    def test_the_migration_keeps_everyone_in(self, acme):
        here, removed = _saved(acme, "here@acme.test"), _saved(acme, "removed@acme.test")
        invited_at = timezone.now()
        known = _saved(acme, "known@acme.test", invited_at=invited_at)
        ClientContact.objects.filter(pk=removed.pk).update(deleted_at=timezone.now())

        folder = Path(importlib.import_module("plane.db.migrations").__file__).parent
        name = next(folder.glob("*_docs_invited_contacts.py")).stem
        importlib.import_module(f"plane.db.migrations.{name}").set_invited_at(apps, None)

        for contact in (here, removed):
            row = ClientContact.all_objects.get(pk=contact.pk)
            assert row.invited_at == row.created_at
            assert (row.can_approve, row.handles_invoices) == (True, False)
        assert ClientContact.objects.get(pk=known.pk).invited_at == invited_at
