# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

# The imported fixtures are used by name
# ruff: noqa: F401, F811

"""What a client can still do in a closed project: read what was shared, or nothing at all."""

from unittest import mock

import pytest
from django.core import mail
from django.utils import timezone

from plane.db.models import (
    ClientCompany,
    ClientCompanyProject,
    ClientWorkItem,
    Intake,
    IntakeIssue,
    IssueComment,
    Page,
    Project,
    ProjectPage,
    ProjectUpdate,
    ReviewRound,
)
from plane.tests.northside import (
    BASE,
    PORTAL,
    add_file,
    add_item,
    admin,
    bakery,
    brand,
    cleo,
    client_for,
    dana,
    eager,
    item,
    lumen,
    make_company,
    make_project,
    send_review,
    share,
    web,
    ws,
)

pytestmark = [pytest.mark.contract, pytest.mark.django_db]


@pytest.fixture
def portal(cleo):
    return client_for(cleo)


@pytest.fixture
def shared(ws, web, bakery, item):
    """A shared work item with a version that waits for the client, a file in it, and a project update."""
    row = share(item, bakery)
    row.file = add_file(item, ws.owner)
    row.review = send_review(row, files=[str(row.file.id)], sent_by=ws.owner)
    ProjectUpdate.objects.create(project=web, author=ws.owner, health="on_track", text="Nearly there", company=bakery)
    return row


def _close(admin, project, keeps):
    response = admin.post(f"{BASE}/projects/{project.id}/close/", {"client_keeps_access": keeps}, format="json")
    assert response.status_code == 200


def _open_file(client, asset):
    with mock.patch("plane.app.views.portal.client.S3Storage") as storage:
        storage.return_value.generate_presigned_url.return_value = "https://files.test/x"
        return client.get(f"{PORTAL}/files/{asset.id}/").status_code


def _what_they_see(client, row):
    return {
        "items": len(client.get(f"{PORTAL}/items/").data),
        "item": client.get(f"{PORTAL}/items/{row.id}/").status_code,
        "updates": len(client.get(f"{PORTAL}/updates/").data),
        "files": len(client.get(f"{PORTAL}/files/").data),
        "file": _open_file(client, row.file),
    }


ALL = {"items": 1, "item": 200, "updates": 1, "files": 1, "file": 302}
NOTHING = {"items": 0, "item": 404, "updates": 0, "files": 0, "file": 404}


class TestReading:
    @pytest.mark.parametrize("keeps", [True, False])
    def test_access_follows_the_choice(self, admin, portal, web, shared, keeps):
        assert _what_they_see(portal, shared) == ALL
        _close(admin, web, keeps)
        assert _what_they_see(portal, shared) == (ALL if keeps else NOTHING)
        admin.delete(f"{BASE}/projects/{web.id}/close/")
        assert _what_they_see(portal, shared) == ALL

    def test_archived_without_closing_stays_as_it_was(self, admin, portal, web, shared):
        admin.post(f"{BASE}/projects/{web.id}/archive/")
        assert _what_they_see(portal, shared) == {**ALL, "updates": 0}

    def test_answers_say_that_it_is_closed(self, admin, portal, web, shared):
        assert portal.get(f"{PORTAL}/items/").data[0]["is_closed"] is False
        assert portal.get(f"{PORTAL}/updates/").data[0]["is_closed"] is False
        _close(admin, web, True)
        assert portal.get(f"{PORTAL}/items/{shared.id}/").data["is_closed"] is True
        assert portal.get(f"{PORTAL}/updates/").data[0]["is_closed"] is True

    def test_a_waiting_review_is_not_asked_for(self, admin, portal, web, shared):
        assert portal.get(f"{PORTAL}/items/{shared.id}/").data["status"] == "needs_review"
        _close(admin, web, True)
        assert portal.get(f"{PORTAL}/items/{shared.id}/").data["status"] == "received"

    def test_the_other_client_never_sees_it(self, admin, web, brand, dana, lumen, shared):
        """Not even one who works in the same project."""
        ClientCompanyProject.objects.create(company=lumen, project=web)
        other = client_for(dana)
        assert _what_they_see(other, shared) == NOTHING
        for keeps in (True, False):
            _close(admin, web, keeps)
            assert _what_they_see(other, shared) == NOTHING
            admin.delete(f"{BASE}/projects/{web.id}/close/")
            assert _what_they_see(other, shared) == NOTHING

    def test_other_projects_of_the_client_stay_open(self, admin, portal, web, brand, bakery, shared):
        ClientCompanyProject.objects.create(company=bakery, project=brand)
        row = share(add_item(brand, "Logo"), bakery)
        _close(admin, web, False)
        assert [data["name"] for data in portal.get(f"{PORTAL}/items/").data] == ["Logo"]
        assert portal.get(f"{PORTAL}/items/{row.id}/").data["is_closed"] is False


class TestDocuments:
    @pytest.fixture
    def document(self, admin, ws, web, bakery):
        page = Page.objects.create(name="Plan", owned_by=ws.owner, workspace=ws, description_html="<p>Hello</p>")
        ProjectPage.objects.create(page=page, project=web, workspace=ws)
        path = f"{BASE}/projects/{web.id}/pages/{page.id}/shares/"
        response = admin.post(path, {"company_id": str(bakery.id), "can_comment": True}, format="json")
        assert response.status_code == 201, response.data
        return f"{PORTAL}/documents/{response.data['id']}/"

    def test_they_stay_to_read_when_the_client_keeps_access(self, admin, portal, web, document):
        assert portal.get(document).data["is_closed"] is False
        assert portal.post(f"{document}comments/", {"text": "Nice"}, format="json").status_code == 201
        _close(admin, web, True)
        data = portal.get(document).data
        assert (data["is_closed"], data["can_comment"]) == (True, False)
        assert portal.get(f"{PORTAL}/documents/").data["total"] == 1
        assert portal.get(f"{document}comments/").data["total"] == 1
        refused = portal.post(f"{document}comments/", {"text": "More"}, format="json")
        assert (refused.status_code, refused.data) == (
            403,
            {"error": "This project is closed. You can still read everything here."},
        )

    @pytest.mark.parametrize("end", ["close", "archive", "archive_client"])
    def test_they_are_gone_otherwise(self, end, admin, portal, web, bakery, document):
        if end == "close":
            _close(admin, web, False)
        elif end == "archive":
            admin.post(f"{BASE}/projects/{web.id}/archive/")
        else:
            ClientCompany.objects.filter(pk=bakery.pk).update(archived_at=timezone.now())
        assert portal.get(document).status_code in (403, 404)
        assert portal.get(f"{document}comments/").status_code in (403, 404)


class TestWriting:
    @pytest.mark.parametrize("how", ["closed", "archived"])
    def test_a_closed_project_is_read_only(self, admin, portal, web, bakery, cleo, shared, eager, how):
        request = share(add_item(web, "New menu"), bakery, is_request=True, requested_by=cleo)
        intake = Intake.objects.create(project=web, name="Intake")
        IntakeIssue.objects.create(intake=intake, project=web, issue=request.issue)
        assert portal.get(f"{PORTAL}/items/{request.id}/").data["can_edit"] is True
        if how == "closed":
            _close(admin, web, True)
        else:
            admin.post(f"{BASE}/projects/{web.id}/archive/")
        mail.outbox.clear()

        assert portal.get(f"{PORTAL}/items/{request.id}/").data["can_edit"] is False
        file = {"name": "a.png", "type": "image/png", "size": 10, "item_id": str(shared.id)}
        for answer in (
            portal.post(f"{PORTAL}/items/{shared.id}/comments/", {"text": "Hi"}, format="json"),
            portal.post(
                f"{PORTAL}/items/{shared.id}/reviews/{shared.review.id}/", {"decision": "approved"}, format="json"
            ),
            portal.patch(f"{PORTAL}/items/{request.id}/", {"name": "Other"}, format="json"),
            portal.post(f"{PORTAL}/files/", file, format="json"),
        ):
            assert answer.status_code == 403
            assert answer.data == {"error": "This project is closed. You can still read everything here."}
        assert not IssueComment.objects.exists()
        assert ReviewRound.objects.get().decision == ""
        request.issue.refresh_from_db()
        assert request.issue.name == "New menu" and mail.outbox == []

    def test_an_upload_that_was_under_way_is_refused(self, admin, portal, web, cleo, shared):
        asset = add_file(shared.issue, cleo, "late.png", is_uploaded=False)
        _close(admin, web, True)
        assert portal.patch(f"{PORTAL}/files/{asset.id}/").status_code == 403
        assert ClientWorkItem.objects.get(pk=shared.id).client_files == []

    def test_the_team_cannot_ask_for_an_answer_either(self, admin, web, shared, eager):
        ReviewRound.objects.update(created_at=timezone.now() - timezone.timedelta(days=3))
        _close(admin, web, True)
        url = f"{BASE}/projects/{web.id}/issues/{shared.issue_id}/client/reviews/"
        for answer in (admin.post(f"{url}{shared.review.id}/remind/"), admin.post(url, {"note": "V2"}, format="json")):
            assert answer.status_code == 400
            assert "closed" in answer.data["error"]
        assert mail.outbox == []

    def test_new_requests_have_nowhere_to_go(self, admin, portal, web, shared):
        _close(admin, web, True)
        assert portal.get(f"{PORTAL}/").data["companies"][0]["request_types"] == []
