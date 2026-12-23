# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Documents: how they look, how they're drawn, and that a sent one never changes."""

import hashlib
import json
from datetime import date
from decimal import Decimal
from threading import Barrier, Thread
from unittest import mock
from uuid import uuid4

import pytest
import requests
from django.db import connection
from django.db.models import RestrictedError
from django.utils import timezone
from rest_framework.test import APIClient

from plane.bgtasks.copy_s3_object import copy_assets
from plane.bgtasks.deletion_task import soft_delete_related_objects
from plane.db.models import (
    ClientCompany,
    ClientContact,
    DocumentStyle,
    FileAsset,
    Page,
    PortalSettings,
    SentDocument,
    Workspace,
)
from plane.db.models.api import APIToken
from plane.db.models.document import SENT_DOCUMENT_ENTITY
from plane.tests.factories import (
    ProjectFactory,
    ProjectMemberFactory,
    UserFactory,
    WorkspaceFactory,
    WorkspaceMemberFactory,
)
from plane.utils.client_portal import DEFAULT_ACCENT_COLOR

pytestmark = [pytest.mark.contract, pytest.mark.django_db]

STYLE_URL = "/api/workspaces/northside/document-style/"
PREVIEW_URL = f"{STYLE_URL}preview/"
PDF = b"%PDF-1.7 the sample"


def _client(user):
    client = APIClient()
    client.force_authenticate(user=user)
    return client


def _workspace(name, slug):
    admin = UserFactory(first_name="Tess", last_name="Hill")
    workspace = WorkspaceFactory(name=name, slug=slug, owner=admin)
    WorkspaceMemberFactory(workspace=workspace, member=admin, role=20)
    return workspace


def _logo(workspace, name="logo.png"):
    """Give the workspace a new logo, as an upload does."""
    asset = FileAsset.objects.create(
        attributes={"name": name, "type": "image/png", "size": 4},
        asset=f"{workspace.id}/{uuid4().hex}-{name}",
        size=4,
        workspace=workspace,
        entity_type=FileAsset.EntityTypeContext.WORKSPACE_LOGO,
        is_uploaded=True,
    )
    workspace.logo_asset = asset
    workspace.save()
    return asset


def _someone(workspace, role):
    user = UserFactory()
    if role in ("member", "guest"):
        WorkspaceMemberFactory(workspace=workspace, member=user, role=15 if role == "member" else 5)
    if role == "client":
        company = ClientCompany.objects.create(workspace=workspace, name="Acme")
        now = timezone.now()
        ClientContact.objects.create(company=company, email=user.email, user=user, invited_at=now, joined_at=now)
    return user


@pytest.fixture
def ws(db):
    return _workspace("Northside", "northside")


@pytest.fixture
def team(ws):
    return _client(ws.owner)


@pytest.fixture
def other(db):
    return _workspace("Southside", "southside")


@pytest.fixture
def record(ws):
    """Anything a document can be about."""
    return ClientCompany.objects.create(workspace=ws, name="Riverside")


def _sent(record, user=None, **kwargs):
    """A stored document, made by hand."""
    workspace = record.workspace
    asset = FileAsset(
        attributes={"name": "Sample.pdf", "type": "application/pdf", "size": len(PDF)},
        asset=f"{workspace.id}/documents/{uuid4().hex}.pdf",
        size=len(PDF),
        workspace=workspace,
        entity_type=SENT_DOCUMENT_ENTITY,
        is_uploaded=True,
        storage_metadata={"ContentLength": len(PDF)},
    )
    asset.save(disable_auto_set_user=True)
    return SentDocument.objects.create(
        workspace=workspace,
        record_type="clientcompany",
        record_id=record.id,
        template="sample",
        data={"date": "2026-12-23", "currency": "USD"},
        style={"font": "inter"},
        file=asset,
        filename="Sample.pdf",
        sha256=hashlib.sha256(PDF).hexdigest(),
        sent_by=user,
        **{"version": 1, "language": "en", **kwargs},
    )


class TestStyle:
    def test_it_starts_from_the_portal(self, team, ws):
        assert team.get(STYLE_URL).json() == {
            "accent_color": "",
            "portal_accent_color": DEFAULT_ACCENT_COLOR,
            "font": "inter",
            "page_size": "A4",
            "footer": "",
            "logo_url": None,
            "name": "Northside",
        }
        PortalSettings.objects.create(workspace=ws, name="Northside Studio", accent_color="#0f766e")
        logo = _logo(ws)
        data = team.get(STYLE_URL).json()
        assert (data["accent_color"], data["portal_accent_color"]) == ("", "#0f766e")
        assert (data["name"], data["logo_url"]) == ("Northside Studio", f"/api/assets/v2/static/{logo.id}/")

    def test_reading_saves_nothing(self, team):
        team.get(STYLE_URL)
        assert not DocumentStyle.objects.exists()

    def test_it_follows_the_portal_until_changed(self, team, ws):
        from plane.utils.documents import document_style

        assert document_style(ws)["accent_color"] == DEFAULT_ACCENT_COLOR
        team.patch(STYLE_URL, {"footer": "Main Street 1"}, format="json")
        PortalSettings.objects.create(workspace=ws, accent_color="#0f766e")
        assert document_style(ws)["accent_color"] == "#0f766e"

        team.patch(STYLE_URL, {"accent_color": "#aa2200"}, format="json")
        PortalSettings.objects.update(accent_color="#112233")
        assert document_style(ws)["accent_color"] == "#aa2200"

        team.patch(STYLE_URL, {"accent_color": ""}, format="json")
        assert document_style(ws)["accent_color"] == "#112233"

    def test_an_old_logo_address_counts_as_no_logo(self, team, ws):
        """The server would have to fetch it, and it could point anywhere."""
        ws.logo = "https://elsewhere.test/logo.png"
        ws.save()
        assert team.get(STYLE_URL).json()["logo_url"] is None

    def test_saving(self, team):
        look = {"accent_color": "#0F766E", "font": "source_serif", "page_size": "LETTER", "footer": "Line 1\nLine 2"}
        for field, value in look.items():
            response = team.patch(STYLE_URL, {field: value}, format="json")
            assert response.status_code == 200 and response.json()[field] == value
        assert DocumentStyle.objects.count() == 1
        assert {field: team.get(STYLE_URL).json()[field] for field in look} == look

    @pytest.mark.parametrize(
        "field, value, text",
        [
            ("accent_color", "teal", "Pick a color from the list or enter one like #0f766e."),
            ("accent_color", "#0f766", "Pick a color from the list or enter one like #0f766e."),
            ("accent_color", "#0f766e;x", "Pick a color from the list or enter one like #0f766e."),
            ("accent_color", None, "Pick a color from the list or enter one like #0f766e."),
            ("accent_color", ["#0f766e"], "Pick a color from the list or enter one like #0f766e."),
            ("font", "comic_sans", "Pick a font from the list."),
            ("font", "", "Pick a font from the list."),
            ("font", None, "Pick a font from the list."),
            ("page_size", "A3", "Pick A4 or Letter."),
            ("page_size", {}, "Pick A4 or Letter."),
            ("footer", "x" * 301, "Keep the footer under 300 characters."),
            ("footer", None, "Keep the footer under 300 characters."),
        ],
    )
    def test_checking(self, team, field, value, text):
        for send, url in ((team.patch, STYLE_URL), (team.post, PREVIEW_URL)):
            response = send(url, {field: value}, format="json")
            assert response.status_code == 400
            assert response.json() == {"error": text, "field": field}
        assert not DocumentStyle.objects.exists()

    def test_something_else_than_fields(self, team):
        assert team.patch(STYLE_URL, ["font"], format="json").status_code == 400
        # The logo and the name are the workspace's own, and can't be changed here
        response = team.patch(STYLE_URL, {"logo_url": "https://x.test/a.png", "name": "X"}, format="json")
        assert response.status_code == 200
        assert (response.json()["logo_url"], response.json()["name"]) == (None, "Northside")

    @pytest.mark.parametrize("role", ["member", "guest", "client", "outsider"])
    def test_only_admins(self, ws, role):
        client = _client(_someone(ws, role))
        assert client.get(STYLE_URL).status_code == 403
        assert client.patch(STYLE_URL, {"font": "source_serif"}, format="json").status_code == 403
        assert client.post(PREVIEW_URL, {}, format="json").status_code == 403
        assert not DocumentStyle.objects.exists()

    def test_not_signed_in(self, ws):
        for send, url in (
            (APIClient().get, STYLE_URL),
            (APIClient().patch, STYLE_URL),
            (APIClient().post, PREVIEW_URL),
        ):
            assert send(url).status_code in (401, 403)

    def test_two_workspaces(self, team, ws, other):
        from plane.utils.documents import document_style

        theirs = _client(other.owner)
        theirs_url = STYLE_URL.replace("northside", "southside")
        PortalSettings.objects.create(workspace=other, name="South", accent_color="#112233")
        _logo(other)
        theirs.patch(theirs_url, {"accent_color": "#aa2200", "footer": "Secret Street 9"}, format="json")

        ours = team.get(STYLE_URL).json()
        assert (ours["accent_color"], ours["footer"], ours["logo_url"], ours["name"]) == ("", "", None, "Northside")
        assert document_style(ws)["accent_color"] == DEFAULT_ACCENT_COLOR
        # A workspace in the body changes nothing about whose look is saved
        team.patch(STYLE_URL, {"font": "source_serif", "workspace": str(other.id)}, format="json")
        assert theirs.get(theirs_url).json()["font"] == "inter"
        for send, url in ((team.get, theirs_url), (team.patch, theirs_url), (team.post, f"{theirs_url}preview/")):
            assert send(url).status_code == 403


class TestFooterLetters:
    """A footer the PDF can't show would stop every later document, far from where it was typed."""

    REFUSED = (422, {"error": "unsupported_characters", "characters": "נור"})
    TEXT = "The PDF can't show these letters in the footer: נ ו ר. Change them and try again."

    def test_it_is_not_saved(self, team, live):
        team.patch(STYLE_URL, {"footer": "Main Street 1"}, format="json")
        assert live.bodies() == []  # Plain letters always work
        live.answer = self.REFUSED
        response = team.patch(STYLE_URL, {"footer": "נור", "font": "source_serif"}, format="json")
        assert response.status_code == 400
        assert response.json() == {"error": self.TEXT, "field": "footer"}
        style = DocumentStyle.objects.get()
        assert (style.footer, style.font) == ("Main Street 1", "inter")

    def test_only_the_footer_is_checked(self, team, ws, live, files):
        """A name or logo that can't be shown isn't what's being changed here."""
        PortalSettings.objects.create(workspace=ws, name="סטודיו")
        _stored_logo(ws, files)
        assert team.patch(STYLE_URL, {"footer": "Straße 1"}, format="json").status_code == 200
        [body] = live.bodies()
        assert (body["style"]["footer"], body["style"]["name"], body["style"]["logo"]) == ("Straße 1", "", "")
        assert team.patch(STYLE_URL, {"font": "source_serif"}, format="json").status_code == 200
        assert len(live.bodies()) == 1 and live.logo_calls() == []

    @pytest.mark.parametrize("answer", [requests.ConnectionError(), requests.Timeout(), (503, {"error": "busy"})])
    def test_saving_works_when_nobody_can_check(self, team, live, answer):
        live.answer = answer
        assert team.patch(STYLE_URL, {"footer": "Straße 1"}, format="json").status_code == 200
        assert DocumentStyle.objects.get().footer == "Straße 1"

    def test_saving_works_without_the_live_app(self, team, live, settings):
        settings.LIVE_URL = None
        assert team.patch(STYLE_URL, {"footer": "Straße 1"}, format="json").status_code == 200


@pytest.mark.django_db(transaction=True)
class TestSavingAtTheSameMoment:
    def test_one_look_per_workspace(self, ws):
        start, statuses = Barrier(4), []

        def save(data):
            try:
                start.wait()
                statuses.append(_client(ws.owner).patch(STYLE_URL, data, format="json").status_code)
            finally:
                connection.close()

        changes = ({"font": "source_serif"}, {"page_size": "LETTER"}, {"footer": "Hi"}, {"accent_color": "#0f766e"})
        threads = [Thread(target=save, args=(data,)) for data in changes]
        for thread in threads:
            thread.start()
        for thread in threads:
            thread.join()

        assert statuses == [200] * 4
        style = DocumentStyle.objects.get(workspace=ws)
        assert (style.font, style.page_size, style.footer, style.accent_color) == (
            "source_serif", "LETTER", "Hi", "#0f766e",
        )  # fmt: skip


class TestPrivateFiles:
    """The file of a sent document opens only through the page of its invoice or proposal."""

    @pytest.fixture
    def project(self, ws):
        project = ProjectFactory(workspace=ws, name="Website", identifier="WEB")
        ProjectMemberFactory(project=project, workspace=ws, member=ws.owner, role=20)
        return project

    @pytest.fixture
    def file(self, ws, record):
        return _sent(record, ws.owner).file

    @pytest.fixture(params=["admin", "member", "guest", "client"])
    def reader(self, request, ws, project):
        """Everyone near the document, the admin who sent it included."""
        if request.param == "admin":
            return ws.owner
        user = _someone(ws, request.param)
        if request.param in ("member", "guest"):
            ProjectMemberFactory(
                project=project, workspace=ws, member=user, role=15 if request.param == "member" else 5
            )
        return user

    @pytest.fixture(autouse=True)
    def storage(self):
        with (
            mock.patch("plane.app.views.asset.v2.S3Storage") as v2,
            mock.patch("plane.api.views.asset.S3Storage") as v1,
            mock.patch("plane.app.views.portal.client.S3Storage") as portal,
        ):
            for storage in (v2, v1, portal):
                storage.return_value.generate_presigned_url.return_value = "https://storage.test/secret"
            yield v2.return_value

    def test_no_generic_address_opens_it(self, reader, ws, project, file, storage):
        client = _client(reader)
        before = FileAsset.all_objects.filter(pk=file.pk).values().get()
        v2 = "/api/assets/v2"
        in_workspace = f"{v2}/workspaces/northside"
        key = file.asset.name.split("/", 1)[1]
        requests = [
            ("get", f"{in_workspace}/{file.id}/"),
            ("patch", f"{in_workspace}/{file.id}/"),
            ("delete", f"{in_workspace}/{file.id}/"),
            ("post", f"{in_workspace}/restore/{file.id}/"),
            ("get", f"{in_workspace}/download/{file.id}/"),
            ("post", f"{in_workspace}/duplicate-assets/{file.id}/"),
            ("get", f"{in_workspace}/projects/{project.id}/{file.id}/"),
            ("patch", f"{in_workspace}/projects/{project.id}/{file.id}/"),
            ("delete", f"{in_workspace}/projects/{project.id}/{file.id}/"),
            ("get", f"{in_workspace}/projects/{project.id}/download/{file.id}/"),
            ("post", f"{in_workspace}/projects/{project.id}/{project.id}/bulk/"),
            ("get", f"{v2}/static/{file.id}/"),
            ("patch", f"{v2}/user-assets/{file.id}/"),
            ("delete", f"{v2}/user-assets/{file.id}/"),
            ("get", f"/api/workspaces/file-assets/{ws.id}/{key}/"),
            ("delete", f"/api/workspaces/file-assets/{ws.id}/{key}/"),
            ("post", f"/api/workspaces/file-assets/{ws.id}/{key}/restore/"),
            ("get", f"/api/users/file-assets/{key}/"),
            ("delete", f"/api/users/file-assets/{key}/"),
            ("get", f"/api/portal/northside/files/{file.id}/"),
            ("patch", f"/api/portal/northside/files/{file.id}/"),
        ]
        body = {
            "asset_ids": [str(file.id)],
            "entity_type": "PAGE_DESCRIPTION",
            "project_id": str(project.id),
            "attributes": {"name": "changed.pdf"},
        }
        for method, url in requests:
            response = getattr(client, method)(url, **({} if method == "get" else {"data": body, "format": "json"}))
            assert response.status_code in (400, 403, 404, 405), f"{method} {url}: {response.status_code}"
        checked = client.get(f"{in_workspace}/check/{file.id}/")
        assert checked.status_code == 403 or checked.json() == {"exists": False}

        assert FileAsset.all_objects.filter(pk=file.pk).values().get() == before
        assert FileAsset.all_objects.filter(entity_type=SENT_DOCUMENT_ENTITY).count() == 1
        storage.copy_object.assert_not_called()

    def test_a_plain_key_does_not_open_it_either(self, ws, file):
        """The oldest addresses take the name of the file, which has a folder in it for documents."""
        FileAsset.objects.filter(pk=file.pk).update(asset=f"{ws.id}/plain.pdf")
        client = _client(ws.owner)
        url = f"/api/workspaces/file-assets/{ws.id}/plain.pdf/"
        assert client.get(url).json()["status"] is False
        assert client.delete(url).status_code == 403
        assert client.post(f"{url}restore/").status_code == 403

    def test_the_external_api_does_not_open_it(self, ws, file):
        token = APIToken.objects.create(user=ws.owner, label="Test", token="docs-token-1", workspace=ws)
        client = APIClient()
        client.credentials(HTTP_X_API_KEY=token.token)
        url = f"/api/v1/workspaces/northside/assets/{file.id}/"
        assert client.get(url).status_code == 403
        assert client.patch(url, {"is_uploaded": False}, format="json").status_code == 403
        file.refresh_from_db()
        assert file.is_uploaded

    def test_nobody_uploads_one(self, team, ws, project):
        data = {"name": "a.png", "type": "image/png", "size": 10, "entity_type": SENT_DOCUMENT_ENTITY}
        base = "/api/assets/v2/workspaces/northside/"
        for url in (base, f"{base}projects/{project.id}/", "/api/assets/v2/user-assets/"):
            assert team.post(url, data, format="json").status_code == 400, url
        assert not FileAsset.objects.filter(entity_type=SENT_DOCUMENT_ENTITY).exists()

    def test_copying_a_page_does_not_copy_it(self, ws, file):
        page = Page.objects.create(workspace=ws, name="Notes", owned_by=ws.owner)
        picture = FileAsset.objects.create(
            attributes={"name": "a.png"}, asset=f"{ws.id}/a.png", workspace=ws, entity_type="PAGE_DESCRIPTION"
        )
        with mock.patch("plane.bgtasks.copy_s3_object.S3Storage"):
            copied = copy_assets(page, page.id, None, [str(file.id), str(picture.id)], ws.owner.id)
        assert [row["old_asset_id"] for row in copied] == [str(picture.id)]

    def test_every_private_kind_is_covered(self, ws):
        """Exports and time off use the same rule with their own names."""
        from plane.app.views.asset.v2 import can_modify_asset

        for kind in ("PRIVATE_REPORT_EXPORT", "PRIVATE_TIME_OFF"):
            asset = FileAsset(workspace=ws, entity_type=kind, created_by=ws.owner)
            assert not asset.is_project_accessible_to(ws.owner) and not can_modify_asset(ws.owner, asset)


SAMPLE = {"date": "2026-12-23", "currency": "USD"}
LOGO = "data:image/png;base64,bG9nbw=="
AGAIN = "We couldn't make the PDF just now. Try again in a minute."


class FakeStorage:
    """Files in memory, in place of S3."""

    def __init__(self):
        self.files, self.fails = {}, False

    def __call__(self, request=None):
        return self

    def upload_file(self, file_obj, object_name, content_type=None, extra_args=None):
        # A failed upload can leave a file behind
        self.files[object_name] = file_obj.read()
        return not self.fails

    def read_file(self, object_name):
        return self.files.get(object_name)

    def delete_files(self, object_names):
        for name in object_names:
            self.files.pop(name, None)
        return True


class FakeLive:
    """The live app: remembers what it was asked, and answers what the test wants."""

    def __init__(self):
        self.calls, self.answer, self.logo_answer = [], (200, PDF), (200, {"logo": LOGO})

    def post(self, url, **kwargs):
        self.calls.append((url, kwargs))
        answer = self.logo_answer if url.endswith("/logo/") else self.answer
        if isinstance(answer, Exception):
            raise answer
        response = requests.Response()
        response.status_code = answer[0]
        response._content = answer[1] if isinstance(answer[1], bytes) else json.dumps(answer[1]).encode()
        return response

    def bodies(self):
        return [json.loads(kwargs["data"]) for url, kwargs in self.calls if not url.endswith("/logo/")]

    def logo_calls(self):
        return [kwargs for url, kwargs in self.calls if url.endswith("/logo/")]


@pytest.fixture
def files():
    storage = FakeStorage()
    with mock.patch("plane.utils.documents.S3Storage", storage):
        yield storage


@pytest.fixture
def live(files, settings):
    settings.LIVE_URL = "http://live.test/live/"
    settings.LIVE_SERVER_SECRET_KEY = "live-secret"
    fake = FakeLive()
    with mock.patch("plane.utils.documents.requests.post", fake.post):
        yield fake


def _stored_logo(workspace, files, name="logo.png"):
    asset = _logo(workspace, name)
    files.files[asset.asset.name] = name.encode()
    return asset


def _store(record, **kwargs):
    from plane.utils.documents import store_document

    return store_document(
        record,
        **{
            "template": "sample",
            "data": SAMPLE,
            "filename": "Sample.pdf",
            "sent_by": None,
            "language": "en",
            **kwargs,
        },
    )


class TestDrawing:
    def test_it_sends_the_key_the_data_and_the_look(self, ws, live, files):
        from plane.utils.documents import render_pdf

        PortalSettings.objects.create(workspace=ws, name="Northside Studio", accent_color="#0f766e")
        _stored_logo(ws, files)

        assert render_pdf(ws, "sample", SAMPLE, language="de") == PDF

        url, kwargs = live.calls[-1]
        assert url == "http://live.test/live/documents/"
        assert kwargs["headers"]["live-server-secret-key"] == "live-secret" and kwargs["timeout"] == 30
        assert live.bodies() == [
            {
                "template": "sample",
                "language": "de",
                "data": SAMPLE,
                "style": {
                    "name": "Northside Studio",
                    "logo": LOGO,
                    "accent_color": "#0f766e",
                    "font": "inter",
                    "page_size": "A4",
                    "footer": "",
                },
            }
        ]

    def test_amounts_and_dates_arrive_as_text(self, ws, live):
        """A number would lose cents on the way."""
        from plane.utils.documents import render_pdf

        render_pdf(ws, "sample", {"amount": Decimal("12345678901234.50"), "date": date(2026, 12, 23)})
        assert live.bodies()[0]["data"] == {"amount": "12345678901234.50", "date": "2026-12-23"}

    @pytest.mark.parametrize(
        "amount, text",
        [
            (Decimal("1200.00").normalize(), "1200"),
            (Decimal("0.00") * Decimal("0.00000001"), "0.0000000000"),
            (Decimal("-1E+3"), "-1000"),
        ],
    )
    def test_no_amount_is_written_with_an_exponent(self, record, live, amount, text):
        """The live app takes plain digits only."""
        document = _store(record, data={"amount": amount})
        assert live.bodies()[0]["data"] == document.data == {"amount": text}

    def test_it_says_where_the_letters_are(self, ws, live, files):
        from plane.utils.documents import DocumentError, render_pdf

        PortalSettings.objects.create(workspace=ws, name="סטודיו")
        live.answer = (422, {"error": "unsupported_characters", "characters": "סט"})
        with pytest.raises(DocumentError) as error:
            render_pdf(ws, "sample", SAMPLE)
        assert str(error.value) == (
            "The PDF can't show these letters in the name of your workspace or portal: ס ט. "
            "Add a logo in the general settings, and it's shown in place of the name."
        )
        # With a logo the name isn't on the page, so the letters are somewhere else
        _stored_logo(ws, files)
        with pytest.raises(DocumentError) as error:
            render_pdf(ws, "sample", SAMPLE)
        assert str(error.value) == "The PDF can't show these letters: ס ט. Change them and try again."

    @pytest.mark.parametrize(
        "answer, text",
        [
            (requests.ConnectionError(), AGAIN),
            (requests.Timeout(), AGAIN),
            ((503, {"error": "busy"}), AGAIN),
            ((500, b"oops"), AGAIN),
            ((401, {"error": "Unauthorized"}), AGAIN),
            ((400, {"error": "invalid_document"}), AGAIN),
            ((404, {"error": "unknown_template"}), AGAIN),
            ((200, b""), AGAIN),
            ((200, b"<html>"), AGAIN),
            (
                (422, {"error": "unsupported_characters", "characters": "שלם"}),
                "The PDF can't show these letters: ש ל ם. Change them and try again.",
            ),
            ((422, {"error": "too_long"}), "This document is too long for one PDF. Split it in two and try again."),
            ((413, {"error": "too_big"}), "This document is too long for one PDF. Split it in two and try again."),
        ],
    )
    def test_errors_can_be_read(self, ws, live, answer, text):
        from plane.utils.documents import DocumentError, render_pdf

        live.answer = answer
        with pytest.raises(DocumentError) as error:
            render_pdf(ws, "sample", SAMPLE)
        assert str(error.value) == text

    def test_a_server_without_the_live_app(self, ws, live, settings):
        from plane.utils.documents import DocumentError, render_pdf

        settings.LIVE_URL = None
        with pytest.raises(DocumentError) as error:
            render_pdf(ws, "sample", SAMPLE)
        assert str(error.value) == ("PDFs aren't set up on this server yet. Ask whoever runs it to set LIVE_BASE_URL.")
        assert live.calls == []

    def test_the_logo_is_shrunk_once(self, ws, live, files):
        from plane.utils.documents import render_pdf

        _stored_logo(ws, files, "first.png")
        render_pdf(ws, "sample", SAMPLE)
        render_pdf(ws, "sample", SAMPLE)
        assert [call["data"] for call in live.logo_calls()] == [b"first.png"]

        _stored_logo(ws, files, "second.png")
        render_pdf(ws, "sample", SAMPLE)
        assert [call["data"] for call in live.logo_calls()] == [b"first.png", b"second.png"]

    @pytest.mark.parametrize(
        "logo_answer, text",
        [
            ((400, {"error": "invalid_logo"}), "We couldn't read your logo. Upload it again in the general settings."),
            ((503, {"error": "busy"}), AGAIN),
            (requests.Timeout(), AGAIN),
        ],
    )
    def test_a_logo_that_fails_stops_the_document(self, ws, live, files, logo_answer, text):
        """It's an invoice or an offer, so it never goes out with something missing."""
        from plane.utils.documents import DocumentError, render_pdf

        _stored_logo(ws, files)
        live.logo_answer = logo_answer
        with pytest.raises(DocumentError) as error:
            render_pdf(ws, "sample", SAMPLE)
        assert str(error.value) == text and live.bodies() == []
        # The next try starts fresh
        live.logo_answer = (200, {"logo": LOGO})
        assert render_pdf(ws, "sample", SAMPLE) == PDF

    def test_a_logo_that_is_gone_from_storage(self, ws, live):
        from plane.utils.documents import DocumentError, render_pdf

        _logo(ws)
        with pytest.raises(DocumentError) as error:
            render_pdf(ws, "sample", SAMPLE)
        assert str(error.value) == "We couldn't read your logo. Upload it again in the general settings."


class TestStoring:
    def test_it_keeps_everything(self, ws, record, live, files):
        _stored_logo(ws, files)
        document = _store(record, sent_by=ws.owner, language="de", filename="Angebot Bäckerei.pdf")

        document = SentDocument.objects.get(pk=document.pk)
        assert (document.workspace, document.record_type, document.record_id) == (ws, "clientcompany", record.id)
        assert (document.version, document.template, document.language) == (1, "sample", "de")
        assert document.data == SAMPLE and document.style["logo"] == LOGO and document.style["name"] == "Northside"
        assert (document.filename, document.sent_by) == ("Angebot Bäckerei.pdf", ws.owner)
        assert document.sha256 == hashlib.sha256(PDF).hexdigest() and document.sent_at
        file = document.file
        assert files.files[file.asset.name] == PDF
        assert file.asset.name.startswith(f"{ws.id}/documents/")
        assert (file.entity_type, file.workspace, file.size) == (SENT_DOCUMENT_ENTITY, ws, len(PDF))
        assert file.is_uploaded and file.project is None and file.created_by is None

    def test_the_language_is_never_forgotten(self, record, live):
        """A German client would get an English invoice, and nobody would see it before it's sent."""
        from plane.utils.documents import store_document

        with pytest.raises(TypeError, match="language"):
            store_document(record, template="sample", data=SAMPLE, filename="Sample.pdf", sent_by=None)

    def test_the_file_has_no_owner_inside_a_request(self, ws, record, live):
        """Older file addresses open a file for whoever made it."""
        with mock.patch("plane.db.models.base.get_current_user", return_value=ws.owner):
            document = _store(record, sent_by=ws.owner)
        assert document.file.created_by is None

    def test_nobody_in_particular_can_send(self, record, live):
        """An invoice can go out by itself in the morning."""
        assert _store(record).sent_by is None

    def test_a_record_can_name_its_kind(self, record, live):
        with mock.patch.object(ClientCompany, "RECORD_TYPE", "client", create=True):
            assert _store(record).record_type == "client"

    def test_a_correction_is_a_new_version(self, ws, record, live, files):
        first = _store(record)
        before = SentDocument.objects.filter(pk=first.pk).values().get()
        live.answer = (200, b"%PDF-1.7 corrected")
        second = _store(record, data={**SAMPLE, "currency": "EUR"})

        assert (first.version, second.version) == (1, 2)
        assert SentDocument.objects.filter(pk=first.pk).values().get() == before
        assert files.files[first.file.asset.name] == PDF
        assert files.files[second.file.asset.name] == b"%PDF-1.7 corrected"
        assert _store(ClientCompany.objects.create(workspace=ws, name="Lumen")).version == 1

    @pytest.mark.parametrize(
        "change",
        [
            {"data": {"currency": "EUR"}}, {"style": {}}, {"filename": "x.pdf"}, {"sha256": "0" * 64}, {"version": 9},
            {"record_id": uuid4()}, {"sent_at": timezone.now()}, {"sent_by": None}, {"language": "de"},
        ],
    )  # fmt: skip
    def test_nothing_changes_a_sent_document(self, ws, record, live, change):
        document = _store(record, sent_by=ws.owner)
        before = SentDocument.objects.filter(pk=document.pk).values().get()
        for name, value in change.items():
            setattr(document, name, value)
        with pytest.raises(ValueError):
            document.save()
        with pytest.raises(ValueError):
            document.save(update_fields=list(change))
        with pytest.raises(ValueError):
            SentDocument.objects.filter(pk=document.pk).update(**change)
        assert SentDocument.objects.filter(pk=document.pk).values().get() == before

    def test_nothing_deletes_a_sent_document(self, record, live):
        document = _store(record)
        for delete in (document.delete, SentDocument.objects.filter(pk=document.pk).delete):
            for kwargs in ({}, {"soft": False}):
                with pytest.raises(ValueError):
                    delete(**kwargs)
        with pytest.raises(RestrictedError):
            document.file.delete(soft=False)
        assert SentDocument.objects.filter(pk=document.pk, file__deleted_at__isnull=True).exists()

    def test_a_new_look_leaves_it_alone(self, team, ws, record, live, files):
        from plane.utils.documents import document_bytes

        _stored_logo(ws, files, "old.png")
        document = _store(record)
        style = document.style
        live.answer, live.logo_answer = (200, b"%PDF-1.7 new look"), (200, {"logo": "data:image/png;base64,bmV3"})
        team.patch(STYLE_URL, {"accent_color": "#aa2200", "footer": "New"}, format="json")
        _stored_logo(ws, files, "new.png")
        ws.logo_asset = None
        ws.save()

        document = SentDocument.objects.get(pk=document.pk)
        assert document.style == style and document.style["logo"] == LOGO
        assert document_bytes(document) == PDF

    def test_deleting_the_workspace_still_works(self, ws, record, live):
        document = _store(record, sent_by=ws.owner)
        soft_delete_related_objects("db", "workspace", ws.pk)
        assert not SentDocument.objects.filter(pk=document.pk).exists()
        assert SentDocument.all_objects.get(pk=document.pk).data == SAMPLE

        Workspace.all_objects.filter(pk=ws.pk).delete()
        assert not SentDocument.all_objects.filter(pk=document.pk).exists()
        assert not FileAsset.all_objects.filter(pk=document.file_id).exists()

    def test_the_bytes_are_checked(self, record, live, files):
        from plane.utils.documents import DocumentError, document_bytes, document_response

        document = _store(record)
        assert document_bytes(document) == PDF
        files.files[document.file.asset.name] = b"%PDF-1.7 something else"
        for read in (document_bytes, document_response):
            with pytest.raises(DocumentError) as error:
                read(document)
            assert str(error.value) == "This file no longer matches what was sent, so we can't show it."

        files.files.clear()
        with pytest.raises(DocumentError) as error:
            document_bytes(document)
        assert str(error.value) == "We couldn't open the PDF just now. Try again in a minute."

    @pytest.mark.parametrize("problem", ["drawing", "upload", "saving", "gone"])
    def test_nothing_is_stored_when_it_fails(self, record, live, files, problem):
        if problem == "drawing":
            live.answer = (503, {"error": "busy"})
        if problem == "upload":
            files.fails = True
        if problem == "gone":
            ClientCompany.all_objects.filter(pk=record.pk).delete()
        saving = mock.patch.object(SentDocument, "save", side_effect=RuntimeError) if problem == "saving" else None
        if saving:
            saving.start()
        try:
            with pytest.raises(Exception) as error:
                _store(record)
        finally:
            if saving:
                saving.stop()
        if problem == "upload":
            assert str(error.value) == "We couldn't save the PDF. Try again in a minute."
        assert not SentDocument.all_objects.exists()
        assert not FileAsset.all_objects.filter(entity_type=SENT_DOCUMENT_ENTITY).exists()
        assert files.files == {}

    def test_sent_document_data(self, ws, record, live):
        from plane.utils.documents import sent_document_data

        document = _store(record, sent_by=ws.owner)
        assert sent_document_data(document) == {
            "id": str(document.id),
            "version": 1,
            "filename": "Sample.pdf",
            "sent_at": document.sent_at,
            "sent_by": "Tess Hill",
        }
        assert sent_document_data(_store(record))["sent_by"] == ""


class TestServing:
    def test_the_headers(self, record, live):
        from plane.utils.documents import document_response

        document = _store(record, filename="Angebot Bäckerei.pdf")
        response = document_response(document)
        assert response.content == PDF
        assert response["Content-Type"] == "application/pdf"
        assert response["X-Content-Type-Options"] == "nosniff"
        assert response["Cache-Control"] == "private, no-store"
        assert response["Content-Disposition"] == "attachment; filename*=utf-8''Angebot%20B%C3%A4ckerei.pdf"
        assert document_response(document, inline=True)["Content-Disposition"].startswith("inline;")

    @pytest.mark.parametrize(
        "filename, stored",
        [
            ('a"; filename="b.exe\r\nSet-Cookie: x=1', 'a"; filename="b.exeSet-Cookie: x=1'),
            ("../../etc/passwd", "--etc-passwd"),
            ("Website / Phase 2.pdf", "Website - Phase 2.pdf"),
            ("", "document.pdf"),
            ("x" * 300 + ".pdf", "x" * 251 + ".pdf"),
        ],
    )
    def test_a_strange_name(self, record, live, filename, stored):
        from plane.utils.documents import document_response

        document = _store(record, filename=filename)
        assert document.filename == stored
        header = document_response(document)["Content-Disposition"]
        assert "\n" not in header and "\r" not in header and header.startswith("attachment;")


class TestPreview:
    def test_it_uses_unsaved_values_and_saves_nothing(self, team, ws, live, files):
        team.patch(STYLE_URL, {"footer": "Saved", "font": "source_serif"}, format="json")
        _stored_logo(ws, files)
        before = DocumentStyle.objects.values().get()

        response = team.post(
            PREVIEW_URL, {"accent_color": "#aa2200", "footer": "Not saved", "language": "de"}, format="json"
        )

        assert response.status_code == 200 and response.content == PDF
        assert response["Content-Type"] == "application/pdf"
        assert response["Cache-Control"] == "private, no-store"
        [body] = live.bodies()
        assert (body["template"], body["language"]) == ("sample", "de")
        assert set(body["data"]) == {"date", "currency"}
        look = body["style"]
        assert (look["accent_color"], look["footer"], look["font"]) == ("#aa2200", "Not saved", "source_serif")
        assert look["logo"] == LOGO
        assert DocumentStyle.objects.values().get() == before
        assert not SentDocument.objects.exists()

    def test_no_own_color_shows_the_portals(self, team, ws, live):
        team.patch(STYLE_URL, {"accent_color": "#aa2200"}, format="json")
        PortalSettings.objects.create(workspace=ws, accent_color="#0f766e")
        assert team.post(PREVIEW_URL, {"accent_color": ""}, format="json").status_code == 200
        assert live.bodies()[0]["style"]["accent_color"] == "#0f766e"

    @pytest.mark.parametrize("language", [None, 5, "", "x" * 50, ["de"]])
    def test_a_strange_language_becomes_english(self, team, live, language):
        assert team.post(PREVIEW_URL, {"language": language}, format="json").status_code == 200
        assert live.bodies()[0]["language"] == "en"

    def test_it_shows_the_currency_of_the_workspace(self, team, ws, live):
        ws.currency = "EUR"
        ws.save()
        team.post(PREVIEW_URL, {}, format="json")
        assert live.bodies()[0]["data"]["currency"] == "EUR"

    def test_nobody_fills_the_queue_for_everyone(self, team, ws, other, live):
        """All workspaces share it, so one person gets a limited number a minute."""
        statuses = [team.post(PREVIEW_URL, {}, format="json").status_code for _ in range(31)]
        assert statuses == [200] * 30 + [429]
        # Saving and other people go on
        assert team.patch(STYLE_URL, {"footer": "Straße 1"}, format="json").status_code == 200
        theirs = PREVIEW_URL.replace("northside", "southside")
        assert _client(other.owner).post(theirs, {}, format="json").status_code == 200

    def test_when_it_cannot_be_drawn(self, team, live):
        live.answer = (503, {"error": "busy"})
        response = team.post(PREVIEW_URL, {}, format="json")
        assert response.status_code == 503 and response.json() == {"error": AGAIN}

    def test_two_workspaces(self, other, team, live, files):
        _stored_logo(other, files)
        _client(other.owner).patch(
            STYLE_URL.replace("northside", "southside"), {"footer": "Secret Street 9"}, format="json"
        )
        team.post(PREVIEW_URL, {}, format="json")
        assert "Secret" not in json.dumps(live.bodies()) and live.bodies()[0]["style"]["logo"] == ""


@pytest.mark.django_db(transaction=True)
class TestSendingAtTheSameMoment:
    def test_every_version_gets_its_own_number(self, record, live, files):
        start, errors = Barrier(5), []

        def send():
            try:
                start.wait()
                _store(record)
            except BaseException as e:
                errors.append(e)
            finally:
                connection.close()

        threads = [Thread(target=send) for _ in range(5)]
        for thread in threads:
            thread.start()
        for thread in threads:
            thread.join()

        assert errors == []
        assert sorted(SentDocument.objects.values_list("version", flat=True)) == [1, 2, 3, 4, 5]
        assert len(files.files) == 5
