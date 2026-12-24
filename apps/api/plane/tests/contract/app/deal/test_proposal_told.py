# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""After an answer: who hears about it, the signed copy, and a yes that the team writes down."""

import json
from datetime import timedelta
from threading import Barrier, Thread
from unittest import mock

import pytest
from celery.exceptions import Retry
from django.core import mail
from django.db import connection

from plane.bgtasks import proposal_task
from plane.bgtasks.proposal_task import answer_given, document_of
from plane.db.models import (
    Deal,
    DealMember,
    FileAsset,
    Notification,
    NotificationSwitch,
    Proposal,
    ProposalAnswer,
    RecordActivity,
    SentDocument,
    Service,
    Workspace,
)
from plane.tests.contract.app.budget.conftest import Person
from plane.tests.contract.app.deal.test_proposal_answers import said
from plane.tests.contract.app.deal.test_proposals import url
from plane.tests.deals import FIXED, offer
from plane.tests.factories import WorkspaceMemberFactory
from plane.utils.documents import DocumentError, UnsupportedLetters, document_bytes
from plane.utils.modules import turn_off

pytestmark = [pytest.mark.contract, pytest.mark.django_db, pytest.mark.usefixtures("pdf", "eager", "calm")]

BROKEN = DocumentError("We couldn't make the PDF just now.")
YES = {"name": "Yes.pdf", "type": "application/pdf", "size": 100}


@pytest.fixture
def proposal(sent, deal, cleo, ada):
    found = sent(deal, [cleo, ada])
    mail.outbox.clear()
    return found


@pytest.fixture
def reply(link, cleo, django_capture_on_commit_callbacks):
    def go(proposal, kind="accepted", **changes):
        with django_capture_on_commit_callbacks(execute=True):
            answer = link(proposal, cleo.user).call("post", "answer/", said(kind, **changes))
        assert answer.status_code == 200, answer.data
        return ProposalAnswer.objects.get(proposal=proposal)

    return go


def by_address():
    found = {message.to[0]: message for message in mail.outbox}
    assert len(found) == len(mail.outbox)
    return found


def files_of(message):
    return [(name, bytes(content), kind) for name, content, kind in message.attachments]


class TestBothSides:
    def test_a_yes(self, clock, mia, proposal, reply, cleo, ada, pdf):
        clock("2026-12-28T23:30:00+00:00")
        Workspace.objects.update(timezone="Europe/Amsterdam")
        given = reply(proposal)
        messages = by_address()
        assert set(messages) == {cleo.email, ada.email, mia.user.email}
        signed = document_bytes(given.signed_document)
        for email, message in messages.items():
            assert files_of(message) == [("PRO-0001-signed.pdf", signed, "application/pdf")], email
        # Only whoever answered is told that they did
        assert messages[cleo.email].subject == "You accepted New website"
        assert messages[ada.email].subject == "Cleo Park accepted New website"
        for email in (cleo.email, ada.email):
            html = messages[email].alternatives[0][0]
            assert "Cleo Park accepted it on December 29, 2026. Northside will be in touch about the start. " in html
            assert "The signed copy is attached." in html and "Read the proposal" in html
            assert messages[email].reply_to == [mia.user.email]
        ours = messages[mia.user.email]
        assert ours.subject == "Riverside Coffee accepted New website"
        html = ours.alternatives[0][0]
        assert "The deal is won. Set up the work when you&#x27;re ready." in html
        assert f"/northside/deals/{proposal.deal_id}" in html and "Open the deal" in html
        [told] = Notification.objects.all()
        assert (told.receiver, told.data["text_key"]) == (mia.user, "proposals.notify.accepted")
        assert told.data["params"] == {"client": "Riverside Coffee", "title": "New website"}
        # The signed copy says who, when and from where, and which PDF it was
        page = pdf.read(signed)["data"]
        assert page["acceptance"] == {
            **{"name": "Cleo Park", "email": cleo.email, "at": "2026-12-29T00:30:00+01:00"},
            **{"ip_address": "203.0.113.7", "browser": "Firefox 140 on macOS", "recorded_by": ""},
            "fingerprint": document_of(proposal).sha256,
        }
        assert {key: value for key, value in page.items() if key != "acceptance"} == proposal.content

    @pytest.mark.parametrize(
        ("kind", "said_it", "to_them", "to_others"),
        [
            (
                *("changes", "asked for changes to New website"),
                *("Northside will get back to you with a new version.", "Northside will send a new version."),
            ),
            (
                *("declined", "declined New website"),
                *("Thanks for letting Northside know.", "Northside knows, so you don&#x27;t have to do anything."),
            ),
        ],
    )
    def test_the_other_answers(self, mia, proposal, reply, cleo, ada, kind, said_it, to_them, to_others):
        reply(proposal, kind, note="<b>March</b> suits us")
        messages = by_address()
        assert set(messages) == {cleo.email, ada.email, mia.user.email}
        assert messages[cleo.email].subject == f"You {said_it}"
        assert to_them in messages[cleo.email].alternatives[0][0]
        assert messages[ada.email].subject == f"Cleo Park {said_it}"
        assert to_others in messages[ada.email].alternatives[0][0]
        ours = messages[mia.user.email]
        assert ours.subject == f"Riverside Coffee {said_it}"
        assert "&lt;b&gt;March&lt;/b&gt; suits us" in ours.alternatives[0][0]
        # Everyone gets the PDF as it was sent
        as_sent = [("PRO-0001.pdf", document_bytes(document_of(proposal)), "application/pdf")]
        assert all(files_of(message) == as_sent for message in messages.values())
        # Colleagues at the client don't read what was asked, only that it was
        for email in (cleo.email, ada.email):
            assert "suits us" not in messages[email].alternatives[0][0]
        assert Notification.objects.get().data["text_key"] == f"proposals.notify.{kind}"

    def test_the_first_pdf_is_unchanged(self, proposal, reply):
        first = document_of(proposal)
        before = document_bytes(first)
        given = reply(proposal)
        assert document_of(proposal) == first and document_bytes(document_of(proposal)) == before
        assert given.signed_document != first
        assert SentDocument.objects.filter(record_id=proposal.id).count() == 2

    def test_twice_sends_once(self, proposal, reply):
        given = reply(proposal)
        count = len(mail.outbox)
        answer_given(str(given.id))
        assert len(mail.outbox) == count == 3
        assert SentDocument.objects.filter(record_id=proposal.id).count() == 2
        assert Notification.objects.count() == 1

    def test_a_pdf_that_keeps_failing(self, mia, link, proposal, reply, pdf, cleo):
        pdf.problems = [BROKEN]
        with mock.patch.object(answer_given, "retry", side_effect=Retry) as retry:
            given = reply(proposal)
        assert retry.call_args.kwargs == {"countdown": 60}
        assert not mail.outbox and Notification.objects.count() == 1
        for tries, wait in ((1, 300), (2, 1500)):
            pdf.problems = [BROKEN]
            with mock.patch.object(answer_given, "retry", side_effect=Retry) as retry:
                answer_given.apply([str(given.id)], retries=tries)
            assert retry.call_args.kwargs == {"countdown": wait}
        pdf.problems = [BROKEN]
        answer_given.apply([str(given.id)], retries=3)
        messages = by_address()
        assert len(messages) == 3 and not any(message.attachments for message in messages.values())
        assert "You can download it from the proposal&#x27;s page." in messages[cleo.email].alternatives[0][0]
        assert Proposal.objects.get().state == "accepted"
        assert mia.ok("get", url(proposal))["answer"]["has_signed_copy"] is False
        # Made once someone asks for it, and only once
        for _ in range(2):
            answer = mia.call("get", f"{url(proposal, 'pdf')}?copy=signed")
            assert answer.status_code == 200
            assert pdf.read(answer.content)["data"]["acceptance"]["name"] == "Cleo Park"
        assert SentDocument.objects.filter(record_id=proposal.id).count() == 2

    def test_an_email_that_fails_is_tried_again(self, proposal, reply, ada):
        send = proposal_task._send

        def fail(to, *args, **kwargs):
            if to == [ada.email]:
                raise OSError("No route to host")
            send(to, *args, **kwargs)

        with (
            mock.patch.object(answer_given, "retry", side_effect=Retry),
            mock.patch.object(proposal_task, "_send", side_effect=fail),
        ):
            given = reply(proposal)
        assert len(mail.outbox) == 2
        mail.outbox.clear()
        answer_given(str(given.id))
        assert [message.to for message in mail.outbox] == [[ada.email]]

    def test_a_name_the_pdf_cannot_show(self, proposal, reply, pdf, cleo):
        pdf.problems = [UnsupportedLetters("The PDF can't show these letters: \u16a0. Change them and try again.")]
        given = reply(proposal, name="Cleo \u16a0", signature="Cleo \u16a0")
        assert given.name == "Cleo \u16a0"
        page = pdf.read(document_bytes(given.signed_document))["data"]
        assert page["acceptance"]["name"] == cleo.email

    def test_nothing_of_the_deal_reaches_the_client(self, proposal, reply, cleo, mia):
        Service.objects.filter(name="Homepage").update(price="7654")
        given = reply(proposal)
        assert given.replaced_snapshot
        message = by_address()[cleo.email]
        everything = message.body + message.alternatives[0][0] + files_of(message)[0][1].decode()
        for secret in ("7654", "replaced_snapshot", "chance", "stage", "snapshot", str(proposal.deal_id)):
            assert secret not in everything

    def test_someone_who_left_the_client_gets_nothing(self, proposal, reply, ada, mia, cleo):
        ada.delete()
        reply(proposal)
        assert set(by_address()) == {cleo.email, mia.user.email}

    def test_a_link_thats_off_isnt_sent(self, link, client_page, mia, proposal, cleo):
        mia.ok("patch", url(proposal, "link"), {"is_on": False})
        assert client_page(cleo.user, proposal, said()).status_code == 200
        html = by_address()[cleo.email].alternatives[0][0]
        assert proposal.link_token not in html and "Read the proposal" not in html


@pytest.fixture
def client_page(django_capture_on_commit_callbacks):
    """Answers in the portal, where no link is needed."""
    from rest_framework.test import APIClient

    def go(user, proposal, data):
        client = APIClient(REMOTE_ADDR="203.0.113.7")
        client.force_authenticate(user=user)
        with django_capture_on_commit_callbacks(execute=True):
            return client.post(f"/api/portal/northside/proposals/{proposal.id}/answer/", data, format="json")

    return go


class TestWhoOnTheTeam:
    def test_their_switches(self, ws, mia, proposal, reply):
        NotificationSwitch.objects.create(workspace=ws, user=mia.user, module="sales", email=False)
        reply(proposal)
        assert mia.user.email not in by_address()
        assert Notification.objects.get().receiver == mia.user

    def test_admins_once_the_owner_left(self, ws, admin, mia, proposal, reply):
        other = WorkspaceMemberFactory(workspace=ws, role=20).member
        ws.workspace_member.filter(member=mia.user).update(is_active=False)
        reply(proposal)
        assert {admin.user.email, other.email} <= set(by_address()) and mia.user.email not in by_address()
        assert {told.receiver for told in Notification.objects.all()} == {admin.user, other}

    def test_admins_once_the_owner_cant_open_the_deal(self, ws, admin, mia, proposal, reply, cleo):
        """The signed copy has every price on it, and the note is for people who work on the deal."""
        ws.workspace_member.filter(member=mia.user).update(money_access="none")
        assert mia.call("get", url(proposal)).status_code == 404
        reply(proposal)
        messages = by_address()
        assert admin.user.email in messages and mia.user.email not in messages
        assert {told.receiver for told in Notification.objects.all()} == {admin.user}
        # Nor does the client write back to them
        assert not messages[cleo.email].reply_to

    def test_with_sales_off_the_client_still_hears(self, ws, mia, proposal, reply, cleo):
        turn_off(ws, "sales")
        reply(proposal)
        assert cleo.email in by_address() and mia.user.email not in by_address()
        assert not Notification.objects.exists()


@pytest.fixture
def storage():
    with (
        mock.patch("plane.app.views.deal.proposal.S3Storage") as storage,
        mock.patch("plane.app.views.deal.proposal.get_asset_object_metadata"),
    ):
        storage.return_value.generate_presigned_post.return_value = {"url": "https://files.test", "fields": {}}
        storage.return_value.generate_presigned_url.return_value = "https://files.test/yes"
        storage.return_value.copy_object.return_value = {"CopyObjectResult": {}}
        yield storage.return_value


@pytest.fixture
def record(cleo, django_capture_on_commit_callbacks):
    def go(person, proposal, **changes):
        data = {"contact_id": str(cleo.id), "note": "She said yes on the phone", "tells_client": True, **changes}
        with django_capture_on_commit_callbacks(execute=True):
            return person.call("post", url(proposal, "record-yes"), data)

    return go


class TestRecordedYes:
    def test_who_recorded_it(self, admin, mia, cleo, ada, proposal, record, pdf):
        Service.objects.filter(name="Homepage").update(price="1")
        answer = record(admin, proposal)
        assert answer.status_code == 200, answer.data
        assert (answer.data["state"], answer.data["answer"]["recorded_by"]) == ("accepted", "Tess Hill")
        given = ProposalAnswer.objects.get()
        assert (given.name, given.email, given.contact) == ("Cleo Park", cleo.email, cleo)
        assert (given.note, given.recorded_by) == ("She said yes on the phone", admin.user)
        assert (given.ip_address, given.browser, given.signature) == (None, "", "")
        assert Deal.objects.get().stage.kind == "won"
        assert Service.objects.get(name="Homepage").price == 6000
        assert {row.actor for row in RecordActivity.objects.filter(verb__in=["accepted", "won"])} == {admin.user}
        signed = document_bytes(given.signed_document)
        acceptance = pdf.read(signed)["data"]["acceptance"]
        assert (acceptance["recorded_by"], acceptance["ip_address"], acceptance["browser"]) == ("Tess Hill", "", "")
        # The note stays with the team
        assert b"on the phone" not in signed
        messages = by_address()
        assert set(messages) == {cleo.email, ada.email, mia.user.email}
        assert all("on the phone" not in str(message.message()) for message in messages.values())

    def test_whoever_wrote_it_down_knows(self, mia, proposal, record):
        assert record(mia, proposal).status_code == 200
        assert mia.user.email not in by_address() and not Notification.objects.exists()

    def test_someone_it_wasnt_sent_to(self, admin, mia, proposal, record, cleo, ada, ben, pdf):
        """The box says they get the signed copy."""
        send = proposal_task._send

        def fail(to, *args, **kwargs):
            if to == [ben.email]:
                raise OSError("No route to host")
            send(to, *args, **kwargs)

        with (
            mock.patch.object(answer_given, "retry", side_effect=Retry),
            mock.patch.object(proposal_task, "_send", side_effect=fail),
        ):
            assert record(admin, proposal, contact_id=str(ben.id)).status_code == 200
        assert set(by_address()) == {cleo.email, ada.email, mia.user.email}
        assert by_address()[cleo.email].subject == "Ben Ode accepted New website"
        mail.outbox.clear()
        given = ProposalAnswer.objects.get()
        for _ in range(2):
            answer_given(str(given.id))
        [message] = mail.outbox
        assert (message.to, message.subject) == ([ben.email], "You accepted New website")
        signed = document_bytes(ProposalAnswer.objects.get().signed_document)
        assert files_of(message) == [("PRO-0001-signed.pdf", signed, "application/pdf")]

    def test_without_telling_someone_it_wasnt_sent_to(self, admin, mia, proposal, record, ben):
        assert record(admin, proposal, contact_id=str(ben.id), tells_client=False).status_code == 200
        assert set(by_address()) == {mia.user.email}

    def test_without_telling_the_client(self, admin, mia, proposal, record):
        assert record(admin, proposal, tells_client=False).status_code == 200
        assert set(by_address()) == {mia.user.email}

    def test_the_client_never_reads_the_note(self, admin, proposal, record, link, cleo):
        record(admin, proposal)
        for user in (None, cleo.user):
            assert "on the phone" not in link(proposal, user).call("get").content.decode()
        from rest_framework.test import APIClient

        client = APIClient()
        client.force_authenticate(user=cleo.user)
        page = client.get(f"/api/portal/northside/proposals/{proposal.id}/")
        assert page.data["answer"]["note"] == "" and "on the phone" not in page.content.decode()

    def test_after_its_last_day(self, ws, clock, mia, proposal, record):
        clock(f"{proposal.valid_until + timedelta(days=9)}T10:00:00+00:00")
        assert record(mia, proposal).status_code == 200

    def test_what_is_decided_already(self, mia, deal, sent, cleo, proposal, reply, record):
        reply(proposal, "declined")
        answer = record(mia, proposal)
        text = "Cleo Park already declined this version. Send a new one first."
        assert (answer.status_code, answer.data["code"], answer.data["error"]) == (409, "answered", text)
        draft = mia.ok("post", f"deals/{deal.id}/proposals/")
        answer = record(mia, draft)
        assert (answer.status_code, answer.data["error"]) == (400, "Send this version first.")
        Proposal.objects.filter(pk=proposal.pk).update(state="closed")
        answer = record(mia, proposal)
        text = "This version is closed. Send a new one first."
        assert (answer.status_code, answer.data["error"]) == (409, text)

    def test_what_has_to_be_filled_in(self, mia, proposal, record, dana):
        note, who = "Say how they agreed, for example on the phone.", "Pick who agreed."
        for changes, field, text in (
            ({"note": " "}, "note", note),
            ({"note": None}, "note", note),
            ({"contact_id": None}, "contact_id", who),
            ({"contact_id": str(dana.id)}, "contact_id", who),
        ):
            answer = record(mia, proposal, **changes)
            assert (answer.status_code, answer.data["field"], answer.data["error"]) == (400, field, text)
        assert not ProposalAnswer.objects.exists() and Proposal.objects.get().state == "sent"

    def test_a_file(self, mia, noor, admin, proposal, record, storage, cleo):
        started = mia.ok("post", url(proposal, "files"), YES)
        file_id = started["asset_id"]
        first = FileAsset.objects.get(pk=file_id)
        # Not before it's recorded
        assert mia.call("get", url(proposal, "files", file_id)).status_code == 404
        answer = record(mia, proposal, file_id=file_id)
        assert answer.data["answer"]["file"] == {"id": file_id, "name": "Yes.pdf", "size": 100}
        kept = FileAsset.objects.get(pk=file_id)
        assert kept.is_uploaded and kept.asset.name != first.asset.name
        assert kept.entity_type == "PRIVATE_PROPOSAL_ANSWER"
        storage.delete_files.assert_called_once_with([first.asset.name])
        for reader in (mia, admin):
            opened = reader.call("get", url(proposal, "files", file_id))
            assert (opened.status_code, opened.url) == (302, "https://files.test/yes")
        assert storage.generate_presigned_url.call_args.kwargs["expiration"] == 300
        assert noor.call("get", url(proposal, "files", file_id)).status_code == 404
        DealMember.objects.create(deal=proposal.deal, user=noor.user)
        assert noor.call("get", url(proposal, "files", file_id)).status_code == 302

    def test_files_that_arent_theirs(self, ws, mia, admin, proposal, record, storage, other_ws, version_of, bakery):
        other = version_of(offer(FIXED, client=bakery, owner=mia.user), state="sent")
        elsewhere = mia.ok("post", url(other, "files"), YES)["asset_id"]
        of_admin = admin.ok("post", url(proposal, "files"), YES)["asset_id"]
        fields = {"attributes": YES, "asset": "x/yes.pdf", "size": 1, "created_by": mia.user}
        about = {"entity_type": "PRIVATE_PROPOSAL_ANSWER", "entity_identifier": str(proposal.id)}
        southside = FileAsset.objects.create(workspace=other_ws, **fields, **about).id
        plain = FileAsset.objects.create(workspace=ws, **fields, entity_type="ISSUE_ATTACHMENT").id
        for file_id in (elsewhere, of_admin, southside, plain, proposal.id):
            answer = record(mia, proposal, file_id=str(file_id))
            assert (answer.status_code, answer.data["field"]) == (400, "file_id")
            assert answer.data["error"] == "Pick the file again."
        storage.copy_object.return_value = None
        mine = mia.ok("post", url(proposal, "files"), YES)["asset_id"]
        assert record(mia, proposal, file_id=mine).data["error"] == "The file didn't arrive. Try it again."
        assert not ProposalAnswer.objects.exists()
        storage.copy_object.return_value = {}
        assert record(mia, proposal, file_id=mine).status_code == 200

    def test_what_can_be_uploaded(self, mia, proposal, storage):
        answer = mia.call("post", url(proposal, "files"), {**YES, "type": "application/x-evil"})
        assert (answer.status_code, answer.data["error"]) == (400, "This type of file can't be uploaded.")

    def test_no_other_address_opens_the_file(self, ws, web, mia, admin, person, proposal, record, storage):
        file_id = mia.ok("post", url(proposal, "files"), YES)["asset_id"]
        record(mia, proposal, file_id=file_id)
        guest = person(role=5, name="Gus")
        for reader in (mia, admin, guest):
            for path in (
                f"/api/assets/v2/workspaces/northside/{file_id}/",
                f"/api/assets/v2/workspaces/northside/projects/{web.id}/{file_id}/",
                f"/api/assets/v2/workspaces/northside/download/{file_id}/",
                f"/api/assets/v2/static/{file_id}/",
            ):
                assert reader.get(path).status_code in (400, 403, 404), path

    def test_the_signed_copy_is_not_there_yet(self, mia, proposal):
        answer = mia.call("get", f"{url(proposal, 'pdf')}?copy=signed")
        assert (answer.status_code, answer.data["error"]) == (404, "There's no signed copy of this version.")
        assert mia.call("get", url(proposal, "pdf")).content == document_bytes(document_of(proposal))

    def test_a_draft_has_no_pdf(self, mia, deal):
        draft = mia.ok("post", f"deals/{deal.id}/proposals/")
        assert mia.refused("get", url(draft, "pdf"))[0] == "Send this version first."


def test_what_webhooks_hear(admin, mia, deal, link, sent, cleo, django_capture_on_commit_callbacks):
    """Never a draft, an amount, a name or a text."""
    with mock.patch("plane.utils.activity.publish_event.delay") as published:
        proposal = sent(deal, [cleo])
        with django_capture_on_commit_callbacks(execute=True):
            link(proposal).call("post", "opened/")
            assert link(proposal, cleo.user).call("post", "answer/", said("declined")).status_code == 200
        found = [call.args[0] for call in published.call_args_list if call.args[0]["record_type"] == "proposal"]
    assert [event["verb"] for event in found] == ["sent", "opened", "declined"]
    assert "Cleo" not in str(found) and cleo.email not in str(found)
    proposal.refresh_from_db()
    data = proposal.webhook_data()
    assert data == {"deal_id": str(deal.id), "number": "PRO-0001", "version": 1, "state": "declined"}


class TestBeingForgotten:
    """People at a client can ask what's kept about them, and to be forgotten."""

    def remove(self, admin, contact):
        path = f"contacts/{contact.id}/remove/"
        said_first = admin.ok("get", path)["stays"]
        assert admin.call("post", path, {"email": contact.email}).status_code == 204
        return said_first

    def test_someone_who_never_answered(self, admin, link, proposal, reply, ada, cleo):
        reply(proposal)
        assert self.remove(admin, ada) == []
        kept = {row.name: row.email for row in proposal.recipients.all()}
        assert kept == {"Cleo Park": cleo.email, "": ""}
        assert link(proposal).call("get").status_code == 200

    def test_an_answer_stays(self, admin, link, proposal, reply, cleo):
        given = reply(proposal)
        before = document_bytes(given.signed_document)
        # The signed copy has their address on it, and it's counted with the documents
        assert self.remove(admin, cleo) == [{"kind": "document", "count": 1}, {"kind": "proposal", "count": 1}]
        given.refresh_from_db()
        assert (given.name, given.email, given.contact) == ("Cleo Park", cleo.email, None)
        assert document_bytes(given.signed_document) == before
        assert proposal.recipients.filter(name="Cleo Park").exists()
        assert link(proposal).call("get").data["answer"]["name"] == "Cleo Park"

    def test_what_they_get(self, admin, proposal, reply, cleo, ada):
        reply(proposal, "changes")

        def export(contact):
            answer = admin.call("get", f"contacts/{contact.id}/export/")
            assert answer.status_code == 200
            return json.loads(answer.content)["proposal"]

        [theirs] = export(cleo)
        assert (theirs["title"], theirs["number"], theirs["email"]) == ("New website", "PRO-0001", cleo.email)
        assert (theirs["answer"]["answer"], theirs["answer"]["note"]) == ("changes", "Can we start in March?")
        [other] = export(ada)
        assert other["answer"] is None and "Cleo" not in str(other)

    def test_another_workspace_keeps_theirs(self, admin, other_ws, proposal, cleo, ada, make_contact):
        elsewhere = type(ada.company).objects.create(workspace=other_ws, name="Riverside Coffee", currency="USD")
        there = make_contact(elsewhere, "Ada Lind", email=ada.email)
        theirs = Proposal.objects.get(pk=proposal.pk)
        theirs.pk, theirs.workspace, theirs.link_token = None, other_ws, "other"
        theirs.deal = Deal.objects.get(pk=proposal.deal_id)
        theirs.version, theirs.state = 9, "closed"
        theirs._state.adding = True
        theirs.save()
        row = theirs.recipients.create(contact=there, name="Ada Lind", email=ada.email)
        self.remove(admin, ada)
        row.refresh_from_db()
        assert (row.name, row.contact) == ("Ada Lind", there)


def test_the_history_holds_no_name_or_note(admin, proposal, record):
    record(admin, proposal)
    text = json.dumps([[row.old_value, row.new_value] for row in RecordActivity.objects.all()])
    assert "Cleo" not in text and "phone" not in text


@pytest.mark.django_db(transaction=True)
class TestAtTheSameMoment:
    def together(self, *work):
        ready, answers = Barrier(len(work)), []

        def go(act):
            try:
                ready.wait(timeout=30)
                answers.append(act())
            finally:
                connection.close()

        threads = [Thread(target=go, args=(act,)) for act in work]
        for thread in threads:
            thread.start()
        for thread in threads:
            thread.join(timeout=60)
        return answers

    def test_two_workers_send_one_email_each(self, proposal, link, cleo):
        with mock.patch.object(answer_given, "delay"):
            assert link(proposal, cleo.user).call("post", "answer/", said()).status_code == 200
        given = ProposalAnswer.objects.get()
        self.together(*[lambda: answer_given(str(given.id))] * 3)
        assert len(by_address()) == 3
        [kept] = {files_of(message)[0][1] for message in mail.outbox}
        given.refresh_from_db()
        assert kept == document_bytes(given.signed_document)

    def test_a_yes_from_both_sides(self, mia, proposal, link, cleo):
        data = {"contact_id": str(cleo.id), "note": "On the phone", "tells_client": True}
        answers = self.together(
            lambda: link(proposal, cleo.user).call("post", "answer/", said()),
            lambda: Person(mia.user).call("post", url(proposal, "record-yes"), data),
        )
        assert sorted(answer.status_code for answer in answers) == [200, 409]
        assert ProposalAnswer.objects.count() == 1
        assert RecordActivity.objects.filter(verb="won").values("event_id").distinct().count() == 1
