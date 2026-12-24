# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Emails to the clients of the client portal."""

# Python imports
import json
import logging
from email.utils import formataddr, parseaddr

# Third party imports
from celery import shared_task

# Django imports
from django.conf import settings
from django.core.mail import EmailMultiAlternatives, get_connection
from django.template.loader import render_to_string

# Module imports
from plane.db.models import (
    ClientContact,
    IssueComment,
    Notification,
    ReviewRound,
    User,
    UserNotificationPreference,
)
from plane.db.models.intake import IntakeIssueStatus
from plane.license.utils.instance_value import get_email_configuration
from plane.utils.client_portal import (
    DEFAULT_ACCENT_COLOR,
    REVIEW_COMMENT_SOURCE,
    ClientStatus,
    approvers,
    client_items,
    client_status,
    person_name,
    portal_settings_data,
    shared_client_items,
)
from plane.utils.email import generate_plain_text_from_html
from plane.utils.exception_logger import log_exception
from plane.utils.modules import module_on

logger = logging.getLogger("plane.worker")


def _send(
    emails, workspace, path, subject, heading, body, button, quote="", reply_to=None, attachments=(), timeout=None
):
    """Send one message, on its own, to each address. ``attachments`` are a name, the bytes and their type.

    ``timeout`` is how many seconds the mail server gets, for whoever can't wait.
    """
    if not emails:
        return
    portal = portal_settings_data(workspace)
    origin = (settings.WEB_URL or settings.APP_BASE_URL or "").rstrip("/")
    logo_url = portal["logo_url"] or ""
    html_content = render_to_string(
        "emails/portal/message.html",
        {
            "portal_name": portal["name"],
            "logo_url": f"{origin}{logo_url}" if logo_url.startswith("/") else logo_url,
            "accent_color": portal["accent_color"] or DEFAULT_ACCENT_COLOR,
            "heading": heading,
            "body": body,
            "quote": quote,
            "button": button,
            "url": f"{origin}{path}",
        },
    )
    (host, user, password, port, use_tls, use_ssl, sender) = get_email_configuration()
    connection = get_connection(
        host=host,
        port=int(port),
        username=user,
        password=password,
        use_tls=use_tls == "1",
        use_ssl=use_ssl == "1",
        timeout=timeout,
    )
    # The client reads the agency's name, sent from the instance's own address
    from_email = formataddr((portal["name"], parseaddr(sender)[1]))
    for email in emails:
        message = EmailMultiAlternatives(
            subject=" ".join(subject.split()),
            body=generate_plain_text_from_html(html_content),
            from_email=from_email,
            to=[email],
            connection=connection,
            reply_to=[reply_to] if reply_to else None,
        )
        message.attach_alternative(html_content, "text/html")
        for attachment in attachments:
            message.attach(*attachment)
        message.send()
    logger.info("Client portal email sent")


def _item_path(item):
    return f"/portal/{item.issue.workspace.slug}/requests/{item.id}/"


def _approver_emails(item):
    """Reviews go to the people who can answer them."""
    return list(approvers(item.company_id).values_list("user__email", flat=True).distinct())


def _contact_emails(item, exclude_user_id=None):
    """The person who asked, or everyone at the company for work the team started."""
    contacts = ClientContact.objects.filter(
        company_id=item.company_id, user__isnull=False, user__is_active=True, invited_at__isnull=False
    )
    if item.requested_by_id:
        requester = contacts.filter(user_id=item.requested_by_id)
        contacts = requester if requester.exists() else contacts
    if exclude_user_id:
        contacts = contacts.exclude(user_id=exclude_user_id)
    return list(contacts.values_list("user__email", flat=True).distinct())


@shared_task
def client_invitation_email(contact_id, inviter_id):
    try:
        contact = ClientContact.objects.select_related("company__workspace").get(
            pk=contact_id, user__isnull=True, invited_at__isnull=False
        )
        workspace = contact.company.workspace
        portal_name = portal_settings_data(workspace)["name"]
        inviter = person_name(User.objects.get(pk=inviter_id))
        _send(
            [contact.email],
            workspace,
            path=f"/portal/{workspace.slug}/join/?token={contact.token}",
            subject=f"{inviter} invited you to the {portal_name} client portal",
            heading=f"Hi{f' {contact.name}' if contact.name else ''}, your client portal is ready",
            body=(
                f"{inviter} set up a space where {contact.company.name} can send requests, "
                f"follow the work and approve it. You'll sign in with this email address, {contact.email}."
            ),
            button="Open the portal",
        )
    except ClientContact.DoesNotExist:
        return
    except Exception as e:
        log_exception(e)


@shared_task
def client_request_received(item_id, member_ids):
    """Tell the people who can accept a request that it arrived."""
    try:
        item = client_items().get(pk=item_id)
        issue = item.issue
        client_name = person_name(item.requested_by)
        Notification.objects.bulk_create(
            [
                Notification(
                    workspace_id=item.workspace_id,
                    project_id=item.project_id,
                    sender="in_app:issue_activities:subscribed",
                    triggered_by_id=item.requested_by_id,
                    receiver_id=member_id,
                    entity_identifier=issue.id,
                    entity_name="issue",
                    title="sent a request",
                    data={
                        "issue": {
                            "id": str(issue.id),
                            "name": issue.name,
                            "identifier": issue.project.identifier,
                            "sequence_id": issue.sequence_id,
                            "state_name": issue.state.name,
                            "state_group": issue.state.group,
                        },
                        "issue_activity": {
                            "id": str(item.id),
                            "verb": "created",
                            "field": "client_request",
                            "actor": str(item.requested_by_id),
                            "new_value": item.company.name,
                            "old_value": "",
                            "issue_comment": "",
                        },
                    },
                )
                for member_id in member_ids
            ]
        )
        emails = User.objects.filter(
            id__in=UserNotificationPreference.objects.filter(user_id__in=member_ids, property_change=True).values(
                "user_id"
            )
        ).values_list("email", flat=True)
        # The client's page is gone while Clients is turned off. Intake has the request too
        has_clients = module_on(issue.workspace.slug, "clients")
        page = f"clients/{item.company_id}" if has_clients else f"projects/{item.project_id}/intake"
        _send(
            list(emails),
            issue.workspace,
            path=f"/{issue.workspace.slug}/{page}/",
            subject=f"New request from {item.company.name}: {issue.name}",
            heading=f"{client_name} from {item.company.name} sent a request",
            body=f"{issue.name} is waiting for your answer. Accept it to add it to your work, or decline it.",
            button="Open the request",
        )
    except Exception as e:
        log_exception(e)


@shared_task
def client_review_email(round_id):
    try:
        review = ReviewRound.objects.select_related("sent_by").get(pk=round_id, decision="")
        item = shared_client_items().get(pk=review.client_item_id)
        _send(
            _approver_emails(item),
            item.issue.workspace,
            path=_item_path(item),
            subject=f"Ready for your review: {item.issue.name}",
            heading=f"{item.issue.name} is ready for your review",
            body=f"{person_name(review.sent_by)} sent you version {review.version}. "
            "Have a look, then approve it or ask for changes.",
            quote=review.note,
            button="Review it",
        )
    except Exception as e:
        log_exception(e)


@shared_task
def client_review_reminder_email(round_id):
    try:
        review = ReviewRound.objects.get(pk=round_id, decision="")
        item = shared_client_items().get(pk=review.client_item_id)
        _send(
            _approver_emails(item),
            item.issue.workspace,
            path=_item_path(item),
            subject=f"Reminder: {item.issue.name} is waiting for your review",
            heading=f"{item.issue.name} is still waiting for you",
            body="The team can go on once you've had a look. Approve it, or ask for changes.",
            quote=review.note,
            button="Review it",
        )
    except Exception as e:
        log_exception(e)


PROGRESS_EMAILS = {
    "accepted": ("Accepted: {name}", "Your request is accepted", "The team has added it to their list of work."),
    "done": ("Finished: {name}", "{name} is finished", "You'll find the details and the files in the portal."),
    "closed": ("Closed: {name}", "{name} was closed", "The team won't be working on this one."),
}


def progress_of(item):
    """The step of the work a client hears about by email."""
    status = client_status(item)
    if status == ClientStatus.CLOSED:
        return "closed"
    if status == ClientStatus.DONE:
        return "done"
    if item.intake_status == IntakeIssueStatus.ACCEPTED:
        return "accepted"
    return ""


def take_progress(item):
    """The step to email about, or nothing. It's saved right away, so nobody hears about it twice."""
    # Clients can see all the team's work. An email about each step of it would be too much, so only
    # what they asked for sends one. Reviews and replies always do.
    if not item.is_request:
        return ""
    progress, last = progress_of(item), item.last_notified
    if progress == last:
        return ""
    # Of two tasks that see the same change, one gets to update the row and send
    updated = type(item).objects.filter(pk=item.pk, last_notified=last).update(last_notified=progress)
    return "" if not updated or (progress == "accepted" and last) else progress


def _email_progress(item, actor_id):
    progress = take_progress(item)
    if not progress:
        return
    subject, heading, body = PROGRESS_EMAILS[progress]
    name = item.issue.name
    _send(
        _contact_emails(item, exclude_user_id=actor_id),
        item.issue.workspace,
        path=_item_path(item),
        subject=subject.replace("{name}", name),
        heading=heading.replace("{name}", name),
        body=body,
        quote=item.decline_reason if progress == "closed" else "",
        button="See it in the portal",
    )


def _email_comment(item, activity_type, actor_id, requested_data, current_instance):
    """Email a public reply from the team, or a private one that was just made public."""
    requested = json.loads(requested_data) if requested_data else {}
    if activity_type == "comment.activity.updated":
        current = json.loads(current_instance) if current_instance else {}
        if current.get("access") != "INTERNAL" or requested.get("access") != "EXTERNAL":
            return
        comment_id = current.get("id")
    else:
        comment_id = requested.get("id")
    comment = (
        IssueComment.objects.select_related("actor")
        .filter(pk=comment_id, issue_id=item.issue_id, access="EXTERNAL")
        .exclude(external_source=REVIEW_COMMENT_SOURCE)
        .first()
    )
    if comment is None:
        return
    if ClientContact.objects.filter(company_id=item.company_id, user_id=comment.actor_id).exists():
        return
    _send(
        _contact_emails(item, exclude_user_id=actor_id),
        item.issue.workspace,
        path=_item_path(item),
        subject=f"New reply: {item.issue.name}",
        heading=f"{person_name(comment.actor)} replied on {item.issue.name}",
        body="",
        quote=comment.comment_stripped[:1000],
        button="Read and reply",
    )


@shared_task
def client_work_item_changed(activity_type, issue_id, actor_id, requested_data=None, current_instance=None):
    """Runs after every activity on a work item and tells its clients what they need to know."""
    try:
        if requested_data and json.loads(requested_data).get("_source") == "bulk":
            # They get one email about all of it, see plane.bgtasks.bulk_change_task
            return
        item = shared_client_items().filter(issue_id=issue_id).first()
        if item is None:
            return
        if activity_type in ("comment.activity.created", "comment.activity.updated"):
            _email_comment(item, activity_type, actor_id, requested_data, current_instance)
        else:
            _email_progress(item, actor_id)
    except Exception as e:
        log_exception(e)
