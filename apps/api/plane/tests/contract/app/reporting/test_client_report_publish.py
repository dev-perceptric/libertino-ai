# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Publishing a report: two copies that never change, two PDFs, and one email to everyone at the client."""

import json
from datetime import date
from threading import Thread
from unittest import mock

import pytest
from django.core import mail
from django.db import connection

from plane.bgtasks.client_report_task import send_client_report, store_client_report
from plane.db.models import (
    Budget,
    ClientCompany,
    ClientContact,
    ClientReport,
    Issue,
    Notification,
    PortalSettings,
    RecordActivity,
    SentDocument,
)
from plane.tests.contract.app.budget.test_money_access import MONEY_FIELDS, _fields
from plane.tests.contract.app.reporting.conftest import publish
from plane.tests.contract.app.test_document_app import PDF

pytestmark = [pytest.mark.contract, pytest.mark.django_db]

REPORTS = "client-reports/"
UNSUPPORTED = (422, {"error": "unsupported_characters", "characters": ["\U0001f600"]})


@pytest.fixture
def report(december, make_report, on_its_way):
    return make_report()


def published(who, report, **data):
    answer = publish(who, report, **data)
    assert answer.status_code == 200, answer.data
    return answer.data


def stored(report):
    return ClientReport.objects.get(pk=report["id"])


class TestTheTwoCopies:
    def test_the_plain_copy_has_no_amount(self, admin, report, live):
        published(admin, report)
        store_client_report(report["id"])
        row = stored(report)
        full, plain = live.bodies()
        # Some parts are about the day it went out, so the PDF says which day that was
        made = {"as_of": "2026-12-31"}
        assert (full["data"], plain["data"]) == ({**row.content, **made}, {**row.plain_content, **made})
        for copy in (row.plain_content, plain["data"]):
            assert not _fields(copy) & {*MONEY_FIELDS, "money", "currency", "invoices"}
            text = json.dumps(copy)
            for secret in ("4840", "4000", "6000", "1000", "INV-", "USD", "Invoice", "is_hidden"):
                assert secret not in text, secret
        assert [part["key"] for part in row.plain_content["parts"]] == [
            *("done", "coming", "milestones", "reviews", "hours")
        ]
        assert row.content["parts"][-1]["items"][0]["total"] == "4840.00"

    def test_hidden_things_are_in_neither(self, admin, report):
        logo = next(part for part in report["content"]["parts"] if part["key"] == "reviews")["items"][0]["id"]
        parts = [{**part, "is_hidden": part["key"] == "coming"} for part in report["parts"]]
        data = {"edit": 1, "parts": parts, "hidden": [f"reviews:{logo}"], "text": "Hello Bakery"}
        published(admin, admin.ok("patch", f"{REPORTS}{report['id']}/", data))
        row = stored(report)
        for copy in (row.content, row.plain_content):
            text = json.dumps(copy)
            # The last thing in a part takes the part along
            assert not any(word in text for word in ("Shop page", "Logo", "reviews", "hidden", "waiting"))
            assert copy["text"] == "Hello Bakery"

    def test_frozen(self, admin, december, report, live, files):
        answer = published(admin, report)
        store_client_report(report["id"])
        before = admin.ok("get", f"{REPORTS}{report['id']}/")
        assert (before["content"], before["state"], before["has_pdf"]) == (answer["content"], "published", True)
        pdf = admin.call("get", f"{REPORTS}{report['id']}/pdf/?copy=full").content
        live.answer = (200, PDF + b"another look")
        Issue.objects.update(name="Renamed")
        ClientCompany.objects.update(name="Bakery and Sons")
        Budget.objects.update(client_sees="nothing", name="Other")
        type(december.invoice).objects.filter(pk=december.invoice.pk).update(state="credited")
        PortalSettings.objects.create(workspace=december.homepage.workspace, name="New name", accent_color="#ff0000")
        after = admin.ok("get", f"{REPORTS}{report['id']}/")
        assert after["content"] == before["content"]
        assert admin.call("get", f"{REPORTS}{report['id']}/pdf/?copy=full").content == pdf


class TestPublishing:
    def test_it_says_who_and_when(self, admin, december, report, on_its_way, django_capture_on_commit_callbacks):
        with django_capture_on_commit_callbacks(execute=True):
            answer = published(admin, report)
        assert answer["published_by"] == {"id": str(admin.user.id), "name": "Tess Hill"}
        assert (answer["state"], answer["published_at"].date(), answer["seen"], answer["has_pdf"]) == (
            *("published", date(2026, 12, 31), ""),
            False,
        )
        assert on_its_way == [report["id"]]
        verbs = RecordActivity.objects.filter(record_type="client_report").order_by("-created_at")
        assert list(verbs.values_list("verb", flat=True)) == ["published", "created"]

    def test_changed_while_writing(self, admin, december, bakery, web, share, report, on_its_way):
        share(bakery, web, "Just finished", "completed", "2026-12-30T10:00:00Z")
        answer = publish(admin, report)
        assert (answer.status_code, answer.data["code"], answer.data["error"]) == (
            *(409, "changed"),
            "Something changed while you were writing. Check it, and publish again.",
        )
        assert "Just finished" in json.dumps(answer.data["report"], default=str)
        assert stored(report).state == "draft"
        assert published(admin, answer.data["report"])["state"] == "published"

    def test_someone_else_wrote_in_it(self, admin, report):
        admin.ok("patch", f"{REPORTS}{report['id']}/", {"edit": 1, "text": "Hello"})
        answer = publish(admin, report)
        assert (answer.status_code, answer.data["code"], answer.data["report"]["text"]) == (409, "changed", "Hello")

    @pytest.mark.django_db(transaction=True)
    def test_two_people_press_publish(self, admin, person, report):
        ana = person(role=20, name="Ana")
        answers = {}

        def press(who):
            try:
                answers[who.user.first_name] = publish(who, report)
            finally:
                connection.close()

        threads = [Thread(target=press, args=[who]) for who in (admin, ana)]
        for thread in threads:
            thread.start()
        for thread in threads:
            thread.join()
        first, second = sorted(answers, key=lambda name: answers[name].status_code)
        assert answers[first].status_code == 200
        name = {"Tess": "Tess Hill", "Ana": "Ana Diaz"}[first]
        assert (answers[second].status_code, answers[second].data) == (
            409,
            {"code": "published", "error": f"{name} already published this."},
        )

    def test_published_cannot_change(self, admin, report):
        published(admin, report)
        path = f"{REPORTS}{report['id']}/"
        text = "This report is published, so it stays as it is. Make a new version to put something right."
        for method, data in (("patch", {"edit": 1, "text": "Mine"}), ("delete", None)):
            answer = admin.call(method, path, data)
            assert (answer.status_code, answer.data) == (409, {"code": "published", "error": text})
        assert publish(admin, report).status_code == 409

    def test_nothing_in_it(self, admin, bakery, make_client, make_report, on_its_way):
        report = make_report(client=make_client("Lumen"))
        answer = publish(admin, report)
        assert (answer.status_code, answer.data["error"]) == (
            400,
            "There's nothing in this report yet. Write something, or show a part.",
        )

    def test_archived_since(self, admin, bakery, report):
        ClientCompany.objects.filter(pk=bakery.pk).update(archived_at="2026-12-30T10:00:00Z")
        report = admin.ok("get", f"{REPORTS}{report['id']}/")
        assert publish(admin, report).data["error"] == "Bring this client back first."

    def test_who_may(self, admin, person, stranger, web, december, report):
        path = f"{REPORTS}{report['id']}/"
        for who, status in ((stranger, 404), (person(money="own", projects=[web]), 404), (person(), 403)):
            assert publish(who, report).status_code == status
            assert who.call("post", f"{path}correct/").status_code == status
            assert who.call("get", f"{path}pdf/").status_code == status
        for data in ({}, {"edit": 1}, {"seen": report["seen"]}, {"edit": "x", "seen": []}):
            assert admin.call("post", f"{path}publish/", data).status_code == 400
        assert stored(report).state == "draft"


class TestThePdf:
    def test_a_draft_is_drawn_now(self, admin, report, live):
        for copy, has_money in (("full", True), ("plain", False)):
            answer = admin.call("get", f"{REPORTS}{report['id']}/pdf/?copy={copy}")
            assert (answer.status_code, answer.content, answer["Content-Type"]) == (200, PDF, "application/pdf")
            body = live.bodies()[-1]
            assert (body["template"], body["data"]["is_draft"]) == ("client_report", True)
            assert body["data"]["as_of"] == "2026-12-31"
            assert ("4840.00" in json.dumps(body)) is has_money
            assert "is_hidden" not in json.dumps(body)
        assert not SentDocument.objects.exists()
        assert admin.call("get", f"{REPORTS}{report['id']}/pdf/?copy=both").status_code == 400
        live.answer = UNSUPPORTED
        assert admin.call("get", f"{REPORTS}{report['id']}/pdf/").status_code == 400

    def test_not_stored_yet(self, admin, report, live, clock):
        published(admin, report)
        answer = admin.call("get", f"{REPORTS}{report['id']}/pdf/")
        assert (answer.status_code, answer.data["error"]) == (
            409,
            "The PDF is still being made. Try again in a minute.",
        )
        # Nobody makes it anymore, so opening it does
        clock("2026-12-31T12:20")
        assert admin.call("get", f"{REPORTS}{report['id']}/pdf/?copy=plain").content == PDF
        assert (stored(report).document, stored(report).plain_document.version) == (None, 1)
        assert live.bodies()[-1]["data"] == {**stored(report).plain_content, "as_of": "2026-12-31"}

    def test_the_language_and_the_name(self, admin, bakery, report, live):
        ClientCompany.objects.filter(pk=bakery.pk).update(language="de")
        published(admin, report)
        store_client_report(report["id"])
        assert {body["language"] for body in live.bodies()} == {"de"}
        assert set(SentDocument.objects.values_list("filename", flat=True)) == {"Bakery December 2026.pdf"}

    def test_no_pdf(self, admin, report, live):
        live.answer = (500, {"error": "busy"})
        published(admin, report)
        store_client_report(report["id"])
        send_client_report(report["id"])
        # Three tries for each copy
        assert len(live.bodies()) == 6
        assert len([message for message in mail.outbox if message.to[0] != admin.user.email]) == 2
        note = Notification.objects.get()
        assert (note.receiver, note.data["text_key"], note.data["params"]) == (
            admin.user,
            "client_reports.notify.no_pdf",
            {"client": "Bakery"},
        )
        live.answer = (200, PDF)
        store_client_report(report["id"])
        row = stored(report)
        assert row.document and row.plain_document

    def test_one_of_the_two_is_there(self, admin, report, live):
        published(admin, report)
        store_client_report(report["id"])
        document = stored(report).document
        ClientReport.objects.update(plain_document=None)
        store_client_report(report["id"])
        assert stored(report).document == document and stored(report).plain_document
        assert len(live.bodies()) == 3

    def test_letters_that_have_no_font(self, admin, report, live):
        """Trying again never helps, and they knew when they published."""
        live.answer = UNSUPPORTED
        published(admin, report)
        store_client_report(report["id"])
        assert len(live.bodies()) == 2
        assert not Notification.objects.exists()


class TestTheEmail:
    def test_everyone_who_joined(self, admin, december, bakery, contact, make_client, report):
        ClientContact.objects.create(company=bakery, name="Saved only", email="saved@bakery.test")
        contact(make_client("Lumen"), name="Lou")
        # The same person with two addresses
        user = december.cleo.user
        extra = {"user": user, "invited_at": "2026-12-01T10:00:00Z"}
        ClientContact.objects.create(company=bakery, name="Cleo", email="cleo@home.test", **extra)
        published(admin, report)
        assert not mail.outbox
        send_client_report(report["id"])
        assert {message.to[0] for message in mail.outbox} == {december.cleo.user.email, december.dana.user.email}
        message = mail.outbox[0]
        assert message.subject == "Your December report from Northside"
        body = message.alternatives[0][0]
        for text in (
            "Your December report is ready",
            "Here&#x27;s what we finished, and what&#x27;s coming next.",
            "Read your report",
            f"/portal/northside/reports/{report['id']}",
        ):
            assert text in body, text
        for sent in mail.outbox:
            assert not any(word in str(sent.message()) for word in ("4840", "INV-", "4,840", "Design"))
            assert not sent.attachments
        send_client_report(report["id"])
        assert len(mail.outbox) == 2

    def test_other_days(self, admin, december, make_report, on_its_way):
        report = make_report(last_day="2026-12-15")
        published(admin, report)
        send_client_report(report["id"])
        assert mail.outbox[0].subject == "Your report from Northside about December 1 to December 15"

    def test_the_mail_server_stops_halfway(self, admin, bakery, contact, report):
        contact(bakery, name="Eve")
        published(admin, report)
        from django.core.mail import EmailMultiAlternatives

        send, sent = EmailMultiAlternatives.send, []

        def third_fails(message, *args, **kwargs):
            if len(sent) == 2:
                raise ConnectionError
            sent.append(message.to[0])
            return send(message, *args, **kwargs)

        with mock.patch.object(EmailMultiAlternatives, "send", third_fails):
            assert send_client_report(report["id"]) == 1
        assert len(stored(report).emailed) == 2
        assert send_client_report(report["id"]) == 0
        assert len({message.to[0] for message in mail.outbox}) == len(mail.outbox) == 3

    def test_one_address_never_works(self, admin, december, report):
        published(admin, report)
        december.dana.user.delete()
        with mock.patch("plane.bgtasks.client_report_task._send", side_effect=ConnectionError):
            for attempt in (1, 2, 3):
                assert not Notification.objects.exists()
                assert send_client_report(report["id"], attempt) == 1
        data = Notification.objects.get().data
        assert (data["text_key"], data["params"]) == (
            "client_reports.notify.not_delivered",
            {"client": "Bakery", "email": december.cleo.user.email, "more": 0},
        )

    def test_nobody_joined(self, admin, make_client, web, share, make_report, on_its_way):
        lumen = make_client("Lumen", web)
        share(lumen, web, "Shop", "completed", "2026-12-10T10:00:00Z")
        report = make_report(client=lumen)
        published(admin, report)
        store_client_report(report["id"])
        assert send_client_report(report["id"]) == 0
        assert not mail.outbox and not Notification.objects.exists()

    def test_nothing_goes_out_before_publish(self, admin, report):
        admin.ok("patch", f"{REPORTS}{report['id']}/", {"edit": 1, "text": "Hello"})
        admin.call("get", f"{REPORTS}{report['id']}/pdf/")
        store_client_report(report["id"])
        send_client_report(report["id"])
        assert not mail.outbox and not SentDocument.objects.exists()


class TestANewVersion:
    def test_correcting(self, admin, december, report, clock):
        admin.ok("patch", f"{REPORTS}{report['id']}/", {"edit": 1, "text": "Hello"})
        report = admin.ok("get", f"{REPORTS}{report['id']}/")
        clock("2027-01-04T12:00")
        published(admin, report)
        first = stored(report)
        new = admin.ok("post", f"{REPORTS}{report['id']}/correct/")
        assert (new["version"], new["state"], new["text"], new["replaces"]) == (2, "draft", "Hello", report["id"])
        assert admin.ok("get", f"{REPORTS}{report['id']}/")["replaced_by"] == new["id"]
        again = admin.call("post", f"{REPORTS}{report['id']}/correct/")
        assert (again.status_code, again.data["code"], again.data["id"]) == (409, "exists", new["id"])
        clock("2027-01-06T12:00")
        published(admin, admin.ok("get", f"{REPORTS}{new['id']}/"))
        send_client_report(new["id"])
        message = mail.outbox[0]
        assert message.subject == "An updated December report from Northside"
        assert "This version replaces the one from January 4." in message.alternatives[0][0]
        assert stored(report).content == first.content

    def test_a_draft_has_no_new_version(self, admin, report):
        answer = admin.call("post", f"{REPORTS}{report['id']}/correct/")
        assert (answer.status_code, answer.data["error"]) == (400, "This one is still a draft. Change it as it is.")

    def test_a_deleted_new_version(self, admin, report):
        published(admin, report)
        new = admin.ok("post", f"{REPORTS}{report['id']}/correct/")
        admin.call("delete", f"{REPORTS}{new['id']}/")
        assert admin.ok("get", f"{REPORTS}{report['id']}/")["replaced_by"] is None
        assert admin.ok("post", f"{REPORTS}{report['id']}/correct/")["version"] == 2
