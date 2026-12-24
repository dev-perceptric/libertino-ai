# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""What a client reads of the reports about them. Every answer is checked key by key."""

import json
from unittest import mock

import pytest

from plane.bgtasks.client_report_task import store_client_report
from plane.db.models import ClientCompanyProject, ClientContact, ClientReport, PageShare
from plane.tests.contract.app.budget.test_portal_budget import Client
from plane.tests.contract.app.reporting.conftest import publish, set_money
from plane.tests.contract.app.test_shared_pages_app import _page
from plane.utils.documents import document_bytes
from plane.utils.modules import turn_off

pytestmark = [pytest.mark.contract, pytest.mark.django_db]

SECRETS = ("4840", "4000", "6000", "INV-", "USD", "Invoice")


@pytest.fixture
def send(admin, on_its_way):
    """Publish it, and store both files."""

    def go(report):
        report = admin.ok("get", f"client-reports/{report['id']}/")
        answer = publish(admin, report)
        assert answer.status_code == 200, answer.data
        store_client_report(report["id"])
        return answer.data

    return go


@pytest.fixture
def report(december, make_report, send):
    return send(make_report())


@pytest.fixture
def lumen(make_client, web, share):
    """A second client in the same project."""
    lumen = make_client("Lumen", web)
    share(lumen, web, "Lamp shop", "completed", "2026-12-10T10:00:00Z")
    return lumen


class TestTwoClients:
    def test_each_reads_their_own(self, december, report, lumen, contact, make_report, send):
        theirs, lou = send(make_report(client=lumen)), contact(lumen, name="Lou", handles_invoices=True)
        for who, own, other in ((december.cleo, report, theirs), (lou, theirs, report)):
            assert [row["id"] for row in who.ok("get", "reports/")["results"]] == [own["id"]]
            for path in ("", "pdf/"):
                assert who.call("get", f"reports/{own['id']}/{path}").status_code == 200
                assert who.call("get", f"reports/{other['id']}/{path}").status_code == 404
        assert "Lamp" not in json.dumps(december.cleo.ok("get", f"reports/{report['id']}/"), default=str)

    def test_someone_at_two_clients(self, bakery, december, report, lumen, make_report, send):
        """They handle invoices at the bakery only, so Lumen's report comes without amounts."""
        theirs = send(make_report(client=lumen))
        extra = {"user": december.cleo.user, "invited_at": "2026-12-01T10:00:00Z", "handles_invoices": False}
        ClientContact.objects.create(company=lumen, email="cleo@lumen.test", **extra)
        assert "4840.00" in json.dumps(december.cleo.ok("get", f"reports/{report['id']}/"), default=str)
        stored = ClientReport.objects.get(pk=theirs["id"])
        assert december.cleo.ok("get", f"reports/{theirs['id']}/")["content"] == stored.plain_content
        assert {row["company_name"] for row in december.cleo.ok("get", "reports/")["results"]} == {"Bakery", "Lumen"}

    def test_the_other_workspace(self, december, report, other_ws):
        elsewhere = Client(december.cleo.user)
        elsewhere.base = "/api/portal/southside"
        assert elsewhere.call("get", f"reports/{report['id']}/").status_code == 404

    def test_their_access_ended(self, bakery, december, report):
        ClientContact.objects.filter(user=december.dana.user).update(invited_at=None)
        assert december.dana.call("get", f"reports/{report['id']}/").status_code == 404
        # Published stays, also when the project isn't theirs anymore
        ClientCompanyProject.objects.all().delete()
        assert december.cleo.call("get", f"reports/{report['id']}/").status_code == 200


class TestWhichCopy:
    def test_who_gets_which(self, december, report, live):
        row = ClientReport.objects.get()
        cleo, dana, path = december.cleo, december.dana, f"reports/{report['id']}/"
        assert cleo.ok("get", path)["content"] == row.content
        assert dana.ok("get", path)["content"] == row.plain_content
        for page in ("reports/", path):
            text = dana.call("get", page).content.decode()
            assert not any(secret in text for secret in SECRETS)
        assert cleo.call("get", f"{path}pdf/").status_code == 200
        full, plain = row.document, row.plain_document
        with mock.patch("plane.utils.documents.document_bytes", wraps=document_bytes) as opened:
            for who in (cleo, dana):
                assert who.call("get", f"{path}pdf/").status_code == 200
        assert [call.args[0].id for call in opened.call_args_list] == [full.id, plain.id]
        # Someone else handles them from now on
        ClientContact.objects.filter(user=cleo.user).update(handles_invoices=False)
        assert cleo.ok("get", path)["content"] == row.plain_content

    def test_only_named_fields_leave(self, december, report):
        listed = december.cleo.ok("get", "reports/")
        assert (set(listed), listed["total"]) == ({"results", "total"}, 1)
        assert set(listed["results"][0]) == {
            *("id", "company_name", "first_day", "last_day", "version", "published_at", "published_by")
        }
        page = december.cleo.ok("get", f"reports/{report['id']}/")
        assert set(page) == {"id", "version", "published_at", "published_by", "newer_id", "has_pdf", "content"}
        assert set(page["content"]) == {"agency", "client", "first_day", "last_day", "text", "parts"}
        assert page["published_by"] == "Tess Hill"
        text = json.dumps([listed, page], default=str)
        for word in ("budget_ids", "owner", "hidden", "edit", "seen", "waiting", "is_whole"):
            assert f'"{word}' not in text, word


class TestWhatShows:
    def test_drafts_never_show(self, december, make_report, on_its_way):
        report = make_report()
        for path in (f"reports/{report['id']}/", f"reports/{report['id']}/pdf/"):
            assert december.cleo.call("get", path).status_code == 404
        assert december.cleo.ok("get", "reports/") == {"results": [], "total": 0}
        assert "documents" not in december.cleo.ok("get", "")["sections"]

    def test_versions(self, admin, december, report, send):
        new = admin.ok("post", f"client-reports/{report['id']}/correct/")
        page = f"reports/{report['id']}/"
        assert december.cleo.ok("get", page)["newer_id"] is None
        assert [row["id"] for row in december.cleo.ok("get", "reports/")["results"]] == [report["id"]]
        send(new)
        assert december.cleo.ok("get", page)["newer_id"] == new["id"]
        [row] = december.cleo.ok("get", "reports/")["results"]
        assert (row["id"], row["version"]) == (new["id"], 2)
        third = send(admin.ok("post", f"client-reports/{new['id']}/correct/"))
        # The newest one, however many there were in between
        assert december.cleo.ok("get", page)["newer_id"] == third["id"]

    def test_preview_reads_and_never_writes(self, admin, person, bakery, december, report):
        page, query = f"reports/{report['id']}/", f"?preview={bakery.id}"
        tess = Client(admin.user)
        before = list(ClientReport.objects.values())
        assert "4840.00" in json.dumps(tess.ok("get", f"{page}{query}"), default=str)
        assert tess.call("get", f"{page}pdf/{query}").status_code == 200
        assert tess.call("post", f"{page}{query}").status_code in (403, 405)
        assert list(ClientReport.objects.values()) == before
        member = person()
        set_money(member, "all")
        assert Client(member.user).call("get", f"{page}{query}").status_code == 404

    def test_it_works_with_reports_off(self, ws, december, report):
        turn_off(ws, "reports")
        assert december.cleo.ok("get", "reports/")["total"] == 1
        assert december.cleo.call("get", f"reports/{report['id']}/pdf/").status_code == 200

    def test_the_menu(self, web, december, report, lumen, contact, bakery):
        assert december.dana.ok("get", "")["sections"].count("documents") == 1
        assert "documents" not in contact(lumen, name="Lou").ok("get", "")["sections"]
        PageShare.objects.create(project=web, page=_page(web), company=bakery)
        assert december.dana.ok("get", "")["sections"].count("documents") == 1

    def test_no_pdf_yet(self, december, make_report, admin, on_its_way):
        report = make_report()
        publish(admin, report)
        assert december.cleo.ok("get", f"reports/{report['id']}/")["has_pdf"] is False
        answer = december.cleo.call("get", f"reports/{report['id']}/pdf/")
        assert (answer.status_code, answer.data["error"]) == (
            409,
            "The PDF is still being made. Try again in a minute.",
        )
