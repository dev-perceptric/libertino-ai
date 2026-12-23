# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""The client portal: what clients can reach, what they never see, and the path of a request."""

import json
from unittest import mock
from uuid import uuid4

import pytest
from django.core import mail
from django.utils import timezone
from rest_framework.test import APIClient

from plane.authentication.utils.redirection_path import get_redirection_path
from plane.authentication.utils.user_auth_workflow import post_user_auth_workflow
from plane.celery import app as celery_app
from plane.db.models import (
    ClientCompany,
    ClientCompanyProject,
    ClientContact,
    ClientWorkItem,
    FileAsset,
    IntakeIssue,
    Issue,
    IssueComment,
    IssueSubscriber,
    Notification,
    Profile,
    Project,
    ProjectMember,
    RequestType,
    ReviewRound,
    State,
    WorkspaceMember,
)
from plane.utils.client_portal import visible_client_items
from plane.tests.factories import (
    ProjectFactory,
    ProjectMemberFactory,
    UserFactory,
    WorkspaceFactory,
    WorkspaceMemberFactory,
)

pytestmark = [pytest.mark.contract, pytest.mark.django_db]

STORAGE = "plane.app.views.portal.client.S3Storage"
QUESTIONS = [
    {"id": "goal", "label": "What is it for?", "type": "long_text", "required": True, "options": []},
    {"id": "size", "label": "Which size?", "type": "choice", "required": False, "options": ["Small", "Large"]},
    {"id": "files", "label": "Anything to add?", "type": "file", "required": False, "options": []},
]


@pytest.fixture
def eager():
    """Run the background tasks right away, so notifications and emails can be checked."""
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


def _client(user):
    client = APIClient()
    client.force_authenticate(user=user)
    return client


def _person(company, name="Cleo Park", **kwargs):
    first, last = name.split(" ")
    user = UserFactory(first_name=first, last_name=last, display_name=first.lower(), is_email_verified=True)
    ClientContact.objects.create(
        company=company, email=user.email, user=user, name=name, **{"invited_at": timezone.now(), **kwargs}
    )
    return user


@pytest.fixture
def owner(db):
    return UserFactory(first_name="Tess", last_name="Hill", display_name="tess")


@pytest.fixture
def ws(owner):
    workspace = WorkspaceFactory(name="Northside", slug="northside", owner=owner)
    WorkspaceMemberFactory(workspace=workspace, member=owner, role=20)
    return workspace


@pytest.fixture
def project(ws, owner):
    project = ProjectFactory(workspace=ws, name="Website", identifier="WEB")
    ProjectMemberFactory(project=project, workspace=ws, member=owner, role=20)
    for name, group in (
        ("Backlog", "backlog"), ("Todo", "unstarted"), ("Doing", "started"),
        ("Done", "completed"), ("Cancelled", "cancelled"),
    ):  # fmt: skip
        State.objects.create(name=name, group=group, project=project, workspace=ws, default=name == "Backlog")
    return project


@pytest.fixture
def team(owner):
    return _client(owner)


@pytest.fixture
def acme(ws, project):
    """A client who only sees what the team shares, like every client from before sharing by default."""
    company = ClientCompany.objects.create(workspace=ws, name="Acme", request_project=project)
    ClientCompanyProject.objects.create(company=company, project=project)
    return company


@pytest.fixture
def cleo(acme):
    return _person(acme)


@pytest.fixture
def portal(cleo):
    return _client(cleo)


@pytest.fixture
def request_type(ws):
    return RequestType.objects.create(workspace=ws, name="Landing page", questions=QUESTIONS)


def _send_request(portal, request_type, **kwargs):
    data = {"request_type_id": str(request_type.id), "name": "Spring page", "answers": {"goal": "Sell shoes"}}
    return portal.post("/api/portal/northside/items/", {**data, **kwargs}, format="json")


def _work_item(project, owner, name="Homepage", group="unstarted", **kwargs):
    state = State.objects.get(project=project, group=group)
    return Issue.objects.create(
        name=name, project=project, workspace=project.workspace, state=state, created_by=owner, **kwargs
    )


def _client_url(issue):
    return f"/api/workspaces/northside/projects/{issue.project_id}/issues/{issue.id}/client/"


def _share(team, issue, **data):
    return team.patch(_client_url(issue), {"is_shared": True, **data}, format="json")


def _attachment(issue, user, name="design.png"):
    return FileAsset.objects.create(
        attributes={"name": name, "type": "image/png", "size": 100},
        asset=f"{issue.workspace_id}/{uuid4().hex}-{name}",
        size=100,
        workspace=issue.workspace,
        project=issue.project,
        issue=issue,
        created_by=user,
        entity_type="ISSUE_ATTACHMENT",
        is_uploaded=True,
    )


def _accept(issue):
    IntakeIssue.objects.filter(issue=issue).update(status=1)
    issue.state = State.objects.get(project=issue.project, group="unstarted")
    issue.save()


def _invite(team, **data):
    data = {"name": "Riverside & Sons", "email": "cleo@riverside.test", **data}
    return team.post("/api/workspaces/northside/clients/", data, format="json")


def _open(client, asset, query=""):
    with mock.patch(STORAGE) as storage:
        storage.return_value.generate_presigned_url.return_value = "https://files.test/x"
        return client.get(f"/api/portal/northside/files/{asset.id}/{query}").status_code


class TestWhoGetsIn:
    def test_only_contacts_of_the_workspace_get_in(self, portal, team, acme, project):
        other = WorkspaceFactory(slug="other")
        assert portal.get("/api/portal/northside/").status_code == 200
        assert portal.get(f"/api/portal/{other.slug}/").status_code == 404
        assert team.get("/api/portal/northside/").status_code == 404
        assert _client(UserFactory()).get("/api/portal/northside/items/").status_code == 404
        assert APIClient().get("/api/portal/northside/").status_code in (401, 403)

    def test_a_removed_contact_loses_access(self, team, portal, cleo, acme):
        contact = ClientContact.objects.get(user=cleo)
        team.delete(f"/api/workspaces/northside/clients/{acme.id}/contacts/{contact.id}/")
        assert portal.get("/api/portal/northside/").status_code == 404

    def test_a_removed_company_loses_access(self, team, portal, acme):
        assert team.delete(f"/api/workspaces/northside/clients/{acme.id}/").status_code == 204
        assert portal.get("/api/portal/northside/").status_code == 404

    def test_clients_reach_nothing_of_the_team_api(self, portal, project, ws, owner, acme):
        issue = _work_item(project, owner)
        ClientWorkItem.objects.create(project=project, issue=issue, company=acme)
        base = "/api/workspaces/northside"
        for url in (
            f"{base}/members/",
            f"{base}/clients/",
            f"{base}/clients/{acme.id}/items/",
            f"{base}/clients/{acme.id}/files/",
            f"{base}/request-types/",
            f"{base}/portal-settings/",
            f"{base}/projects/{project.id}/issues/",
            f"{base}/projects/{project.id}/issues/{issue.id}/",
            f"{base}/projects/{project.id}/issues/{issue.id}/comments/",
            f"{base}/projects/{project.id}/client-items/",
            _client_url(issue),
        ):
            assert portal.get(url).status_code in (403, 404), url

    def test_members_can_look_but_only_admins_change_clients(self, ws, project, acme):
        member = UserFactory()
        WorkspaceMemberFactory(workspace=ws, member=member, role=15)
        client = _client(member)
        listed = client.get("/api/workspaces/northside/clients/")
        assert listed.status_code == 200 and "token" not in json.dumps(listed.json())
        assert client.post("/api/workspaces/northside/clients/", {"name": "B"}, format="json").status_code == 403
        assert client.patch(f"/api/workspaces/northside/clients/{acme.id}/", {}, format="json").status_code == 403
        contacts = f"/api/workspaces/northside/clients/{acme.id}/contacts/"
        assert client.post(contacts, {"email": "a@b.co"}, format="json").status_code == 403
        assert client.get("/api/workspaces/northside/request-types/").status_code == 403
        # Not in the project, so its work stays out of view
        assert client.get(f"/api/workspaces/northside/projects/{project.id}/client-items/").status_code == 403

    def test_project_guests_do_not_see_the_client_section(self, ws, project, owner):
        guest = UserFactory()
        WorkspaceMemberFactory(workspace=ws, member=guest, role=5)
        ProjectMemberFactory(project=project, workspace=ws, member=guest, role=5)
        assert _client(guest).get(_client_url(_work_item(project, owner))).status_code == 403


class TestInvitations:
    def test_invite_join_and_sign_in_path(self, team, acme, eager):
        url = f"/api/workspaces/northside/clients/{acme.id}/contacts/"
        response = team.post(url, {"email": "Dana@Acme.test ", "name": "Dana Lee"}, format="json")
        assert response.status_code == 201, response.data
        contact = ClientContact.objects.get(email="dana@acme.test")
        assert mail.outbox[-1].to == ["dana@acme.test"]
        assert "Northside" in mail.outbox[-1].from_email and "hello@libertino.test" in mail.outbox[-1].from_email
        assert f"/portal/northside/join/?token={contact.token}" in mail.outbox[-1].alternatives[0][0]

        join = "/api/portal/northside/join/"
        opened = APIClient().get(f"{join}?token={contact.token}")
        assert opened.status_code == 200 and opened.data["company_name"] == "Acme"
        assert APIClient().get(f"{join}?token=nope").status_code == 404

        stranger = _client(UserFactory())
        assert stranger.post(join, {"token": contact.token}, format="json").status_code == 403

        dana = UserFactory(email="dana@acme.test", first_name="", last_name="")
        assert _client(dana).post(join, {"token": contact.token}, format="json").status_code == 200
        dana.refresh_from_db()
        assert (dana.first_name, dana.last_name, dana.display_name) == ("Dana", "Lee", "Dana Lee")
        assert _client(dana).get("/api/portal/northside/").status_code == 200
        # A new account goes to the portal, never to workspace onboarding
        assert get_redirection_path(dana) == "portal/northside"
        Profile.objects.get_or_create(user=dana)
        settings = _client(dana).get("/api/users/me/settings/")
        assert settings.data["workspace"]["portal_slug"] == "northside"

    def test_only_a_verified_email_connects_invitations_at_sign_in(self, acme):
        for email, verified in (("in@acme.test", True), ("out@acme.test", False)):
            ClientContact.objects.create(company=acme, email=email, invited_at=timezone.now())
            user = UserFactory(email=email, is_email_verified=verified)
            post_user_auth_workflow(user, True, None)
            assert ClientContact.objects.filter(email=email, user=user).exists() is verified

    def test_team_members_and_doubles_are_refused(self, team, owner, acme):
        url = f"/api/workspaces/northside/clients/{acme.id}/contacts/"
        assert team.post(url, {"email": owner.email}, format="json").status_code == 400
        assert team.post(url, {"email": "not an email"}, format="json").status_code == 400
        assert team.post(url, {"email": "a@acme.test"}, format="json").status_code == 201
        assert team.post(url, {"email": "a@acme.test"}, format="json").status_code == 400

    def test_a_team_member_keeps_their_workspace_as_start_page(self, owner, ws):
        elsewhere = ClientCompany.objects.create(workspace=WorkspaceFactory(slug="else"), name="Us")
        ClientContact.objects.create(
            company=elsewhere, email=owner.email, user=owner, invited_at=timezone.now()
        )
        Profile.objects.update_or_create(user=owner, defaults={"is_onboarded": True, "last_workspace_id": ws.id})
        assert get_redirection_path(owner) == "northside"


class TestWhatClientsSee:
    def test_nothing_private_reaches_the_client(self, portal, team, owner, project, acme, cleo):
        issue = _work_item(
            project, owner, name="Homepage", priority="urgent", description_html="<p>Margin is 60 percent</p>"
        )
        hidden = _work_item(project, owner, name="Raise their price")
        for access, text in (("INTERNAL", "They pay late"), ("EXTERNAL", "Hello Cleo")):
            IssueComment.objects.create(
                issue=issue, project=project, workspace=project.workspace, actor=owner, access=access,
                comment_html=f"<p>{text}</p>",
            )  # fmt: skip
        private_file = _attachment(issue, owner, "contract.pdf")

        assert portal.get("/api/portal/northside/items/").json() == []
        assert _share(team, issue).status_code == 200
        items = portal.get("/api/portal/northside/items/").json()
        assert [item["name"] for item in items] == ["Homepage"]
        detail = portal.get(f"/api/portal/northside/items/{items[0]['id']}/").json()
        assert [comment["html"] for comment in detail["comments"]] == ["<p>Hello Cleo</p>"]
        everything = json.dumps([items, detail])
        for secret in ("urgent", "Margin", "They pay late", "contract.pdf", hidden.name, "priority", owner.email):
            assert secret not in everything, secret
        assert set(items[0]) == {
            "id", "key", "name", "status", "due_date", "request_type", "company_id", "company_name",
            "requested_by", "created_at", "decline_reason", "can_edit", "can_answer",
        }  # fmt: skip
        assert _open(portal, private_file) == 404

        team.patch(_client_url(issue), {"is_shared": False}, format="json")
        assert portal.get(f"/api/portal/northside/items/{items[0]['id']}/").status_code == 404

    def test_companies_never_see_each_other(self, portal, team, ws, project, request_type, acme, cleo):
        item_id = _send_request(portal, request_type).data["id"]
        beta = ClientCompany.objects.create(workspace=ws, name="Beta", request_project=project)
        rival = _client(_person(beta, "Rio Vale"))
        coworker = _client(_person(acme, "Max Wood"))
        assert rival.get("/api/portal/northside/items/").json() == []
        assert rival.get(f"/api/portal/northside/items/{item_id}/").status_code == 404
        comments = f"/api/portal/northside/items/{item_id}/comments/"
        assert rival.post(comments, {"text": "hi"}, format="json").status_code == 404
        assert "Acme" not in json.dumps(rival.get("/api/portal/northside/").json())
        assert len(coworker.get("/api/portal/northside/items/").json()) == 1

    def test_comment_html_is_made_safe(self, portal, team, owner, project, acme, cleo):
        issue = _work_item(project, owner)
        asset_id = uuid4()
        IssueComment.objects.create(
            issue=issue, project=project, workspace=project.workspace, actor=owner, access="EXTERNAL",
            comment_html=f'<p onclick="x()">Hi <mention-component entity_identifier="{owner.id}"></mention-component>'
            f'<script>x()</script><img src="https://spy.test/x.png"></p>'
            f'<image-component src="{asset_id}"></image-component>',
        )  # fmt: skip
        _share(team, issue)
        item_id = portal.get("/api/portal/northside/items/").json()[0]["id"]
        html = portal.get(f"/api/portal/northside/items/{item_id}/").json()["comments"][0]["html"]
        assert "@tess" in html and f"/api/portal/northside/files/{asset_id}/" in html
        assert not any(bad in html for bad in ("script", "onclick", "spy.test", str(owner.id)))

    @pytest.mark.parametrize(
        "group,intake,expected",
        [
            ("triage", -2, "received"), ("unstarted", 1, "received"), ("started", 1, "in_progress"),
            ("completed", 1, "done"), ("cancelled", 1, "closed"), ("triage", -1, "closed"), ("triage", 2, "closed"),
        ],
    )  # fmt: skip
    def test_status(self, portal, request_type, project, group, intake, expected):
        item = ClientWorkItem.objects.get(pk=_send_request(portal, request_type).data["id"])
        state = State.all_state_objects.get(project=project, group=group)
        Issue.objects.filter(pk=item.issue_id).update(state=state)
        IntakeIssue.objects.filter(issue_id=item.issue_id).update(status=intake)
        assert portal.get("/api/portal/northside/items/").json()[0]["status"] == expected

    def test_preview_reads_like_the_client_and_changes_nothing(self, team, portal, request_type, acme, ws):
        item_id = _send_request(portal, request_type).data["id"]
        url, preview = f"/api/portal/northside/items/{item_id}/", f"?preview={acme.id}"
        assert team.get(url + preview).status_code == 200
        assert team.get("/api/portal/northside/" + preview).data["is_preview"] is True
        assert team.post(f"{url}comments/{preview}", {"text": "x"}, format="json").status_code == 403
        assert team.patch(url + preview, {"name": "x"}, format="json").status_code == 403
        member = UserFactory()
        WorkspaceMemberFactory(workspace=ws, member=member, role=15)
        assert _client(member).get(url + preview).status_code == 404
        assert team.get(f"{url}?preview=nope").status_code == 404


class TestRequests:
    def test_a_request_lands_in_intake_and_tells_the_admins(self, portal, request_type, project, owner, cleo, eager):
        response = _send_request(portal, request_type)
        assert response.status_code == 201, response.data
        assert response.data["status"] == "received" and response.data["can_edit"] is True
        item = ClientWorkItem.objects.get(pk=response.data["id"])
        assert IntakeIssue.objects.get(issue=item.issue).status == -2
        assert item.issue.state.group == "triage" and item.issue.created_by == cleo
        assert IssueSubscriber.objects.filter(issue=item.issue, subscriber=owner).exists()
        assert Notification.objects.filter(receiver=owner, entity_identifier=item.issue_id).count() == 1
        assert [(m.to, m.subject) for m in mail.outbox] == [([owner.email], "New request from Acme: Spring page")]
        project.refresh_from_db()
        assert project.intake_view is True

    def test_answers_are_checked(self, portal, request_type):
        missing = _send_request(portal, request_type, answers={})
        assert missing.status_code == 400 and missing.data["field"] == "goal"
        wrong = _send_request(portal, request_type, answers={"goal": "x", "size": "Huge"})
        assert wrong.status_code == 400 and wrong.data["field"] == "size"
        assert _send_request(portal, request_type, name=" ").data["field"] == "name"
        assert _send_request(portal, request_type, name="x" * 300).status_code == 400
        assert not Issue.objects.exists()

    def test_editing_stops_once_accepted(self, portal, request_type):
        item_id = _send_request(portal, request_type).data["id"]
        url = f"/api/portal/northside/items/{item_id}/"
        edited = portal.patch(url, {"name": "Summer page", "answers": {"goal": "Sell hats"}}, format="json")
        assert edited.status_code == 200 and edited.data["name"] == "Summer page"
        assert edited.data["answers"][0]["value"] == "Sell hats"
        _accept(ClientWorkItem.objects.get(pk=item_id).issue)
        assert portal.patch(url, {"name": "Again"}, format="json").status_code == 400

    def test_request_types_follow_the_projects_of_the_company(self, portal, ws, owner, request_type):
        secret = ProjectFactory(workspace=ws, name="Secret", identifier="SEC")
        other = RequestType.objects.create(workspace=ws, name="Secret type", project=secret, questions=[])
        types = portal.get("/api/portal/northside/").json()["companies"][0]["request_types"]
        assert [row["name"] for row in types] == ["Landing page"]
        assert _send_request(portal, other).status_code == 400

    def test_the_general_form_is_there_until_the_agency_makes_one(self, portal, acme, ws):
        def forms():
            return portal.get("/api/portal/northside/").json()["companies"][0]["request_types"]

        (general,) = forms()
        assert [question["type"] for question in general["questions"]] == ["long_text", "date", "file"]
        data = {"request_type_id": general["id"], "name": "New logo", "answers": {"general_details": "Blue"}}
        sent = portal.post("/api/portal/northside/items/", data, format="json")
        assert sent.status_code == 201 and sent.data["answers"][0]["value"] == "Blue"
        RequestType.objects.create(workspace=ws, name="Logo", questions=[])
        assert [form["name"] for form in forms()] == ["Logo"]
        assert portal.post("/api/portal/northside/items/", data, format="json").status_code == 400
        RequestType.objects.all().delete()
        acme.company_projects.all().delete()
        assert forms() == []

    def test_files(self, portal, request_type, acme, owner, ws):
        url = "/api/portal/northside/files/"
        with mock.patch(STORAGE) as storage:
            storage.return_value.generate_presigned_post.return_value = {"url": "x", "fields": {}}
            data = {"name": "../brief.pdf", "type": "application/pdf", "size": 10}
            asset_id = portal.post(url, data, format="json").data["asset_id"]
            assert portal.post(url, {**data, "size": 10**9}, format="json").status_code == 400
            assert portal.post(url, {**data, "type": "x/y"}, format="json").status_code == 400
        assert portal.patch(f"{url}{asset_id}/", {}, format="json").status_code == 200
        asset = FileAsset.objects.get(pk=asset_id)
        coworker = _client(_person(acme, "Max Wood"))
        assert _open(coworker, asset) == 404  # still a draft of someone else
        # Someone else's upload can't be pulled into a request
        stolen = _send_request(coworker, request_type, answers={"goal": "x", "files": [asset_id]})
        assert stolen.data["answers"][2]["value"] == []
        sent = _send_request(portal, request_type, answers={"goal": "x", "files": [asset_id]})
        assert sent.data["answers"][2]["value"][0]["name"] == "brief.pdf"
        assert _open(coworker, asset) == 302
        assert _open(_client(UserFactory()), asset) == 404

    def test_comments_go_both_ways(self, portal, team, owner, cleo, request_type, eager):
        item = ClientWorkItem.objects.get(pk=_send_request(portal, request_type).data["id"])
        mail.outbox.clear()
        url = f"/api/portal/northside/items/{item.id}/comments/"
        sent = portal.post(url, {"text": "Hi <b>all</b>\nthanks"}, format="json")
        assert sent.data["html"] == "<p>Hi &lt;b&gt;all&lt;/b&gt;<br>thanks</p>" and sent.data["is_team"] is False
        assert IssueComment.objects.get(actor=cleo).access == "EXTERNAL"
        assert Notification.objects.filter(receiver=owner, title="created a comment").exists()
        assert mail.outbox == []

        comments = f"/api/workspaces/northside/projects/{item.project_id}/issues/{item.issue_id}/comments/"
        team.post(comments, {"comment_html": "<p>secret</p>", "access": "INTERNAL"}, format="json")
        assert mail.outbox == []
        team.post(comments, {"comment_html": "<p>On it</p>", "access": "EXTERNAL"}, format="json")
        assert [m.to for m in mail.outbox] == [[cleo.email]] and "On it" in mail.outbox[0].body
        detail = portal.get(f"/api/portal/northside/items/{item.id}/").json()
        assert [c["is_team"] for c in detail["comments"]] == [False, True]

    def test_the_client_hears_about_progress_once(self, portal, team, cleo, request_type, project, eager):
        item = ClientWorkItem.objects.get(pk=_send_request(portal, request_type).data["id"])
        mail.outbox.clear()
        intake = f"/api/workspaces/northside/projects/{project.id}/intake-issues/{item.issue_id}/"
        assert team.patch(intake, {"status": 1}, format="json").status_code == 200
        assert [m.subject for m in mail.outbox] == ["Accepted: Spring page"]
        issue_url = f"/api/workspaces/northside/projects/{project.id}/issues/{item.issue_id}/"
        team.patch(issue_url, {"priority": "high"}, format="json")
        assert len(mail.outbox) == 1
        done = State.objects.get(project=project, group="completed")
        assert team.patch(issue_url, {"state_id": str(done.id)}, format="json").status_code == 204
        assert [m.subject for m in mail.outbox][1:] == ["Finished: Spring page"]

    def test_declining_sends_the_reason(self, portal, team, request_type, project, eager):
        item = ClientWorkItem.objects.get(pk=_send_request(portal, request_type).data["id"])
        mail.outbox.clear()
        team.patch(_client_url(item.issue), {"decline_reason": "Outside our plan"}, format="json")
        intake = f"/api/workspaces/northside/projects/{project.id}/intake-issues/{item.issue_id}/"
        assert team.patch(intake, {"status": -1}, format="json").status_code == 200
        assert "Outside our plan" in mail.outbox[-1].body
        row = portal.get("/api/portal/northside/items/").json()[0]
        assert (row["status"], row["decline_reason"]) == ("closed", "Outside our plan")


class TestReviews:
    @pytest.fixture
    def issue(self, team, project, owner, cleo):
        issue = _work_item(project, owner, group="started")
        assert _share(team, issue).status_code == 200
        return issue

    @pytest.fixture
    def item_url(self, issue):
        return f"/api/portal/northside/items/{ClientWorkItem.objects.get(issue=issue).id}/"

    def _send(self, team, issue, **data):
        return team.post(f"{_client_url(issue)}reviews/", {"note": "Have a look", **data}, format="json")

    def test_changes_then_approval(self, team, portal, issue, item_url, owner, cleo, eager):
        asset = _attachment(issue, owner)
        sent = self._send(team, issue, file_ids=[str(asset.id)], links=[{"url": "https://figma.test/a"}])
        assert sent.status_code == 201, sent.data
        assert mail.outbox[-1].to == [cleo.email] and "Have a look" in mail.outbox[-1].body
        detail = portal.get(item_url).json()
        assert detail["status"] == "needs_review" and detail["rounds"][0]["files"][0]["name"] == "design.png"
        assert _open(portal, asset) == 302
        assert self._send(team, issue).status_code == 400  # one open version at a time

        first = f"{item_url}reviews/{detail['rounds'][0]['id']}/"
        assert portal.post(first, {"decision": "changes"}, format="json").status_code == 400
        changed = portal.post(first, {"decision": "changes", "comment": "Bigger logo"}, format="json")
        assert changed.data["status"] == "in_progress"
        assert portal.post(first, {"decision": "approved"}, format="json").status_code == 409

        mail.outbox.clear()
        second = self._send(team, issue).data["item"]["rounds"][-1]
        assert second["version"] == 2
        coworker = _person(ClientCompany.objects.get(name="Acme"), "Max Wood")
        approved = portal.post(f"{item_url}reviews/{second['id']}/", {"decision": "approved"}, format="json")
        assert approved.data["status"] == "done"
        late = _client(coworker).post(
            f"{item_url}reviews/{second['id']}/", {"decision": "changes", "comment": "Wait"}, format="json"
        )
        assert late.status_code == 409 and "Cleo Park already approved it" in late.data["error"]
        issue.refresh_from_db()
        assert issue.state.group == "completed" and issue.completed_at
        # The team reads the decision as a comment, the client sees it once, in the review
        assert IssueComment.objects.filter(issue=issue, comment_stripped__contains="Bigger logo").exists()
        assert approved.data["comments"] == []
        assert Notification.objects.filter(receiver=owner, title="created a comment").count() == 2
        assert not any(m.subject.startswith("Finished") for m in mail.outbox)

    def test_taking_a_version_back(self, team, portal, issue, item_url):
        review = self._send(team, issue).data["item"]["rounds"][0]
        url = f"{_client_url(issue)}reviews/{review['id']}/"
        assert team.delete(url).status_code == 200
        assert portal.get(item_url).json()["status"] == "in_progress"
        answer = portal.post(f"{item_url}reviews/{review['id']}/", {"decision": "approved"}, format="json")
        assert answer.status_code == 404
        assert self._send(team, issue).status_code == 201
        ReviewRound.objects.filter(decision="").update(decision="approved")
        assert team.delete(f"{_client_url(issue)}reviews/{ReviewRound.objects.get().id}/").status_code == 400

    def test_what_can_be_sent(self, team, portal, issue, project, owner, request_type):
        elsewhere = _attachment(_work_item(project, owner, name="Other"), owner)
        assert self._send(team, issue, note="", file_ids=[str(elsewhere.id)]).status_code == 400
        assert self._send(team, issue, links=[{"url": "javascript:alert(1)"}]).status_code == 400
        waiting = ClientWorkItem.objects.get(pk=_send_request(portal, request_type).data["id"])
        assert self._send(team, waiting.issue).status_code == 400
        assert self._send(team, _work_item(project, owner, name="Not shared")).status_code == 400

    def test_files_page(self, team, portal, issue, owner):
        asset = _attachment(issue, owner)
        self._send(team, issue, file_ids=[str(asset.id)], links=[{"url": "https://figma.test/a", "title": "Figma"}])
        rows = portal.get("/api/portal/northside/files/").json()
        assert [(row["name"], row["version"], row["from_team"]) for row in rows] == [
            ("design.png", 1, True), ("Figma", 1, True),
        ]  # fmt: skip


class TestSharingByDefault:
    """A client sees all new work of their project, and nothing that wasn't meant for them."""

    def _names(self, company_id):
        return set(visible_client_items([company_id]).values_list("issue__name", flat=True))

    def test_one_form_makes_everything(self, team, ws, owner, eager):
        made = _invite(team)
        assert made.status_code == 201, made.data
        assert made.data["shares_new_work"] is True and len(made.data["project_ids"]) == 1
        project = Project.objects.get(pk=made.data["request_project_id"])
        assert (project.name, project.identifier, project.intake_view) == ("Riverside and Sons", "RIVER", True)
        assert ProjectMember.objects.get(project=project).member == owner
        assert State.objects.filter(project=project, default=True).count() == 1
        assert mail.outbox[-1].to == ["cleo@riverside.test"]

        # The names are taken now, so the next one gets a number
        again = _invite(team, name="Riverside, Sons", email="b@riverside.test")
        names = Project.objects.filter(workspace=ws).values_list("name", "identifier")
        assert again.status_code == 201 and ("Riverside Sons", "RIVER2") in names

    def test_nothing_is_left_behind_when_the_form_is_refused(self, team, ws, owner, project):
        for data, field in (
            ({"email": "nope"}, "email"),
            ({"email": owner.email}, "email"),
            ({"project_id": str(uuid4())}, "project_id"),
        ):
            refused = _invite(team, **data)
            assert (refused.status_code, refused.data["field"]) == (400, field)
        assert _invite(team).status_code == 201
        assert _invite(team).data["field"] == "name"
        assert ClientCompany.objects.filter(workspace=ws).count() == 1
        assert Project.objects.filter(workspace=ws).count() == 2

    @pytest.mark.parametrize("share_existing, expected", [(False, {"New"}), (True, {"Old", "New"})])
    def test_an_existing_project(self, team, owner, project, share_existing, expected):
        _work_item(project, owner, name="Old")
        made = _invite(team, project_id=str(project.id), share_existing=share_existing)
        _work_item(project, owner, name="New")
        assert self._names(made.data["id"]) == expected
        page = team.get(f"/api/workspaces/northside/clients/{made.data['id']}/items/").data
        assert {row["name"] for row in page["shared"]} == expected
        assert {row["name"] for row in page["hidden"]} == {"Old", "New"} - expected
        assert page["hidden_count"] == 2 - len(expected)

    def test_hiding_also_hides_what_comes_under_it(self, team, owner, project):
        made = _invite(team, project_id=str(project.id))
        parent = _work_item(project, owner, name="Prices")
        _work_item(project, owner, name="Seen", parent=parent)
        hidden = team.patch(_client_url(parent), {"is_shared": False}, format="json")
        assert hidden.status_code == 200 and hidden.data["is_shared"] is False
        _work_item(project, owner, name="Margins", parent=parent)
        parent.name = "Our prices"
        parent.save()
        assert self._names(made.data["id"]) == {"Seen"}

    def test_two_clients_in_a_project_never_get_each_others_work(self, team, owner, project):
        first = _invite(team, project_id=str(project.id)).data
        _work_item(project, owner, name="For the first")
        both = _invite(team, name="Beta", email="b@beta.test", project_id=str(project.id), share_existing=True)
        assert both.status_code == 400
        second = _invite(team, name="Beta", email="b@beta.test", project_id=str(project.id)).data
        assert second["shares_new_work"] is False
        _work_item(project, owner, name="For one of them")
        assert self._names(first["id"]) == {"For the first"} and self._names(second["id"]) == set()
        page = team.get(f"/api/workspaces/northside/clients/{second['id']}/items/").data
        assert page["hidden"] == [] and page["hidden_count"] == 0

    def test_work_in_intake_stays_with_the_team_until_accepted(self, team, project):
        made = _invite(team, project_id=str(project.id))
        url = f"/api/workspaces/northside/projects/{project.id}/intake-issues/"
        kept, declined = (
            team.post(url, {"issue": {"name": name}}, format="json").data["issue"]["id"] for name in ("Kept", "No")
        )
        assert self._names(made.data["id"]) == set()
        assert team.patch(f"{url}{kept}/", {"status": 1}, format="json").status_code == 200
        assert team.patch(f"{url}{declined}/", {"status": -1}, format="json").status_code == 200
        assert self._names(made.data["id"]) == {"Kept"}

    def test_the_switch(self, team, owner, project, acme):
        _work_item(project, owner, name="Before")
        url = f"/api/workspaces/northside/clients/{acme.id}/"
        assert team.patch(url, {"shares_new_work": True}, format="json").data["shares_new_work"] is True
        _work_item(project, owner, name="After")
        # Changing something else leaves it on
        assert team.patch(url, {"name": "Acme Inc"}, format="json").data["shares_new_work"] is True
        assert self._names(acme.id) == {"After"}

    def test_work_the_client_did_not_ask_for_sends_no_progress_emails(self, team, owner, project, eager):
        made = _invite(team, project_id=str(project.id))
        _person(ClientCompany.objects.get(pk=made.data["id"]))
        issue = _work_item(project, owner)
        mail.outbox.clear()
        done = State.objects.get(project=project, group="completed")
        url = f"/api/workspaces/northside/projects/{project.id}/issues/{issue.id}/"
        assert team.patch(url, {"state_id": str(done.id)}, format="json").status_code == 204
        assert mail.outbox == []


class TestClientPage:
    def test_requests_and_files(self, team, portal, request_type, acme, ws, project, owner):
        _send_request(portal, request_type)
        url = f"/api/workspaces/northside/clients/{acme.id}"
        page = team.get(f"{url}/items/").data
        assert [(row["name"], row["requested_by"], row["can_answer"]) for row in page["requests"]] == [
            ("Spring page", "Cleo Park", True)
        ]
        assert page["requests"][0]["answers"][0]["value"] == "Sell shoes" and page["shared"] == []
        assert team.get("/api/workspaces/northside/clients/").data[0]["new_requests"] == 1
        _accept(ClientWorkItem.objects.get().issue)
        page = team.get(f"{url}/items/").data
        assert page["requests"] == [] and [row["name"] for row in page["shared"]] == ["Spring page"]
        assert team.get("/api/workspaces/northside/clients/").data[0]["new_requests"] == 0

        asset = _attachment(ClientWorkItem.objects.get().issue, owner)
        team.post(f"{_client_url(ClientWorkItem.objects.get().issue)}reviews/", {"file_ids": [str(asset.id)]}, "json")
        files = team.get(f"{url}/files/").data
        assert [(row["name"], row["version"]) for row in files] == [("design.png", 1)]
        assert "/api/portal/" not in files[0]["url"]

    def test_members_only_see_work_from_their_projects(self, ws, portal, request_type, acme, project, owner):
        _send_request(portal, request_type)
        _work_item(project, owner)
        member = UserFactory()
        WorkspaceMemberFactory(workspace=ws, member=member, role=15)
        url = f"/api/workspaces/northside/clients/{acme.id}"
        page = _client(member).get(f"{url}/items/").data
        assert page == {"requests": [], "shared": [], "hidden": [], "hidden_count": 0}
        ProjectMemberFactory(project=project, workspace=ws, member=member, role=15)
        page = _client(member).get(f"{url}/items/").data
        assert page["requests"][0]["can_answer"] is False and page["hidden_count"] == 1


class TestTeamSetup:
    def test_client_requests_stay_shared(self, team, portal, request_type):
        item = ClientWorkItem.objects.get(pk=_send_request(portal, request_type).data["id"])
        assert team.patch(_client_url(item.issue), {"is_shared": False}, format="json").status_code == 400

    def test_sharing_needs_a_client_of_the_project(self, team, ws, owner, project, acme):
        lonely = ProjectFactory(workspace=ws, name="Internal", identifier="INT")
        ProjectMemberFactory(project=lonely, workspace=ws, member=owner, role=20)
        State.objects.create(name="Todo", group="unstarted", project=lonely, workspace=ws)
        assert _share(team, _work_item(lonely, owner), company_id=str(acme.id)).status_code == 400

        beta = _invite(team, name="Beta", project_id=str(project.id))
        issue = _work_item(project, owner)
        assert _share(team, issue).status_code == 400  # two clients, so it has to be picked
        shared = _share(team, issue, company_id=beta.data["id"])
        assert shared.data["item"]["company_name"] == "Beta"

    def test_an_admin_only_opens_projects_they_work_in(self, team, ws, acme, project):
        hidden = ProjectFactory(workspace=ws, name="Hidden", identifier="HID")
        url = f"/api/workspaces/northside/clients/{acme.id}/"
        saved = team.patch(url, {"project_ids": [str(project.id), str(hidden.id)]}, format="json")
        assert saved.data["project_ids"] == [str(project.id)]
        assert _invite(team, name="Beta", project_id=str(hidden.id)).data["field"] == "project_id"

    def test_request_types_and_look(self, team, ws):
        url = "/api/workspaces/northside/request-types/"
        made = team.post(url, {"name": "Logo", "questions": QUESTIONS}, format="json")
        assert made.status_code == 201 and made.data["questions"][1]["options"] == ["Small", "Large"]
        bad = [{"id": "a", "label": "Pick", "type": "choice", "options": ["One"]}]
        assert "two choices" in team.post(url, {"name": "X", "questions": bad}, format="json").data["error"]
        assert team.patch(f"{url}{made.data['id']}/", {"name": "Logo design"}, format="json").status_code == 200
        assert team.delete(f"{url}{made.data['id']}/").status_code == 204

        look = "/api/workspaces/northside/portal-settings/"
        saved = team.patch(look, {"name": "Northside clients", "accent_color": "#1f7a4d"}, format="json")
        assert saved.data["name"] == "Northside clients" and saved.data["accent_color"] == "#1f7a4d"
        assert team.patch(look, {"accent_color": "red;}"}, format="json").status_code == 400

    def test_guests_only_see_people_in_their_projects(self, ws, project, owner):
        guest, stranger = UserFactory(), UserFactory()
        guest_row = WorkspaceMemberFactory(workspace=ws, member=guest, role=5)
        stranger_row = WorkspaceMemberFactory(workspace=ws, member=stranger, role=15)
        ProjectMemberFactory(project=project, workspace=ws, member=guest, role=5)
        client = _client(guest)
        seen = {str(row["member"]["id"]) for row in client.get("/api/workspaces/northside/members/").json()}
        assert seen == {str(owner.id), str(guest.id)}
        assert client.get(f"/api/workspaces/northside/members/{stranger_row.id}/").status_code == 404
        ProjectMember.objects.filter(member=guest).update(is_active=False)
        rows = client.get("/api/workspaces/northside/members/").json()
        assert [str(row["id"]) for row in rows] == [str(guest_row.id)]
        assert WorkspaceMember.objects.filter(workspace=ws).count() == 3
