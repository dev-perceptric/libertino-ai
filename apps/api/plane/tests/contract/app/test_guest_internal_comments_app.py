# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Contract tests for internal comments and project guests.

A comment is internal by default. A GUEST (usually a client) reads only public
(EXTERNAL) comments and the ones they wrote, even on issues they can open: their
own, or any issue of a project with ``guest_view_all_features`` on. Members,
project admins and workspace admins read every comment.
"""

from unittest import mock
from uuid import uuid4

import pytest
from rest_framework import status
from rest_framework.test import APIClient

from plane.db.models import APIToken, FileAsset, IssueComment, WorkspaceMember

from .test_guest_issue_subresource_scope_app import (  # noqa: F401
    COMMENT_DETAIL_URL,
    COMMENT_LIST_URL,
    HISTORY_URL,
    REACTION_URL,
    foreign_issue,
    guest,
    guest_client,
    own_issue,
    project,
)

API_LIST_URL = "/api/v1/workspaces/{slug}/projects/{project_id}/issues/{issue_id}/comments/"
API_DETAIL_URL = "/api/v1/workspaces/{slug}/projects/{project_id}/issues/{issue_id}/comments/{pk}/"
ASSET_URL = "/api/assets/v2/workspaces/{slug}/projects/{project_id}/{asset_id}/"


@pytest.fixture(params=["own_issue", "view_all"])
def issue(request, project, own_issue, foreign_issue):  # noqa: F811
    """An issue the guest can open: their own, or someone else's with view-all on."""
    if request.param == "own_issue":
        return own_issue
    project.guest_view_all_features = True
    project.save(update_fields=["guest_view_all_features"])
    return foreign_issue


@pytest.fixture
def comments(issue, project, create_user, guest):  # noqa: F811
    def make(actor, access, text):
        return IssueComment.objects.create(
            issue=issue, project=project, actor=actor, access=access, comment_html=f"<p>{text}</p>"
        )

    return {
        "internal": make(create_user, "INTERNAL", "team only"),
        "public": make(create_user, "EXTERNAL", "for the client"),
        "own": make(guest, "INTERNAL", "from the client"),
    }


@pytest.fixture
def guest_api_client(guest):  # noqa: F811
    token = APIToken.objects.create(user=guest, label="Guest token", token=f"guest-{uuid4().hex}")
    client = APIClient()
    client.credentials(HTTP_X_API_KEY=token.token)
    return client


def _url(template, workspace, issue, **kwargs):
    return template.format(slug=workspace.slug, project_id=issue.project_id, issue_id=issue.id, **kwargs)


def _ids(rows):
    return {str(row["id"]) for row in rows}


def _expected(comments, *names):
    return {str(comments[name].id) for name in names}


@pytest.mark.contract
@pytest.mark.django_db
class TestGuestInternalComments:
    def test_guest_list_hides_internal(self, guest_client, workspace, issue, comments):  # noqa: F811
        response = guest_client.get(_url(COMMENT_LIST_URL, workspace, issue))
        assert response.status_code == status.HTTP_200_OK
        assert _ids(response.data) == _expected(comments, "public", "own")

    def test_guest_detail_hides_internal(self, guest_client, workspace, issue, comments):  # noqa: F811
        for name, code in (("internal", 404), ("public", 200), ("own", 200)):
            response = guest_client.get(_url(COMMENT_DETAIL_URL, workspace, issue, pk=comments[name].id))
            assert response.status_code == code, name

    @pytest.mark.parametrize("params", [{}, {"activity_type": "issue-comment"}])
    def test_guest_history_hides_internal(self, guest_client, workspace, issue, comments, params):  # noqa: F811
        response = guest_client.get(_url(HISTORY_URL, workspace, issue), params)
        assert response.status_code == status.HTTP_200_OK
        assert _ids(row for row in response.data if "comment_html" in row) == _expected(comments, "public", "own")

    def test_guest_cannot_react_to_internal(self, guest_client, workspace, issue, comments):  # noqa: F811
        for name, code in (("internal", 403), ("public", 200)):
            url = REACTION_URL.format(slug=workspace.slug, project_id=issue.project_id, comment_id=comments[name].id)
            assert guest_client.get(url).status_code == code, name

    def test_guest_api_token_hides_internal(self, guest_api_client, workspace, issue, comments):
        response = guest_api_client.get(_url(API_LIST_URL, workspace, issue))
        assert response.status_code == status.HTTP_200_OK
        assert _ids(response.data["results"]) == _expected(comments, "public", "own")
        detail = guest_api_client.get(_url(API_DETAIL_URL, workspace, issue, pk=comments["internal"].id))
        assert detail.status_code == status.HTTP_404_NOT_FOUND

    def test_guest_cannot_open_files_of_internal(
        self,
        guest_client,  # noqa: F811
        session_client,
        workspace,
        issue,
        comments,
    ):
        for name, code in (("internal", 403), ("public", 302)):
            asset = FileAsset.objects.create(
                attributes={"name": "shot.png", "type": "image/png", "size": 100},
                asset=f"{workspace.id}/{uuid4().hex}-shot.png",
                workspace=workspace,
                project_id=issue.project_id,
                comment_id=comments[name].id,
                entity_type=FileAsset.EntityTypeContext.COMMENT_DESCRIPTION,
                is_uploaded=True,
            )
            url = ASSET_URL.format(slug=workspace.slug, project_id=issue.project_id, asset_id=asset.id)
            with mock.patch("plane.app.views.asset.v2.S3Storage") as storage:
                storage.return_value.generate_presigned_url.return_value = "https://files.example/shot.png"
                assert guest_client.get(url).status_code == code, name
                assert session_client.get(url).status_code == status.HTTP_302_FOUND

    def test_team_reads_everything(self, session_client, workspace, issue, comments):
        response = session_client.get(_url(COMMENT_LIST_URL, workspace, issue))
        assert _ids(response.data) == _expected(comments, "internal", "public", "own")

    def test_workspace_admin_with_guest_role_reads_everything(
        self,
        guest,  # noqa: F811
        guest_client,  # noqa: F811
        workspace,
        issue,
        comments,
    ):
        WorkspaceMember.objects.filter(workspace=workspace, member=guest).update(role=20)
        response = guest_client.get(_url(COMMENT_LIST_URL, workspace, issue))
        assert _ids(response.data) == _expected(comments, "internal", "public", "own")
