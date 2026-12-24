# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Writing a proposal and sending it.

The caller of what changes a proposal holds its deal, see ``plane.utils.deals``. ``send`` does that itself, because it
draws the PDF once before anything is held.
"""

# Python imports
import secrets
from datetime import timedelta
from decimal import Decimal
from zoneinfo import ZoneInfo

# Django imports
from django.db import transaction
from django.db.models import Max
from django.utils import timezone

# Third party imports
from rest_framework.exceptions import PermissionDenied

# Module imports
from plane.bgtasks.proposal_task import (
    TEMPLATE,
    deliver_proposal,
    proposal_email,
    proposal_reminder_email,
    still_there,
)
from plane.db.models import BudgetSection, ClientContact, Proposal, ProposalRecipient, ProposalState, Service, StageKind
from plane.utils.activity import Change, record_activity
from plane.utils.budget_periods import today_in
from plane.utils.client_portal import person_name
from plane.utils.deal_rules import DealError
from plane.utils.deals import can_change, hold_budget, locked_deal, move_to_sent_stage
from plane.utils.deleted import put_away
from plane.utils.documents import DocumentError, UnsupportedLetters, render_pdf
from plane.utils.numbers import next_number
from plane.utils.proposal_page import build_content, missing_things, shown_state, standard_parts
from plane.utils.proposal_rows import can_remind_from
from plane.utils.proposal_snapshot import take

SENT_STAYS = "This version was sent, so it stays as it is. Make a new version to change something."
CHANGED = "Someone else changed this proposal. Reload to see their version."
NOT_SENT = "Send this version first."
ENDED = "This offer has ended. Make a new version to give them more time."
NO_PDF = "We couldn't make the PDF, so nothing was sent. Try again in a minute."
PICK_SOMEONE = "Pick at least one person who can accept."
PICK_LAST_DAY = "Pick a date from today up to a year from now."
OWNER_ONLY = "Only the owner of this deal and admins can change it."
LONGEST = timedelta(days=366)
# After this, someone can send an email that didn't go out once more
EMAIL_TAKES = timedelta(minutes=10)
COUNTS = ("One thing is", "Two things are", "Three things are", "Four things are", "Five things are", "Six things are")
# What the next version takes over. Its message, its people and its last day are chosen again
TAKEN_OVER = ("title", "parts", "price_shows", "shows_hours", "shows_not_billed", "language", "starts_on", "ends_on")


# Drafts
def new_version(deal, *, by) -> Proposal:
    """A first draft from the deal, or the next version with the texts of the newest one."""
    if deal.stage.kind != StageKind.OPEN:
        raise DealError("This deal is closed. Reopen it to make a new version.")
    versions = Proposal.objects.filter(deal=deal)
    newest = versions.order_by("-version").first()
    if versions.filter(state=ProposalState.DRAFT).exists():
        raise DealError("There's a draft already. Finish that one or delete it.", code="has_draft", status=409)
    if newest:
        fields = {name: getattr(newest, name) for name in TAKEN_OVER}
    else:
        fields = {"title": deal.name, "parts": standard_parts(), "language": _language_of(deal.client)}
    proposal = Proposal.objects.create(
        workspace=deal.workspace,
        deal=deal,
        version=(versions.aggregate(last=Max("version"))["last"] or 0) + 1,
        number=newest.number if newest else "",
        **fields,
    )
    record_activity(proposal, "created", actor=by)
    return proposal


def _language_of(client) -> str:
    """The one of the last proposal they got, else their own."""
    sent = Proposal.objects.filter(deal__client=client, sent_at__isnull=False).order_by("-sent_at")
    return sent.values_list("language", flat=True).first() or client.language or "en"


def check_draft(proposal) -> None:
    if proposal.state != ProposalState.DRAFT:
        raise DealError(SENT_STAYS)


def change_draft(proposal, *, revision, **fields) -> None:
    """``revision`` is the one that was on the screen. Drafts save themselves while someone types, so no history."""
    check_draft(proposal)
    if revision != proposal.revision:
        raise DealError(CHANGED, code="changed", status=409)
    for name, value in fields.items():
        setattr(proposal, name, value)
    if proposal.starts_on and proposal.ends_on and proposal.ends_on < proposal.starts_on:
        raise DealError("The last day can't be before the first.", field="ends_on")
    proposal.revision += 1
    proposal.save()


def delete_draft(proposal, *, by) -> None:
    check_draft(proposal)
    record_activity(proposal, "deleted", actor=by)
    put_away(proposal, by=by)


# Sending
def send(proposal_id, *, by, contact_ids, message, valid_until, revision) -> Proposal:
    """From here on this version stays as it is.

    The PDF is drawn before anything is held, to find out if it can be made. The one that's kept has its number, and
    is made and mailed after the commit.
    """
    choices = {"contact_ids": contact_ids, "valid_until": valid_until, "revision": revision}
    draft = _related(Proposal.objects).get(pk=proposal_id)
    _check_can_go(draft, **choices)
    _draw(draft, by=by, valid_until=valid_until)
    with transaction.atomic():
        proposal, versions = _held(draft, by)
        contacts = _check_can_go(proposal, **choices)
        for version in versions:
            if version.state not in (ProposalState.DRAFT, ProposalState.ACCEPTED, ProposalState.REPLACED):
                version.state = ProposalState.REPLACED
                version.save(update_fields=["state", "updated_at", "updated_by"])
        move_to_sent_stage(proposal.deal, by=by)
        _freeze(proposal, by=by, message=message, valid_until=valid_until)
        for contact in contacts:
            _add(proposal, contact)
        record_activity(proposal, "sent", actor=by)
        transaction.on_commit(lambda: deliver_proposal.delay(str(proposal.id)), robust=True)
    return proposal


def _related(proposals):
    return proposals.select_related(
        "workspace", "sent_by", "deal__stage", "deal__owner", "deal__budget__workspace", "deal__client__workspace"
    ).select_related("deal__client__tax_rate", "deal__budget__client__workspace")


def _draw(draft, *, by, valid_until) -> None:
    """Whether there can be a PDF of this. That takes seconds, so nothing is locked."""
    draft.sent_by, draft.valid_until = by, valid_until
    content = build_content(draft, take(draft.deal))
    try:
        render_pdf(draft.workspace, TEMPLATE, content, language=draft.language)
    except UnsupportedLetters as error:
        raise DealError(str(error))
    except DocumentError:
        raise DealError(NO_PDF, status=503)


def _held(draft, by):
    """The version and all of the deal, with everything it's made from, until the end of the transaction."""
    deal = locked_deal(draft.workspace.slug, draft.deal_id, by)
    if not can_change(by, deal):
        raise PermissionDenied(OWNER_ONLY)
    versions = list(Proposal.objects.select_for_update(of=("self",)).filter(deal=deal).order_by("version"))
    proposal = next((version for version in versions if version.id == draft.id), None)
    if proposal is None:
        raise Proposal.DoesNotExist
    proposal.deal, proposal.workspace = deal, deal.workspace
    budget = hold_budget(deal)
    for model in (BudgetSection, Service):
        list(model.objects.select_for_update(of=("self",)).filter(budget=budget).values_list("id", flat=True))
    return proposal, versions


def _check_can_go(proposal, *, contact_ids, valid_until, revision) -> list:
    """Why it can't be sent, or the people it goes to."""
    if proposal.state == ProposalState.SENT:
        who = person_name(proposal.sent_by) or "Someone"
        raise DealError(f"{who} sent this version just now.", code="sent", status=409)
    check_draft(proposal)
    if revision != proposal.revision:
        raise DealError(CHANGED, code="changed", status=409)
    if missing := missing_things(proposal, take(proposal.deal)):
        text = f"{COUNTS[len(missing) - 1]} missing before you can send this."
        raise DealError(text, missing=missing)
    contacts = _people(proposal.deal, contact_ids, field="contact_ids")
    today = today_in(proposal.workspace)
    if valid_until is None or not today <= valid_until <= today + LONGEST:
        raise DealError(PICK_LAST_DAY, field="valid_until")
    return contacts


def _people(deal, contact_ids, *, field) -> list:
    """These contacts, if all of them are at this client and may say yes."""
    contacts = list(ClientContact.objects.filter(company=deal.client_id, id__in=contact_ids))
    if not contacts or {contact.id for contact in contacts} != set(contact_ids):
        raise DealError(PICK_SOMEONE, field=field)
    for contact in contacts:
        if not contact.can_approve:
            text = f"{contact.name or contact.email} can't approve yet."
            raise DealError(f"{text} Change that on the client's page, or pick someone else.", field=field)
    return contacts


def _freeze(proposal, *, by, message, valid_until) -> None:
    deal = proposal.deal
    proposal.sent_by, proposal.sent_at = by, timezone.now()
    proposal.message, proposal.valid_until = message, valid_until
    proposal.snapshot = take(deal)
    # As late as it can be: whoever sends another proposal waits for its number until this is saved
    if not proposal.number:
        proposal.number = next_number(proposal.workspace, "proposal", today_in(proposal.workspace))
    proposal.content = build_content(proposal, proposal.snapshot)
    [subtotal] = [part["price"]["subtotal"] for part in proposal.content["parts"] if part["id"] == "price"]
    proposal.subtotal = None if subtotal is None else Decimal(subtotal)
    proposal.link_token = secrets.token_urlsafe(32)
    proposal.state = ProposalState.SENT
    proposal.save()


def _add(proposal, contact) -> ProposalRecipient:
    return ProposalRecipient.objects.create(
        proposal=proposal, contact=contact, name=contact.name, email=contact.email.strip().lower()
    )


# Once it's sent. The caller holds the deal
def _check_open(proposal) -> None:
    """Whether someone can still answer it by its link."""
    if proposal.state == ProposalState.DRAFT:
        raise DealError(NOT_SENT)
    if proposal.state != ProposalState.SENT:
        raise DealError("This version isn't waiting for an answer anymore.")
    if shown_state(proposal, today_in(proposal.workspace)) == "expired":
        raise DealError(ENDED)
    if not proposal.link_is_on:
        raise DealError("The link is off, so they couldn't open it. Switch it on first.")


def add_recipient(proposal, contact_id, *, by) -> None:
    """Someone else who may answer. Only they get an email."""
    _check_open(proposal)
    [contact] = _people(proposal.deal, [contact_id], field="contact_id")
    recipient = proposal.recipients.filter(contact=contact).first()
    if recipient is None:
        recipient = _add(proposal, contact)
    elif not _follow_address(recipient):
        raise DealError(f"{contact.name or contact.email} has this already.", field="contact_id")
    # Only the id: the history outlives the people in it
    record_activity(proposal, "updated", actor=by, changes=[Change("contact", None, str(contact.id))])
    transaction.on_commit(lambda: proposal_email.delay(str(recipient.id)), robust=True)


def _follow_address(recipient) -> bool:
    """Whether their address was corrected since. Then it goes out to the new one, as if they were just added."""
    # Someone can be mailing the old one right now
    held = ProposalRecipient.objects.select_for_update(of=("self",)).select_related("contact").get(pk=recipient.pk)
    address = held.contact.email.strip().lower() if held.contact else held.email
    if address == held.email:
        return False
    held.name, held.email = held.contact.name, address
    held.emailed_at, held.created_at = None, timezone.now()
    held.save(update_fields=["name", "email", "emailed_at", "created_at", "updated_at", "updated_by"])
    return True


def email_again(proposal, recipient_id) -> None:
    """For an email that didn't go out."""
    recipient = proposal.recipients.get(pk=recipient_id)
    _check_open(proposal)
    if recipient.emailed_at:
        raise DealError(f"{recipient.name or recipient.email} got this email already.")
    if not _follow_address(recipient) and timezone.now() - recipient.created_at < EMAIL_TAKES:
        raise DealError("This email is still on its way. Try again in a few minutes.")
    transaction.on_commit(lambda: proposal_email.delay(str(recipient.id)), robust=True)


def remind(proposal, *, by) -> None:
    _check_open(proposal)
    if not still_there(proposal):
        raise DealError("Nobody it was sent to is at the client with that address anymore. Add someone first.")
    now, since = timezone.now(), can_remind_from(proposal)
    if now < since:
        zone = ZoneInfo(proposal.workspace.timezone)
        when = since.astimezone(zone)
        day = "today" if when.date() == now.astimezone(zone).date() else "tomorrow"
        text = f"You can remind them from {day} at {when:%H:%M}."
        raise DealError(f"They heard about this less than a day ago. {text}")
    proposal.reminded_at = now
    proposal.save(update_fields=["reminded_at", "updated_at", "updated_by"])
    record_activity(proposal, "reminded", actor=by)
    transaction.on_commit(lambda: proposal_reminder_email.delay(str(proposal.id)), robust=True)


# The link. It's one thing for the whole deal, whatever the version
def _versions_with_link(proposal):
    if proposal.sent_at is None:
        raise DealError(NOT_SENT)
    versions = Proposal.objects.select_for_update().filter(deal=proposal.deal_id, sent_at__isnull=False)
    return list(versions.order_by("-version"))


def switch_link(proposal, is_on, *, by) -> None:
    versions = _versions_with_link(proposal)
    if any(version.link_is_on != is_on for version in versions):
        _save_links(versions, is_on=is_on)
        words = ("off", "on") if is_on else ("on", "off")
        record_activity(versions[0], "updated", actor=by, changes=[Change("link", *words)])


def renew_link(proposal, *, by) -> None:
    """A new address for the newest version. Every address from before is dead."""
    newest, *older = _versions_with_link(proposal)
    newest.link_token = secrets.token_urlsafe(32)
    for version in older:
        version.link_token = None
    _save_links([newest, *older], is_on=True)
    record_activity(newest, "updated", actor=by, changes=[Change("link", None, "new")])


def _save_links(versions, *, is_on) -> None:
    for version in versions:
        version.link_is_on = is_on
        version.save(update_fields=["link_is_on", "link_token", "updated_at", "updated_by"])
