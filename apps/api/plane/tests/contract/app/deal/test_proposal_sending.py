# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Sending proposals: what freezes, who hears about it, and what stops it."""

import json
from datetime import timedelta
from threading import Barrier, Thread
from unittest import mock
from uuid import uuid4

import pytest
from celery.exceptions import Retry
from django.core import mail
from django.db import connection
from django.utils import timezone

from plane.bgtasks import proposal_task
from plane.db.models import (
    DealMove,
    NumberSeries,
    PortalSettings,
    Proposal,
    ProposalRecipient,
    RecordActivity,
    SentDocument,
    Service,
)
from plane.tests.contract.app.budget.conftest import Person
from plane.tests.contract.app.deal.test_proposals import HOURS_WITHOUT_PRICE, SENT_STAYS, of_deal, url
from plane.tests.deals import FIXED, offer
from plane.utils.budget_periods import today_in
from plane.utils.deals import stages_of
from plane.utils.documents import DocumentError, UnsupportedLetters, document_bytes
from plane.utils.modules import turn_on

pytestmark = [pytest.mark.contract, pytest.mark.django_db, pytest.mark.usefixtures("pdf", "eager")]

NO_PDF = "We couldn't make the PDF, so nothing was sent. Try again in a minute."
PICK = "Pick at least one person who can accept."


@pytest.fixture
def draft(mia, deal):
    return mia.ok("post", of_deal(deal))


@pytest.fixture
def until(ws):
    return today_in(ws) + timedelta(days=30)


@pytest.fixture
def press(until, cleo, django_capture_on_commit_callbacks):
    """Presses Send in the window and lets the background work run."""

    def go(person, proposal, to=None, **changes):
        data = {
            **{"revision": proposal["revision"], "contact_ids": [str(who.id) for who in (to or [cleo])]},
            **{"message": "Hi Cleo, here it is.", "valid_until": str(until), **changes},
        }
        with django_capture_on_commit_callbacks(execute=True):
            return person.call("post", url(proposal, "send"), data)

    return go


@pytest.fixture
def run(django_capture_on_commit_callbacks):
    def go(person, method, path, data=None):
        with django_capture_on_commit_callbacks(execute=True):
            return person.call(method, path, data)

    return go


def html_of(message):
    return message.alternatives[0][0]


def long_day(day):
    return f"{day:%B} {day.day}, {day.year}"


class TestSending:
    def test_what_the_answer_says(self, mia, draft, cleo, until, press):
        answer = press(mia, draft)
        assert answer.status_code == 200, answer.data
        page = answer.data
        assert (page["state"], page["number"], page["sent_by"]) == ("sent", "PRO-0001", "Mia Diaz")
        assert (page["total"], page["deal_total"], page["has_changed"]) == ("10000.00", "10000.00", False)
        assert (page["message"], page["valid_until"]) == ("Hi Cleo, here it is.", until)
        assert (page["page"]["number"], page["page"]["valid_until"]) == ("PRO-0001", str(until))
        assert page["can_remind_from"] - page["sent_at"] == timedelta(days=1)
        [recipient] = page["recipients"]
        assert (recipient["contact_id"], recipient["name"], recipient["email"]) == (
            *(str(cleo.id), "Cleo Park", cleo.email),
        )
        token = Proposal.objects.get().link_token
        assert len(token) == 43
        assert page["link"]["url"].endswith(f"/portal/northside/proposal/{token}")
        assert mia.ok("get", url(draft))["recipients"][0]["emailed_at"] is not None

    def test_sending_freezes_everything(self, ws, mia, deal, riverside, draft, press):
        press(mia, draft)
        proposal = Proposal.objects.get()
        page, document = mia.ok("get", url(draft))["page"], proposal_task.document_of(proposal)
        pdf = document_bytes(document)
        Service.objects.filter(name="Homepage").update(price="9999", name="Shop")
        type(riverside).objects.update(name="Riverside Tea")
        PortalSettings.objects.update_or_create(workspace=ws, defaults={"name": "Southbank", "accent_color": "#ff0000"})
        again = proposal_task.document_of(Proposal.objects.get())
        assert (again.id, again.sha256, document_bytes(again)) == (document.id, document.sha256, pdf)
        now = mia.ok("get", url(draft))
        assert now["page"] == page
        assert (now["total"], now["deal_total"], now["has_changed"]) == ("10000.00", "13999.00", True)

    def test_the_pdf_was_made_from_the_same_page(self, mia, draft, press, pdf):
        press(mia, draft)
        proposal, document = Proposal.objects.get(), SentDocument.objects.get()
        assert pdf.read(document_bytes(document))["data"] == proposal.content == document.data
        assert (document.record_id, document.filename, document.version) == (proposal.id, "PRO-0001.pdf", 1)
        shown = mia.ok("get", url(draft))["page"]
        assert {name: shown[name] for name in proposal.content} == proposal.content

    def test_a_failing_pdf_sends_nothing(self, mia, deal, draft, press, pdf):
        pdf.problems = [DocumentError("We couldn't make the PDF just now.")]
        answer = press(mia, draft)
        assert (answer.status_code, answer.data["error"]) == (503, NO_PDF)
        proposal = Proposal.objects.get()
        assert (proposal.state, proposal.number, proposal.link_token) == ("draft", "", None)
        assert not ProposalRecipient.objects.exists() and not mail.outbox
        assert press(mia, draft).data["number"] == "PRO-0001"

    def test_a_pdf_that_fails_later(self, mia, draft, press, pdf, cleo):
        pdf.problems = [None, DocumentError("We couldn't make the PDF just now.")]
        with mock.patch.object(proposal_task.deliver_proposal, "retry", side_effect=Retry) as retry:
            answer = press(mia, draft)
        assert (answer.status_code, answer.data["state"]) == (200, "sent")
        assert retry.call_args.kwargs == {"countdown": 60}
        assert not mail.outbox and not SentDocument.objects.exists()
        assert ProposalRecipient.objects.get().emailed_at is None
        for _ in range(2):
            proposal_task.deliver_proposal(draft["id"])
        assert [message.to for message in mail.outbox] == [[cleo.email]]

    def test_an_email_that_fails_is_tried_again(self, mia, draft, press, cleo, ada):
        send = proposal_task._send
        with (
            mock.patch.object(proposal_task.deliver_proposal, "retry", side_effect=Retry),
            mock.patch.object(proposal_task, "_send", side_effect=lambda to, *args, **kwargs: _fail(to, cleo, send)),
        ):
            press(mia, draft, [cleo, ada])
        assert set(ProposalRecipient.objects.filter(emailed_at=None).values_list("name", flat=True)) == {"Cleo Park"}
        proposal_task.deliver_proposal(draft["id"])
        assert [message.to for message in mail.outbox] == [[cleo.email]]

    def test_no_late_email_about_a_version_that_was_replaced(self, mia, deal, sent, cleo):
        ProposalRecipient.objects.filter(proposal=(before := sent(deal, [cleo]))).update(emailed_at=None)
        sent(deal, [cleo])
        mail.outbox.clear()
        proposal_task.deliver_proposal(str(before.id))
        assert not mail.outbox

    def test_a_letter_the_pdf_cannot_show(self, mia, draft, press, pdf):
        text = "The PDF can't show these letters: \u16a0. Change them and try again."
        pdf.problems = [UnsupportedLetters(text)]
        answer = press(mia, draft)
        assert (answer.status_code, answer.data["error"]) == (400, text)
        assert Proposal.objects.get().state == "draft"

    def test_version_two_replaces_version_one(self, mia, deal, sent, cleo):
        for state in ("sent", "declined", "changes", "closed", "accepted"):
            before = sent(deal, [cleo])
            Proposal.objects.filter(pk=before.pk).update(state=state)
            after = sent(deal, [cleo])
            before.refresh_from_db()
            assert before.state == ("accepted" if state == "accepted" else "replaced"), state
            assert (after.state, after.number) == ("sent", "PRO-0001")
            Proposal.objects.filter(pk=after.pk).update(state="declined")
        assert NumberSeries.objects.get(series="proposal").next_number == 2

    def test_the_deal_moves_to_its_stage(self, ws, mia, deal, sent, cleo):
        sent(deal, [cleo])
        deal.refresh_from_db()
        assert (deal.stage.key, DealMove.objects.get(deal=deal).moved_by) == ("sent", mia.user)
        # Never back from a later one
        later = next(stage for stage in stages_of(ws) if stage.key == "sent")
        later.pk, later.key, later.name, later.takes_sent, later.sort_order = None, "", "Contract", False, 3.5
        later.save()
        type(deal).objects.filter(pk=deal.pk).update(stage=later)
        sent(deal, [cleo])
        deal.refresh_from_db()
        assert deal.stage_id == later.id

    def test_history_holds_no_name_of_a_person_or_amount(self, mia, draft, press):
        press(mia, draft)
        rows = RecordActivity.objects.filter(record_type="proposal").order_by("created_at")
        assert [(row.verb, row.actor) for row in rows] == [("created", mia.user), ("sent", mia.user)]
        text = json.dumps([[row.old_value, row.new_value] for row in rows])
        assert "Cleo" not in text and "riverside.test" not in text


def _fail(to, contact, send):
    if to == [contact.email]:
        raise OSError("No route to host")


class TestTheEmails:
    def test_one_email_each_with_one_button(self, mia, draft, press, cleo, ada, until):
        press(mia, draft, [cleo, ada])
        assert sorted(message.to for message in mail.outbox) == sorted([[cleo.email], [ada.email]])
        message = next(message for message in mail.outbox if message.to == [cleo.email])
        assert message.subject == "Northside sent you a proposal: New website"
        assert message.reply_to == [mia.user.email]
        html, token = html_of(message), Proposal.objects.get().link_token
        assert html.count("href=") == 1 and html.count(token) == 2
        body = "Mia Diaz made this for Riverside Coffee. Read it, ask for changes, or accept it until "
        for text in (f"{body}{long_day(until)}.", "Hi Cleo, here it is.", "Read the proposal", "New website"):
            assert text in html
        # An amount in an inbox is one that anyone can read
        assert "10000" not in html and "10,000" not in html
        assert not message.attachments and not message.cc and not message.bcc

    def test_a_text_from_the_team_is_only_text(self, mia, draft, press):
        press(mia, draft, message="<b>Hi</b><script>alert(1)</script>")
        assert "<script>alert" not in html_of(mail.outbox[0]) and "&lt;b&gt;Hi" in html_of(mail.outbox[0])


class TestWhatStopsIt:
    def check(self, answer, status, text, field=None):
        assert (answer.status_code, answer.data["error"], answer.data.get("field")) == (status, text, field)
        assert not Proposal.objects.exclude(state="draft").exists()
        assert not mail.outbox and not SentDocument.objects.exists()
        assert not NumberSeries.objects.filter(series="proposal").exists()

    def test_what_is_missing(self, mia, riverside, press, cleo):
        def missing(deal, **fields):
            draft = mia.ok("post", of_deal(deal))
            if fields:
                draft = mia.ok("patch", url(draft), {"revision": 1, **fields})
            answer = press(mia, draft)
            assert answer.data["missing"] == draft["missing"]
            text = answer.data["error"]
            self.check(answer, 400, text)
            return text, [(row["code"], row["names"]) for row in answer.data["missing"]]

        one, two = (f"{count} missing before you can send this." for count in ("One thing is", "Two things are"))
        of_mia = {"client": riverside, "owner": mia.user}
        assert missing(offer(**of_mia)) == (one, [("price", [])])
        assert missing(offer(FIXED, HOURS_WITHOUT_PRICE, **of_mia)) == (one, [("line_price", ["Copywriting"])])
        assert missing(offer(HOURS_WITHOUT_PRICE, **of_mia), title=" ") == (two, [("title", []), ("price", [])])
        archived = offer(FIXED, **of_mia)
        type(riverside).objects.filter(pk=riverside.pk).update(archived_at=timezone.now())
        assert missing(archived) == (one, [("client_archived", [])])
        type(riverside).objects.filter(pk=riverside.pk).update(archived_at=None)
        type(cleo).objects.filter(pk=cleo.pk).update(can_approve=False)
        # They're there, so adding someone isn't what helps
        assert missing(offer(FIXED, **of_mia)) == (one, [("approver", [])])

    def test_a_closed_deal(self, ws, mia, deal, draft, press):
        type(deal).objects.update(stage=next(stage for stage in stages_of(ws) if stage.kind == "lost"))
        answer = press(mia, draft)
        assert [row["code"] for row in answer.data["missing"]] == ["deal_closed"]

    def test_who_it_goes_to(self, mia, draft, press, ben, dana, other_ws, make_contact):
        elsewhere = type(ben.company).objects.create(workspace=other_ws, name="Riverside Coffee", currency="USD")
        olga = make_contact(elsewhere, "Olga Pit")
        self.check(press(mia, draft, contact_ids=[]), 400, PICK, "contact_ids")
        for stranger in (dana, olga):
            self.check(press(mia, draft, [stranger]), 400, PICK, "contact_ids")
        self.check(press(mia, draft, contact_ids=[str(uuid4())]), 400, PICK, "contact_ids")
        for nonsense in (["x"], "x", None, {"a": 1}):
            assert press(mia, draft, contact_ids=nonsense).status_code == 400
        text = "Ben Ode can't approve yet. Change that on the client's page, or pick someone else."
        self.check(press(mia, draft, [ben]), 400, text, "contact_ids")

    def test_one_stranger_among_them_stops_it(self, mia, draft, press, cleo, dana):
        self.check(press(mia, draft, [cleo, dana]), 400, PICK, "contact_ids")

    def test_the_same_person_twice_is_one(self, mia, draft, press, cleo):
        assert len(press(mia, draft, [cleo, cleo]).data["recipients"]) == 1

    def test_the_last_day(self, ws, mia, draft, press):
        today = today_in(ws)
        for day in (today - timedelta(days=1), today + timedelta(days=367), None, "soon"):
            answer = press(mia, draft, valid_until=day and str(day))
            self.check(answer, 400, "Pick a date from today up to a year from now.", "valid_until")
        assert press(mia, draft, valid_until=str(today)).status_code == 200

    def test_a_message_that_is_too_long(self, mia, draft, press):
        self.check(press(mia, draft, message="x" * 5001), 400, "Keep the message under 5,000 characters.", "message")

    def test_a_draft_that_changed(self, mia, draft, press):
        mia.ok("patch", url(draft), {"revision": 1, "title": "Shop"})
        answer = press(mia, draft)
        self.check(answer, 409, "Someone else changed this proposal. Reload to see their version.")
        assert answer.data["code"] == "changed"

    def test_a_draft_that_changed_while_it_was_drawn(self, mia, draft, press, pdf):
        pdf.while_drawing = lambda: Proposal.objects.update(revision=7)
        assert press(mia, draft).data["code"] == "changed"
        assert Proposal.objects.get().state == "draft"

    def test_a_sent_one(self, mia, draft, press):
        press(mia, draft)
        mail.outbox.clear()
        answer = press(mia, draft)
        assert (answer.status_code, answer.data["error"]) == (409, "Mia Diaz sent this version just now.")
        Proposal.objects.update(state="declined")
        answer = press(mia, draft)
        assert (answer.status_code, answer.data["error"]) == (400, SENT_STAYS)
        assert not mail.outbox


class TestReminding:
    def test_once_a_day(self, clock, mia, deal, sent, cleo, ada, run):
        clock("2026-12-22T10:00:00+00:00")
        proposal = sent(deal, [cleo, ada])
        mail.outbox.clear()
        clock("2026-12-22T14:00:00+00:00")
        answer = run(mia, "post", url(proposal, "remind"))
        text = "They heard about this less than a day ago. You can remind them from tomorrow at 10:00."
        assert (answer.status_code, answer.data["error"]) == (400, text)
        clock("2026-12-23T09:58:00+00:00")
        assert "from today at 10:00." in run(mia, "post", url(proposal, "remind")).data["error"]
        assert not mail.outbox
        clock("2026-12-23T10:01:00+00:00")
        answer = run(mia, "post", url(proposal, "remind"))
        assert answer.status_code == 200
        assert answer.data["can_remind_from"].isoformat()[:16] == "2026-12-24T10:01"
        assert sorted(message.to for message in mail.outbox) == sorted([[cleo.email], [ada.email]])
        assert mail.outbox[0].subject == "Reminder: New website is waiting for your answer"
        for text in ("New website is still waiting for you", "The offer is open until January 21, 2027.", "Read the"):
            assert text in html_of(mail.outbox[0])
        assert run(mia, "post", url(proposal, "remind")).status_code == 400
        assert len(mail.outbox) == 2
        assert RecordActivity.objects.filter(record_type="proposal", verb="reminded").count() == 1

    def test_the_time_is_the_one_of_the_workspace(self, clock, ws, mia, deal, sent, cleo, run):
        type(ws).objects.update(timezone="Asia/Tokyo")
        clock("2026-12-22T20:00:00+00:00")
        deal.workspace.refresh_from_db()
        proposal = sent(deal, [cleo])
        assert "from tomorrow at 05:00." in run(mia, "post", url(proposal, "remind")).data["error"]

    def test_not_when_nobody_can_answer(self, clock, mia, deal, sent, cleo, run):
        clock("2026-12-22T10:00:00+00:00")
        proposal = sent(deal, [cleo])
        mail.outbox.clear()
        clock("2027-01-10T10:00:00+00:00")
        run(mia, "patch", url(proposal, "link"), {"is_on": False})
        text = "The link is off, so they couldn't open it. Switch it on first."
        assert run(mia, "post", url(proposal, "remind")).data["error"] == text
        run(mia, "patch", url(proposal, "link"), {"is_on": True})
        clock("2027-01-22T10:00:00+00:00")
        text = "This offer has ended. Make a new version to give them more time."
        assert run(mia, "post", url(proposal, "remind")).data["error"] == text
        for state in ("accepted", "declined", "changes", "closed", "replaced"):
            Proposal.objects.update(state=state)
            assert run(mia, "post", url(proposal, "remind")).status_code == 400, state
        assert not mail.outbox

    def test_a_draft(self, mia, draft, run):
        assert run(mia, "post", url(draft, "remind")).data["error"] == "Send this version first."


class TestSomeoneLater:
    def test_only_that_person_gets_an_email(self, mia, deal, sent, cleo, ada, run):
        proposal = sent(deal, [cleo])
        mail.outbox.clear()
        answer = run(mia, "post", url(proposal, "recipients"), {"contact_id": str(ada.id)})
        assert [row["name"] for row in answer.data["recipients"]] == ["Cleo Park", "Ada Lind"]
        assert [message.to for message in mail.outbox] == [[ada.email]]
        assert Proposal.objects.get().content == proposal.content
        answer = run(mia, "post", url(proposal, "recipients"), {"contact_id": str(ada.id)})
        assert (answer.status_code, answer.data["error"]) == (400, "Ada Lind has this already.")
        assert len(mail.outbox) == 1

    def test_who_cant_be_added(self, mia, deal, sent, cleo, ben, dana, run):
        proposal = sent(deal, [cleo])
        for contact_id, text in (
            (dana.id, PICK),
            (uuid4(), PICK),
            (ben.id, "Ben Ode can't approve yet. Change that on the client's page, or pick someone else."),
        ):
            answer = run(mia, "post", url(proposal, "recipients"), {"contact_id": str(contact_id)})
            assert (answer.status_code, answer.data["error"], answer.data["field"]) == (400, text, "contact_id")
        assert run(mia, "post", url(proposal, "recipients"), {}).status_code == 400
        assert ProposalRecipient.objects.count() == 1

    def test_a_corrected_address(self, clock, mia, deal, sent, riverside, make_contact, run):
        """The wrong address loses everything, and the right one gets what it would have had."""
        clock("2026-12-22T10:00:00+00:00")
        rita = make_contact(riverside, "Rita Moss", email="rita@wrong-company.test")
        proposal = sent(deal, [rita])
        mail.outbox.clear()
        mia.ok("patch", f"contacts/{rita.id}/", {"email": "rita@riverside.test"})
        clock("2026-12-24T10:00:00+00:00")
        answer = run(mia, "post", url(proposal, "remind"))
        text = "Nobody it was sent to is at the client with that address anymore. Add someone first."
        assert (answer.status_code, answer.data["error"]) == (400, text)
        answer = run(mia, "post", url(proposal, "recipients"), {"contact_id": str(rita.id)})
        [row] = answer.data["recipients"]
        assert (row["name"], row["email"]) == ("Rita Moss", "rita@riverside.test")
        assert row["added_at"].isoformat().startswith("2026-12-24T10:00:00")
        assert [message.to for message in mail.outbox] == [["rita@riverside.test"]]
        answer = run(mia, "post", url(proposal, "recipients"), {"contact_id": str(rita.id)})
        assert (answer.status_code, answer.data["error"]) == (400, "Rita Moss has this already.")

    def test_a_corrected_address_before_the_email_went_out(self, clock, mia, deal, sent, cleo, run):
        clock("2026-12-22T10:00:00+00:00")
        proposal = sent(deal, [cleo])
        ProposalRecipient.objects.update(emailed_at=None)
        type(cleo).objects.filter(pk=cleo.pk).update(email="park@riverside.test")
        mail.outbox.clear()
        clock("2026-12-22T10:11:00+00:00")
        data = {"recipient_id": str(ProposalRecipient.objects.get().id)}
        assert run(mia, "post", url(proposal, "emails"), data).status_code == 200
        assert [message.to for message in mail.outbox] == [["park@riverside.test"]]

    def test_when_someone_was_added(self, clock, mia, deal, sent, cleo, ada, run):
        clock("2026-12-22T10:00:00+00:00")
        proposal = sent(deal, [cleo])
        clock("2026-12-23T10:00:00+00:00")
        answer = run(mia, "post", url(proposal, "recipients"), {"contact_id": str(ada.id)})
        days = [row["added_at"].date().isoformat() for row in answer.data["recipients"]]
        assert days == ["2026-12-22", "2026-12-23"]

    @pytest.mark.parametrize("state", ["accepted", "declined", "changes", "closed", "replaced"])
    def test_only_while_its_sent(self, mia, deal, sent, cleo, ada, run, state):
        proposal = sent(deal, [cleo])
        Proposal.objects.update(state=state)
        assert run(mia, "post", url(proposal, "recipients"), {"contact_id": str(ada.id)}).status_code == 400

    def test_an_email_that_didnt_go_out(self, clock, mia, deal, sent, cleo, run):
        clock("2026-12-22T10:00:00+00:00")
        proposal = sent(deal, [cleo])
        mail.outbox.clear()
        data = {"recipient_id": str(ProposalRecipient.objects.get().id)}

        def again():
            answer = run(mia, "post", url(proposal, "emails"), data)
            return answer.status_code, answer.data.get("error")

        assert again() == (400, "Cleo Park got this email already.")
        ProposalRecipient.objects.update(emailed_at=None)
        assert again() == (400, "This email is still on its way. Try again in a few minutes.")
        clock("2026-12-22T10:11:00+00:00")
        assert again() == (200, None)
        assert [message.to for message in mail.outbox] == [[cleo.email]]
        assert again()[0] == 400

    def test_a_recipient_of_another_proposal(self, mia, deal, sent, cleo, riverside, run):
        proposal, other = sent(deal, [cleo]), sent(offer(FIXED, client=riverside, owner=mia.user), [cleo])
        data = {"recipient_id": str(other.recipients.get().id)}
        assert run(mia, "post", url(proposal, "emails"), data).status_code == 404


class TestTheLink:
    def test_off_and_on(self, mia, deal, sent, cleo, run):
        first, second = sent(deal, [cleo]), sent(deal, [cleo])
        assert run(mia, "patch", url(second, "link"), {"is_on": False}).data["link"]["is_on"] is False
        assert not Proposal.objects.filter(link_is_on=True).exists()
        assert run(mia, "patch", url(first, "link"), {"is_on": True}).data["link"]["is_on"] is True
        assert not Proposal.objects.filter(link_is_on=False).exists()
        assert run(mia, "patch", url(second, "link"), {"is_on": "maybe"}).status_code == 400

    def test_renewing_kills_every_old_link(self, mia, deal, sent, cleo, run):
        first, second = sent(deal, [cleo]), sent(deal, [cleo])
        old = {first.link_token, second.link_token}
        run(mia, "patch", url(second, "link"), {"is_on": False})
        link = run(mia, "post", url(second, "link")).data["link"]
        tokens = set(Proposal.objects.exclude(link_token=None).values_list("link_token", flat=True))
        assert len(tokens) == 1 and not tokens & old
        assert link["url"].endswith(tokens.pop()) and link["is_on"] is True
        assert mia.ok("get", url(first))["link"] is None

    def test_a_draft_has_none(self, mia, draft, run):
        for method, data in (("post", None), ("patch", {"is_on": True})):
            assert run(mia, method, url(draft, "link"), data).data["error"] == "Send this version first."

    def test_the_next_version_gets_a_link_that_works(self, mia, deal, sent, cleo, run):
        run(mia, "patch", url(sent(deal, [cleo]), "link"), {"is_on": False})
        assert sent(deal, [cleo]).link_is_on is True


ABOUT_ONE = [
    *(("post", "send"), ("post", "remind"), ("post", "emails")),
    *(("post", "recipients"), ("post", "link"), ("patch", "link")),
]


class TestWhoMay:
    @pytest.mark.parametrize(("method", "what"), ABOUT_ONE)
    def test_only_the_owner_and_admins(self, mia, noor, deal, sent, cleo, other_ws, person, web, method, what):
        """In front of everything else, so nobody learns more from an error."""
        proposal = sent(deal, [cleo])
        turn_on(other_ws, "sales")
        olga = Person(other_ws.owner, "/api/workspaces/southside")
        everything = person(money="all", projects=[web], name="Ann")
        for reader in (noor, everything, olga):
            assert reader.call(method, url(proposal, what), {}).status_code == 404
        assert person(role=5, projects=[web], name="Gus").call(method, url(proposal, what), {}).status_code == 403
        deal.members.create(user=noor.user)
        assert noor.call(method, url(proposal, what), {}).status_code == 403


@pytest.mark.django_db(transaction=True)
class TestAtTheSameMoment:
    def test_nothing_is_held_while_drawing(self, mia, draft, press, pdf):
        held = []
        pdf.while_drawing = lambda: held.append(connection.in_atomic_block)
        assert press(mia, draft).status_code == 200
        assert held == [False, False]

    def test_two_people_press_send(self, mia, draft, press, cleo, until):
        ready, answers = Barrier(8), []

        def work():
            try:
                ready.wait(timeout=30)
                answers.append(
                    Person(mia.user).call(
                        "post",
                        url(draft, "send"),
                        {"revision": 1, "contact_ids": [str(cleo.id)], "message": "", "valid_until": str(until)},
                    )
                )
            finally:
                connection.close()

        threads = [Thread(target=work) for _ in range(8)]
        for thread in threads:
            thread.start()
        for thread in threads:
            thread.join(timeout=60)
        assert sorted(answer.status_code for answer in answers) == [200] + [409] * 7
        assert {answer.data["error"] for answer in answers if answer.status_code == 409} == {
            "Mia Diaz sent this version just now."
        }
        assert NumberSeries.objects.get(series="proposal").next_number == 2
        assert [message.to for message in mail.outbox] == [[cleo.email]]
        assert SentDocument.objects.count() == 1

    def test_two_reminders(self, clock, mia, deal, sent, cleo):
        clock("2026-12-22T10:00:00+00:00")
        proposal = sent(deal, [cleo])
        mail.outbox.clear()
        clock("2026-12-24T10:00:00+00:00")
        ready, answers = Barrier(4), []

        def work():
            try:
                ready.wait(timeout=30)
                answers.append(Person(mia.user).call("post", url(proposal, "remind")).status_code)
            finally:
                connection.close()

        threads = [Thread(target=work) for _ in range(4)]
        for thread in threads:
            thread.start()
        for thread in threads:
            thread.join(timeout=60)
        assert sorted(answers) == [200, 400, 400, 400]
        assert len(mail.outbox) == 1
