# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

# The imported fixtures are used by name
# ruff: noqa: F401, F811

"""The public API follows the same rules: no deleting with hours, and only a lead opens what a lead closed."""

from unittest import mock
from uuid import uuid4

import pytest
from django.utils import timezone
from rest_framework.test import APIClient

from plane.db.models import APIToken, Intake, Issue, Project, ProjectClosing, TimeEntry, UserFavorite
from plane.tests.northside import admin, item, log_hours, make_project, other_ws, person, web, ws

pytestmark = [pytest.mark.contract, pytest.mark.django_db]


def _api(user):
    token = APIToken.objects.create(user=user, label="Test", token=f"token-{uuid4().hex}")
    client = APIClient()
    client.credentials(HTTP_X_API_KEY=token.token)
    return client


def _url(project, path="", slug="northside"):
    return f"/api/v1/workspaces/{slug}/projects/{project.id}/{path}"


@pytest.fixture
def favorite(ws, web):
    return UserFavorite.objects.create(
        user=ws.owner, workspace=ws, project=web, entity_type="project", entity_identifier=web.id
    )


class TestDelete:
    def test_refuses_a_project_with_hours(self, ws, web, item, favorite):
        log_hours(item)
        with mock.patch("plane.api.views.project.webhook_activity") as webhook:
            response = _api(ws.owner).delete(_url(web))
        assert response.status_code == 400
        assert response.data["blocked_by"] == ["hours"] and "Close it instead" in response.data["error"]
        assert not webhook.delay.called
        assert Project.objects.filter(pk=web.id).exists() and UserFavorite.objects.exists()
        assert TimeEntry.objects.count() == 1

    def test_deletes_a_project_without_hours(self, ws, web, item, favorite):
        assert _api(ws.owner).delete(_url(web)).status_code == 204
        assert not Project.objects.filter(pk=web.id).exists() and not UserFavorite.objects.exists()

    def test_other_workspaces_stay_apart(self, ws, other_ws):
        assert _api(ws.owner).delete(_url(other_ws.project)).status_code in (403, 404)
        assert _api(ws.owner).delete(_url(other_ws.project, slug="southside")).status_code == 403
        assert Project.objects.filter(pk=other_ws.project.id).exists()


class TestUnarchive:
    @pytest.fixture
    def closing(self, ws, web):
        Project.objects.filter(pk=web.id).update(archived_at=timezone.now())
        return ProjectClosing.objects.create(project=web, closed_by=ws.owner, client_keeps_access=False)

    def test_member_cannot_open_what_a_lead_closed(self, ws, web, closing, person):
        response = _api(person(projects=[web])).delete(_url(web, "archive/"))
        assert response.status_code == 403
        assert "project admin" in response.data["error"]
        web.refresh_from_db()
        closing.refresh_from_db()
        assert web.archived_at is not None and closing.reopened_at is None

        assert _api(ws.owner).delete(_url(web, "archive/")).status_code == 204
        web.refresh_from_db()
        closing.refresh_from_db()
        assert web.archived_at is None and closing.reopened_by_id == ws.owner_id

    def test_the_app_has_the_same_rule(self, admin, web, closing, person):
        from plane.tests.northside import BASE, client_for

        url = f"{BASE}/projects/{web.id}/archive/"
        assert client_for(person(projects=[web])).delete(url).status_code == 403
        assert admin.delete(url).status_code == 204
        closing.refresh_from_db()
        assert closing.reopened_at is not None

    def test_members_still_open_what_was_only_archived(self, web, person):
        Project.objects.filter(pk=web.id).update(archived_at=timezone.now())
        assert _api(person(projects=[web])).delete(_url(web, "archive/")).status_code == 204


class TestClosedProject:
    def test_new_work_is_refused(self, ws, web, item):
        client = _api(ws.owner)
        Intake.objects.create(project=web, name="Intake", is_default=True)
        Project.objects.filter(pk=web.id).update(archived_at=timezone.now())
        calls = (("issues/", {"name": "Too late"}), ("intake-issues/", {"issue": {"name": "Too late"}}))
        for path, data in calls:
            response = client.post(_url(web, path), data, format="json")
            assert response.status_code == 400
            assert response.data["error"] == "This project is closed. Open it again to add work."
        assert Issue.objects.filter(project=web).count() == 1
