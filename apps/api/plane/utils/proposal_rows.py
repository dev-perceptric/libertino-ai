# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""What the team reads of a proposal. What a client reads is in ``plane.utils.proposal_page``.

Whoever can open a deal sees its proposals with all amounts. Only people who can change the deal get the link.
"""

# Python imports
from datetime import timedelta

# Django imports
from django.conf import settings
from django.db.models import Prefetch

# Module imports
from plane.bgtasks.proposal_task import link_path
from plane.db.models import BudgetKind, ClientContact, Proposal, ProposalAnswer, ProposalState, Service
from plane.utils.client_portal import person_name
from plane.utils.deal_value import deal_value, money_text
from plane.utils.proposal_page import client_page, missing_things, shown_state
from plane.utils.proposal_snapshot import has_changed, take

# While the client still has to say something, what the deal does matters
OPEN = (ProposalState.DRAFT, ProposalState.SENT)
REMIND_AFTER = timedelta(days=1)


def proposals_with_relations(proposals):
    """Everything an answer reads, in a fixed number of queries."""
    return proposals.select_related(
        "workspace", "sent_by", "deal__stage", "deal__owner", "deal__client__workspace", "deal__client__tax_rate"
    ).prefetch_related(
        Prefetch("deal__budget__services", queryset=Service.objects.order_by("sort_order", "created_at")),
        "deal__budget__sections",
        Prefetch("recipients"),
        Prefetch("answers", queryset=ProposalAnswer.objects.select_related("recorded_by", "file")),
    )


def _budget_of(proposal):
    """The budget knows its client already, and its lines need that for a price."""
    deal = proposal.deal
    deal.budget.client = deal.client
    return deal.budget


def amount_of(proposal, today) -> dict:
    """What it says without tax. A draft follows the deal."""
    budget = _budget_of(proposal)
    if proposal.state == ProposalState.DRAFT:
        value = deal_value(proposal.deal, today)
        kind, currency = budget.kind, budget.currency
        amount = value.amount if value.comes_from == "services" else None
    else:
        kind, currency = (proposal.snapshot["budget"][name] for name in ("kind", "currency"))
        amount = proposal.subtotal
    return {
        "total": money_text(amount, currency),
        "currency": currency,
        "per": "month" if kind == BudgetKind.RETAINER else None,
    }


def answer_of(proposal):
    return next(iter(proposal.answers.all()), None)


def row(proposal, today) -> dict:
    answer = answer_of(proposal)
    return {
        "id": str(proposal.id),
        "version": proposal.version,
        "number": proposal.number,
        "title": proposal.title,
        "state": shown_state(proposal, today),
        **amount_of(proposal, today),
        "sent_at": proposal.sent_at,
        "first_opened_at": proposal.first_opened_at,
        "valid_until": proposal.valid_until,
        "answered_at": answer.answered_at if answer else None,
        "answered_by": answer.name if answer else "",
    }


def _link(proposal) -> dict:
    origin = (settings.WEB_URL or settings.APP_BASE_URL or "").rstrip("/")
    return {"url": f"{origin}{link_path(proposal)}", "is_on": proposal.link_is_on}


def can_remind_from(proposal):
    """They hear about it once a day at most."""
    return max(filter(None, (proposal.sent_at, proposal.reminded_at))) + REMIND_AFTER


def _contacts(deal) -> list[dict]:
    """Who works at the client, with the main contact first."""
    contacts = ClientContact.objects.filter(company=deal.client_id)
    rows = [
        {
            "id": str(contact.id),
            "name": contact.name,
            "email": contact.email,
            "can_approve": contact.can_approve,
            "is_main": contact.id == deal.main_contact_id,
        }
        for contact in contacts
    ]
    return sorted(rows, key=lambda contact: not contact["is_main"])


def _answer_data(answer) -> dict:
    file = answer.file
    return {
        "answer": str(answer.answer),
        "name": answer.name,
        "email": answer.email,
        "note": answer.note,
        "answered_at": answer.answered_at,
        "ip_address": answer.ip_address,
        "browser": answer.browser,
        "fingerprint": answer.fingerprint,
        "recorded_by": person_name(answer.recorded_by) if answer.recorded_by else None,
        "file": file and {"id": str(file.id), "name": file.attributes.get("name", ""), "size": int(file.size)},
        "has_signed_copy": answer.signed_document_id is not None,
        # The deal had moved on, and the yes brought back what the client read
        "prices_back": answer.replaced_snapshot is not None,
    }


def proposal_data(proposal, today, *, can_edit) -> dict:
    """The page of one proposal for the team."""
    deal, answer, amount = proposal.deal, answer_of(proposal), amount_of(proposal, today)
    is_open, is_sent = proposal.state in OPEN, proposal.state == ProposalState.SENT
    now = take(deal) if is_open else None
    value = deal_value(deal, today) if is_open else None
    return {
        "id": str(proposal.id),
        "deal_id": str(deal.id),
        "version": proposal.version,
        "number": proposal.number,
        "title": proposal.title,
        "state": shown_state(proposal, today),
        "language": proposal.language,
        "message": proposal.message,
        "starts_on": proposal.starts_on,
        "ends_on": proposal.ends_on,
        "valid_until": proposal.valid_until,
        "revision": proposal.revision,
        "can_edit": can_edit,
        "parts": proposal.parts,
        "price_shows": str(proposal.price_shows),
        "shows_hours": proposal.shows_hours,
        "shows_not_billed": proposal.shows_not_billed,
        **amount,
        "deal_total": money_text(value.amount, value.currency) if value else None,
        # A yes puts the services back the way they were
        "has_changed": is_sent and has_changed(deal, proposal.snapshot, now),
        "missing": missing_things(proposal, now) if proposal.state == ProposalState.DRAFT else [],
        # To pick from. Whoever only reads the deal may not work for this client
        "contacts": _contacts(deal) if is_open and can_edit else [],
        "recipients": [
            {
                "id": str(recipient.id),
                "contact_id": str(recipient.contact_id) if recipient.contact_id else None,
                "name": recipient.name,
                "email": recipient.email,
                "added_at": recipient.created_at,
                "emailed_at": recipient.emailed_at,
            }
            for recipient in proposal.recipients.all()
        ],
        "sent_at": proposal.sent_at,
        "sent_by": person_name(proposal.sent_by),
        "first_opened_at": proposal.first_opened_at,
        "can_remind_from": can_remind_from(proposal) if is_sent else None,
        "link": _link(proposal) if can_edit and proposal.link_token else None,
        "answer": answer and _answer_data(answer),
        "page": client_page(proposal, today),
    }


def of_deals(deals):
    return proposals_with_relations(Proposal.objects.filter(deal__in=deals))
