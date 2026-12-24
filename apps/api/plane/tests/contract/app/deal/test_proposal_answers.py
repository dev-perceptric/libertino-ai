# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""What happens with the link from the email: reading a proposal, proving who you are, and answering."""

import hashlib
import json
import logging
import re
from datetime import timedelta
from threading import Barrier, Thread
from unittest import mock

import pytest
from django.core import mail
from django.db import connection
from django.utils import timezone

from plane.bgtasks.proposal_task import document_of
from plane.db.models import (
    Budget,
    ClientCompany,
    Deal,
    DealMove,
    Notification,
    Proposal,
    ProposalAnswer,
    RecordActivity,
    SentDocument,
    Service,
    TaxRate,
    User,
    Workspace,
)
from plane.tests.contract.app.budget.conftest import Person
from plane.tests.contract.app.deal.conftest import LinkReader
from plane.tests.contract.app.deal.test_proposals import url
from plane.tests.deals import AS_THEY_COME, offer
from plane.tests.factories import UserFactory
from plane.utils.budget_periods import today_in
from plane.utils.documents import DocumentError, document_bytes
from plane.utils.modules import turn_off

pytestmark = [pytest.mark.contract, pytest.mark.django_db, pytest.mark.usefixtures("pdf", "eager", "calm")]

GONE = "This link doesn't work anymore. Ask the person who sent it for a new one."
NOT_READY = "Something isn't ready on our side. Try again in a minute."
PAGE = {
    *("id", "number", "version", "is_newer_than_link", "title", "language", "state", "valid_until", "sent_at"),
    *("style", "client_name", "sent_by", "parts", "you", "answer", "has_terms"),
}
WORDS = {
    "accepted": {"signature": "Cleo Park", "agreed": True},
    "changes": {"note": "Can we start in March?"},
    "declined": {"note": ""},
}
STATE = {"accepted": "accepted", "changes": "changes", "declined": "declined"}


def said(kind="accepted", version=1, **changes):
    return {"version": version, "answer": kind, "name": "Cleo Park", **WORDS[kind], **changes}


def code_in(message):
    return re.search(r"Your code is (\d{8})", message.body).group(1)


@pytest.fixture
def proposal(sent, deal, cleo):
    found = sent(deal, [cleo])
    mail.outbox.clear()
    return found


@pytest.fixture
def ask(link, django_capture_on_commit_callbacks):
    """Asks for a code by email and types it in the answer."""

    def go(proposal, email="cleo@riverside.test", data=None, **fields):
        reader = link(proposal, **fields)
        assert reader.call("post", "code/", {"email": email}).status_code == 204
        code = code_in(mail.outbox[-1])
        with django_capture_on_commit_callbacks(execute=True):
            return reader.call("post", "answer/", {**(data or said()), "email": email, "code": code})

    return go


@pytest.fixture
def signed_in(link, cleo, django_capture_on_commit_callbacks):
    """Answers as Cleo, who's signed in."""

    def go(proposal, data=None, user=None):
        with django_capture_on_commit_callbacks(execute=True):
            return link(proposal, user or cleo.user).call("post", "answer/", data or said())

    return go


def failed(answer):
    return answer.status_code, answer.data.get("code"), answer.data["error"]


class TestReading:
    def test_anyone_with_the_link_can_read(self, link, proposal):
        answer = link(proposal).call("get")
        assert answer.status_code == 200, answer.data
        assert (answer["X-Robots-Tag"], answer["Cache-Control"]) == ("noindex, nofollow", "private, no-store")
        assert set(answer.data) == PAGE
        assert (answer.data["you"], answer.data["answer"], answer.data["is_newer_than_link"]) == (None, None, False)
        assert (answer.data["state"], answer.data["client_name"]) == ("sent", "Riverside Coffee")
        # Nothing says what's behind it
        for secret in (proposal.link_token, str(proposal.deal_id), "snapshot", "chance", "cleo@riverside.test"):
            assert secret not in answer.content.decode()

    def test_an_old_link_shows_the_newest(self, mia, link, sent, deal, cleo, proposal):
        second = sent(deal, [cleo], title="Shop")
        mia.ok("post", f"deals/{deal.id}/proposals/")
        page = link(proposal).call("get").data
        assert (page["version"], page["title"], page["is_newer_than_link"]) == (2, "Shop", True)
        assert link(second).call("get").data["is_newer_than_link"] is False
        # What was accepted stays what it is, whatever comes after
        Proposal.objects.filter(pk=proposal.pk).update(state="accepted")
        assert link(proposal).call("get").data["version"] == 1

    def test_links_that_do_not_work(self, ws, mia, other_ws, link, proposal):
        readers = [link(proposal, slug="southside"), link(proposal, slug="nowhere")]
        readers += [LinkReader(token) for token in ("", "x", "k" * 43, "\xe9", proposal.link_token + "x")]
        for reader in readers:
            for method, path in (("get", ""), ("get", "pdf/"), ("post", "opened/"), ("post", "answer/")):
                answer = reader.call(method, path, said() if method == "post" else None)
                assert (answer.status_code, answer.data) == (404, {"error": GONE}), path
                assert answer["X-Robots-Tag"] == "noindex, nofollow"
        for path in ("", "pdf/"):
            mia.ok("patch", url(proposal, "link"), {"is_on": False})
            assert link(proposal).call("get", path).data == {"error": GONE}
            mia.ok("patch", url(proposal, "link"), {"is_on": True})
            assert link(proposal).call("get", path).status_code == 200
        mia.ok("post", url(proposal, "link"))
        assert link(proposal).call("get").status_code == 404
        proposal.refresh_from_db()
        Workspace.objects.filter(pk=ws.pk).update(deleted_at=timezone.now())
        assert link(proposal).call("get").status_code == 404

    def test_after_the_last_day(self, clock, ws, link, proposal):
        Workspace.objects.update(timezone="Europe/Amsterdam")
        until = proposal.valid_until
        clock(f"{until}T22:59:00+00:00")
        assert link(proposal).call("get").data["state"] == "sent"
        clock(f"{until}T23:01:00+00:00")
        page = link(proposal).call("get").data
        assert (page["state"], len(page["parts"])) == ("expired", 2)

    def test_the_key_is_in_no_log(self, caplog, link, proposal, monkeypatch):
        monkeypatch.setattr(logging.getLogger("plane.api.request"), "propagate", True)
        with caplog.at_level(logging.INFO):
            reader = link(proposal)
            for method, path in (("get", ""), ("post", "code/"), ("post", "answer/"), ("get", "pdf/")):
                reader.call(method, path, {**said(), "email": "cleo@riverside.test"} if method == "post" else None)
        assert "proposal-link/answer/" in caplog.text
        assert proposal.link_token not in caplog.text
        assert proposal.link_token not in str([record.__dict__ for record in caplog.records])

    def test_reading_changes_nothing(self, link, proposal):
        before = RecordActivity.objects.count()
        for _ in range(5):
            assert link(proposal).call("get").status_code == 200
        proposal.refresh_from_db()
        assert (proposal.first_opened_at, RecordActivity.objects.count()) == (None, before)

    def test_opened_ignores_the_team(self, admin, mia, link, proposal):
        for member in (admin, mia):
            assert link(proposal, member.user).call("post", "opened/").status_code == 204
        proposal.refresh_from_db()
        assert proposal.first_opened_at is None
        link(proposal).call("post", "opened/")
        proposal.refresh_from_db()
        first = proposal.first_opened_at
        assert first is not None
        link(proposal).call("post", "opened/")
        proposal.refresh_from_db()
        assert proposal.first_opened_at == first
        assert RecordActivity.objects.filter(verb="opened", actor=None, source="portal").count() == 1
        assert mia.ok("get", url(proposal))["first_opened_at"] == first

    def test_works_with_sales_turned_off(self, ws, link, proposal, signed_in):
        turn_off(ws, "sales")
        for path in ("", "pdf/"):
            assert link(proposal).call("get", path).status_code == 200
        assert signed_in(proposal).status_code == 200
        assert Deal.objects.get().stage.kind == "won"

    def test_asking_for_a_new_one(self, clock, link, mia, proposal, django_capture_on_commit_callbacks):
        def again():
            with django_capture_on_commit_callbacks(execute=True):
                return link(proposal).call("post", "ask-again/")

        clock(f"{proposal.valid_until}T10:00:00+00:00")
        assert again().status_code == 400
        assert not Notification.objects.exists()
        late = proposal.valid_until + timedelta(days=1)
        clock(f"{late}T10:00:00+00:00")
        for _ in range(3):
            assert again().status_code == 204
        [told] = Notification.objects.all()
        assert told.receiver == mia.user
        text = "Someone at Riverside Coffee would like a new version of New website"
        assert [(message.to, message.subject) for message in mail.outbox] == [([mia.user.email], text)]
        clock(f"{late + timedelta(days=1)}T10:00:00+00:00")
        again()
        assert Notification.objects.count() == 2

    def test_a_link_gives_the_pdf_as_sent(self, link, pdf, proposal, signed_in):
        first = document_bytes(document_of(proposal))
        answer = link(proposal).call("get", "pdf/")
        assert (answer.content, answer["Content-Type"]) == (first, "application/pdf")
        assert answer["X-Robots-Tag"] == "noindex, nofollow"
        assert signed_in(proposal).status_code == 200
        for path in ("pdf/", "pdf/?copy=signed"):
            answer = link(proposal).call("get", path)
            assert answer.content == first
            assert b"203.0.113.7" not in answer.content and b"cleo@" not in answer.content

    def test_a_pdf_that_is_not_there_yet(self, link, pdf, version_of, proposal):
        SentDocument.objects.filter(record_id=proposal.id)._raw_delete("default")
        pdf.problems = [DocumentError("We couldn't make the PDF just now.")]
        answer = link(proposal).call("get", "pdf/")
        assert (answer.status_code, answer.data["error"]) == (503, NOT_READY)
        assert link(proposal).call("get", "pdf/").status_code == 200


class TestCodes:
    def test_who_gets_one(self, link, proposal, ben, dana, cleo):
        text = "This proposal wasn't sent to this address. Ask Northside to add you."
        for email in (ben.email, dana.email, "someone@else.test"):
            answer = link(proposal).call("post", "code/", {"email": email})
            assert failed(answer) == (403, "not_sent_to_you", text)
        for email in ("", "cleo", None):
            answer = link(proposal).call("post", "code/", {"email": email})
            assert (answer.status_code, answer.data["error"], answer.data["field"]) == (
                *(400, "Type your email address.", "email"),
            )
        assert not mail.outbox
        assert link(proposal).call("post", "code/", {"email": " Cleo@Riverside.test "}).status_code == 204
        [message] = mail.outbox
        assert (message.to, message.subject) == ([cleo.email], "Your code for New website")
        html = message.alternatives[0][0]
        assert "href=" not in html and "button" not in html.lower().replace("role=", "")
        assert "Type it on the proposal&#x27;s page to confirm it&#x27;s you. It works for 10 minutes." in html

    def test_someone_who_was_removed_and_added_again(self, ask, sent, deal, cleo, riverside, mia, make_contact):
        proposal = sent(deal, [cleo])
        cleo.delete()
        again = make_contact(riverside, "Cleo Park")
        mia.ok("post", url(proposal, "recipients"), {"contact_id": str(again.id)})
        assert ask(proposal).status_code == 200
        assert ProposalAnswer.objects.get().contact == again

    def test_the_old_address_of_someone(self, link, ask, sent, deal, mia, riverside, make_contact):
        """What went to a wrong address can't be answered from there once it's corrected."""
        rita = make_contact(riverside, "Rita Moss", email="rita@wrong-company.test")
        proposal = sent(deal, [rita])
        stranger = UserFactory(email=rita.email, is_email_verified=True)
        assert link(proposal, stranger).call("get").data["you"]["can_answer"] is True
        mia.ok("patch", f"contacts/{rita.id}/", {"email": "rita@riverside.test"})
        mail.outbox.clear()
        for email in ("rita@wrong-company.test", "rita@riverside.test"):
            answer = link(proposal).call("post", "code/", {"email": email})
            assert failed(answer)[:2] == (403, "not_sent_to_you")
        assert link(proposal, stranger).call("get").data["you"]["why_not"] == "not_sent_to_you"
        assert not mail.outbox and not ProposalAnswer.objects.exists()
        mia.ok("post", url(proposal, "recipients"), {"contact_id": str(rita.id)})
        assert link(proposal).call("post", "code/", {"email": "rita@wrong-company.test"}).status_code == 403
        who = {"name": "Rita Moss", "signature": "Rita Moss"}
        assert ask(proposal, "rita@riverside.test", said(**who)).status_code == 200

    def test_no_code_for_someone_who_cant_approve(self, link, proposal, cleo):
        type(cleo).objects.filter(pk=cleo.pk).update(can_approve=False)
        assert failed(link(proposal).call("post", "code/", {"email": cleo.email}))[:2] == (403, "cannot_approve")
        assert not mail.outbox

    def test_no_code_for_what_is_over(self, link, proposal, cleo):
        Proposal.objects.update(state="closed")
        assert failed(link(proposal).call("post", "code/", {"email": cleo.email}))[:2] == (409, "closed")

    def test_what_a_code_can_run_into(self, link, calm, proposal, cleo):
        reader, data = link(proposal), {**said(), "email": cleo.email}
        assert failed(reader.call("post", "answer/", data))[:2] == (400, "code_needed")
        ended, wrong = "That code has ended. Ask for a new one.", "That code isn't right. Check the newest email."
        assert failed(reader.call("post", "answer/", {**data, "code": "12345678"})) == (400, None, ended)
        reader.call("post", "code/", {"email": cleo.email})
        right = code_in(mail.outbox[-1])
        bad = "11111111" if right != "11111111" else "22222222"
        for _ in range(5):
            answer = reader.call("post", "answer/", {**data, "code": bad})
            assert (failed(answer), answer.data["field"]) == ((400, None, wrong), "code")
        calm()
        answer = reader.call("post", "answer/", {**data, "code": right})
        text = "That's too many tries. Wait ten minutes and ask for a new code."
        assert failed(answer) == (429, None, text)
        for _ in range(3):
            assert reader.call("post", "code/", {"email": cleo.email}).status_code == 204
        assert failed(reader.call("post", "code/", {"email": cleo.email})) == (429, None, text)
        assert not ProposalAnswer.objects.exists()

    def test_a_code_is_for_one_proposal(self, link, sent, proposal, cleo, riverside, mia):
        other = sent(offer({"name": "Fee", "price": "5", "quantity": "1"}, client=riverside, owner=mia.user), [cleo])
        link(other).call("post", "code/", {"email": cleo.email})
        data = {**said(), "email": cleo.email, "code": code_in(mail.outbox[-1])}
        assert link(proposal).call("post", "answer/", data).status_code == 400
        assert link(other).call("post", "answer/", data).status_code == 200

    def test_ten_tries_a_minute(self, link, proposal):
        reader = link(proposal)
        answers = [reader.call("post", "code/", {"email": "someone@else.test"}).status_code for _ in range(11)]
        assert answers == [403] * 10 + [429]
        answer = reader.call("post", "answer/", said())
        assert failed(answer) == (429, "too_many", "That's a lot at once. Wait a minute and try again.")
        # Reading goes on
        assert reader.call("get").status_code == 200

    def test_nobody_gets_signed_in_or_an_account(self, ask, sent, deal, riverside, make_contact, pdf):
        lead = make_contact(riverside, "Lee Ray")
        found, before = sent(deal, [lead]), User.objects.count()
        answer = ask(found, email=lead.email, data=said(name="Lee Ray", signature="Lee Ray"))
        assert answer.status_code == 200, answer.data
        assert (User.objects.count(), answer.cookies) == (before, {})


class TestAccepting:
    def test_accepting_wins_the_deal(self, ws, ask, proposal, deal, cleo):
        answer = ask(proposal, data=said(name="Cleo  Park", signature="cleo park"))
        assert answer.status_code == 200, answer.data
        assert (answer.data["state"], answer.data["answer"]["name"]) == ("accepted", "Cleo Park")
        assert set(answer.data["answer"]) == {"answer", "name", "answered_at"}
        given = ProposalAnswer.objects.get()
        assert (given.answer, given.contact, given.email) == ("accepted", cleo, "cleo@riverside.test")
        assert (given.name, given.signature, given.ip_address) == ("Cleo Park", "cleo park", "203.0.113.7")
        assert (given.browser, given.recorded_by, given.replaced_snapshot) == ("Firefox 140 on macOS", None, None)
        deal.refresh_from_db()
        assert (deal.stage.kind, deal.budget.state, deal.client.stage) == ("won", "active", "client")
        assert Proposal.objects.get().state == "accepted"

    def test_signed_in_needs_no_code(self, signed_in, proposal, link, cleo):
        assert link(proposal, cleo.user).call("get").data["you"] == {
            **{"name": "Cleo Park", "can_answer": True, "why_not": ""}
        }
        assert signed_in(proposal).status_code == 200
        assert ProposalAnswer.objects.get().contact == cleo

    def test_an_address_counts_once_its_verified(self, signed_in, proposal, link, cleo):
        same = UserFactory(email=cleo.email, is_email_verified=False)
        type(cleo).objects.filter(pk=cleo.pk).update(user=None)
        assert link(proposal, same).call("get").data["you"]["why_not"] == "not_sent_to_you"
        assert failed(signed_in(proposal, {**said(), "email": cleo.email}, user=same))[:2] == (400, "code_needed")
        User.objects.filter(pk=same.pk).update(is_email_verified=True)
        same.refresh_from_db()
        assert signed_in(proposal, user=same).status_code == 200

    def test_someone_else_on_the_same_computer(self, signed_in, sent, deal, cleo, ada):
        """Cleo is signed in, and Ada types her own address."""
        answer = signed_in(sent(deal, [cleo, ada]), said(email=ada.email, name="Ada Lind", signature="Ada Lind"))
        assert failed(answer)[:2] == (400, "code_needed")

    def test_a_member_cannot_answer_for_the_client(self, admin, signed_in, proposal, cleo):
        assert failed(signed_in(proposal, {**said(), "email": cleo.email}, user=admin.user))[:2] == (
            *(400, "code_needed"),
        )
        assert signed_in(proposal, user=admin.user).data["field"] == "email"

    def test_what_was_accepted_is_what_counts(self, ws, mia, riverside, sent, signed_in, cleo):
        riverside.tax_rate = TaxRate.objects.create(workspace=ws, name="VAT", percent="21")
        riverside.save()
        build = {"name": "Build", "billing": "fixed", "unit": "piece", "quantity": "1", "price": "8000"}
        deal = offer({"name": "Design", "quantity": "40", "price": "100"}, build, client=riverside, owner=mia.user)
        proposal = sent(deal, [cleo])
        assert proposal.content["parts"][1]["price"]["total"] == "14520.00"
        Service.objects.filter(name="Design").update(price="112.50")
        Service.objects.filter(name="Build").update(price="9000")
        page = mia.ok("get", url(proposal))
        assert (page["total"], page["deal_total"], page["has_changed"]) == ("12000.00", "13500.00", True)
        assert signed_in(proposal).status_code == 200
        lines = Service.objects.order_by("sort_order").values_list("name", "quantity", "price")
        assert [(name, float(quantity * price)) for name, quantity, price in lines] == [
            *(("Design", 4000.0), ("Build", 8000.0))
        ]
        assert Budget.objects.get().state == "active"
        assert mia.ok("get", url(proposal))["answer"]["prices_back"] is True
        kept = ProposalAnswer.objects.get().replaced_snapshot["lines"]
        assert [line["price"] for line in kept] == ["112.50", "9000.00"]
        rows = RecordActivity.objects.filter(verb="accepted")
        money = rows.get(field="total")
        assert (money.old_value, money.new_value, money.is_money) == ("13500.00", "12000.00", True)

    def test_the_fingerprint_matches(self, mia, signed_in, proposal):
        signed_in(proposal)
        assert mia.ok("get", url(proposal))["answer"]["prices_back"] is False
        first = document_of(Proposal.objects.get())
        printed = hashlib.sha256(document_bytes(first)).hexdigest()
        assert ProposalAnswer.objects.get().fingerprint == printed == first.sha256

    def test_history_holds_no_name(self, signed_in, proposal, cleo):
        Service.objects.filter(name="Homepage").update(price="1")
        signed_in(proposal)
        rows = RecordActivity.objects.filter(verb__in=["accepted", "won", "updated", "sent"])
        assert rows.filter(verb="accepted", field="contact", new_value=str(cleo.id), actor=None).exists()
        text = json.dumps([[row.old_value, row.new_value] for row in RecordActivity.objects.all()])
        assert "Cleo" not in text and cleo.email not in text
        # A client is never someone who worked on it
        for model in (Deal, Budget, Service, Proposal, DealMove, ClientCompany):
            assert not model.objects.filter(updated_by=cleo.user).exists(), model
            assert not model.objects.filter(created_by=cleo.user).exists(), model

    def test_the_wizard_starts_on_the_agreed_day(self, ws, mia, sent, deal, cleo, signed_in):
        starts_on = today_in(ws) + timedelta(days=40)
        proposal = sent(deal, [cleo], starts_on=starts_on)
        assert mia.ok("get", f"deals/{deal.id}/start/")["starts_on"] == today_in(ws)
        signed_in(proposal)
        assert mia.ok("get", f"deals/{deal.id}/start/")["starts_on"] == starts_on

    def test_no_document_no_answer(self, link, ask, pdf, proposal, cleo):
        SentDocument.objects.filter(record_id=proposal.id)._raw_delete("default")
        reader = link(proposal)
        reader.call("post", "code/", {"email": cleo.email})
        data = {**said(), "email": cleo.email, "code": code_in(mail.outbox[-1])}
        pdf.problems = [DocumentError("We couldn't make the PDF just now.")]
        answer = reader.call("post", "answer/", data)
        assert (answer.status_code, answer.data["error"]) == (503, NOT_READY)
        assert not ProposalAnswer.objects.exists()
        # The code still works
        assert reader.call("post", "answer/", data).status_code == 200

    def test_a_win_that_fails_keeps_nothing(self, link, cleo, proposal):
        Service.objects.filter(name="Homepage").update(price="1")
        reader = link(proposal, cleo.user)
        with mock.patch("plane.utils.proposal_answers.win_deal", side_effect=RuntimeError("Broken")):
            assert reader.call("post", "answer/", said()).status_code == 500
        assert not ProposalAnswer.objects.exists()
        assert Proposal.objects.get().state == "sent"
        assert Service.objects.get(name="Homepage").price == 1
        assert Deal.objects.get().stage.kind == "open"


class TestOtherAnswers:
    @pytest.mark.parametrize("kind", ["changes", "declined"])
    def test_they_move_nothing(self, signed_in, proposal, deal, kind):
        deal.refresh_from_db()
        before = (deal.stage_id, deal.budget.state)
        Service.objects.filter(name="Homepage").update(price="1")
        assert signed_in(proposal, said(kind)).data["state"] == kind
        deal.refresh_from_db()
        assert (deal.stage_id, deal.budget.state) == before
        assert Service.objects.get(name="Homepage").price == 1
        given = ProposalAnswer.objects.get()
        assert (given.answer, given.note, given.signature) == (kind, WORDS[kind]["note"], "")
        verb = {"changes": "changes_asked", "declined": "declined"}[kind]
        assert RecordActivity.objects.filter(verb=verb, record_id=proposal.id).exists()

    def test_the_team_reads_the_note_and_a_link_doesnt(self, mia, link, signed_in, proposal):
        signed_in(proposal, said("changes"))
        assert mia.ok("get", url(proposal))["answer"]["note"] == "Can we start in March?"
        assert "March" not in link(proposal).call("get").content.decode()


class TestWhatAnAnswerRunsInto:
    def test_the_words(self, signed_in, proposal):
        for data, field, text in (
            (said(name=" "), "name", "Type your full name."),
            (said("declined", name=""), "name", "Type your full name."),
            (said(signature="Cleo"), "signature", "Type your name the same way as above."),
            (said(signature=""), "signature", "Type your name the same way as above."),
            (said(agreed=False), "agreed", "Tick the box to accept."),
            (said("changes", note=" "), "note", "Tell Northside what you'd like to change."),
            ({**said(), "answer": "maybe"}, "answer", "Say if you accept it, decline it or want changes."),
        ):
            answer = signed_in(proposal, data)
            assert (answer.status_code, answer.data.get("field"), answer.data["error"]) == (400, field, text)
        assert not ProposalAnswer.objects.exists()

    def test_an_old_version(self, signed_in, sent, deal, cleo, proposal):
        second = sent(deal, [cleo])
        text = "There's a newer version of this proposal. Have a look at that one first."
        assert failed(signed_in(proposal)) == (409, "newer", text)
        assert Proposal.objects.get(pk=second.pk).state == "sent"
        # Its own link and the old one both work for the newest
        assert signed_in(proposal, said(version=2)).status_code == 200

    def test_the_first_answer_stands(self, calm, signed_in, sent, riverside, mia, cleo):
        for kind, text in (
            ("accepted", "Cleo Park already accepted this proposal."),
            ("changes", "Cleo Park already asked for changes."),
            ("declined", "Cleo Park already declined it."),
        ):
            calm()
            line = {"name": "Fee", "price": "5", "quantity": "1"}
            found = sent(offer(line, client=riverside, owner=mia.user), [cleo])
            assert signed_in(found, said(kind)).status_code == 200
            for again in ("accepted", "declined"):
                assert failed(signed_in(found, said(again))) == (409, "answered", text)

    def test_after_the_last_day(self, clock, signed_in, proposal):
        late = proposal.valid_until + timedelta(days=1)
        clock(f"{late}T10:00:00+00:00")
        day = f"{proposal.valid_until:%B} {proposal.valid_until.day}, {proposal.valid_until.year}"
        # Also with nothing filled in: first comes whether there's something to answer
        for data in (said(), {"version": 1, "answer": "accepted"}):
            text = f"This offer ended on {day}. Ask Northside for a new one."
            assert failed(signed_in(proposal, data)) == (409, "ended", text)

    def test_winning_by_hand_closes_it(self, mia, link, signed_in, proposal, deal):
        path = f"deals/{deal.id}/win/"
        answer = mia.call("post", path, {"start": None})
        assert (answer.status_code, answer.data["code"]) == (409, "proposal_open")
        mia.ok("post", path, {"start": None, "closes_proposal": True})
        assert link(proposal).call("get").data["state"] == "closed"
        assert failed(signed_in(proposal)) == (409, "closed", "This proposal is no longer open.")

    def test_only_who_it_was_sent_to(self, calm, signed_in, sent, deal, cleo, ada, ben, dana):
        proposal = sent(deal, [cleo, ada])
        text = "This proposal wasn't sent to this address. Ask Northside to add you."
        for stranger in (ben, dana):
            data = {**said(), "email": stranger.email}
            assert failed(signed_in(proposal, data, user=stranger.user)) == (403, "not_sent_to_you", text)
        type(ada).objects.filter(pk=ada.pk).update(can_approve=False)
        text = "You can read this, and someone else at Riverside Coffee has to answer. Ask Northside to change that."
        assert failed(signed_in(proposal, user=ada.user)) == (403, "cannot_approve", text)
        calm()
        email = cleo.email
        cleo.delete()
        assert failed(signed_in(proposal, {**said(), "email": email}))[:2] == (403, "not_sent_to_you")
        assert not ProposalAnswer.objects.exists()

    def test_hours_as_they_come_can_be_accepted(self, signed_in, sent, riverside, mia, cleo):
        proposal = sent(offer(AS_THEY_COME, client=riverside, owner=mia.user), [cleo])
        assert proposal.subtotal is None
        assert signed_in(proposal).status_code == 200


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

    def test_eight_at_once(self, link, proposal, cleo, sent):
        document_of(proposal)

        def press(kind):
            return lambda: link(proposal, cleo.user).call("post", "answer/", said(kind))

        answers = self.together(*[press(kind) for kind in ("accepted", "declined", "changes", "accepted") * 2])
        assert sorted(answer.status_code for answer in answers) == [200] + [409] * 7
        assert {answer.data["code"] for answer in answers if answer.status_code == 409} == {"answered"}
        given = ProposalAnswer.objects.get()
        assert Proposal.objects.get().state == STATE[given.answer]
        assert DealMove.objects.filter(to_kind="won").count() == (given.answer == "accepted")

    def test_a_yes_while_the_next_version_goes_out(self, mia, link, proposal, deal, cleo):
        draft = mia.ok("post", f"deals/{deal.id}/proposals/")
        data = {
            **{"revision": 1, "contact_ids": [str(cleo.id)], "message": ""},
            "valid_until": str(proposal.valid_until),
        }
        yes, sending = (
            lambda: link(proposal, cleo.user).call("post", "answer/", said()),
            lambda: Person(mia.user).call("post", url(draft, "send"), data),
        )
        self.together(yes, sending)
        first, second = Proposal.objects.order_by("version")
        # Either the yes counts, or there's a newer version. Never both
        assert (first.state, second.state) in {("accepted", "draft"), ("replaced", "sent")}
        assert ProposalAnswer.objects.count() == (first.state == "accepted")

    def test_a_yes_while_someone_wins_or_changes_it(self, mia, link, proposal, deal, cleo):
        line = Service.objects.get(name="Homepage")
        path = f"budgets/{deal.budget_id}/lines/{line.id}/"
        self.together(
            lambda: link(proposal, cleo.user).call("post", "answer/", said()),
            lambda: Person(mia.user).call("patch", path, {"version": line.version, "price": "1"}),
        )
        assert Proposal.objects.get().state == "accepted"
        # Whoever was first, the client gets what they read
        assert Service.objects.get(name="Homepage").price == 6000
