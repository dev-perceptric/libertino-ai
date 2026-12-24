# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Makes the PDFs of a proposal that was sent, and mails the people it's for and the team."""

# Python imports
from zoneinfo import ZoneInfo

# Third party imports
from celery import shared_task

# Django imports
from django.db import transaction
from django.utils import timezone
from django.utils.dateparse import parse_date

# Module imports
from plane.app.permissions import ROLE
from plane.bgtasks.client_portal_task import _send
from plane.db.models import (
    AnswerKind,
    NotificationSwitch,
    Proposal,
    ProposalAnswer,
    ProposalRecipient,
    ProposalState,
    SentDocument,
)
from plane.utils.client_portal import person_name, portal_settings_data
from plane.utils.documents import DocumentError, UnsupportedLetters, document_bytes, store_document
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


def _acceptance(answer) -> dict:
    """The last page of the signed copy. A note of the team never goes on it."""
    at = answer.answered_at.astimezone(ZoneInfo(answer.proposal.workspace.timezone))
    return {
        "name": answer.name,
        "email": answer.email,
        "at": at.isoformat(timespec="seconds"),
        "ip_address": answer.ip_address or "",
        # Whatever a browser says about itself has to be drawable
        "browser": "".join(letter for letter in answer.browser if " " <= letter <= "~"),
        "fingerprint": answer.fingerprint,
        "recorded_by": person_name(answer.recorded_by) if answer.recorded_by else "",
    }


def signed_copy_of(answer) -> SentDocument:
    """What was sent, with a last page that says who accepted it. The PDF from before stays the first one."""
    if answer.signed_document:
        return answer.signed_document
    proposal = answer.proposal
    document_of(proposal)
    acceptance = _acceptance(answer)
    try:
        document = _store_signed(proposal, acceptance)
    except UnsupportedLetters:
        # What was sent could be drawn, so it's a name that was typed. The address says who it is too
        recorder = answer.recorded_by.email if answer.recorded_by else ""
        document = _store_signed(proposal, {**acceptance, "name": answer.email, "recorded_by": recorder})
    with transaction.atomic():
        held = ProposalAnswer.objects.select_for_update().get(pk=answer.pk)
        if held.signed_document_id is None:
            held.signed_document = document
            held.save(update_fields=["signed_document", "updated_at"], disable_auto_set_user=True)
    # Of two that were drawn at once, the first is the one
    answer.signed_document = held.signed_document
    return held.signed_document


def _store_signed(proposal, acceptance) -> SentDocument:
    return store_document(
        proposal,
        template=TEMPLATE,
        data={**proposal.content, "acceptance": acceptance},
        filename=f"{proposal.number}-signed.pdf",
        sent_by=proposal.sent_by,
        language=proposal.language,
    )


def link_path(proposal) -> str:
    """Opens this one proposal without signing in."""
    return f"/portal/{proposal.workspace.slug}/proposal/{proposal.link_token}"


def _can_open(proposal, person) -> bool:
    """Someone can still work here, and not see amounts anymore."""
    # It builds on the sums, which reach this file when a proposal is sent
    from plane.utils.deal_rules import team_of

    if person is None or not team_of(proposal.workspace).filter(member=person).exists():
        return False
    return Proposal.readable_by(person, proposal.workspace.slug).filter(pk=proposal.pk).exists()


def reply_address(proposal) -> str | None:
    """Where the client's answer to an email goes: whoever looks after the deal, else who sent it."""
    people = (proposal.deal.owner, proposal.sent_by)
    return next((person.email for person in people if _can_open(proposal, person)), None)


def who_hears(proposal) -> list:
    """Who gets the messages about it: whoever looks after the deal, or the admins once nobody does."""
    from plane.utils.deal_rules import team_of

    if _can_open(proposal, proposal.deal.owner):
        return [proposal.deal.owner_id]
    return list(team_of(proposal.workspace).filter(role=ROLE.ADMIN.value).values_list("member_id", flat=True))


def long_day(iso: str) -> str:
    """As in "January 21, 2027"."""
    from plane.utils.budget_periods import day_name

    day = parse_date(iso)
    return f"{day_name(day)}, {day.year}"


def still_there(proposal) -> list:
    """Everyone it was sent to who's still at this client with that address."""
    rows = proposal.recipients.select_related("contact")
    return [row for row in rows if row.person_at(proposal.deal.client_id)]


def _once(row, mark, send) -> bool:
    """Mail something, unless ``mark`` says that was done. Answers whether nothing is left to do.

    ``send`` gets the row as it is by then.
    """
    rows = type(row).objects
    try:
        with transaction.atomic():
            # Whoever holds the row sends it, so two workers never both do. Only this row: the proposal can be busy
            held = rows.select_for_update().filter(pk=row.pk, **{f"{mark}__isnull": True}).first()
            if held is None:
                return True
            send(held)
            now = timezone.now()
            rows.filter(pk=row.pk).update(**{mark: now, "updated_at": now})
    except Exception as error:
        log_exception(error)
        return False
    return True


def _mail(proposal, email, **texts):
    """No amounts in here: anyone who sees the inbox would read them."""
    is_on = proposal.link_is_on and proposal.link_token
    _send(
        [email],
        proposal.workspace,
        path=link_path(proposal) if is_on else "",
        button="Read the proposal" if is_on else "",
        reply_to=reply_address(proposal),
        **texts,
    )


def _mail_first(proposal, recipient) -> bool:
    """The email that says it's there."""
    page = proposal.content
    until = f" until {long_day(page['valid_until'])}" if page["valid_until"] else ""
    return _once(
        recipient,
        "emailed_at",
        lambda held: _mail(
            proposal,
            held.email,
            subject=f"{portal_settings_data(proposal.workspace)['name']} sent you a proposal: {proposal.title}",
            heading=proposal.title,
            body=(
                f"{page['sent_by']} made this for {page['client_name']}. Read it, ask for changes, or accept it{until}."
            ),
            quote=proposal.message,
        ),
    )


def _deliver(task, proposal, is_for):
    """``is_for`` says who of the people it was sent to gets the email."""
    try:
        document_of(proposal)
        # Drawing takes seconds, and by now someone can be gone
        is_done = all([_mail_first(proposal, recipient) for recipient in still_there(proposal) if is_for(recipient)])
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
        _deliver(self, proposal, lambda recipient: is_open and recipient.emailed_at is None)


@shared_task(bind=True, max_retries=len(WAITS))
def proposal_email(self, recipient_id):
    """The same email for one person: someone who was added later, or whose email didn't go out."""
    if recipient := _recipients(pk=recipient_id, proposal__sent_at__isnull=False).first():
        _deliver(self, recipient.proposal, lambda one: one.pk == recipient.pk)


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
    for recipient in still_there(proposal):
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


# After an answer
SAID = {AnswerKind.ACCEPTED: "accepted", AnswerKind.CHANGES: "asked for changes to", AnswerKind.DECLINED: "declined"}


def _client_texts(answer, contact_id, has_file) -> dict:
    """For whoever answered, or for someone else it was sent to."""
    proposal, is_theirs = answer.proposal, contact_id == answer.contact_id
    us = portal_settings_data(proposal.workspace)["name"]
    subject = f"{'You' if is_theirs else answer.name} {SAID[answer.answer]} {proposal.title}"
    if answer.answer == AnswerKind.CHANGES:
        body = f"{us} will get back to you with a new version." if is_theirs else f"{us} will send a new version."
    elif answer.answer == AnswerKind.DECLINED:
        body = f"Thanks for letting {us} know." if is_theirs else f"{us} knows, so you don't have to do anything."
    else:
        day = answer.answered_at.astimezone(ZoneInfo(proposal.workspace.timezone)).date()
        body = f"{answer.name} accepted it on {long_day(day.isoformat())}. {us} will be in touch about the start. " + (
            "The signed copy is attached." if has_file else "You can download it from the proposal's page."
        )
    return {"subject": subject, "heading": subject, "body": body}


def team_title(answer) -> str:
    return f"{answer.proposal.deal.client.name} {SAID[answer.answer]} {answer.proposal.title}"


def _team_emails(answer) -> list[str]:
    """Whoever hears about it and wants emails about deals. Someone who wrote the yes down knows."""
    from plane.utils.deal_rules import team_of
    from plane.utils.modules import module_on

    workspace = answer.proposal.workspace
    if not module_on(workspace.slug, "sales"):
        return []
    off = NotificationSwitch.objects.filter(workspace=workspace, module="sales", email=False)
    ids = {user_id for user_id in who_hears(answer.proposal) if user_id != answer.recorded_by_id}
    people = team_of(workspace).filter(member__in=ids).exclude(member__in=off.values("user_id"))
    return list(people.exclude(member__email="").values_list("member__email", flat=True))


def _mail_team(answer, attachments) -> None:
    title, is_yes = team_title(answer), answer.answer == AnswerKind.ACCEPTED
    _send(
        _team_emails(answer),
        answer.proposal.workspace,
        path=f"/{answer.proposal.workspace.slug}/deals/{answer.proposal.deal_id}",
        subject=title,
        heading=title,
        body="The deal is won. Set up the work when you're ready." if is_yes else "",
        quote="" if is_yes else answer.note,
        button="Open the deal",
        attachments=attachments,
    )


def _told_apart(answer, recipients):
    """Who said a recorded yes, if the proposal never went to them. Then they aren't among the recipients."""
    contact = answer.contact
    if not answer.recorded_by_id or contact is None or contact.deleted_at:
        return None
    if contact.company_id != answer.proposal.deal.client_id:
        return None
    return None if any(row.contact_id == contact.id for row in recipients) else contact


@shared_task(bind=True, max_retries=len(WAITS))
def answer_given(self, answer_id, tells_client=True):
    """Tell both sides, with the PDF: the signed copy after a yes. Everyone gets one email, however often this runs.

    When the PDF can't be made after four tries, the emails go out without it. It's made once someone asks for it.
    """
    answers = ProposalAnswer.objects.select_related(
        *("proposal__workspace", "proposal__sent_by", "proposal__deal__owner", "proposal__deal__client"),
        *("recorded_by", "contact", "signed_document__file"),
    )
    answer = answers.filter(pk=answer_id).first()
    if answer is None:
        return
    tries, files = self.request.retries, []
    try:
        is_yes = answer.answer == AnswerKind.ACCEPTED
        document = signed_copy_of(answer) if is_yes else document_of(answer.proposal)
        files = [(document.filename, document_bytes(document), "application/pdf")]
    except DocumentError as error:
        log_exception(error)
        if tries < len(WAITS):
            raise self.retry(countdown=WAITS[tries])

    def mail_client(email, contact_id):
        _mail(answer.proposal, email, attachments=files, **_client_texts(answer, contact_id, bool(files)))

    done = [_once(answer, "team_emailed_at", lambda _: _mail_team(answer, files))]
    if tells_client:
        recipients = still_there(answer.proposal)
        for recipient in recipients:
            done.append(_once(recipient, "answer_emailed_at", lambda held: mail_client(held.email, held.contact_id)))
        if contact := _told_apart(answer, recipients):
            done.append(_once(answer, "contact_emailed_at", lambda _: mail_client(contact.email, contact.id)))
    if not all(done) and tries < len(WAITS):
        raise self.retry(countdown=WAITS[tries])
