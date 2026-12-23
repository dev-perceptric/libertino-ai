# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Pages shared with a client: who may share, what the client reads, and what ends it."""

import json
from concurrent.futures import ThreadPoolExecutor
from datetime import date
from unittest import mock
from uuid import uuid4

import pytest
from django.core import mail
from django.db import IntegrityError, connection, transaction
from django.test import TestCase
from django.test.utils import CaptureQueriesContext
from django.utils import timezone
from rest_framework.test import APIClient

from plane.bgtasks.shared_pages_task import team_replied_on_document
from plane.celery import app as celery_app
from plane.db.models import (
    ClientCompany,
    ClientCompanyProject,
    ClientContact,
    ClientWorkItem,
    DeployBoard,
    FileAsset,
    Issue,
    Page,
    PageShare,
    PageShareComment,
    Project,
    ProjectMember,
    ProjectPage,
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


@pytest.fixture
def eager():
    """Run the background tasks right away, so the emails can be checked."""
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


class Browser(APIClient):
    """Runs what waits for the commit after each request, as it goes outside of tests."""

    def request(self, **kwargs):
        with TestCase.captureOnCommitCallbacks(execute=True):
            return super().request(**kwargs)


def _client(user):
    client = Browser()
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
    return project


def _page(project, owner=None, name="Brand guide", html="<p>Our colors</p>", **kwargs):
    page = Page.objects.create(
        workspace=project.workspace,
        name=name,
        owned_by=owner or project.workspace.owner,
        description_html=html,
        **kwargs,
    )
    ProjectPage.objects.create(workspace=project.workspace, project=project, page=page)
    return page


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
    def make(name, *projects, person="Cleo Park", workspace=None):
        company = ClientCompany.objects.create(workspace=workspace or ws, name=name)
        for project in projects:
            ClientCompanyProject.objects.create(company=company, project=project)
        first_name, last_name = person.split(" ")
        user = UserFactory(first_name=first_name, last_name=last_name)
        ClientContact.objects.create(company=company, email=user.email, user=user, invited_at=timezone.now())
        client = _client(user)
        client.company = company
        return client

    return make


@pytest.fixture
def page(web):
    return _page(web)


@pytest.fixture
def url(base, page):
    return f"{base}/pages/{page.id}/share/"


@pytest.fixture
def acme(make_client, web):
    return make_client("Acme", web)


@pytest.fixture
def lumen(make_client, web):
    return make_client("Lumen", web, person="Dana Lee")


def test_a_page_is_shared_with_a_client_once(web, page, acme):
    share = PageShare.objects.create(project=web, page=page, company=acme.company)
    with pytest.raises(IntegrityError), transaction.atomic():
        PageShare.objects.create(project=web, page=page, company=acme.company)
    assert (share.can_comment, share.ended_at, share.workspace_id) == (True, None, web.workspace_id)


def test_comments_are_in_the_order_they_were_written(web, page, acme, admin):
    share = PageShare.objects.create(project=web, page=page, company=acme.company)
    for text in ("First", "Second"):
        PageShareComment.objects.create(project=web, share=share, author=admin.user, text=text, is_client=False)
    assert [comment.text for comment in share.comments.all()] == ["First", "Second"]


def test_who_may_read_the_history_of_a_share(admin, web, page, acme, member, other_ws_project):
    share = PageShare.objects.create(project=web, page=page, company=acme.company)
    for client, reads in (
        (admin, True),
        (member(15), True),
        (member(5), False),
        (acme, False),
        (_client(other_ws_project.workspace.owner), False),
    ):
        assert PageShare.readable_by(client.user, "northside").filter(pk=share.id).exists() is reads
    # Sharing stopped, and the owner took the page for themselves
    Page.objects.filter(pk=page.id).update(access=Page.PRIVATE_ACCESS)
    assert PageShare.readable_by(admin.user, "northside").exists()
    assert not PageShare.readable_by(member(20).user, "northside").exists()


def test_what_other_systems_get(web, page, acme):
    share = PageShare.objects.create(project=web, page=page, company=acme.company)
    assert share.webhook_data() == {
        "id": str(share.id),
        "project_id": str(web.id),
        "page_id": str(page.id),
        "name": "Brand guide",
        "client_id": str(acme.company.id),
        "can_comment": True,
        "state": "shared",
    }


def _start(client, url, company, **data):
    return client.post(url, {"company_id": str(company.id), **data}, format="json")


def _share(client, url, company, **data):
    """Share the page and return the address of the share."""
    made = _start(client, url, company, **data)
    assert made.status_code == 201, made.data
    return f"{url}{made.data['id']}/"


def _comment(client, url, text="Can we use the blue one?"):
    return client.post(f"{url}comments/", {"text": text}, format="json")


def _pages(client, base):
    response = client.get(f"{base}/page-shares/")
    assert response.status_code == 200, response.data
    return response.json()["pages"]


class TestSharingAPage:
    def test_exactly_these_fields(self, admin, url, page, acme, lumen):
        assert admin.get(url).json() == {
            "can_share": True,
            "is_private": False,
            "clients": [
                {"id": str(acme.company.id), "name": "Acme", "people": 1},
                {"id": str(lumen.company.id), "name": "Lumen", "people": 1},
            ],
            "shares": [],
        }
        made = _start(admin, url, acme.company)
        assert made.status_code == 201
        share = PageShare.objects.get()
        assert made.json() == {
            "id": str(share.id),
            "company_id": str(acme.company.id),
            "company_name": "Acme",
            "can_comment": True,
            "shared_by": "Tess Hill",
            "shared_at": share.shared_at.isoformat().replace("+00:00", "Z"),
            "client_comment_count": 0,
        }
        # What the team wrote is nothing to go and read
        assert _comment(admin, f"{url}{share.id}/").status_code == 201
        assert admin.get(url).json()["shares"] == [made.json()]
        assert _write(acme, f"{url}{share.id}/").status_code == 201
        assert admin.get(url).json()["shares"] == [{**made.json(), "client_comment_count": 1}]

    def test_share_change_and_stop(self, admin, url, acme):
        made = _start(admin, url, acme.company, can_comment=False)
        assert (made.status_code, made.data["can_comment"]) == (201, False)
        again = _start(admin, url, acme.company)
        assert (again.status_code, again.data["error"]) == (409, "This page is already shared with Acme.")
        share_url = f"{url}{made.data['id']}/"
        changed = admin.patch(share_url, {"can_comment": True}, format="json")
        assert (changed.status_code, changed.data["can_comment"]) == (200, True)
        assert _comment(admin, share_url).status_code == 201
        assert admin.delete(share_url).status_code == 204
        assert admin.get(url).data["shares"] == []
        assert admin.delete(share_url).status_code == 404
        assert admin.patch(share_url, {"can_comment": True}, format="json").status_code == 404

        # Shared again, with what was written before
        back = _start(admin, url, acme.company)
        assert (back.status_code, back.data["id"]) == (201, made.data["id"])
        assert admin.get(f"{share_url}comments/").data["total"] == 1
        assert back.data["can_comment"] is True and back.data["shared_at"] > made.data["shared_at"]

    def test_a_private_or_archived_page_cannot_be_shared(self, admin, url, page, acme):
        Page.objects.filter(pk=page.pk).update(access=Page.PRIVATE_ACCESS)
        assert admin.get(url).data["is_private"] is True
        refused = _start(admin, url, acme.company)
        assert refused.status_code == 400
        assert refused.data["error"] == "This page is private. Make it public for the team first, then share it."
        Page.objects.filter(pk=page.pk).update(access=Page.PUBLIC_ACCESS, archived_at=date(2026, 12, 1))
        refused = _start(admin, url, acme.company)
        assert refused.status_code == 400
        assert refused.data["error"] == "This page is archived. Restore it first, then share it."
        assert not PageShare.objects.exists()

    def test_a_shared_page_cannot_be_made_private(self, admin, base, url, page, acme, lumen):
        page_url = f"{base}/pages/{page.id}/"
        share_url = _share(admin, url, acme.company)

        def make_private(access=1):
            return (
                admin.post(f"{page_url}access/", {"access": access}, format="json"),
                admin.patch(page_url, {"access": access, "name": "Changed"}, format="json"),
            )

        for access in (1, "1"):
            for refused in make_private(access):
                assert refused.status_code == 400
                assert refused.data["error"] == (
                    "This page is shared with Acme. Stop sharing it before you make it private."
                )
        page.refresh_from_db()
        assert (page.access, page.name) == (Page.PUBLIC_ACCESS, "Brand guide")
        other = _share(admin, url, lumen.company)
        assert "shared with Acme and Lumen." in make_private()[0].data["error"]
        admin.delete(other)

        # Everything else about the page still works
        assert admin.patch(page_url, {"name": "New", "access": 0}, format="json").status_code == 200
        assert admin.post(f"{page_url}access/", {"access": 0}, format="json").status_code == 204
        admin.delete(share_url)
        assert [answer.status_code for answer in make_private()] == [204, 200]
        page.refresh_from_db()
        assert page.access == Page.PRIVATE_ACCESS

    def test_only_a_client_of_this_project(self, admin, url, make_project, make_client, other_ws_project):
        south = other_ws_project.workspace
        for company_id in (
            make_client("Dental", make_project("SHOP")).company.id,
            make_client("Unlinked").company.id,
            make_client("South client", other_ws_project, workspace=south).company.id,
            uuid4(),
            "acme",
            None,
        ):
            refused = admin.post(url, {"company_id": company_id and str(company_id)}, format="json")
            assert (refused.status_code, refused.data["error"]) == (400, "This client isn't in this project.")
        assert admin.post(url, {}, format="json").status_code == 400
        assert not PageShare.objects.exists()

    def test_what_else_is_refused(self, admin, url, acme):
        assert _start(admin, url, acme.company, can_comment="maybe").status_code == 400
        share_url = _share(admin, url, acme.company)
        for payload in ({}, {"can_comment": None}, []):
            assert admin.patch(share_url, payload, format="json").status_code == 400

    def test_the_page_list_marks(self, admin, base, web, url, page, acme, lumen, member):
        assert _pages(admin, base) == {}
        _page(web, name="Not shared")
        share_url = _share(admin, url, acme.company)
        _share(admin, url, lumen.company)
        assert _pages(admin, base) == {str(page.id): {"readers": ["Acme", "Lumen"], "others": []}}
        assert _pages(member(15), base) == _pages(admin, base)
        admin.delete(share_url)
        assert _pages(admin, base) == {str(page.id): {"readers": ["Lumen"], "others": []}}
        lumen.company.delete()
        assert _pages(admin, base) == {}

    @pytest.mark.parametrize("end", ["client_leaves", "archive_page"])
    def test_the_page_list_names_clients_who_cannot_read_it_now_apart(self, end, admin, base, web, url, page, acme):
        """The share is still there, so the page can't be made private. Saying they read it would be wrong."""
        _share(admin, url, acme.company)
        if end == "client_leaves":
            ClientCompanyProject.objects.filter(company=acme.company).delete()
        else:
            Page.objects.filter(pk=page.pk).update(archived_at=timezone.now())
        assert _documents(acme)["total"] == 0
        assert _pages(admin, base) == {str(page.id): {"readers": [], "others": ["Acme"]}}

    def test_public_links_stay_separate(self, ws, web, admin, url, page, acme):
        DeployBoard.objects.create(workspace=ws, project=web, entity_name="page", entity_identifier=page.id)

        def links():
            return list(DeployBoard.objects.values("id", "anchor", "entity_identifier", "updated_at"))

        before = links()
        share_url = _share(admin, url, acme.company)
        assert links() == before
        admin.delete(share_url)
        assert links() == before

    def test_the_list_of_shares_takes_the_same_queries_for_one_and_many(self, admin, web, url, make_client):
        def queries():
            with CaptureQueriesContext(connection) as captured:
                assert admin.get(url).status_code == 200
            return len(captured)

        _share(admin, url, make_client("Acme", web).company)
        one = queries()
        for number in range(5):
            _share(admin, url, make_client(f"Client {number}", web).company)
        assert queries() == one


class TestCommentsOfTheTeam:
    def test_reading_and_answering(self, admin, member, url, acme):
        share_url = _share(admin, url, acme.company)
        written = _comment(member(15), share_url, "  Yes, on Friday.  ")
        assert written.status_code == 201
        assert written.json() == {
            "id": str(PageShareComment.objects.get().id),
            "author": "Omar Reyes",
            "is_client": False,
            "text": "Yes, on Friday.",
            "created_at": written.json()["created_at"],
        }
        _comment(admin, share_url, "Second")
        assert admin.get(f"{share_url}comments/").json() == {
            "results": [written.json(), {**admin.get(f"{share_url}comments/").json()["results"][1]}],
            "total": 2,
        }

    def test_a_long_list_comes_in_parts(self, admin, url, acme):
        share_url = _share(admin, url, acme.company)
        for number in range(3):
            _comment(admin, share_url, str(number))

        def part(**query):
            data = admin.get(f"{share_url}comments/", query).json()
            return [row["text"] for row in data["results"]], data["total"]

        assert part(limit=2) == (["0", "1"], 3)
        assert part(limit=2, offset=2) == (["2"], 3)
        for query in ({"limit": 0}, {"limit": 201}, {"offset": -1}, {"limit": "all"}, {"offset": 10**30}):
            refused = admin.get(f"{share_url}comments/", query)
            assert refused.status_code == 400 and set(refused.json()) == {"error"}

    @pytest.mark.parametrize("text", ["", "   ", None, "x" * 10_001, ["a"]])
    def test_a_comment_needs_words(self, admin, url, acme, text):
        share_url = _share(admin, url, acme.company)
        refused = _comment(admin, share_url, text)
        assert refused.status_code == 400
        assert refused.data["error"] == "Write a comment of up to 10,000 characters."
        assert not PageShareComment.objects.exists()

    def test_a_stopped_share_takes_no_comments(self, admin, url, acme):
        share_url = _share(admin, url, acme.company)
        admin.delete(share_url)
        assert _comment(admin, share_url).status_code == 404
        assert admin.get(f"{share_url}comments/").status_code == 404


class TestWhoMaySharePages:
    def _everything(self, client, base, url, share_url, company):
        return {
            "see": client.get(url).status_code,
            "marks": client.get(f"{base}/page-shares/").status_code,
            "share": _start(client, url, company).status_code,
            "change": client.patch(share_url, {"can_comment": False}, format="json").status_code,
            "read": client.get(f"{share_url}comments/").status_code,
            "answer": _comment(client, share_url).status_code,
            "stop": client.delete(share_url).status_code,
        }

    def test_each_role(self, admin, member, base, url, acme, lumen):
        share_url = _share(admin, url, acme.company)
        person = member(15)
        assert person.get(url).data["can_share"] is False
        assert self._everything(person, base, url, share_url, lumen.company) == {
            "see": 200, "marks": 200, "share": 403, "change": 403, "read": 200, "answer": 201, "stop": 403,
        }  # fmt: skip
        assert set(self._everything(member(5), base, url, share_url, lumen.company).values()) == {403}
        assert admin.get(url).data["shares"][0]["can_comment"] is True
        assert self._everything(member(20), base, url, share_url, lumen.company) == {
            "see": 200, "marks": 200, "share": 201, "change": 200, "read": 200, "answer": 201, "stop": 204,
        }  # fmt: skip

    def test_people_outside_the_project_and_clients(self, ws, admin, base, url, acme, lumen, other_ws_project):
        share_url = _share(admin, url, acme.company)
        colleague = UserFactory()
        WorkspaceMemberFactory(workspace=ws, member=colleague, role=20)
        for client in (_client(colleague), acme, lumen, _client(other_ws_project.workspace.owner)):
            assert set(self._everything(client, base, url, share_url, lumen.company).values()) == {403}
        assert set(self._everything(APIClient(), base, url, share_url, lumen.company).values()) == {401}
        assert PageShare.objects.get().ended_at is None

    def test_a_page_or_share_of_somewhere_else(
        self, admin, web, base, url, acme, make_project, make_client, other_ws_project
    ):
        mine = _share(admin, url, acme.company)
        shop = make_project("SHOP")
        make_client("Dental", shop)
        for project in (shop, other_ws_project):
            theirs = _page(project)
            company = make_client(f"Of {project.identifier}", project, workspace=project.workspace).company
            share = PageShare.objects.create(project=project, page=theirs, company=company)
            # Their page under this project, then their share under this project's page
            their_url = f"{base}/pages/{theirs.id}/share/"
            statuses = self._everything(admin, base, their_url, f"{their_url}{share.id}/", acme.company)
            assert statuses.pop("marks") == 200 and set(statuses.values()) == {404}
            statuses = self._everything(admin, base, url, f"{url}{share.id}/", company)
            assert (statuses["share"], statuses["change"], statuses["read"], statuses["answer"], statuses["stop"]) == (
                400, 404, 404, 404, 404,
            )  # fmt: skip
            share.refresh_from_db()
            assert (share.ended_at, share.can_comment, share.comments.count()) == (None, True, 0)
            assert str(theirs.id) not in _pages(admin, base)
        # This project's share under another page of the project
        other = f"{base}/pages/{_page(web, name='Other').id}/share/"
        assert admin.delete(mine.replace(url, other)).status_code == 404

    def test_someone_elses_private_page(self, admin, member, base, web, acme):
        owner = member(15)
        url = f"{base}/pages/{_page(web, owner=owner.user, access=Page.PRIVATE_ACCESS).id}/share/"
        for client in (admin, member(20)):
            assert client.get(url).status_code == 404
            assert _start(client, url, acme.company).status_code == 404
        assert owner.get(url).data["is_private"] is True

    @pytest.mark.parametrize("gone", ["deleted", "unlinked", "project archived"])
    def test_a_page_that_is_gone(self, admin, web, url, page, acme, gone):
        _share(admin, url, acme.company)
        if gone == "deleted":
            Page.objects.filter(pk=page.pk).update(deleted_at=timezone.now())
        elif gone == "unlinked":
            ProjectPage.objects.filter(page=page).delete()
        else:
            Project.objects.filter(pk=web.pk).update(archived_at=timezone.now())
        assert admin.get(url).status_code == 404
        assert _start(admin, url, acme.company).status_code == 404

    def test_a_client_who_left_the_project_stays_in_the_list(self, admin, url, web, acme):
        """So an admin can stop the share, and the page can be made private."""
        share_url = _share(admin, url, acme.company)
        ClientCompanyProject.objects.filter(company=acme.company).delete()
        data = admin.get(url).json()
        assert data["clients"] == [] and [share["company_name"] for share in data["shares"]] == ["Acme"]
        assert admin.delete(share_url).status_code == 204


class TestHistoryOfShares:
    def test_every_step_is_recorded_once(self, admin, url, acme):
        with mock.patch("plane.utils.shared_pages.record_activity") as record:
            share_url = _share(admin, url, acme.company)
            admin.patch(share_url, {"can_comment": False}, format="json")
            admin.patch(share_url, {"can_comment": False}, format="json")
            _comment(admin, share_url)
            _comment(admin, share_url, "")
            _start(admin, url, acme.company)
            admin.delete(share_url)
        calls = record.call_args_list
        assert [call.args[1] for call in calls] == ["shared", "updated", "commented", "unshared"]
        assert all(call.kwargs["actor"] == admin.user for call in calls)
        [change] = calls[1].kwargs["changes"]
        assert (change.field, change.old, change.new) == ("can_comment", True, False)


@pytest.mark.django_db(transaction=True)
class TestAtTheSameMoment:
    def _together(self, *calls):
        def run(call):
            try:
                return call()
            finally:
                connection.close()

        with ThreadPoolExecutor(len(calls)) as pool:
            return list(pool.map(run, calls))

    def test_two_people_share_it_with_the_same_client(self, admin, member, url, acme):
        answers = self._together(
            *(lambda client=client: _start(client, url, acme.company) for client in (admin, member(20)))
        )
        assert sorted(answer.status_code for answer in answers) == [201, 409]
        assert PageShare.objects.count() == 1

    @pytest.mark.parametrize("attempt", range(3))
    def test_sharing_while_the_owner_makes_it_private(self, attempt, admin, member, base, url, page, acme):
        colleague = member(20)
        shared, private = self._together(
            lambda: _start(colleague, url, acme.company),
            lambda: admin.post(f"{base}/pages/{page.id}/access/", {"access": 1}, format="json"),
        )
        page.refresh_from_db()
        # One of them wins, and the other hears why it didn't work
        assert (shared.status_code == 201) != (private.status_code == 204)
        assert page.access == (Page.PUBLIC_ACCESS if shared.status_code == 201 else Page.PRIVATE_ACCESS)
        assert PageShare.objects.exists() is (shared.status_code == 201)


DOCUMENTS = "/api/portal/northside/documents/"
STORAGE = "plane.app.views.portal.documents.S3Storage"


def _document(client, share_url, path="", **query):
    share_id = share_url.rstrip("/").rsplit("/", 1)[1]
    return client.get(f"{DOCUMENTS}{share_id}/{path}", query)


def _documents(client, **query):
    response = client.get(DOCUMENTS, query)
    assert response.status_code == 200, response.data
    return response.json()


def _sections(client, **query):
    return client.get("/api/portal/northside/", query).json()["sections"]


def _write(client, share_url, text="Can we use the blue one?"):
    share_id = share_url.rstrip("/").rsplit("/", 1)[1]
    return client.post(f"{DOCUMENTS}{share_id}/comments/", {"text": text}, format="json")


def _picture(page, **kwargs):
    """A picture of a page, also in its text."""
    picture = FileAsset.objects.create(
        **{
            "workspace": page.workspace,
            "page": page,
            "asset": f"{page.workspace_id}/{uuid4().hex}-logo.png",
            "attributes": {"name": "logo.png", "type": "image/png"},
            "entity_type": "PAGE_DESCRIPTION",
            "is_uploaded": True,
            **kwargs,
        }
    )
    page.description_html += f'<image-component src="{picture.id}"></image-component>'
    page.save()
    return picture


@pytest.fixture
def storage():
    with mock.patch(STORAGE) as storage:
        storage.return_value.generate_presigned_url.return_value = "https://files.test/x"
        yield storage.return_value


@pytest.fixture
def share_url(admin, url, acme):
    return _share(admin, url, acme.company)


class TestDocumentsInThePortal:
    def test_exactly_these_fields(self, admin, url, page, acme, share_url):
        page.logo_props = {
            "in_use": "emoji",
            "emoji": {"value": "128161", "url": "https://elsewhere.test/pixel.png"},
            "note": "Ask Tess about the price",
        }
        page.save()
        _comment(admin, share_url)
        row = {
            "id": str(PageShare.objects.get().id),
            "name": "Brand guide",
            "logo": {"in_use": "emoji", "emoji": {"value": "128161"}},
            "project_name": "Website",
            "company_name": "Acme",
            "shared_by": "Tess Hill",
            "updated_at": page.updated_at.isoformat().replace("+00:00", "Z"),
            "can_comment": True,
            "is_closed": False,
            "comment_count": 1,
        }
        assert _documents(acme) == {"results": [row], "total": 1}
        assert _document(acme, share_url).json() == {**row, "html": "<p>Our colors</p>"}

    @pytest.mark.parametrize(
        "logo, shown",
        [
            (["x"], {}),
            ("x", {}),
            ({"in_use": "emoji", "emoji": "x"}, {}),
            ({"in_use": ["a"]}, {}),
            ({"in_use": "icon"}, {}),
            (
                {"in_use": "icon", "icon": {"name": ["a"], "color": "#fff"}},
                {"in_use": "icon", "icon": {"color": "#fff"}},
            ),
        ],
    )
    def test_an_odd_icon_hides_nothing(self, logo, shown, member, base, page, acme, share_url):
        """The page's own address takes any icon, from any member."""
        change = {"logo_props": logo}
        assert member(15).patch(f"{base}/pages/{page.id}/", change, format="json").status_code == 200
        assert [row["logo"] for row in _documents(acme)["results"]] == [shown]
        assert _document(acme, share_url).json()["logo"] == shown

    def test_two_clients_read_only_their_own(self, admin, base, web, page, url, acme, lumen, storage):
        prices = _page(web, name="Lumen prices", html="<p>Only for Dana</p>")
        lumen_url = _share(admin, f"{base}/pages/{prices.id}/share/", lumen.company)
        acme_url = _share(admin, url, acme.company)
        pictures = {acme_url: _picture(page), lumen_url: _picture(prices)}
        for client, own, other in ((acme, acme_url, lumen_url), (lumen, lumen_url, acme_url)):
            for path in ("", "comments/", f"files/{pictures[other].id}/"):
                refused = _document(client, other, path)
                assert refused.status_code == 404, path
                assert refused.json() == {"error": "This document isn't shared with you anymore."}
            assert _write(client, other).status_code == 404
            assert _document(client, own).status_code == 200
            # Their own document with a picture of the other one
            assert _document(client, own, f"files/{pictures[other].id}/").status_code == 404
        assert [row["name"] for row in _documents(acme)["results"]] == ["Brand guide"]
        assert [row["name"] for row in _documents(lumen)["results"]] == ["Lumen prices"]
        assert not PageShareComment.objects.exists()
        storage.generate_presigned_url.assert_not_called()

    def test_two_clients_on_the_same_page_do_not_see_each_other(self, admin, url, acme, lumen):
        urls = {client: _share(admin, url, client.company) for client in (acme, lumen)}
        _write(acme, urls[acme], "Words of Acme")
        _write(lumen, urls[lumen], "Words of Lumen")
        _comment(admin, urls[lumen], "Dear Dana")
        for client, texts, hidden in (
            (acme, ["Words of Acme"], ("Lumen", "Dana")),
            (lumen, ["Words of Lumen", "Dear Dana"], ("Acme", "Cleo")),
        ):
            answers = [
                _document(client, urls[client], "comments/").json(),
                _document(client, urls[client]).json(),
                _documents(client),
            ]
            assert [row["text"] for row in answers[0]["results"]] == texts
            assert (answers[0]["total"], answers[1]["comment_count"]) == (len(texts), len(texts))
            for word in hidden:
                assert word not in json.dumps(answers)

    def test_always_the_newest_version(self, admin, base, page, acme, share_url):
        change = {"name": "Brand guide 2", "description_html": "<p>New colors</p>"}
        assert admin.patch(f"{base}/pages/{page.id}/", change, format="json").status_code == 200
        document = _document(acme, share_url).json()
        assert (document["name"], document["html"]) == ("Brand guide 2", "<p>New colors</p>")

    def test_the_text_is_made_safe_for_this_client(self, web, page, acme, lumen, share_url):
        """The reader works for both clients, but this document belongs to one of them."""
        ClientContact.objects.create(
            company=lumen.company, email="cleo@lumen.test", user=acme.user, invited_at=timezone.now()
        )
        state = State.objects.create(name="Todo", group="unstarted", project=web, workspace=web.workspace)
        issue = Issue.objects.create(project=web, workspace=web.workspace, name="Shop", state=state)
        ClientWorkItem.objects.create(project=web, issue=issue, company=lumen.company)
        page.description_html = f'<p><a href="/northside/browse/WEB-{issue.sequence_id}/">Shop</a></p>'
        page.save()
        assert _document(acme, share_url).json()["html"] == "<p>Shop</p>"

    def test_the_newest_change_comes_first_and_long_lists_in_parts(self, admin, base, web, acme):
        for name in ("One", "Two", "Three"):
            _share(admin, f"{base}/pages/{_page(web, name=name).id}/share/", acme.company)
        Page.objects.get(name="One").save()
        assert [row["name"] for row in _documents(acme)["results"]] == ["One", "Three", "Two"]
        part = _documents(acme, limit=1, offset=1)
        assert ([row["name"] for row in part["results"]], part["total"]) == (["Three"], 3)
        for query in ({"limit": 1000}, {"offset": 10**30}):
            assert acme.get(DOCUMENTS, query).status_code == 400

    def test_the_list_takes_the_same_queries_for_one_and_many_and_leaves_the_text(self, admin, base, web, acme):
        def queries():
            with CaptureQueriesContext(connection) as captured:
                _documents(acme)
            [query] = [query["sql"] for query in captured.captured_queries if '"pages"."name"' in query["sql"]]
            assert "description" not in query
            return len(captured)

        def add(name):
            _comment(admin, _share(admin, f"{base}/pages/{_page(web, name=name).id}/share/", acme.company))

        add("First")
        one = queries()
        for number in range(5):
            add(str(number))
        assert queries() == one

    def test_commenting(self, admin, acme, share_url):
        written = _write(acme, share_url)
        assert written.status_code == 201
        assert written.json() == {
            "id": str(PageShareComment.objects.get().id),
            "author": "Cleo Park",
            "is_client": True,
            "text": "Can we use the blue one?",
            "created_at": written.json()["created_at"],
        }
        assert admin.get(f"{share_url}comments/").json()["results"] == [written.json()]
        assert _write(acme, share_url, " ").json() == {"error": "Write a comment of up to 10,000 characters."}

        admin.patch(share_url, {"can_comment": False}, format="json")
        refused = _write(acme, share_url)
        assert (refused.status_code, refused.json()) == (403, {"error": "Comments are off for this document."})
        # What was written stays readable
        assert _document(acme, share_url, "comments/").json()["total"] == 1
        assert PageShareComment.objects.count() == 1

    @pytest.mark.parametrize(
        "end",
        ["stop", "archive_page", "delete_page", "unlink_page", "private_page", "client_leaves", "archive_project"]
        + ["delete_project", "delete_client"],
    )
    def test_it_is_gone_at_once_with_its_files(self, end, admin, web, page, acme, share_url, storage):
        picture = _picture(page)
        paths = ("", "comments/", f"files/{picture.id}/")
        assert [_document(acme, share_url, path).status_code for path in paths] == [200, 200, 302]
        now = timezone.now()
        if end == "stop":
            admin.delete(share_url)
        elif end == "archive_page":
            Page.objects.filter(pk=page.pk).update(archived_at=now)
        elif end == "delete_page":
            Page.objects.filter(pk=page.pk).update(deleted_at=now)
        elif end == "unlink_page":
            ProjectPage.objects.filter(page=page).delete()
        elif end == "private_page":
            Page.objects.filter(pk=page.pk).update(access=Page.PRIVATE_ACCESS)
        elif end == "client_leaves":
            ClientCompanyProject.objects.filter(company=acme.company).delete()
        elif end == "delete_client":
            ClientCompany.objects.filter(pk=acme.company.pk).update(deleted_at=now)
        else:
            field = {"archive_project": "archived_at", "delete_project": "deleted_at"}[end]
            Project.objects.filter(pk=web.pk).update(**{field: now})
        assert [_document(acme, share_url, path).status_code for path in paths] == [404, 404, 404]
        assert _write(acme, share_url).status_code == 404
        if end != "delete_client":
            assert _documents(acme) == {"results": [], "total": 0}
            assert "documents" not in _sections(acme)

    def test_pictures(self, page, acme, share_url, storage):
        own, removed = _picture(page), _picture(page)
        waiting, deleted = _picture(page, is_uploaded=False), _picture(page, is_deleted=True)
        other = _picture(_page(page.projects.get(), name="Prices"))
        page.description_html = page.description_html.replace(str(removed.id), str(other.id))
        page.save()

        opened = _document(acme, share_url, f"files/{own.id}/")
        assert (opened.status_code, opened.url) == (302, "https://files.test/x")
        storage.generate_presigned_url.assert_called_once_with(
            object_name=own.asset.name,
            expiration=60,
            disposition="inline",
            filename="logo.png",
            content_type="image/png",
        )
        for picture_id in (removed.id, other.id, waiting.id, deleted.id, uuid4()):
            assert _document(acme, share_url, f"files/{picture_id}/").status_code == 404
        storage.generate_presigned_url.assert_called_once()

    def test_the_menu_has_documents_once_there_is_one(self, admin, url, acme, lumen):
        assert _sections(acme) == ["home", "requests", "files"]
        _share(admin, url, acme.company)
        assert _sections(acme) == ["home", "requests", "files", "documents"]
        assert _sections(admin, preview=str(acme.company.id)) == _sections(acme)
        assert _sections(lumen) == _sections(admin, preview=str(lumen.company.id)) == ["home", "requests", "files"]

    def test_view_as_client(self, admin, member, page, acme, lumen, share_url, storage):
        preview = {"preview": str(acme.company.id)}
        assert _documents(admin, **preview) == _documents(acme)
        for path, status in (("", 200), ("comments/", 200), (f"files/{_picture(page).id}/", 302)):
            assert _document(admin, share_url, path, **preview).status_code == status
            assert _document(admin, share_url, path, preview=str(lumen.company.id)).status_code == 404
            assert _document(member(20), share_url, path, **preview).status_code == 404
            assert _document(lumen, share_url, path, **preview).status_code == 404
        share_id = PageShare.objects.get().id
        refused = admin.post(
            f"{DOCUMENTS}{share_id}/comments/?preview={acme.company.id}", {"text": "Hi"}, format="json"
        )
        assert refused.status_code == 403
        assert refused.json()["error"] == "You're viewing this portal as a client. Nothing can be changed here."
        assert not PageShareComment.objects.exists()

    def test_nobody_else_gets_in(self, admin, member, page, make_client, other_ws_project, share_url, storage):
        south = make_client("South client", other_ws_project, workspace=other_ws_project.workspace)
        paths = ("", "comments/", f"files/{_picture(page).id}/")
        for client in (admin, member(15), south, _client(UserFactory())):
            assert client.get(DOCUMENTS).status_code == 404
            assert _write(client, share_url).status_code == 404
            assert {_document(client, share_url, path).status_code for path in paths} == {404}
        # A client of another agency, through their own portal
        share_id = PageShare.objects.get().id
        for path in paths:
            assert south.get(f"/api/portal/southbank/documents/{share_id}/{path}").status_code == 404
        assert APIClient().get(DOCUMENTS).status_code == 401
        assert {_document(APIClient(), share_url, path).status_code for path in paths} == {401}


class TestMessagesAboutComments:
    @pytest.fixture
    def cleo_wrote(self):
        with mock.patch("plane.utils.shared_pages.notify") as notify:
            yield notify

    def test_a_comment_of_the_client_reaches_the_sharer_and_the_owner(self, admin, member, web, base, acme, cleo_wrote):
        owner = member(15)
        page = _page(web, owner=owner.user)
        share_url = _share(admin, f"{base}/pages/{page.id}/share/", acme.company)
        _comment(admin, share_url, "From the team")
        cleo_wrote.assert_not_called()
        assert _write(acme, share_url).status_code == 201
        cleo_wrote.assert_called_once()
        [receivers], details = cleo_wrote.call_args
        assert {user.id for user in receivers} == {admin.user.id, owner.user.id}
        assert details == {
            "workspace": web.workspace,
            "module": "projects",
            "record": PageShare.objects.get(),
            "text_key": "shared_pages.notifications.commented",
            "params": {"name": "Cleo Park", "page": "Brand guide"},
            "url": f"/northside/projects/{web.id}/pages/{page.id}?paneTab=client",
            "actor": acme.user,
            "project_id": web.id,
            "email": {
                "subject": "Cleo Park commented on Brand guide",
                "heading": "Cleo Park from Acme commented on Brand guide",
                "body": "Can we use the blue one?",
                "button": "Open the page",
            },
        }

    def test_people_who_left_the_project_hear_nothing(self, admin, member, web, base, acme, cleo_wrote):
        owner = member(15)
        page = _page(web, owner=owner.user)
        share_url = _share(admin, f"{base}/pages/{page.id}/share/", acme.company)
        ProjectMember.objects.filter(member=owner.user).update(is_active=False)
        _write(acme, share_url)
        assert [user.id for user in cleo_wrote.call_args.args[0]] == [admin.user.id]
        ProjectMember.objects.filter(member=admin.user).update(role=5)
        _write(acme, share_url)
        cleo_wrote.assert_called_once()

    def test_a_refused_comment_tells_nobody(self, admin, url, acme, cleo_wrote):
        share_url = _share(admin, url, acme.company, can_comment=False)
        _write(acme, share_url)
        cleo_wrote.assert_not_called()

    def test_a_reply_reaches_the_client(self, admin, url, acme, lumen, eager):
        _share(admin, url, lumen.company)
        share_url = _share(admin, url, acme.company)
        ClientContact.objects.create(company=acme.company, email="invited@acme.test")
        assert mail.outbox == []
        _comment(admin, share_url, "Yes, <b>the blue one</b>")
        [email] = mail.outbox
        assert email.to == [acme.user.email]
        assert email.subject == "New reply: Brand guide"
        [html] = [content for content, _ in email.alternatives]
        share_id = share_url.rstrip("/").rsplit("/", 1)[1]
        assert f"/portal/northside/documents/{share_id}/" in html
        assert "Yes, &lt;b&gt;the blue one&lt;/b&gt;" in html
        assert "Tess Hill" in html

    def test_only_the_people_who_wrote_hear_about_replies(self, admin, url, acme, eager):
        share_url = _share(admin, url, acme.company)
        colleague = UserFactory()
        contact = ClientContact.objects.create(
            company=acme.company, email=colleague.email, user=colleague, invited_at=timezone.now()
        )
        _comment(admin, share_url, "Anyone?")
        assert {email.to[0] for email in mail.outbox} == {acme.user.email, colleague.email}
        mail.outbox.clear()
        _write(_client(colleague), share_url)
        _write(_client(colleague), share_url, "And one more thing")
        # Those go to the team
        assert {email.to[0] for email in mail.outbox} == {admin.user.email}
        mail.outbox.clear()
        _comment(admin, share_url)
        assert [email.to for email in mail.outbox] == [[colleague.email]]
        # Once they've left the company, the others there hear about it
        mail.outbox.clear()
        contact.delete()
        _comment(admin, share_url)
        assert [email.to for email in mail.outbox] == [[acme.user.email]]

    @pytest.mark.parametrize("end", ["stop", "archive", "client leaves", "comment deleted"])
    def test_nothing_is_sent_once_they_cannot_read_it(self, end, admin, url, page, acme, eager):
        """The email can wait in line while sharing stops."""
        share_url = _share(admin, url, acme.company)
        with mock.patch("plane.utils.shared_pages.team_replied_on_document") as waiting:
            _comment(admin, share_url)
        [comment_id] = waiting.delay.call_args.args
        if end == "stop":
            admin.delete(share_url)
        elif end == "archive":
            Page.objects.filter(pk=page.pk).update(archived_at=timezone.now())
        elif end == "client leaves":
            ClientCompanyProject.objects.filter(company=acme.company).delete()
        else:
            PageShareComment.objects.all().delete()
        team_replied_on_document(comment_id)
        assert mail.outbox == []
