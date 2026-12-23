# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Pages shared with a client: who may share, what the client reads, and what ends it."""

import pytest
from django.db import IntegrityError, transaction
from rest_framework.test import APIClient

from plane.db.models import (
    ClientCompany,
    ClientCompanyProject,
    ClientContact,
    Page,
    PageShare,
    PageShareComment,
    ProjectPage,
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
        ClientContact.objects.create(company=company, email=user.email, user=user)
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
