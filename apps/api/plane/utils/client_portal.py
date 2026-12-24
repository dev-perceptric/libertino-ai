# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Rules of the client portal shared by its API, the team's API and the emails.

Everything a client receives is built here from named fields, so a new field on a work
item never reaches clients by accident.
"""

# Python imports
import re
from datetime import date
from urllib.parse import urlparse
from uuid import UUID

# Third party imports
import nh3
from bs4 import BeautifulSoup
from rest_framework.exceptions import PermissionDenied

# Django imports
from django.db import transaction
from django.db.models import Exists, OuterRef, Prefetch, Q, Subquery
from django.utils import timezone

# Module imports
from plane.db.models import (
    ClientCompany,
    ClientCompanyProject,
    ClientContact,
    ClientWorkItem,
    FileAsset,
    IntakeIssue,
    IssueComment,
    PortalSettings,
    ProjectClosing,
    ProjectUpdate,
    ReviewDecision,
    ReviewRound,
    User,
)
from plane.db.models.intake import IntakeIssueStatus
from plane.db.models.portal import get_contact_token
from plane.utils.activity import record_activity

DEFAULT_ACCENT_COLOR = "#006399"
QUESTION_TYPES = ("short_text", "long_text", "choice", "date", "file")
MAX_FILES = 10
TEXT_LIMITS = {"short_text": 255, "long_text": 10000}

# The form clients get until the agency makes its own. It has no name: the web app translates its texts by id.
GENERAL_REQUEST_ID = UUID(int=0)
GENERAL_QUESTIONS = [
    {"id": "general_details", "label": "Tell us a bit more", "type": "long_text", "required": False, "options": []},
    {"id": "general_date", "label": "When do you need it?", "type": "date", "required": False, "options": []},
    {"id": "general_files", "label": "Files", "type": "file", "required": False, "options": []},
]

# Comments that repeat a review decision for the team. Clients see the decision itself.
REVIEW_COMMENT_SOURCE = "client_review"


class ClientStatus:
    RECEIVED = "received"
    IN_PROGRESS = "in_progress"
    NEEDS_REVIEW = "needs_review"
    DONE = "done"
    CLOSED = "closed"


class PortalError(ValueError):
    """Input that can't be saved. ``field`` names the question it is about, when there is one."""

    def __init__(self, message, field=None):
        super().__init__(message)
        self.payload = {"error": message, **({"field": field} if field else {})}


def client_items():
    """Client work items with what ``client_status`` and the serializers below read."""
    return (
        ClientWorkItem.objects.filter(issue__deleted_at__isnull=True, issue__is_draft=False)
        .filter(company__deleted_at__isnull=True, project__deleted_at__isnull=True)
        .select_related("issue__state", "issue__project", "company", "requested_by")
        .annotate(
            intake_status=Subquery(
                IntakeIssue.objects.filter(issue_id=OuterRef("issue_id")).order_by("-created_at").values("status")[:1]
            ),
            has_open_round=Exists(ReviewRound.objects.filter(client_item_id=OuterRef("pk"), decision="")),
        )
        .prefetch_related(Prefetch("rounds", queryset=ReviewRound.objects.select_related("sent_by", "decided_by")))
    )


def closings(**fields):
    """The current closing of the project a row belongs to."""
    return Exists(ProjectClosing.objects.filter(project=OuterRef("project"), reopened_at__isnull=True, **fields))


def shared_client_items():
    """The work items a client can open right now. Their emails are only about these."""
    return client_items().filter(
        ~closings(client_keeps_access=False), is_shared=True, company__archived_at__isnull=True
    )


def visible_client_items(company_ids):
    """The work items clients of these companies may see."""
    return shared_client_items().filter(company_id__in=company_ids)


def visible_updates(company_ids):
    """The project updates clients of these companies may read, while the project is still theirs.

    In the archive they're only there when the project was closed and the client kept access.
    """
    return ProjectUpdate.objects.filter(
        Q(project__archived_at__isnull=True) | closings(client_keeps_access=True),
        Exists(ClientCompanyProject.objects.filter(company=OuterRef("company"), project=OuterRef("project"))),
        company_id__in=company_ids,
        project__deleted_at__isnull=True,
    )


def is_closed(item):
    """Whether the project of this work item is archived. A client can only read there."""
    return item.issue.project.archived_at is not None


def refuse_if_closed(item):
    if is_closed(item):
        raise PermissionDenied({"error": "This project is closed. You can still read everything here."})


def is_waiting(item):
    """Whether a request still waits in Intake, where the client can edit it."""
    return item.intake_status in (IntakeIssueStatus.PENDING, IntakeIssueStatus.SNOOZED)


def client_status(item):
    group = item.issue.state.group if item.issue.state else None
    if item.intake_status in (IntakeIssueStatus.REJECTED, IntakeIssueStatus.DUPLICATE) or group == "cancelled":
        return ClientStatus.CLOSED
    if item.has_open_round and not is_closed(item):
        return ClientStatus.NEEDS_REVIEW
    if group == "completed":
        return ClientStatus.DONE
    if group == "started":
        return ClientStatus.IN_PROGRESS
    return ClientStatus.RECEIVED


def active_contacts(user):
    """The contacts that let this person into a portal."""
    return ClientContact.objects.filter(
        user=user,
        invited_at__isnull=False,
        company__deleted_at__isnull=True,
        company__archived_at__isnull=True,
        company__workspace__deleted_at__isnull=True,
    )


def approvers(*company_ids):
    """The people at these clients who can answer a review today."""
    return ClientContact.objects.filter(
        company_id__in=company_ids,
        can_approve=True,
        invited_at__isnull=False,
        user__isnull=False,
        user__is_active=True,
    ).select_related("user")


def approver_names(company_id):
    """Their names, once for someone who's on the list with two addresses."""
    return list({contact.user_id: person_name(contact.user) for contact in approvers(company_id)}.values())


def portal_settings_data(workspace):
    row = PortalSettings.objects.filter(workspace=workspace).first() or PortalSettings()
    return {
        "name": row.name or workspace.name,
        "accent_color": row.accent_color,
        "welcome_message": row.welcome_message,
        "logo_url": workspace.logo_url,
        "workspace_name": workspace.name,
        "workspace_slug": workspace.slug,
    }


# Who wrote something, once their data was removed or their account is gone
FORMER_CONTACT = "Former contact"


def person_name(user):
    if user is None:
        return ""
    return f"{user.first_name} {user.last_name}".strip() or user.display_name


def _as_uuids(values):
    ids = []
    for value in values:
        try:
            ids.append(UUID(str(value)))
        except ValueError:
            continue
    return ids


def files_data(asset_ids, slug):
    """Name, size and portal link of the files that still exist, in the given order."""
    ids = _as_uuids(asset_ids)
    assets = {asset.id: asset for asset in FileAsset.objects.filter(id__in=ids, is_uploaded=True, is_deleted=False)}
    return [
        {
            "id": str(asset_id),
            "name": assets[asset_id].attributes.get("name") or "file",
            "size": assets[asset_id].size,
            "url": f"/api/portal/{slug}/files/{asset_id}/",
        }
        for asset_id in ids
        if asset_id in assets
    ]


def answers_data(item, slug):
    return [
        {
            "id": answer["id"],
            "label": answer["label"],
            "type": answer["type"],
            "required": answer.get("required", False),
            "options": answer.get("options", []),
            "value": files_data(answer["value"] or [], slug) if answer["type"] == "file" else answer["value"],
        }
        for answer in item.answers
    ]


def decided_by(review):
    return person_name(review.decided_by) or (FORMER_CONTACT if review.decision else "")


def requested_by(item):
    return person_name(item.requested_by) or (FORMER_CONTACT if item.is_request else "")


def round_data(review, slug):
    return {
        "id": str(review.id),
        "version": review.version,
        "note": review.note,
        "files": files_data(review.files, slug),
        "links": review.links,
        "sent_by": person_name(review.sent_by),
        "sent_at": review.created_at,
        "decision": review.decision,
        "comment": review.comment,
        "decided_by": decided_by(review),
        "decided_at": review.decided_at,
    }


def item_data(item):
    return {
        "id": str(item.id),
        "key": f"{item.issue.project.identifier}-{item.issue.sequence_id}",
        "name": item.issue.name,
        "status": client_status(item),
        "due_date": item.issue.target_date,
        "request_type": item.request_type_name,
        "company_id": str(item.company_id),
        "company_name": item.company.name,
        "requested_by": requested_by(item),
        "created_at": item.created_at,
        "decline_reason": item.decline_reason,
        "can_edit": item.is_request and is_waiting(item) and not is_closed(item),
        "is_closed": is_closed(item),
    }


def public_comments(item):
    return (
        IssueComment.objects.filter(issue_id=item.issue_id, access="EXTERNAL")
        .exclude(external_source=REVIEW_COMMENT_SOURCE)
        .select_related("actor")
        .order_by("created_at")
    )


def comment_data(comment, client_user_ids, slug):
    return {
        "id": str(comment.id),
        "html": client_comment_html(comment.comment_html, slug),
        "author": person_name(comment.actor) or FORMER_CONTACT,
        "avatar_url": comment.actor.avatar_url if comment.actor else None,
        "is_team": comment.actor_id is not None and comment.actor_id not in client_user_ids,
        "created_at": comment.created_at,
    }


def item_detail_data(item, slug):
    client_user_ids = set(
        ClientContact.all_objects.filter(company_id=item.company_id, user__isnull=False).values_list(
            "user_id", flat=True
        )
    )
    return {
        **item_data(item),
        "answers": answers_data(item, slug),
        "files": files_data(item.client_files, slug),
        "rounds": [round_data(review, slug) for review in item.rounds.all()],
        "comments": [comment_data(comment, client_user_ids, slug) for comment in public_comments(item)],
    }


CLIENT_HTML_TAGS = {
    "a", "b", "blockquote", "br", "code", "em", "h1", "h2", "h3", "h4", "h5", "h6", "hr", "i", "img",
    "li", "ol", "p", "pre", "s", "strong", "u", "ul",
}  # fmt: skip


def client_comment_html(html, slug):
    """A public comment as plain HTML: mentions become names, images load through the portal."""
    soup = BeautifulSoup(html or "", "html.parser")
    mentions = soup.find_all("mention-component")
    names = {
        str(user.id): user.display_name
        for user in User.objects.filter(id__in=_as_uuids(tag.get("entity_identifier") for tag in mentions))
    }
    for tag in mentions:
        tag.replace_with(f"@{names.get(tag.get('entity_identifier'), '')}")
    for tag in soup.find_all("image-component"):
        ids = _as_uuids([tag.get("src")])
        if ids:
            tag.replace_with(soup.new_tag("img", src=f"/api/portal/{slug}/files/{ids[0]}/?inline=1", alt=""))
        else:
            tag.decompose()
    for tag in soup.find_all("img"):
        # Images hosted elsewhere would tell that host when a client reads the comment
        if not tag.get("src", "").startswith(f"/api/portal/{slug}/files/"):
            tag.decompose()
    return nh3.clean(
        str(soup),
        tags=CLIENT_HTML_TAGS,
        attributes={"a": {"href", "target"}, "img": {"src", "alt"}},
        url_schemes={"http", "https", "mailto"},
    )


def file_rows(items, files_of):
    """Every file and link shared between the team and a client, newest work first."""
    rows = []
    for item in items.order_by("-created_at"):
        source = {
            "item_id": str(item.id),
            "item_key": f"{item.issue.project.identifier}-{item.issue.sequence_id}",
            "item_name": item.issue.name,
            "company_name": item.company.name,
        }
        for review in reversed(item.rounds.all()):
            common = {
                **source,
                "from_team": True,
                "version": review.version,
                "approved": review.decision == ReviewDecision.APPROVED,
                "added_at": review.created_at,
            }
            rows += [{**common, **file} for file in files_of(review.files)]
            rows += [
                {**common, "id": link["url"], "name": link["title"], "size": None, "url": link["url"]}
                for link in review.links
            ]
        rows += [
            {**source, "from_team": False, "version": None, "approved": False, "added_at": item.created_at, **file}
            for file in files_of(item.client_files)
        ]
    return rows


def shared_file_ids(item):
    ids = {str(value) for value in item.client_files}
    for review in item.rounds.all():
        ids.update(str(value) for value in review.files)
    return ids


def can_open_file(asset, items, user):
    """Whether a client who sees ``items`` may open the file."""
    if asset.issue_id is None and asset.comment_id is None:
        return asset.created_by_id == user.id
    if asset.comment_id:
        return IssueComment.objects.filter(
            pk=asset.comment_id, access="EXTERNAL", issue_id__in=items.values("issue_id")
        ).exists()
    item = items.filter(issue_id=asset.issue_id).first()
    return item is not None and str(asset.id) in shared_file_ids(item)


def clean_questions(questions):
    """The questions of a request type, with only the known keys."""
    if not isinstance(questions, list) or len(questions) > 30:
        raise PortalError("Add up to 30 questions.")
    cleaned, seen = [], set()
    for question in questions:
        if not isinstance(question, dict):
            raise PortalError("The questions are not valid.")
        label = str(question.get("label") or "").strip()
        kind = question.get("type")
        question_id = str(question.get("id") or "")
        if not label or len(label) > 255:
            raise PortalError("Every question needs a text of up to 255 characters.")
        if kind not in QUESTION_TYPES or not re.fullmatch(r"[\w-]{1,64}", question_id) or question_id in seen:
            raise PortalError("The questions are not valid.")
        seen.add(question_id)
        options = []
        if kind == "choice":
            raw = question.get("options")
            options = [str(option).strip()[:255] for option in raw] if isinstance(raw, list) else []
            options = list(dict.fromkeys(option for option in options if option))[:50]
            if len(options) < 2:
                raise PortalError(f'Add at least two choices to "{label}".')
        cleaned.append(
            {
                "id": question_id,
                "label": label,
                "type": kind,
                "required": bool(question.get("required")),
                "options": options,
            }
        )
    return cleaned


def clean_answers(questions, answers):
    """Check a client's answers (``{question id: value}``) and return them next to their questions."""
    if not isinstance(answers, dict):
        raise PortalError("The answers are not valid.")
    cleaned = []
    for question in questions:
        value = _clean_answer(question, answers.get(question["id"]))
        if question["required"] and not value:
            raise PortalError("Please answer this question.", field=question["id"])
        cleaned.append({**question, "value": value})
    return cleaned


def _clean_answer(question, value):
    kind = question["type"]
    if kind == "file":
        ids = [str(asset_id) for asset_id in _as_uuids(value or [])] if isinstance(value or [], list) else []
        if len(ids) > MAX_FILES:
            raise PortalError(f"Add up to {MAX_FILES} files.", field=question["id"])
        return ids
    value = str(value or "").strip()
    if not value:
        return ""
    if kind == "choice" and value not in question["options"]:
        raise PortalError("Please pick one of the choices.", field=question["id"])
    if kind == "date":
        try:
            return date.fromisoformat(value).isoformat()
        except ValueError:
            raise PortalError("Please pick a date.", field=question["id"])
    if len(value) > TEXT_LIMITS.get(kind, 255):
        raise PortalError("This answer is too long.", field=question["id"])
    return value


def clean_links(links):
    if not isinstance(links, list) or len(links) > MAX_FILES:
        raise PortalError(f"Add up to {MAX_FILES} links.")
    cleaned = []
    for link in links:
        url = str((link or {}).get("url") or "").strip() if isinstance(link, dict) else ""
        parsed = urlparse(url)
        if parsed.scheme not in ("http", "https") or not parsed.netloc or len(url) > 2000:
            raise PortalError("Links need to start with http:// or https://.")
        cleaned.append({"url": url, "title": str(link.get("title") or "").strip()[:255] or parsed.netloc})
    return cleaned


def claim_client_contacts(user):
    """Connect the open client invitations sent to a user's verified email.

    People who are only saved as a contact stay unconnected, or they'd get a portal nobody invited them to.
    """
    with transaction.atomic():
        # Signed in twice at the same moment, each contact joins once
        contacts = ClientContact.objects.select_for_update(of=("self",)).filter(
            email__iexact=user.email, user__isnull=True, invited_at__isnull=False, company__deleted_at__isnull=True
        )
        for contact in contacts:
            contact.user, contact.joined_at = user, timezone.now()
            contact.save(update_fields=["user", "joined_at"])
            record_activity(contact, "joined", actor=user)


def invite_contact(contact):
    """Let a contact into the portal, with a new link. The caller sends the email.

    The first person ever invited at a client handles invoices, until an admin changes it. People who have left
    the list count too: whoever comes after them doesn't get to see amounts by accident.
    """
    with transaction.atomic():
        # Of two invitations at once, one is the first
        ClientCompany.objects.select_for_update().get(pk=contact.company_id)
        contact.refresh_from_db()
        if not ClientContact.all_objects.filter(company_id=contact.company_id, invited_at__isnull=False).exists():
            contact.handles_invoices = True
        contact.token = get_contact_token()
        contact.invited_at = contact.invited_at or timezone.now()
        contact.save(update_fields=["token", "invited_at", "handles_invoices"])


def companies_for_project(project_id, with_archived=False):
    """The clients work in this project can be shared with. ``with_archived`` also finds those who left:
    their old work is still theirs, so it matters when something is about to be shown to another client.
    """
    companies = ClientCompany.objects.filter(
        company_projects__project_id=project_id, company_projects__deleted_at__isnull=True
    )
    return (companies if with_archived else companies.filter(archived_at__isnull=True)).distinct()
