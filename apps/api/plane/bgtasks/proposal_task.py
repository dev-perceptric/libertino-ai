# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Makes the PDF of a proposal that was sent, and mails the people it's for."""

# Third party imports
from celery import shared_task

# Django imports
from django.db import transaction
from django.utils import timezone
from django.utils.dateparse import parse_date

# Module imports
from plane.app.permissions import ROLE
from plane.bgtasks.client_portal_task import _send
from plane.db.models import Proposal, ProposalRecipient, ProposalState, SentDocument
from plane.utils.client_portal import portal_settings_data
from plane.utils.documents import store_document
from plane.utils.exception_logger import log_exception

TEMPLATE = "proposal"
# After 1, 5 and 25 minutes. A person can try again after that
WAITS = (60, 300, 1500)


def _documents_of(proposal):
    documents = SentDocument.objects.filter(record_type=Proposal.RECORD_TYPE, record_id=proposal.id)
    return documents.select_related("file").order_by("version")


def document_of(proposal) -> SentDocument:
    """The PDF everyone gets, always the first that was made. Two workers may both make one."""
    if document := _documents_of(proposal).first():
        return document
    store_document(
        proposal,
        template=TEMPLATE,
        data=proposal.content,
        filename=f"{proposal.number}.pdf",
        sent_by=proposal.sent_by,
        language=proposal.language,
    )
    return _documents_of(proposal).first()


def link_path(proposal) -> str:
    """Opens this one proposal without signing in."""
    return f"/portal/{proposal.workspace.slug}/proposal/{proposal.link_token}"


def reply_address(proposal) -> str | None:
    """Where the client's answer to an email goes: whoever looks after the deal, else who sent it."""
    # It builds on the sums, which reach this file when a proposal is sent
    from plane.utils.deal_rules import team_of

    people = [person for person in (proposal.deal.owner, proposal.sent_by) if person]
    there = set(team_of(proposal.workspace).filter(member__in=people).values_list("member_id", flat=True))
    return next((person.email for person in people if person.id in there), None)


def who_hears(proposal) -> list:
    """Who gets the messages about it: whoever looks after the deal, or the admins once nobody does."""
    from plane.utils.deal_rules import team_of

    team = team_of(proposal.workspace)
    owner = proposal.deal.owner_id
    if owner and team.filter(member=owner).exists():
        return [owner]
    return list(team.filter(role=ROLE.ADMIN.value).values_list("member_id", flat=True))


def long_day(iso: str) -> str:
    """As in "January 21, 2027"."""
    from plane.utils.budget_periods import day_name

    day = parse_date(iso)
    return f"{day_name(day)}, {day.year}"


def _mail(proposal, email, **texts):
    """No amounts in here: anyone who sees the inbox would read them."""
    _send(
        [email],
        proposal.workspace,
        path=link_path(proposal),
        button="Read the proposal",
        reply_to=reply_address(proposal),
        **texts,
    )


def _mail_first(recipient) -> bool:
    """The email that says it's there. Answers whether nothing is left to do for this person."""
    try:
        with transaction.atomic():
            # Whoever holds the row sends it, so two workers never both do. Only this row: the proposal can be busy
            waiting = ProposalRecipient.objects.select_for_update(skip_locked=True)
            if waiting.filter(pk=recipient.pk, emailed_at__isnull=True).first() is None:
                return True
            proposal = recipient.proposal
            page = proposal.content
            until = f" until {long_day(page['valid_until'])}" if page["valid_until"] else ""
            _mail(
                proposal,
                recipient.email,
                subject=f"{portal_settings_data(proposal.workspace)['name']} sent you a proposal: {proposal.title}",
                heading=proposal.title,
                body=(
                    f"{page['sent_by']} made this for {page['client_name']}. "
                    f"Read it, ask for changes, or accept it{until}."
                ),
                quote=proposal.message,
            )
            now = timezone.now()
            ProposalRecipient.objects.filter(pk=recipient.pk).update(emailed_at=now, updated_at=now)
    except Exception as error:
        log_exception(error)
        return False
    return True


def _deliver(task, recipients, proposal):
    try:
        document_of(proposal)
        is_done = all([_mail_first(recipient) for recipient in recipients])
    except Exception as error:
        log_exception(error)
        is_done = False
    if not is_done and task.request.retries < len(WAITS):
        raise task.retry(countdown=WAITS[task.request.retries])


def _sent_proposal(proposal_id):
    proposals = Proposal.objects.select_related("workspace", "deal__owner", "sent_by")
    return proposals.filter(pk=proposal_id, sent_at__isnull=False).first()


def _recipients(**about):
    return ProposalRecipient.objects.filter(**about).select_related(
        "proposal__workspace", "proposal__deal__owner", "proposal__sent_by"
    )


@shared_task(bind=True, max_retries=len(WAITS))
def deliver_proposal(self, proposal_id):
    """Make the PDF once, and mail everyone who didn't get an email yet."""
    if proposal := _sent_proposal(proposal_id):
        # Once it's answered or replaced, nobody has to read it anymore
        is_open = proposal.state == ProposalState.SENT
        waiting = _recipients(proposal=proposal, emailed_at__isnull=True) if is_open else ()
        _deliver(self, waiting, proposal)


@shared_task(bind=True, max_retries=len(WAITS))
def proposal_email(self, recipient_id):
    """The same email for one person: someone who was added later, or whose email didn't go out."""
    if recipient := _recipients(pk=recipient_id, proposal__sent_at__isnull=False).first():
        _deliver(self, [recipient], recipient.proposal)


@shared_task
def proposal_code_email(recipient_id, code):
    """Without a button: the page is open already, and that would open a second one."""
    try:
        recipient = _recipients(pk=recipient_id).get()
        proposal = recipient.proposal
        _send(
            [recipient.email],
            proposal.workspace,
            path="",
            subject=f"Your code for {proposal.title}",
            heading=f"Your code is {code}",
            body=(
                "Type it on the proposal's page to confirm it's you. It works for 10 minutes. "
                "If you didn't ask for it, you can leave this email alone."
            ),
            button="",
        )
    except Exception as error:
        log_exception(error)


@shared_task
def proposal_reminder_email(proposal_id):
    proposal = _sent_proposal(proposal_id)
    if proposal is None or proposal.state != ProposalState.SENT:
        return
    until = proposal.content["valid_until"]
    for recipient in proposal.recipients.all():
        try:
            _mail(
                proposal,
                recipient.email,
                subject=f"Reminder: {proposal.title} is waiting for your answer",
                heading=f"{proposal.title} is still waiting for you",
                body=f"The offer is open until {long_day(until)}." if until else "",
            )
        except Exception as error:
            log_exception(error)
