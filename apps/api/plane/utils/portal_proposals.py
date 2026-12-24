# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Who reads a proposal outside the team, and what they may do with it. What's on it is in
``plane.utils.proposal_page``."""

# Python imports
from dataclasses import dataclass
from functools import cached_property
from zoneinfo import ZoneInfo

# Django imports
from django.db import transaction
from django.db.models import Prefetch, Q
from django.utils import timezone

# Module imports
from plane.bgtasks.proposal_task import long_day, who_hears
from plane.db.models import (
    ClientContact,
    Proposal,
    ProposalAnswer,
    ProposalRecipient,
    ProposalState,
    WorkspaceMember,
)
from plane.utils.activity import record_activity
from plane.utils.budget_periods import today_in
from plane.utils.client_portal import person_name
from plane.utils.deal_rules import DealError
from plane.utils.notify import notify
from plane.utils.proposal_page import client_page, shown_state

# Not in a client's list: they were never sent, or there's nothing to do with them anymore
LEFT_OUT = (ProposalState.DRAFT, ProposalState.CLOSED, ProposalState.REPLACED)


# Finding one
def _with_related(proposals):
    return (
        proposals.filter(sent_at__isnull=False)
        # The services with their costs. No page for a client reads them
        .defer("snapshot", "parts")
        .select_related("workspace", "sent_by", "deal__owner", "deal__client")
        .prefetch_related(
            Prefetch("recipients", queryset=ProposalRecipient.objects.select_related("contact")),
            Prefetch("answers", queryset=ProposalAnswer.objects.all()),
        )
    )


def newest_of(proposal) -> Proposal:
    """The version to show in place of this one. What was accepted stays what it is."""
    if proposal.state == ProposalState.ACCEPTED:
        return proposal
    return _with_related(Proposal.objects.filter(deal=proposal.deal_id)).order_by("-version").first()


def linked_proposal(slug, token) -> Proposal | None:
    """The one that a link was made for."""
    if not token or not token.isascii() or "\x00" in token:
        return None
    proposals = Proposal.objects.filter(
        workspace__slug=slug, workspace__deleted_at__isnull=True, link_token=token, link_is_on=True
    )
    return _with_related(proposals).first()


def readable_proposals(companies, contacts, is_preview):
    """What this reader of the portal can open: sent to them, or of a client whose invoices they handle.

    A preview shows what someone who handles invoices sees.
    """
    if is_preview:
        mine = Q(deal__client__in=companies)
    else:
        sent_to = ProposalRecipient.objects.filter(contact__in=contacts).values("proposal_id")
        pays_for = [contact.company_id for contact in contacts if contact.handles_invoices]
        mine = Q(pk__in=sent_to, deal__client__in=companies) | Q(deal__client__in=pays_for)
    return _with_related(Proposal.objects.filter(mine))


def visible_proposals(companies, contacts, is_preview):
    """The ones in their list."""
    return readable_proposals(companies, contacts, is_preview).exclude(state__in=LEFT_OUT)


def proposals_section(companies, contacts) -> str | None:
    """Accepted ones are kept on the portal's Documents page. What was agreed stays, also with Sales off."""
    accepted = visible_proposals(companies, contacts, is_preview=not contacts).filter(state=ProposalState.ACCEPTED)
    return "documents" if accepted.exists() else None


# Who's reading
def person_at(proposal, recipient) -> ClientContact | None:
    """The contact behind a name it was sent to, if they're still at this client."""
    contact = recipient and recipient.contact
    if contact is None or contact.deleted_at or contact.company_id != proposal.deal.client_id:
        return None
    return contact


@dataclass(frozen=True)
class Reader:
    """Someone who's signed in, or an admin who looks at the portal as a client."""

    proposal: Proposal
    user: object
    is_preview: bool = False

    @cached_property
    def recipient(self) -> ProposalRecipient | None:
        """The one it was sent to, if that's them. An address only counts once it's verified."""
        if self.is_preview:
            return None
        people = [row for row in self.proposal.recipients.all() if person_at(self.proposal, row)]
        email = self.user.email.strip().lower() if self.user.is_email_verified and self.user.email else None
        mine = [row for row in people if row.contact.user_id == self.user.id]
        mine += [row for row in people if row not in mine and row.email == email]
        # One person can be on the list with two addresses, then either one counts
        return next((row for row in mine if row.contact.can_approve), mine[0] if mine else None)

    @property
    def why_not(self) -> str:
        if self.is_preview:
            return "preview"
        if self.recipient is None:
            return "not_sent_to_you"
        return "" if self.recipient.contact.can_approve else "cannot_approve"

    def as_data(self) -> dict:
        name = (self.recipient and self.recipient.contact.name) or person_name(self.user)
        return {"name": name, "can_answer": not self.why_not, "why_not": self.why_not}


# What they get
def client_proposal_data(proposal, reader, *, is_newer_than_link, in_portal) -> dict:
    today = today_in(proposal.workspace)
    page = {**client_page(proposal, today, reader=reader), "is_newer_than_link": is_newer_than_link}
    answer = next(iter(proposal.answers.all()), None)
    if in_portal and answer and reader.recipient:
        # Not by link: that can end up with anyone
        page["answer"] = {**page["answer"], "note": "" if answer.recorded_by_id else answer.note}
    return page


def client_row(proposal, reader, today) -> dict:
    [price] = [part["price"] for part in proposal.content["parts"] if part["id"] == "price"]
    answer, state = next(iter(proposal.answers.all()), None), shown_state(proposal, today)
    return {
        "id": str(proposal.id),
        "title": proposal.title,
        "number": proposal.number,
        "version": proposal.version,
        "client_name": proposal.content["client_name"],
        "state": state,
        # With tax, as on the page
        "total": price["total"],
        "currency": price["currency"],
        "per": price["per"],
        "sent_at": proposal.sent_at,
        "valid_until": proposal.content["valid_until"],
        "can_answer": state == ProposalState.SENT and not reader.why_not,
        "answered_at": answer.answered_at if answer else None,
        "owner_name": person_name(proposal.deal.owner) or proposal.content["sent_by"],
    }


# What they do, besides answering
def _is_on_the_team(proposal, user) -> bool:
    members = WorkspaceMember.objects.filter(workspace=proposal.workspace_id, is_active=True)
    return user.is_authenticated and members.filter(member=user).exists()


def mark_opened(proposal, user) -> None:
    """The first time someone outside looked at it. Whoever of the team follows the link doesn't count."""
    if proposal.first_opened_at or _is_on_the_team(proposal, user):
        return
    with transaction.atomic():
        held = Proposal.objects.select_for_update(no_key=True, of=("self",)).select_related("workspace")
        proposal = held.get(pk=proposal.pk)
        if proposal.first_opened_at:
            return
        proposal.first_opened_at = timezone.now()
        proposal.save(update_fields=["first_opened_at", "updated_at"], disable_auto_set_user=True)
        record_activity(proposal, "opened", actor=None, source="portal")


def ask_again(proposal) -> None:
    """After the last day: tell whoever looks after the deal, once a day."""
    today = today_in(proposal.workspace)
    if shown_state(proposal, today) != "expired":
        raise DealError("This offer hasn't ended, so there's no need to ask for a new one.")
    with transaction.atomic():
        held = Proposal.objects.select_for_update(no_key=True).get(pk=proposal.pk)
        last = held.asked_again_at
        if last and last.astimezone(ZoneInfo(proposal.workspace.timezone)).date() == today:
            return
        held.asked_again_at = timezone.now()
        held.save(update_fields=["asked_again_at", "updated_at"], disable_auto_set_user=True)
        client, title = proposal.deal.client.name, proposal.title
        text = f"Someone at {client} would like a new version of {title}"
        notify(
            who_hears(proposal),
            workspace=proposal.workspace,
            module="sales",
            record=proposal,
            text_key="proposals.notify.asked_again",
            params={"client": client, "title": title},
            url=f"/{proposal.workspace.slug}/deals/{proposal.deal_id}",
            email={
                "subject": text,
                "heading": text,
                "body": f"The offer ended on {long_day(proposal.content['valid_until'])}. "
                "Make a new version with a later date.",
                "button": "Open the deal",
            },
        )
