# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""What a client says to a proposal. The first answer to a version is the only one.

A yes puts the services back the way they were when it was sent, and wins the deal. Both happen in the transaction
that keeps the answer, so there's never one without the others.
"""

# Python imports
from dataclasses import dataclass

# Third party imports
from crum import impersonate

# Django imports
from django.db import transaction
from django.utils import timezone

# Module imports
from plane.bgtasks.proposal_task import document_of, long_day
from plane.db.models import AnswerKind, PriceShows, Proposal, ProposalAnswer, ProposalRecipient, ProposalState
from plane.utils.activity import Change, record_activity
from plane.utils.budget_periods import today_in
from plane.utils.client_portal import portal_settings_data
from plane.utils.deal_rules import DealError
from plane.utils.deals import locked_deal, win_deal
from plane.utils.documents import DocumentError
from plane.utils.portal_proposals import person_at
from plane.utils.proposal_page import price_data, shown_state
from plane.utils.proposal_snapshot import restore

NOT_READY = "Something isn't ready on our side. Try again in a minute."
STATES = {
    AnswerKind.ACCEPTED: ProposalState.ACCEPTED,
    AnswerKind.DECLINED: ProposalState.DECLINED,
    AnswerKind.CHANGES: ProposalState.CHANGES,
}
VERBS = {AnswerKind.ACCEPTED: "accepted", AnswerKind.DECLINED: "declined", AnswerKind.CHANGES: "changes_asked"}
SAID = {
    ProposalState.ACCEPTED: "already accepted this proposal.",
    ProposalState.DECLINED: "already declined it.",
    ProposalState.CHANGES: "already asked for changes.",
}


@dataclass(frozen=True)
class Words:
    """What someone filled in."""

    kind: str
    version: int
    name: str = ""
    signature: str = ""
    agreed: bool = False
    note: str = ""


@dataclass(frozen=True)
class Visitor:
    """From where an answer came."""

    ip: str | None = None
    browser: str = ""


def agency_of(proposal) -> str:
    return portal_settings_data(proposal.workspace)["name"]


# What an answer can run into, in the order people hear it
def check_state(proposal, version) -> None:
    """``proposal`` is the newest version, and ``version`` the one that was on the screen."""
    if version != proposal.version:
        text = "There's a newer version of this proposal. Have a look at that one first."
        raise DealError(text, code="newer", status=409)
    if proposal.state in SAID:
        answer = ProposalAnswer.objects.filter(proposal=proposal).first()
        name = (answer and answer.name) or "Someone"
        raise DealError(f"{name} {SAID[proposal.state]}", code="answered", status=409)
    if shown_state(proposal, today_in(proposal.workspace)) == "expired":
        day = long_day(proposal.content["valid_until"])
        text = f"This offer ended on {day}. Ask {agency_of(proposal)} for a new one."
        raise DealError(text, code="ended", status=409)
    if proposal.state != ProposalState.SENT:
        raise DealError("This proposal is no longer open.", code="closed", status=409)


def _same(one, two) -> bool:
    return " ".join(one.split()).casefold() == " ".join(two.split()).casefold()


def check_words(proposal, words) -> None:
    if not words.name.strip():
        raise DealError("Type your full name.", field="name")
    if words.kind == AnswerKind.ACCEPTED:
        if not _same(words.signature, words.name):
            raise DealError("Type your name the same way as above.", field="signature")
        if not words.agreed:
            raise DealError("Tick the box to accept.", field="agreed")
    if words.kind == AnswerKind.CHANGES and not words.note.strip():
        raise DealError(f"Tell {agency_of(proposal)} what you'd like to change.", field="note")


def recipient_with(proposal, email) -> ProposalRecipient | None:
    address = email.strip().lower()
    return next((row for row in proposal.recipients.all() if row.email == address), None)


def check_person(proposal, recipient) -> None:
    contact = person_at(proposal, recipient)
    if contact is None:
        text = f"This proposal wasn't sent to this address. Ask {agency_of(proposal)} to add you."
        raise DealError(text, code="not_sent_to_you", status=403)
    if not contact.can_approve:
        client, us = proposal.deal.client.name, agency_of(proposal)
        text = f"You can read this, and someone else at {client} has to answer. Ask {us} to change that."
        raise DealError(text, code="cannot_approve", status=403)


# Saving it
def answer(proposal, words, recipient, visitor, *, prove=lambda: None) -> ProposalAnswer:
    """``prove`` makes sure it's really them. It comes last, so a typo in a name doesn't cost a code."""
    check_state(proposal, words.version)
    check_words(proposal, words)
    check_person(proposal, recipient)
    document = _document_of(proposal)
    prove()
    # Whoever is signed in is a client, and never someone who changed a deal or a budget
    with impersonate(None), transaction.atomic():
        deal, held = _hold(proposal)
        check_state(held, words.version)
        # They can have left while we waited
        recipient = ProposalRecipient.objects.select_related("contact").get(pk=recipient.pk)
        check_person(held, recipient)
        return _save(
            held,
            deal,
            kind=words.kind,
            by=None,
            source="portal",
            fingerprint=document.sha256,
            contact=recipient.contact,
            name=" ".join(words.name.split()),
            email=recipient.email,
            signature=" ".join(words.signature.split()) if words.kind == AnswerKind.ACCEPTED else "",
            note=words.note.strip(),
            ip_address=visitor.ip or None,
            browser=visitor.browser[:500],
        )


def _document_of(proposal):
    """Its PDF as it was sent, so the answer says exactly what was read. Making it now takes seconds."""
    try:
        return document_of(proposal)
    except DocumentError:
        raise DealError(NOT_READY, status=503)


def _hold(proposal):
    """The deal and the newest version that was sent, until the end of the transaction."""
    deal = locked_deal(proposal.workspace.slug, proposal.deal_id)
    versions = Proposal.objects.select_for_update().filter(deal=deal, sent_at__isnull=False).order_by("-version")
    held = list(versions)[0]
    held.deal, held.workspace = deal, deal.workspace
    return deal, held


def _save(proposal, deal, *, kind, by, source, contact, **fields) -> ProposalAnswer:
    given = ProposalAnswer(proposal=proposal, answer=kind, contact=contact, answered_at=timezone.now(), **fields)
    # Only the id: the history outlives the people in it
    changes = [Change("contact", None, str(contact.id))]
    if kind == AnswerKind.ACCEPTED:
        given.replaced_snapshot, total = _put_back(proposal, deal, by=by)
        changes += total
        win_deal(deal, by=by, source="proposal")
    given.save()
    proposal.state = STATES[kind]
    proposal.save(update_fields=["state", "updated_at", "updated_by"])
    record_activity(proposal, VERBS[kind], actor=by, changes=changes, source=source)
    return given


def _put_back(proposal, deal, *, by):
    """What the client read is what counts, whatever the deal became since."""
    replaced = restore(deal, proposal.snapshot, by=by)
    if replaced is None:
        return None, []
    before, after = _subtotal(replaced, deal), _subtotal(proposal.snapshot, deal)
    return replaced, [Change("total", before, after, is_money=True)] if before != after else []


def _subtotal(snapshot, deal) -> str | None:
    """What these services come to without tax."""
    plain = {"shows": PriceShows.TOTAL, "shows_hours": False, "shows_not_billed": False}
    return price_data(snapshot, deal.budget, client=deal.client, months=None, **plain)["subtotal"]
