# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""What a client gets of their invoices: in the portal, and with the link from the email."""

import json
import logging
from unittest import mock
from uuid import uuid4

import pytest
from django.core import mail
from django.core.cache.backends.locmem import LocMemCache
from django.db import connection
from django.test.utils import CaptureQueriesContext
from django.utils import timezone
from rest_framework.test import APIClient
from rest_framework.throttling import SimpleRateThrottle

from plane.bgtasks.notify_task import send_record_emails
from plane.db.models import (
    ClientCompany,
    FileAsset,
    Invoice,
    InvoiceQuestion,
    Notification,
    RecordActivity,
)
from plane.tests.contract.app.billing.conftest import HOUR, IBAN, sending, sent, with_details
from plane.tests.contract.app.billing.test_budget_invoiced import HOURS, Books
from plane.tests.contract.app.billing.test_credit_notes import credited, fix
from plane.tests.contract.app.billing.test_drafts import change, get, make, pick
from plane.tests.contract.app.budget.test_portal_budget import Client
from plane.tests.factories import UserFactory, WorkspaceFactory
from plane.utils.modules import turn_off

pytestmark = [pytest.mark.contract, pytest.mark.django_db]

ROW = {
    *("id", "kind", "number", "date", "due_date", "currency", "total", "still_to_pay", "state", "is_overdue"),
    *("company_name", "corrects_number", "on_its_way", "is_on_hold"),
}
PAGE = ROW | {"content", "style", "credit_notes", "can_ask"}
CONTENT = {
    *("kind", "number", "date", "due_date", "language", "currency", "seller", "buyer", "reference", "po_number"),
    *("note", "period", "corrects", "lines", "subtotal", "taxes", "total", "files", "hours"),
}
LINE = {"text", "minutes", "quantity", "unit", "price", "discount", "tax_percent", "amount"}
GONE = "This link doesn't work anymore. Ask for a new one."
ASKED = {"name": "Ada Lum", "email": "ada@bakery.test", "text": "What's <b>Design</b>?"}


@pytest.fixture(autouse=True)
def _own_throttles(monkeypatch):
    monkeypatch.setattr(SimpleRateThrottle, "cache", LocMemCache(f"throttle-{uuid4().hex}", {}))


@pytest.fixture(autouse=True)
def file_links():
    with mock.patch("plane.app.views.billing.file.S3Storage") as storage:
        storage.return_value.generate_presigned_url.return_value = "https://files.test/terms"
        storage.return_value.generate_presigned_post.return_value = {"url": "https://files.test", "fields": {}}
        yield storage.return_value


@pytest.fixture
def books(admin, item):
    return Books(admin, item)


@pytest.fixture
def invoice(books, admin, bakery, ready):
    books.budget(HOURS, name="Secret budget").work(10 * HOUR)
    return sent(admin, make(admin, bakery, pick(books)))


@pytest.fixture
def cleo(contact, bakery):
    return contact(bakery, handles_invoices=True)


@pytest.fixture
def lumen(admin, make_client, make_project, make_item, ready):
    """Another client, with an invoice of their own."""
    client = make_client("Lumen", project := make_project("LUM"))
    with_details(client)
    books = Books(admin, make_item(project, client))
    books.budget(HOURS).work(HOUR)
    client.sent = sent(admin, make(admin, client, pick(books)))
    return client


def token_of(invoice):
    return Invoice.objects.get(pk=invoice["id"]).link_token


def follow_link(token, path="", method="get", data=None, slug="northside", user=None):
    client = APIClient()
    if user:
        client.force_authenticate(user=user)
    headers = {} if token is None else {"HTTP_X_INVOICE_LINK": token}
    return getattr(client, method)(f"/api/portal/{slug}/invoice-link/{path}", data, format="json", **headers)


def attach(invoice, ws):
    return FileAsset.objects.create(
        **{"workspace": ws, "attributes": {"name": "Terms.pdf", "type": "application/pdf"}, "size": 10},
        **{"asset": f"{uuid4().hex}-terms.pdf", "is_uploaded": True, "entity_type": "PRIVATE_INVOICE_FILE"},
        entity_identifier=invoice["id"],
    )


def every_call(client, invoice, file_id):
    """Each way to reach one invoice, and what it answers."""
    base = f"invoices/{invoice['id']}/"
    calls = [
        ("get", base, None),
        ("get", f"{base}pdf/", None),
        ("get", f"{base}files/{file_id}/", None),
        ("post", f"{base}opened/", None),
        ("post", f"{base}questions/", {"text": "Hello?"}),
    ]
    return [client.call(*call).status_code for call in calls]


class TestWho:
    def test_two_clients(self, invoice, lumen, cleo, contact, ws):
        theirs, ours = contact(lumen, handles_invoices=True), invoice
        file_id = attach(ours, ws).id
        assert every_call(cleo, ours, file_id) == [200, 200, 200, 204, 201]
        assert every_call(theirs, ours, file_id) == [404] * 5
        [row] = theirs.ok("get", "invoices/")["results"]
        assert (row["id"], row["company_name"]) == (lumen.sent["id"], "Lumen")
        # A file of ours doesn't open through theirs either
        assert theirs.call("get", f"invoices/{lumen.sent['id']}/files/{file_id}/").status_code == 404
        assert InvoiceQuestion.objects.count() == 1

    def test_contact_at_two_clients(self, invoice, lumen, contact, bakery):
        cleo = contact(bakery, lumen)
        cleo.user.client_contacts.filter(company=bakery).update(handles_invoices=True)
        found = cleo.ok("get", "invoices/")
        assert ([row["id"] for row in found["results"]], found["total"]) == ([invoice["id"]], 1)
        assert every_call(cleo, lumen.sent, uuid4()) == [404] * 5

    def test_a_contact_who_does_not_handle_invoices(self, invoice, contact, bakery):
        nora = contact(bakery)
        assert nora.ok("get", "invoices/") == {"results": [], "total": 0}
        assert every_call(nora, invoice, uuid4()) == [404] * 5
        assert "invoices" not in nora.ok("get", "")["sections"]

    def test_the_menu(self, books, admin, bakery, ready, cleo):
        books.budget(HOURS).work(HOUR)
        draft = make(admin, bakery, pick(books))
        assert "invoices" not in cleo.ok("get", "")["sections"]
        sent(admin, draft)
        assert "invoices" in cleo.ok("get", "")["sections"]

    def test_not_a_client(self, invoice, person, admin):
        for someone in (admin.user, person(role=5).user, UserFactory()):
            assert Client(someone).call("get", "invoices/").status_code == 404
            assert Client(someone).call("get", f"invoices/{invoice['id']}/").status_code == 404
        assert APIClient().get("/api/portal/northside/invoices/").status_code == 401

    def test_drafts_and_scheduled_never_show(self, books, admin, bakery, ready, cleo):
        books.budget(HOURS).work(HOUR)
        draft = make(admin, bakery, pick(books))
        assert token_of(draft) is None
        for _ in range(2):
            assert cleo.ok("get", "invoices/")["total"] == 0
            assert every_call(cleo, draft, uuid4()) == [404] * 5
            answer = sending(admin, draft, send_on="2027-01-04")
            draft = answer.data if answer.status_code == 200 else draft
        assert Invoice.objects.get().state == "scheduled"

    def test_an_archived_client(self, invoice, cleo, bakery):
        ClientCompany.objects.filter(pk=bakery.pk).update(archived_at=timezone.now())
        assert cleo.call("get", "invoices/").status_code == 404
        # They may still have to pay
        assert follow_link(token_of(invoice)).status_code == 200


class TestWhatTheyRead:
    def test_only_named_fields_leave(self, books, admin, bakery, ready, cleo, ws):
        books.budget(HOURS, name="Secret budget").work(10 * HOUR)
        draft = make(admin, bakery, pick(books))
        fields = {"reference": "R-1", "po_number": "PO-1", "note": "Thanks", "shows_hours": False}
        draft = change(admin, draft, **fields)
        draft = change(admin, draft, f"lines/{draft['lines'][0]['id']}/", amount="900", discount="10")
        invoice = sent(admin, draft)
        page = cleo.ok("get", f"invoices/{invoice['id']}/")
        assert (set(page), set(page["content"]), set(page["content"]["lines"][0])) == (PAGE, CONTENT, LINE)
        [row] = cleo.ok("get", "invoices/")["results"]
        assert row == {key: page[key] for key in ROW} | {"can_pay": False}
        assert set(page["style"]) == {"name", "logo", "accent_color", "font", "footer"}
        assert page["content"]["seller"]["bank"]["iban"] == IBAN
        text = json.dumps([page, row, follow_link(token_of(invoice)).data], default=str)
        for secret in ("Tess", "Hill", "Secret budget", "1000.00", "usual", "owner", "send_plan", "link", "Lumen"):
            assert secret not in text, secret

    def test_a_row(self, invoice, cleo, admin, clock):
        [row] = cleo.ok("get", "invoices/?due=true")["results"]
        assert row == {
            **{"id": invoice["id"], "kind": "invoice", "number": "INV-0001", "date": "2026-12-22"},
            **{"due_date": "2027-01-21", "currency": "USD", "total": "1000.00", "still_to_pay": "1000.00"},
            **{"state": "to_pay", "is_overdue": False, "company_name": "Bakery", "corrects_number": None},
            **{"on_its_way": None, "is_on_hold": False},
            # Nobody connected an account to pay to
            "can_pay": False,
        }
        clock("2027-01-22T10:00")
        assert cleo.ok("get", "invoices/")["results"][0]["is_overdue"] is True
        note = credited(admin, invoice, "200")
        rows = {row["number"]: row for row in cleo.ok("get", "invoices/")["results"]}
        assert rows["INV-0001"]["still_to_pay"] == "800.00"
        first = rows[note["number"]]
        assert (first["corrects_number"], first["total"], first["still_to_pay"]) == ("INV-0001", "-200.00", None)
        assert (first["state"], first["is_overdue"]) == (None, False)
        page = cleo.ok("get", f"invoices/{invoice['id']}/")
        assert page["credit_notes"] == [
            {"id": note["id"], "number": note["number"], "date": "2027-01-22", "total": "-200.00"}
        ]
        # Only what's still to pay, and never a credit note
        assert [row["number"] for row in cleo.ok("get", "invoices/?due=true")["results"]] == ["INV-0001"]
        credited(admin, invoice, "800")
        assert cleo.ok("get", "invoices/?due=true") == {"results": [], "total": 0}

    def test_a_draft_credit_note_stays_with_the_team(self, invoice, admin, cleo):
        fix(admin, invoice)
        assert cleo.ok("get", "invoices/")["total"] == 1
        assert cleo.ok("get", f"invoices/{invoice['id']}/")["credit_notes"] == []

    def test_the_list_in_pages(self, books, admin, bakery, ready, cleo):
        books.budget(HOURS)
        for _ in range(3):
            books.work(HOUR)
            sent(admin, make(admin, bakery, pick(books)))
        found = cleo.ok("get", "invoices/?limit=2&offset=1")
        assert ([row["number"] for row in found["results"]], found["total"]) == (["INV-0002", "INV-0001"], 3)
        counts = []
        for limit in (1, 3):
            with CaptureQueriesContext(connection) as queries:
                cleo.ok("get", f"invoices/?limit={limit}")
            counts.append(len(queries))
        assert counts[0] == counts[1]

    def test_the_file(self, invoice, cleo, ws, file_links):
        asset = attach(invoice, ws)
        answer = cleo.ok("get", f"invoices/{invoice['id']}/files/{asset.id}/")
        assert answer == {"url": "https://files.test/terms"}
        assert file_links.generate_presigned_url.call_args.kwargs["expiration"] == 60
        assert follow_link(token_of(invoice), f"files/{asset.id}/").data == answer

    def test_the_pdf(self, invoice, cleo):
        response = cleo.call("get", f"invoices/{invoice['id']}/pdf/")
        assert response.content.startswith(b"%PDF") and "INV-0001.pdf" in response["Content-Disposition"]
        assert follow_link(token_of(invoice), "pdf/").content == response.content


class TestTheLink:
    def test_the_link(self, invoice, admin):
        token = token_of(invoice)
        response = follow_link(token)
        assert (response.status_code, response.data["number"]) == (200, "INV-0001")
        for path in ("", "pdf/"):
            found = follow_link(token, path)
            assert (found["Cache-Control"], found["X-Robots-Tag"]) == ("no-store", "noindex")
        WorkspaceFactory(name="Elsewhere", slug="elsewhere", owner=UserFactory())
        wrong = ("a" if token[-1] != "a" else "b", token[:-1])
        tries = [follow_link(value) for value in (wrong[1] + wrong[0], "", None, "x\u00e9y", "x" * 5000)]
        tries.append(follow_link(token, slug="elsewhere"))
        admin.ok("post", f"invoices/{invoice['id']}/link/")
        tries.append(follow_link(token))
        for found in tries:
            assert (found.status_code, found.data["error"]) == (404, GONE)
            assert (found["Cache-Control"], found["X-Robots-Tag"]) == ("no-store", "noindex")
        assert follow_link(token_of(invoice)).status_code == 200

    def test_every_call_needs_it(self, invoice, ws):
        file_id = attach(invoice, ws).id
        calls = [
            ("get", ""),
            ("get", "pdf/"),
            ("get", f"files/{file_id}/"),
            ("post", "opened/"),
            ("post", "questions/"),
        ]
        for method, path in calls:
            assert follow_link("wrong", path, method, ASKED).status_code == 404
        assert not InvoiceQuestion.objects.exists()

    def test_the_link_shows_this_invoice_only(self, invoice, admin, lumen, ws):
        note = credited(admin, invoice, "200")
        page = follow_link(token_of(invoice)).data
        assert set(page) == PAGE - {"id"}
        assert page["credit_notes"] == [{"number": note["number"], "date": "2026-12-22", "total": "-200.00"}]
        assert note["id"] not in json.dumps(page, default=str)
        assert APIClient().get(f"/api/portal/northside/invoices/{note['id']}/").status_code == 401
        theirs = attach(lumen.sent, ws)
        assert follow_link(token_of(invoice), f"files/{theirs.id}/").status_code == 404

    def test_the_token_is_in_no_log(self, invoice, caplog):
        token = token_of(invoice)
        with caplog.at_level(logging.DEBUG):
            follow_link(token)
            follow_link(token, "opened/", "post")
        assert "invoice-link/" in caplog.text and token not in caplog.text

    def test_api_key_logs_leave_it_out(self, rf):
        from plane.middleware.logger import APITokenLogMiddleware

        request = rf.get("/", HTTP_X_INVOICE_LINK="very-secret")
        assert "very-secret" not in APITokenLogMiddleware(None)._redacted_headers(request)

    def test_too_many_tries(self, invoice):
        with mock.patch("plane.throttles.invoice.InvoiceLinkThrottle.get_rate", return_value="3/minute"):
            codes = [follow_link("wrong").status_code for _ in range(4)]
        assert codes == [404, 404, 404, 429]


class TestOpened:
    def opened(self, invoice):
        return Invoice.objects.get(pk=invoice["id"]).first_opened_at

    def test_only_reading_is_not_opening(self, invoice, cleo):
        token = token_of(invoice)
        for path in ("", "pdf/"):
            follow_link(token, path)
            cleo.call("get", f"invoices/{invoice['id']}/{path}")
        assert self.opened(invoice) is None

    def test_once(self, invoice, cleo, admin):
        assert follow_link(token_of(invoice), "opened/", "post").status_code == 204
        first = self.opened(invoice)
        assert first
        cleo.ok("post", f"invoices/{invoice['id']}/opened/")
        assert self.opened(invoice) == first
        assert RecordActivity.objects.filter(record_id=invoice["id"], verb="opened").count() == 1
        assert get(admin, invoice)["opened_at"] == first

    def test_our_own_visits_do_not_count(self, invoice, admin, person, bakery):
        for someone in (admin, person(), person(role=5)):
            answer = follow_link(token_of(invoice), "opened/", "post", user=someone.user)
            assert answer.status_code == 204
        preview = Client(admin.user).call("post", f"invoices/{invoice['id']}/opened/?preview={bakery.id}")
        assert preview.status_code == 403
        assert self.opened(invoice) is None

    def test_a_contact_with_the_link(self, invoice, cleo):
        follow_link(token_of(invoice), "opened/", "post", user=cleo.user)
        assert self.opened(invoice)


class TestQuestions:
    def test_from_the_portal(self, invoice, cleo, admin, django_capture_on_commit_callbacks, monkeypatch):
        monkeypatch.setattr(send_record_emails, "delay", send_record_emails)
        with django_capture_on_commit_callbacks(execute=True):
            answer = cleo.call("post", f"invoices/{invoice['id']}/questions/", {"text": ASKED["text"]})
        assert answer.status_code == 201
        note = Notification.objects.get(sender="module:billing")
        assert (note.receiver, note.title) == (admin.user, "invoices.notify.question")
        assert note.data["params"] == {"number": "INV-0001", "name": "Cleo Park"}
        assert note.data["url"] == f"/northside/invoices/{invoice['id']}/"
        [message] = mail.outbox
        assert message.to == [admin.user.email]
        assert "What's <b>Design</b>?" in message.body
        html = message.alternatives[0][0]
        assert "<b>Design</b>" not in html and "&lt;b&gt;Design&lt;/b&gt;" in html
        [question] = get(admin, invoice)["questions"]
        assert (question["name"], question["email"], question["text"]) == ("Cleo Park", cleo.user.email, ASKED["text"])

    def test_from_the_link(self, invoice, admin):
        token = token_of(invoice)
        assert follow_link(token, "questions/", "post", ASKED).status_code == 201
        [question] = get(admin, invoice)["questions"]
        assert {key: question[key] for key in ASKED} == ASKED
        for fields, field in (
            ({"text": "  "}, "text"),
            ({"text": "x" * 2001}, "text"),
            ({"email": "nope"}, "email"),
            ({"email": ""}, "email"),
            ({"name": "x" * 256}, "name"),
        ):
            answer = follow_link(token, "questions/", "post", {**ASKED, **fields})
            assert (answer.status_code, answer.data["field"]) == (400, field)
        assert InvoiceQuestion.objects.count() == 1

    def test_not_too_many(self, invoice, lumen, cleo):
        token = token_of(invoice)
        codes = [follow_link(token, "questions/", "post", ASKED).status_code for _ in range(6)]
        assert codes == [201] * 5 + [429]
        # Another invoice, and someone who signed in, aren't held up by it
        assert follow_link(token_of(lumen.sent), "questions/", "post", ASKED).status_code == 201
        path = f"invoices/{invoice['id']}/questions/"
        assert [cleo.call("post", path, {"text": "Hi"}).status_code for _ in range(6)] == [201] * 5 + [429]

    def test_without_an_owner(self, invoice, admin, person, cleo):
        money = person(money="all")
        person(money="own")
        person()
        Invoice.objects.filter(pk=invoice["id"]).update(owner=None)
        cleo.ok("post", f"invoices/{invoice['id']}/questions/", {"text": "Hi"})
        told = set(Notification.objects.values_list("receiver_id", flat=True))
        assert told == {admin.user.id, money.user.id}

    def test_an_owner_who_cannot_open_it(self, invoice, admin, person, cleo):
        omar = person(money="none")
        Invoice.objects.filter(pk=invoice["id"]).update(owner=omar.user)
        cleo.ok("post", f"invoices/{invoice['id']}/questions/", {"text": "Hi"})
        assert set(Notification.objects.values_list("receiver_id", flat=True)) == {admin.user.id}

    def test_only_who_reads_the_invoice_reads_it(self, invoice, person, cleo):
        cleo.ok("post", f"invoices/{invoice['id']}/questions/", {"text": "Hi"})
        assert person(money="own").call("get", f"invoices/{invoice['id']}/").status_code == 404


class TestPreviewAndModule:
    def test_preview_changes_nothing(self, invoice, admin, bakery, lumen):
        preview, mark = Client(admin.user), f"?preview={bakery.id}"
        assert "invoices" in preview.ok("get", mark)["sections"]
        [row] = preview.ok("get", f"invoices/{mark}")["results"]
        assert row["id"] == invoice["id"]
        page = preview.ok("get", f"invoices/{invoice['id']}/{mark}")
        assert page["can_ask"] is False
        for path, data in (("opened/", None), ("questions/", {"text": "Hi"})):
            answer = preview.call("post", f"invoices/{invoice['id']}/{path}{mark}", data)
            assert answer.status_code == 403
        assert preview.call("get", f"invoices/{lumen.sent['id']}/{mark}").status_code == 404
        assert not InvoiceQuestion.objects.exists()

    def test_it_works_with_billing_off(self, invoice, admin, cleo, ws):
        turn_off(ws, "billing")
        assert admin.call("get", f"invoices/{invoice['id']}/").status_code == 404
        token = token_of(invoice)
        assert "invoices" in cleo.ok("get", "")["sections"]
        assert cleo.ok("get", "invoices/")["total"] == 1
        for page in (cleo.ok("get", f"invoices/{invoice['id']}/"), follow_link(token).data):
            # Nobody at the team would hear about it
            assert (page["number"], page["can_ask"]) == ("INV-0001", False)
        assert follow_link(token, "pdf/").status_code == 200
        asked = follow_link(token, "questions/", "post", ASKED)
        assert (asked.status_code, asked.data["code"]) == (409, "closed")
        assert not InvoiceQuestion.objects.exists()
