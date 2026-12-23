# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

# Fixtures come in by import and are used by name
# ruff: noqa: F401, F811

"""What someone gets when they ask what a workspace knows about them, and what's left when they ask to be forgotten."""

import json
from types import SimpleNamespace
from unittest import mock
from uuid import uuid4

import pytest
from django.db import connection
from django.utils import timezone
from rest_framework.test import APIClient

from plane.bgtasks.client_portal_task import client_invitation_email
from plane.db.models import (
    Automation,
    AutomationRun,
    ClientCompanyProject,
    ClientContact,
    ClientWorkItem,
    Deal,
    FileAsset,
    Issue,
    IssueComment,
    IssueVersion,
    Notification,
    Page,
    PageShare,
    RecordActivity,
    Report,
    ReportSchedule,
    ReviewRound,
    SentDocument,
    User,
    WebhookLog,
    WorkspaceMember,
)
from plane.tests.contract.app.budget.conftest import Person as Reader
from plane.tests.contract.app.deal.conftest import (
    admin,
    bakery,
    budget_ws,
    clock,
    make_client,
    make_deal,
    make_item,
    make_project,
    mia,
    person,
    web,
    ws,
)
from plane.tests.factories import UserFactory
from plane.tests.team import other_ws
from plane.utils import person_data, registry
from plane.utils.modules import turn_on
from plane.utils.notify import notify
from plane.utils.shared_pages import add_comment, comment_data

pytestmark = [pytest.mark.contract, pytest.mark.django_db]

ADDRESS = "cleo.park@example.com"


def in_portal(user, slug="northside"):
    client = APIClient()
    client.force_authenticate(user=user)

    def send(method, path, data=None):
        response = getattr(client, method)(f"/api/portal/{slug}/{path}", data or {}, format="json")
        assert response.status_code in (200, 201), response.data
        return response.data

    return send


def join(client, workspace, user, name="Cleo Park", **fields):
    """A contact who's in the portal."""
    return ClientContact.objects.create(
        **{"workspace": workspace, "company": client, "email": user.email, "name": name, "user": user},
        **{"invited_at": timezone.now(), "joined_at": timezone.now(), **fields},
    )


@pytest.fixture
def cleo(ws, web, bakery, admin, make_deal, make_item):
    """Someone who used everything: she asked, wrote, decided, and got a report, a document and a message."""
    bakery.request_project = web
    bakery.save()
    user = UserFactory(first_name="Cleo", last_name="Park", display_name="cleo", email=ADDRESS)
    contact = join(bakery, ws, user, job_title="Owner", phone="555 0100", note="Call after ten")
    portal = in_portal(user)
    form = portal("get", "")["companies"][0]["request_types"][0]
    questions = {form["questions"][0]["id"]: "Our logo is old"}
    data = {"company_id": str(bakery.id), "request_type_id": form["id"], "name": "New logo", "answers": questions}
    asked = portal("post", "items/", data)
    portal("post", f"items/{asked['id']}/comments/", {"text": "Any news?"})
    item = ClientWorkItem.objects.get(pk=asked["id"])
    ReviewRound.objects.create(
        client_item=item, project=web, workspace=ws, decision="approved", comment="Lovely",
        decided_by=user, decided_at=timezone.now(),
    )  # fmt: skip
    FileAsset(
        workspace=ws, project=web, issue=item.issue, attributes={"name": "old-logo.png"}, asset=f"{ws.id}/x.png",
        size=4821, is_uploaded=True, entity_type="ISSUE_ATTACHMENT",
    ).save(created_by_id=user.id)  # fmt: skip
    IssueVersion.objects.create(
        issue=item.issue, project=web, workspace=ws, name=item.issue.name, sequence_id=1, owned_by=user
    )
    deal = make_deal(admin, bakery)
    admin.ok("patch", f"deals/{deal['id']}/", {"main_contact_id": str(contact.id)})
    report = Report.objects.create(workspace=ws, name="Hours", source="time", owner=admin.user)
    ReportSchedule.objects.create(
        workspace=ws, report=report, owner=admin.user, every="week", time="09:00", format="pdf",
        emails=[ADDRESS, "ben@example.com"], confirmed={"emails": {ADDRESS: ["Bakery"], "ben@example.com": []}},
    )  # fmt: skip
    rule = Automation.objects.create(workspace=ws, name="Welcome", owner=admin.user)
    AutomationRun.objects.create(
        workspace=ws, automation=rule, version=1, event_key="1", record_type="client_contact", record_id=contact.id,
        record_name="Cleo Park", client=bakery, started_by={"kind": "event", "actor": "Cleo Park"},
        steps=[{"do": "email_client", "people": ["Cleo Park"], "to": [ADDRESS]}],
    )  # fmt: skip
    text = {"text": "Cleo Park joined"}
    notify([admin.user], workspace=ws, module="clients", record=contact, text_key="x", params=text, url="/")
    return SimpleNamespace(user=user, contact=contact, item=item, path=f"contacts/{contact.id}/")


@pytest.fixture
def sent(ws):
    """A document that was sent to her."""
    file = FileAsset.objects.create(workspace=ws, attributes={}, asset=f"{ws.id}/q.pdf", size=1, is_uploaded=True)
    return SentDocument.objects.create(
        workspace=ws, record_type="quote", record_id=uuid4(), version=1, template="quote", language="en",
        data={"to": {"name": "Cleo Park", "email": ADDRESS}}, style={}, file=file, filename="Quote.pdf",
        sha256="a" * 64,
    )  # fmt: skip


@pytest.fixture
def shared_page(ws, web, bakery, admin, cleo):
    """A page she wrote under."""
    page = Page.objects.create(workspace=ws, name="House style", owned_by=admin.user)
    share = PageShare.objects.create(project=web, page=page, company=bakery)
    with mock.patch("plane.utils.shared_pages._tell_the_team"):
        add_comment(share, cleo.user, "My home address is Elm 4", is_client=True)
    add_comment(share, admin.user, "Got it", is_client=False)
    return share


def export(reader, path):
    response = reader.call("get", f"{path}export/")
    assert response.status_code == 200
    return response


class TestWhatTheyGet:
    def test_everything(self, admin, cleo, sent):
        response = export(admin, cleo.path)
        assert response["Content-Disposition"] == 'attachment; filename="person.json"'
        data = json.loads(response.content)
        assert (data["email"], data["workspace"]) == (ADDRESS, "Northside")
        [contact], [request], [comment], [decision], [file], [report], [document] = (
            data[key] for key in ("contact", "request", "comment", "decision", "file", "report", "document")
        )
        assert (contact["name"], contact["company"], contact["note"], contact["phone"]) == (
            *("Cleo Park", "Bakery"),
            *("Call after ten", "555 0100"),
        )
        assert (request["title"], request["answers"][0]["answer"]) == ("New logo", "Our logo is old")
        assert (comment["on"], comment["text"]) == ("New logo", "Any news?")
        assert (decision["decision"], decision["comment"]) == ("approved", "Lovely")
        assert (file["name"], report["name"], document["name"]) == ("old-logo.png", "Hours", "Quote.pdf")

    def test_what_they_wrote_on_shared_pages(self, admin, cleo, shared_page):
        data = json.loads(export(admin, cleo.path).content)
        assert [(row["on"], row["text"]) for row in data["comment"]] == [
            ("New logo", "Any news?"),
            ("House style", "My home address is Elm 4"),
        ]
        assert admin.ok("get", f"{cleo.path}remove/")["comments"] == 2

    def test_documents_of_an_address_that_ends_the_same(self, admin, ws, cleo, sent):
        for number, to in enumerate((f"jo.{ADDRESS}", f"mc{ADDRESS}", f"{ADDRESS}.au", f"Cleo Park <{ADDRESS}>.")):
            sent.pk, sent.record_id, sent.filename = uuid4(), uuid4(), f"{number}.pdf"
            sent.data, sent._state.adding = {"to": [{"text": f"For:\n{to}"}]}, True
            sent.save()
        data = json.loads(export(admin, cleo.path).content)
        assert [row["name"] for row in data["document"]] == ["Quote.pdf", "3.pdf"]
        assert admin.ok("get", f"{cleo.path}remove/")["stays"] == [{"kind": "document", "count": 2}]

    def test_nobody_else(self, admin, ws, web, bakery, cleo, other_ws):
        ann = UserFactory(first_name="Ann", last_name="Lee", email="ann@example.com")
        join(bakery, ws, ann, "Ann Lee", note="Ann is kind")
        IssueComment.objects.create(issue=cleo.item.issue, project=web, actor=ann, comment_html="<p>Ann says hi</p>")
        # The same person at another agency
        ClientContact.objects.create(workspace=other_ws, email=ADDRESS, name="Cleo", note="Southside secret")
        text = export(admin, cleo.path).content.decode()
        assert "Ann" not in text and "ann@" not in text and "ben@" not in text and "Southside" not in text

    def test_someone_who_never_signed_in(self, admin, ws, bakery):
        contact = ClientContact.objects.create(workspace=ws, company=bakery, email="ben@example.com", name="Ben")
        data = json.loads(export(admin, f"contacts/{contact.id}/").content)
        assert set(data) == {"email", "workspace", "exported_at", "contact"}


class TestWho:
    def test_only_admins(self, mia, person, cleo):
        for reader in (mia, person(money="all"), person()):
            for method, path in (("get", "export/"), ("get", "remove/"), ("post", "remove/")):
                assert reader.call(method, f"{cleo.path}{path}", {"email": ADDRESS}).status_code == 403
        assert ClientContact.objects.filter(pk=cleo.contact.pk).exists()

    def test_another_workspace(self, other_ws, cleo):
        turn_on(other_ws, "clients")
        olga = Reader(other_ws.owner, base="/api/workspaces/southside")
        for method, path in (("get", "export/"), ("get", "remove/"), ("post", "remove/")):
            assert olga.call(method, f"{cleo.path}{path}", {"email": ADDRESS}).status_code == 404


def tables_with(*words):
    """Every table with one of these words in a text, a JSON column or a list."""
    found = set()
    with connection.cursor() as cursor:
        cursor.execute(
            """
            SELECT table_name, string_agg(format('coalesce(%I::text, '''')', column_name), ' || ')
            FROM information_schema.columns JOIN information_schema.tables USING (table_schema, table_name)
            WHERE table_schema = 'public' AND table_type = 'BASE TABLE'
              AND data_type IN ('text', 'character varying', 'jsonb', 'json', 'ARRAY')
            GROUP BY table_name
            """
        )
        for table, texts in cursor.fetchall():
            for word in words:
                cursor.execute(f'SELECT 1 FROM "{table}" WHERE {texts} ILIKE %s LIMIT 1', [f"%{word}%"])
                if cursor.fetchone():
                    found.add(table)
    return found


def log(workspace, event, data, actor=None):
    """What's kept of a message to a webhook."""
    body = str({"event": event, "data": data, "activity": {"actor": actor}})
    return WebhookLog.objects.create(workspace=workspace, webhook=uuid4(), event_type=event, request_body=body)


# Their account isn't the workspace's to remove
ACCOUNT = {"users", "profiles", "accounts", "sessions", "user_notification_preferences"}


class TestBeingForgotten:
    def test_what_it_says_first(self, admin, ws, cleo, sent, make_client):
        join(make_client("Mill"), ws, cleo.user)
        assert admin.ok("get", f"{cleo.path}remove/") == {
            **{"contacts": 2, "comments": 1, "requests": 1},
            **{"stays": [{"kind": "document", "count": 1}], "is_colleague": False},
        }

    def test_it_asks_for_the_address(self, admin, cleo):
        for typed in ({}, {"email": ""}, {"email": "ben@example.com"}):
            assert admin.refused("post", f"{cleo.path}remove/", typed) == (
                f"Type {ADDRESS} to remove this person.",
                "email",
            )
        assert admin.call("post", f"{cleo.path}remove/", {"email": ADDRESS.upper()}).status_code == 204

    def test_nothing_with_their_name_is_left(self, admin, ws, cleo, make_client):
        gone = join(make_client("Mill"), ws, cleo.user)
        gone.delete()
        log(ws, "client_contact", {"id": str(cleo.contact.id), "name": "Cleo Park"})
        # A comment she wrote, as it goes to a webhook for work items
        log(ws, "issue_comment", {"id": str(uuid4())}, actor={"id": str(cleo.user.id), "email": ADDRESS})
        other = log(ws, "client_contact", {"id": str(uuid4()), "name": "Ann Lee"})
        assert {
            "webhook_logs",
            "client_contacts",
            "automation_runs",
            "notifications",
            "report_schedules",
        } <= tables_with("cleo", ADDRESS)
        assert admin.call("post", f"{cleo.path}remove/", {"email": ADDRESS}).status_code == 204
        assert tables_with("cleo", ADDRESS) <= ACCOUNT
        assert not ClientContact.all_objects.exists()
        assert WebhookLog.all_objects.get() == other
        assert ReportSchedule.objects.get().emails == ["ben@example.com"]
        assert Deal.objects.get().main_contact is None
        # Nothing here points to the account either
        with connection.cursor() as cursor:
            cursor.execute(
                "SELECT table_name, column_name FROM information_schema.columns"
                " WHERE table_schema = 'public' AND data_type = 'uuid'"
            )
            for table, column in cursor.fetchall():
                cursor.execute(f'SELECT count(*) FROM "{table}" WHERE "{column}" = %s', [cleo.user.id])
                assert cursor.fetchone() == (0,) or table in ACCOUNT, (table, column)

    def test_webhook_logs_of_someone_who_never_signed_in(self, admin, ws, other_ws, bakery):
        ben = ClientContact.objects.create(workspace=ws, company=bakery, email="ben@example.com", name="Ben")
        log(ws, "client_contact", {"id": str(ben.id), "name": "Ben"})
        elsewhere = log(other_ws, "client_contact", {"id": str(ben.id), "name": "Ben"})
        assert admin.call("post", f"contacts/{ben.id}/remove/", {"email": "ben@example.com"}).status_code == 204
        assert WebhookLog.all_objects.get() == elsewhere

    def test_a_comment_on_a_shared_page_has_a_former_contact(self, admin, cleo, shared_page, web):
        admin.call("post", f"{cleo.path}remove/", {"email": ADDRESS})
        theirs, ours = [comment_data(comment)["author"] for comment in shared_page.comments.order_by("created_at")]
        assert (theirs, ours) == ("Former contact", "Tess Hill")

    def test_their_work_stays(self, admin, ws, web, bakery, cleo):
        ann = UserFactory(first_name="Ann", email="ann@example.com")
        join(bakery, ws, ann, "Ann Lee")
        admin.call("post", f"{cleo.path}remove/", {"email": ADDRESS})
        shown = in_portal(ann)("get", f"items/{cleo.item.id}/")
        [comment], [review] = shown["comments"], shown["rounds"]
        assert (comment["author"], comment["is_team"], shown["requested_by"], review["decided_by"]) == (
            *("Former contact", False),
            *("Former contact", "Former contact"),
        )
        path = f"projects/{web.id}/issues/{cleo.item.issue_id}/client/"
        item = admin.ok("get", path)["item"]
        assert (item["requested_by"], item["rounds"][0]["decided_by"]) == ("Former contact", "Former contact")

    def test_a_short_name_stays_out_of_other_words(self):
        said = {"to": ["Al", "Also here"], "count": 2}
        assert person_data._without(said, ["Al"]) == {"to": ["Former contact", "Also here"], "count": 2}
        said = "Sent to jo.ann@example.com and ann@example.com."
        assert person_data._without(said, ["ann@example.com"]) == "Sent to jo.ann@example.com and Former contact."

    def test_the_account_stays(self, admin, cleo, other_ws):
        """It may belong to other workspaces, and what they did there isn't ours."""
        theirs = ClientContact.objects.create(
            workspace=other_ws,
            email=ADDRESS,
            name="Cleo Park",
        )
        admin.call("post", f"{cleo.path}remove/", {"email": ADDRESS})
        assert User.objects.get(pk=cleo.user.pk).email == ADDRESS
        assert ClientContact.objects.get() == theirs

    def test_sent_documents_stay_as_they_are(self, admin, cleo, sent):
        admin.call("post", f"{cleo.path}remove/", {"email": ADDRESS})
        before, after = sent.data, SentDocument.objects.get()
        assert (after.data, after.sha256) == (before, sent.sha256)

    def test_a_team_member_keeps_their_work(self, admin, ws, cleo):
        WorkspaceMember.objects.create(workspace=ws, member=cleo.user, role=15, is_active=False)
        preview = admin.ok("get", f"{cleo.path}remove/")
        assert (preview["comments"], preview["requests"], preview["is_colleague"]) == (0, 0, True)
        admin.call("post", f"{cleo.path}remove/", {"email": ADDRESS})
        cleo.item.refresh_from_db()
        assert (cleo.item.requested_by, IssueComment.objects.get().actor) == (cleo.user, cleo.user)
        assert not ClientContact.all_objects.exists()

    def test_a_failure_removes_nothing(self, admin, cleo, monkeypatch):
        monkeypatch.setattr(person_data.ContactData, "erase", mock.Mock(side_effect=RuntimeError))
        assert admin.call("post", f"{cleo.path}remove/", {"email": ADDRESS}).status_code == 500
        cleo.item.refresh_from_db()
        assert cleo.item.requested_by == cleo.user
        assert ReportSchedule.objects.get().emails[0] == ADDRESS

    def test_the_history_says_that_it_happened(self, admin, bakery, cleo):
        admin.call("post", f"{cleo.path}remove/", {"email": ADDRESS})
        [row] = RecordActivity.objects.filter(verb="person_removed")
        assert (row.record_type, row.record_id, row.actor) == ("client", bakery.id, admin.user)
        assert (row.field, row.old_value, row.new_value) == ("", None, None)

    def test_other_features_add_theirs(self, admin, cleo, monkeypatch):
        erased = []

        class Invoices(person_data.PersonData):
            key = "invoice"

            def collect(self, person):
                return [{"number": "INV-1"}]

            def erase(self, person):
                erased.append(person.email)

            def stays(self, person):
                return 3

        monkeypatch.setattr(registry, "load", lambda paths, load=registry.load: [*load(paths), Invoices])
        assert json.loads(export(admin, cleo.path).content)["invoice"] == [{"number": "INV-1"}]
        assert admin.ok("get", f"{cleo.path}remove/")["stays"] == [{"kind": "invoice", "count": 3}]
        assert admin.call("post", f"{cleo.path}remove/", {"email": ADDRESS}).status_code == 204
        assert erased == [ADDRESS]
