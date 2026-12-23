# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""The people at a client: who gets into the portal, who can approve, and who handles invoices."""

import importlib
import json
import uuid
from datetime import timedelta
from pathlib import Path
from threading import Barrier, Thread
from unittest import mock
from urllib.parse import parse_qs, urlparse

import pytest
from django.apps import apps
from django.core import mail
from django.core.cache import cache
from django.db import connection
from django.test import Client
from django.urls import reverse
from django.utils import timezone
from rest_framework.test import APIClient

from plane.bgtasks.client_portal_task import (
    client_invitation_email,
    client_review_email,
    client_review_reminder_email,
    client_work_item_changed,
)
from plane.celery import app as celery_app
from plane.db.models import (
    ClientCompany,
    ClientCompanyProject,
    ClientContact,
    ClientWorkItem,
    Issue,
    ReviewRound,
    State,
    User,
)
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
        # The limit on codes per address outlives a test run
        for key in ri.scan_iter(f"magic_{email}*"):
            ri.delete(key)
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


def _contacts_url(company, contact=None):
    return f"{CLIENTS}{company.id}/contacts/" + (f"{contact.id}/" if contact else "")


def _switches(company):
    rows = ClientContact.objects.filter(company=company).order_by("created_at")
    return [(row.can_approve, row.handles_invoices) for row in rows]


class TestSavingAndInviting:
    def test_saving_sends_nothing(self, team, acme, eager):
        response = team.post(
            _contacts_url(acme), {"name": "Cleo Park", "email": "Cleo@Acme.test", "invite": False}, format="json"
        )

        assert response.status_code == 201, response.data
        [contact] = response.json()["contacts"]
        assert contact == {
            "id": contact["id"],
            "name": "Cleo Park",
            "email": "cleo@acme.test",
            "avatar_url": None,
            "joined_at": None,
            "invited_at": None,
            "can_approve": True,
            "handles_invoices": False,
        }
        assert mail.outbox == []

    @pytest.mark.parametrize("invite", ["false", 0, None])
    def test_only_a_real_no_saves_without_inviting(self, team, acme, invite, eager):
        """Something unclear neither invites nor saves, since an email can't be taken back."""
        response = team.post(_contacts_url(acme), {"email": "cleo@acme.test", "invite": invite}, format="json")
        assert response.status_code == 400 and response.json()["field"] == "invite"
        assert not acme.contacts.exists() and mail.outbox == []

    def test_adding_someone_invites_them_unless_told_otherwise(self, team, acme, eager):
        response = team.post(_contacts_url(acme), {"email": "cleo@acme.test"}, format="json")
        [contact] = response.json()["contacts"]
        assert contact["invited_at"] and contact["token"]
        assert [message.to for message in mail.outbox] == [["cleo@acme.test"]]

    def test_inviting_a_saved_person(self, team, acme, eager):
        contact = _saved(acme)
        old_token = contact.token

        response = team.post(_contacts_url(acme, contact))

        assert response.status_code == 200
        contact.refresh_from_db()
        assert contact.invited_at and contact.token != old_token
        [message] = mail.outbox
        assert message.to == [contact.email] and contact.token in message.alternatives[0][0]

    def test_inviting_again_keeps_the_first_date(self, team, acme, eager):
        contact = _saved(acme)
        team.post(_contacts_url(acme, contact))
        contact.refresh_from_db()
        first_date, old_token = contact.invited_at, contact.token

        assert team.post(_contacts_url(acme, contact)).status_code == 200

        contact.refresh_from_db()
        assert contact.invited_at == first_date and len(mail.outbox) == 2
        join = "/api/portal/northside/join/?token="
        assert APIClient().get(join + old_token).status_code == 404
        assert APIClient().get(join + contact.token).status_code == 200

    def test_someone_who_joined_is_not_invited_again(self, team, acme, eager):
        contact = _joined(acme)
        response = team.post(_contacts_url(acme, contact))
        assert response.status_code == 400 and response.json()["error"] == "This person already joined."
        assert mail.outbox == []

    def test_the_first_invited_gets_both_later_ones_one(self, team, acme):
        _saved(acme, "saved@acme.test")
        for email in ("first@acme.test", "second@acme.test"):
            team.post(_contacts_url(acme), {"email": email}, format="json")
        assert _switches(acme) == [(True, False), (True, True), (True, False)]

        team.post(CLIENTS, {"name": "Diner", "email": "ed@diner.test"}, format="json")
        assert _switches(ClientCompany.objects.get(name="Diner")) == [(True, True)]

    def test_being_first_keeps_what_an_admin_turned_off(self, team, acme):
        contact = _saved(acme)
        team.patch(_contacts_url(acme, contact), {"can_approve": False}, format="json")
        team.post(_contacts_url(acme, contact))
        assert _switches(acme) == [(False, True)]

    def test_inviting_again_leaves_the_switches_alone(self, team, acme):
        contact = _saved(acme, invited_at=timezone.now(), can_approve=False)
        team.post(_contacts_url(acme, contact))
        assert _switches(acme) == [(False, False)]

    def test_nobody_is_first_again_after_everyone_is_removed(self, team, acme):
        """Whoever comes next isn't given the invoices of the person who left."""
        team.post(_contacts_url(acme), {"email": "cleo@acme.test"}, format="json")
        assert _switches(acme) == [(True, True)]
        assert team.delete(_contacts_url(acme, acme.contacts.get())).status_code == 200
        team.post(_contacts_url(acme), {"email": "intern@acme.test"}, format="json")
        assert _switches(acme) == [(True, False)]

    def test_someone_removed_before_being_invited_was_not_the_first(self, team, acme):
        assert team.delete(_contacts_url(acme, _saved(acme, "saved@acme.test"))).status_code == 200
        team.post(_contacts_url(acme), {"email": "cleo@acme.test"}, format="json")
        assert _switches(acme) == [(True, True)]

    def test_inviting_someone_who_became_a_member(self, team, ws, acme, eager):
        contact = _saved(acme)
        WorkspaceMemberFactory(workspace=ws, member=UserFactory(email=contact.email), role=15)

        response = team.post(_contacts_url(acme, contact))

        assert response.status_code == 400 and response.json()["field"] == "email"
        contact.refresh_from_db()
        assert contact.invited_at is None and mail.outbox == []

    def test_double_address_says_what_to_do(self, team, acme):
        _saved(acme, "saved@acme.test")
        _saved(acme, "invited@acme.test", invited_at=timezone.now())
        for email, text in (
            ("saved@acme.test", "This person is already on the list. Invite them from there."),
            ("invited@acme.test", "You already invited this person."),
        ):
            response = team.post(_contacts_url(acme), {"email": email}, format="json")
            assert response.status_code == 400
            assert response.json() == {"error": text, "field": "email"}

    def test_the_same_email_at_two_clients(self, team, acme, bakery):
        for company in (acme, bakery):
            assert team.post(_contacts_url(company), {"email": "cleo@both.test"}, format="json").status_code == 201


class TestSwitches:
    def test_each_switch_on_its_own(self, team, acme):
        contact = _saved(acme)
        response = team.patch(_contacts_url(acme, contact), {"can_approve": False}, format="json")
        assert response.status_code == 200
        assert response.json()["contacts"][0]["can_approve"] is False
        assert _switches(acme) == [(False, False)]

        team.patch(_contacts_url(acme, contact), {"handles_invoices": True}, format="json")
        assert _switches(acme) == [(False, True)]
        team.patch(_contacts_url(acme, contact), {"can_approve": True, "handles_invoices": False}, format="json")
        assert _switches(acme) == [(True, False)]

    @pytest.mark.parametrize("value", ["yes", "true", 1, 0, None, [], {}])
    @pytest.mark.parametrize("field", ["can_approve", "handles_invoices"])
    def test_only_on_or_off(self, team, acme, field, value):
        contact = _saved(acme)
        response = team.patch(_contacts_url(acme, contact), {field: value}, format="json")
        assert response.status_code == 400
        assert response.json() == {"error": "Turn this on or off.", "field": field}
        assert _switches(acme) == [(True, False)]

    def test_nothing_else_can_be_changed(self, team, acme, bakery):
        contact = _saved(acme, name="Cleo Park")
        before = ClientContact.objects.filter(pk=contact.pk).values().get()
        data = {"email": "x@x.test", "name": "X", "invited_at": "2026-01-01", "company": str(bakery.id), "user": 1}
        assert team.patch(_contacts_url(acme, contact), data, format="json").status_code == 200
        after = ClientContact.objects.filter(pk=contact.pk).values().get()
        assert {k: v for k, v in after.items() if k not in ("updated_at", "updated_by_id")} == {
            k: v for k, v in before.items() if k not in ("updated_at", "updated_by_id")
        }


class TestWhoChangesContacts:
    @pytest.mark.parametrize("role", ["member", "guest", "client", "outsider"])
    def test_only_admins(self, ws, acme, role, eager):
        contact = _saved(acme)
        user = _joined(acme).user if role == "client" else UserFactory()
        if role in ("member", "guest"):
            WorkspaceMemberFactory(workspace=ws, member=user, role=15 if role == "member" else 5)
        client = _client(user)
        before = ClientContact.objects.count()

        assert client.post(_contacts_url(acme), {"email": "a@b.test"}, format="json").status_code == 403
        assert client.post(_contacts_url(acme, contact)).status_code == 403
        assert client.patch(_contacts_url(acme, contact), {"can_approve": False}, format="json").status_code == 403
        assert client.delete(_contacts_url(acme, contact)).status_code == 403
        assert ClientContact.objects.count() == before
        contact.refresh_from_db()
        assert contact.invited_at is None and contact.can_approve and mail.outbox == []

        listed = client.get(CLIENTS)
        assert listed.status_code == (200 if role == "member" else 403)
        if role == "member":
            assert "token" not in json.dumps(listed.json())

    def test_ids_of_another_workspace(self, team, acme, bakery, eager):
        theirs = _company(_workspace("Southside", "southside"), "Diner")
        for contact in (_saved(theirs, "ed@diner.test"), _saved(bakery, "bo@bakery.test")):
            # Under a client of ours it isn't on, and under its own client when that isn't ours
            companies = [acme] + ([theirs] if contact.company_id == theirs.id else [])
            for url in (_contacts_url(company, contact) for company in companies):
                assert team.post(url).status_code == 404, url
                assert team.patch(url, {"can_approve": False}, format="json").status_code == 404, url
                assert team.delete(url).status_code == 404, url
            contact.refresh_from_db()
            assert contact.invited_at is None and contact.can_approve and contact.deleted_at is None
        assert team.post(_contacts_url(theirs), {"email": "a@b.test"}, format="json").status_code == 404
        assert mail.outbox == []


@pytest.mark.django_db(transaction=True)
class TestInvitingAtTheSameMoment:
    def test_only_one_of_two_is_the_first(self, ws, acme):
        """Both people get in, and one of them handles invoices."""
        contacts = [_saved(acme, f"person{number}@acme.test") for number in range(4)]
        _at_once([lambda contact=contact: _invite(ws.owner, acme, contact) for contact in contacts])
        assert sorted(_switches(acme)) == [(True, False)] * 3 + [(True, True)]
        assert all(contact.invited_at for contact in acme.contacts.all())


def _invite(user, company, contact):
    with mock.patch("plane.app.views.portal.team.client_invitation_email"):
        assert _client(user).post(_contacts_url(company, contact)).status_code == 200


def _at_once(calls):
    """Run the calls at the same moment, each on its own connection."""
    start, errors = Barrier(len(calls)), []

    def run(call):
        try:
            start.wait()
            call()
        except BaseException as e:
            errors.append(e)
        finally:
            connection.close()

    threads = [Thread(target=run, args=(call,)) for call in calls]
    for thread in threads:
        thread.start()
    for thread in threads:
        thread.join()
    assert not errors, errors


def _review(company, name="Homepage", days=0, **kwargs):
    """Work of this client that waits for a yes."""
    project = company.workspace.workspace_project.first()
    issue = Issue.objects.create(
        project=project, workspace=project.workspace, name=name, state=State.objects.get(project=project, name="Doing")
    )
    item = ClientWorkItem.objects.create(project=project, issue=issue, company=company, **kwargs)
    review = ReviewRound.objects.create(
        project=project, client_item=item, note="Have a look", sent_by=project.workspace.owner
    )
    ReviewRound.objects.filter(pk=review.pk).update(created_at=timezone.now() - timedelta(days=days))
    return review


def _item_url(review, tail=""):
    return f"/api/portal/northside/items/{review.client_item_id}/{tail}"


def _answer(client, review, decision="approved"):
    return client.post(_item_url(review, f"reviews/{review.id}/"), {"decision": decision}, format="json")


class TestWhoCanApprove:
    def test_who_cannot_approve_gets_403(self, acme):
        cleo, dana = _joined(acme), _joined(acme, name="Dana Lee", can_approve=False)
        review, client = _review(acme), _client(dana.user)

        response = _answer(client, review)

        assert response.status_code == 403
        assert response.json() == {"error": "Cleo Park can answer this. You can leave a comment."}
        review.refresh_from_db()
        assert review.decision == "" and review.decided_by is None
        assert client.post(_item_url(review, "comments/"), {"text": "Looks good"}, format="json").status_code == 201
        assert _answer(_client(cleo.user), review).status_code == 200

    def test_nobody_can_approve(self, acme):
        dana = _joined(acme, can_approve=False)
        # Not in the portal, so they can't answer either
        _saved(acme, "saved@acme.test")
        _saved(acme, "invited@acme.test", invited_at=timezone.now())
        response = _answer(_client(dana.user), _review(acme))
        assert response.status_code == 403
        assert response.json() == {"error": "Nobody at Acme can approve work yet. Ask the team to turn it on for you."}

    def test_the_switch_counts_per_client(self, acme, bakery):
        cleo = _joined(acme).user
        _joined(bakery, cleo, can_approve=False)
        client = _client(cleo)
        assert _answer(client, _review(bakery, "Menu")).status_code == 403
        assert _answer(client, _review(acme, "Homepage")).status_code == 200

    @pytest.mark.parametrize("switches", [(False, True), (True, False)])
    def test_one_person_with_two_addresses_at_a_client(self, acme, switches):
        """It happens when someone changes their email and an admin adds the new one. Either switch counts."""
        first = _joined(acme, can_approve=switches[0])
        ClientContact.objects.filter(pk=first.pk).update(email="cleo@old.test")
        _joined(acme, first.user, can_approve=switches[1])
        review, client = _review(acme), _client(first.user)
        assert client.get(_item_url(review)).json()["can_answer"] is True
        assert _answer(client, review).status_code == 200

    def test_nobody_is_named_twice(self, acme):
        first = _joined(acme)
        ClientContact.objects.filter(pk=first.pk).update(email="cleo@old.test")
        _joined(acme, first.user)
        dana = _joined(acme, name="Dana Lee", can_approve=False)
        review, client = _review(acme), _client(dana.user)
        assert client.get(_item_url(review)).json()["approvers"] == ["Cleo Park"]
        assert _answer(client, review).json()["error"].startswith("Cleo Park can answer this.")

    def test_a_change_counts_right_away(self, team, acme):
        contact = _joined(acme)
        review, client = _review(acme), _client(contact.user)
        team.patch(_contacts_url(acme, contact), {"can_approve": False}, format="json")
        assert _answer(client, review).status_code == 403
        team.patch(_contacts_url(acme, contact), {"can_approve": True}, format="json")
        assert _answer(client, review).status_code == 200

    def test_the_item_says_who_can_answer(self, acme):
        cleo, dana = _joined(acme), _joined(acme, name="Dana Lee", can_approve=False)
        _joined(acme, name="Ed Moss")
        review = _review(acme)
        for contact, can_answer in ((cleo, True), (dana, False)):
            client = _client(contact.user)
            detail = client.get(_item_url(review)).json()
            assert (detail["can_answer"], detail["approvers"]) == (can_answer, ["Cleo Park", "Ed Moss"])
            [listed] = client.get("/api/portal/northside/items/").json()
            assert listed["can_answer"] is can_answer
        assert _answer(_client(dana.user), review).json()["error"].startswith("Cleo Park or Ed Moss can answer this.")

    def test_two_clients_never_see_each_other(self, acme, bakery):
        cleo, bo = _joined(acme), _joined(bakery, name="Bo Baker")
        reviews = {cleo: _review(acme, "Homepage"), bo: _review(bakery, "Menu")}
        for contact, other in ((cleo, bo), (bo, cleo)):
            client = _client(contact.user)
            detail, listed = client.get(_item_url(reviews[contact])), client.get("/api/portal/northside/items/")
            for response in (detail, listed):
                assert other.name not in json.dumps(response.json())
            assert detail.json()["approvers"] == [contact.name]
            assert [item["id"] for item in listed.json()] == [str(reviews[contact].client_item_id)]
            assert client.get(_item_url(reviews[other])).status_code == 404
            assert _answer(client, reviews[other]).status_code == 404

    def test_a_round_of_another_item_is_not_found(self, acme, bakery):
        client = _client(_joined(acme).user)
        ours, theirs = _review(acme, "Homepage"), _review(bakery, "Menu")
        url = _item_url(ours, f"reviews/{theirs.id}/")
        assert client.post(url, {"decision": "approved"}, format="json").status_code == 404
        theirs.refresh_from_db()
        assert theirs.decision == ""

    def test_review_emails_go_to_approvers(self, acme, eager):
        cleo, dana = _joined(acme), _joined(acme, name="Dana Lee", can_approve=False)
        review = _review(acme)
        for send in (client_review_email, client_review_reminder_email):
            mail.outbox.clear()
            send(str(review.id))
            assert [message.to for message in mail.outbox] == [[cleo.email]]

        # Hearing how it goes isn't a matter of who may approve
        mail.outbox.clear()
        item = review.client_item
        ClientWorkItem.objects.filter(pk=item.pk).update(is_request=True)
        ReviewRound.objects.filter(pk=review.pk).update(decision="approved")
        Issue.objects.filter(pk=item.issue_id).update(state=State.objects.get(project=item.project, name="Done"))
        client_work_item_changed("issue.activity.updated", str(item.issue_id), str(acme.workspace.owner_id))
        assert sorted(message.to[0] for message in mail.outbox) == sorted([cleo.email, dana.email])

    def test_a_reminder_needs_an_approver(self, team, acme):
        dana = _joined(acme, can_approve=False)
        review = _review(acme, days=2)
        issue = review.client_item.issue
        project_url = f"/api/workspaces/northside/projects/{issue.project_id}/"
        remind = f"{project_url}issues/{issue.id}/client/reviews/{review.id}/remind/"

        def can_remind():
            return team.get(f"{project_url}overview/", {"today": timezone.localdate().isoformat()}).json()["attention"][
                0
            ]["can_remind"]

        assert can_remind() is False
        response = team.post(remind)
        assert response.status_code == 400
        assert response.json() == {"error": "Nobody who can approve work at Acme has joined the portal yet."}

        ClientContact.objects.filter(pk=dana.pk).update(can_approve=True)
        assert can_remind() is True
        assert team.post(remind).status_code == 204

    def test_the_team_sees_if_anyone_can_answer(self, team, acme, bakery):
        _joined(bakery)
        dana = _joined(acme, can_approve=False)
        # Can approve, but hasn't opened the portal yet
        _saved(acme, "invited@acme.test", invited_at=timezone.now())
        issue = _review(acme).client_item.issue
        url = f"/api/workspaces/northside/projects/{issue.project_id}/issues/{issue.id}/client/"
        assert team.get(url).json()["item"]["has_approver"] is False
        ClientContact.objects.filter(pk=dana.pk).update(can_approve=True)
        assert team.get(url).json()["item"]["has_approver"] is True

    def test_a_preview_answers_nothing(self, team, acme):
        _joined(acme)
        review, preview = _review(acme), f"?preview={acme.id}"
        detail = team.get(_item_url(review) + preview).json()
        assert (detail["can_answer"], detail["approvers"]) == (False, ["Cleo Park"])
        assert team.get(f"/api/portal/northside/items/{preview}").json()[0]["can_answer"] is False
        answer = team.post(
            _item_url(review, f"reviews/{review.id}/") + preview, {"decision": "approved"}, format="json"
        )
        assert answer.status_code == 403 and "viewing this portal as a client" in json.dumps(answer.json())

    def test_the_list_stays_fast(self, acme, django_assert_max_num_queries):
        client = _client(_joined(acme).user)
        for number in range(6):
            _review(acme, f"Page {number}")
        with django_assert_max_num_queries(6):
            assert len(client.get("/api/portal/northside/items/").json()) == 6
