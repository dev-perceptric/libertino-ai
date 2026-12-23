# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Pages shared with a client: who they're shared with, and what the client and the team write about them."""

# Django imports
from django.db import transaction
from django.db.models import Count, Exists, OuterRef, Q, Subquery
from django.db.models.functions import Coalesce
from django.utils import timezone

# Third party imports
from rest_framework import serializers

# Module imports
from plane.bgtasks.shared_pages_task import team_replied_on_document
from plane.db.models import (
    ClientCompanyProject,
    Page,
    PageShare,
    PageShareComment,
    ProjectPage,
    User,
)
from plane.db.models.project import ROLE
from plane.utils.activity import Change, record_activity
from plane.utils.client_page_html import EMOJI_HOST
from plane.utils.client_portal import FORMER_CONTACT, PortalError, closings, person_name
from plane.utils.milestones import WRONG_ANSWER, WRONG_CLIENT, clean, joined_emails, project_clients, says
from plane.utils.notify import notify

# What makes a page heavy, and what sharing it doesn't need
PAGE_TEXT = ("description_html", "description_json", "description_binary", "description_stripped")


class ShareSerializer(serializers.Serializer):
    company_id = serializers.UUIDField(**says(WRONG_CLIENT))
    can_comment = serializers.BooleanField(default=True, **says(WRONG_ANSWER))


class CanCommentSerializer(serializers.Serializer):
    can_comment = serializers.BooleanField(**says(WRONG_ANSWER))


class CommentSerializer(serializers.Serializer):
    text = serializers.CharField(max_length=10_000, **says("Write a comment of up to 10,000 characters."))


class PartSerializer(serializers.Serializer):
    """Which part of a long list to send."""

    limit = serializers.IntegerField(min_value=1, max_value=200, default=50)
    offset = serializers.IntegerField(min_value=0, max_value=1_000_000, default=0)


class AlreadyShared(Exception):
    """Someone was first."""


def part_of(rows, request):
    """One part of a sorted list, as ``(rows, total)``."""
    part = clean(PartSerializer(data=request.query_params))
    return rows[part["offset"] : part["offset"] + part["limit"]], rows.count()


def active_shares(page_id):
    return PageShare.objects.filter(page_id=page_id, ended_at__isnull=True, company__deleted_at__isnull=True)


def readable_shares(shares):
    """The shares whose client can read the page now. Checked on every request, so nothing has to be
    cleaned up when sharing stops, the page goes away or the client leaves the project."""
    return shares.filter(
        # In the archive they stay when the project was closed and the client kept access
        Q(project__archived_at__isnull=True) | closings(client_keeps_access=True),
        Exists(ClientCompanyProject.objects.filter(company=OuterRef("company"), project=OuterRef("project"))),
        Exists(ProjectPage.objects.filter(page=OuterRef("page"), project=OuterRef("project"))),
        company__archived_at__isnull=True,
        company__deleted_at__isnull=True,
        ended_at__isnull=True,
        page__access=Page.PUBLIC_ACCESS,
        page__archived_at__isnull=True,
        page__deleted_at__isnull=True,
        project__deleted_at__isnull=True,
    )


def visible_shares(company_ids):
    """The pages clients of these companies may read now."""
    return readable_shares(PageShare.objects.filter(company_id__in=company_ids))


def clients_by_page(shares):
    """The names of the clients of these shares per page: who reads it now, and whose share is still there."""
    can_read = Exists(readable_shares(PageShare.objects.filter(pk=OuterRef("pk"))))
    rows = shares.annotate(can_read=can_read).order_by("company__name")
    pages = {}
    for page_id, name, reads in rows.values_list("page_id", "company__name", "can_read"):
        names = pages.setdefault(str(page_id), {"readers": [], "others": []})
        names["readers" if reads else "others"].append(name)
    return pages


def _comment_count(**written_by):
    comments = PageShareComment.objects.filter(share=OuterRef("pk"), **written_by).order_by().values("share")
    return Coalesce(Subquery(comments.annotate(count=Count("id")).values("count")), 0)


def with_details(shares):
    """Shares with everything ``share_data`` reads."""
    return shares.select_related("company", "shared_by").annotate(client_comment_count=_comment_count(is_client=True))


def documents(shares):
    """Shares with everything ``document_data`` reads, the newest change first. The text loads when it's used."""
    text = [f"page__{field}" for field in PAGE_TEXT]
    text += ["project__description", "project__description_text", "project__description_html"]
    return (
        shares.select_related("company", "shared_by", "page", "project")
        .annotate(comment_count=_comment_count())
        .defer(*text)
        .order_by("-page__updated_at", "id")
    )


def documents_section(companies, contacts):
    """The portal's menu has Documents once there's one to read."""
    return "documents" if visible_shares([company.id for company in companies]).exists() else None


def share_data(share):
    return {
        "id": str(share.id),
        "company_id": str(share.company_id),
        "company_name": share.company.name,
        "can_comment": share.can_comment,
        "shared_by": person_name(share.shared_by),
        "shared_at": share.shared_at,
        # Without the team's own answers
        "client_comment_count": share.client_comment_count,
    }


def logo_data(logo):
    """The icon of a page, from the fields it's drawn with. Pages keep any JSON as their icon."""
    kind = logo.get("in_use") if isinstance(logo, dict) else None
    if kind not in ("emoji", "icon") or not isinstance(logo.get(kind), dict):
        return {}
    fields = {"emoji": ("value", "url"), "icon": ("name", "color", "background_color")}[kind]
    values = {field: value for field, value in logo[kind].items() if field in fields and isinstance(value, str)}
    if not values.get("url", "").startswith(EMOJI_HOST):
        values.pop("url", None)
    return {"in_use": kind, kind: values}


def document_data(share):
    """A shared page as its client sees it in a list."""
    return {
        "id": str(share.id),
        "name": share.page.name,
        "logo": logo_data(share.page.logo_props),
        "project_name": share.project.name,
        "company_name": share.company.name,
        "shared_by": person_name(share.shared_by),
        "updated_at": share.page.updated_at,
        "can_comment": share.can_comment and share.project.archived_at is None,
        "is_closed": share.project.archived_at is not None,
        "comment_count": share.comment_count,
    }


def lock_page(page_id):
    """Sharing a page and making it private wait for each other here. Needs a transaction."""
    return Page.objects.defer(*PAGE_TEXT).select_for_update().get(pk=page_id)


def start_sharing(page_id, project, data, *, actor):
    """Share a page with a client, or share it again with what was written before. Needs a transaction."""
    page = lock_page(page_id)
    if page.archived_at:
        raise PortalError("This page is archived. Restore it first, then share it.")
    if page.access == Page.PRIVATE_ACCESS:
        raise PortalError("This page is private. Make it public for the team first, then share it.")
    client = next((row for row in project_clients(project.id) if row["id"] == str(data["company_id"])), None)
    if client is None:
        raise PortalError(WRONG_CLIENT)
    share = PageShare.objects.filter(page=page, company_id=client["id"]).first()
    if share is None:
        share = PageShare(page=page, company_id=client["id"])
    elif share.ended_at is None:
        raise AlreadyShared(f"This page is already shared with {client['name']}.")
    share.project = project
    share.shared_by = actor
    share.shared_at = timezone.now()
    share.ended_at = None
    share.can_comment = data["can_comment"]
    share.save()
    record_activity(share, "shared", actor=actor)
    return share


def change_share(share, can_comment, *, actor):
    if share.can_comment == can_comment:
        return
    change = Change("can_comment", share.can_comment, can_comment)
    share.can_comment = can_comment
    share.save(update_fields=["can_comment", "updated_at"])
    record_activity(share, "updated", actor=actor, changes=[change])


def stop_sharing(share, *, actor):
    share.ended_at = timezone.now()
    share.save(update_fields=["ended_at", "updated_at"])
    record_activity(share, "unshared", actor=actor)


def names_text(names):
    return " and ".join(filter(None, [", ".join(names[:-1]), names[-1]]))


def private_page_error(page):
    """Why a page can't be made private now, if it can't. Needs a transaction, and holds until it ends."""
    lock_page(page.pk)
    names = list(active_shares(page.pk).order_by("company__name").values_list("company__name", flat=True))
    if not names:
        return None
    return f"This page is shared with {names_text(names)}. Stop sharing it before you make it private."


def comment_data(comment):
    return {
        "id": str(comment.id),
        "author": person_name(comment.author) or (FORMER_CONTACT if comment.is_client else ""),
        "is_client": comment.is_client,
        "text": comment.text,
        "created_at": comment.created_at,
    }


def comment_page(share, request):
    """What was written about a shared page, oldest first."""
    comments = share.comments.select_related("author").order_by("created_at", "id")
    rows, total = part_of(comments, request)
    return {"results": [comment_data(comment) for comment in rows], "total": total}


def add_comment(share, user, text, *, is_client):
    """Keep a comment and tell the other side. Needs a transaction."""
    comment = PageShareComment.objects.create(
        share=share, project_id=share.project_id, author=user, text=text, is_client=is_client
    )
    record_activity(share, "commented", actor=user)
    if is_client:
        _tell_the_team(share, comment)
    else:
        transaction.on_commit(lambda: team_replied_on_document.delay(str(comment.id)))
    return comment


def _tell_the_team(share, comment):
    """The one who shared the page and its owner, while they're on the project's team."""
    receivers = User.objects.filter(
        id__in=[share.shared_by_id, share.page.owned_by_id],
        member_project__project_id=share.project_id,
        member_project__is_active=True,
        member_project__role__gte=ROLE.MEMBER.value,
        member_project__deleted_at__isnull=True,
    ).distinct()
    if not receivers:
        return
    name, page = person_name(comment.author), share.page.name
    notify(
        list(receivers),
        workspace=share.workspace,
        module="projects",
        record=share,
        text_key="shared_pages.notifications.commented",
        params={"name": name, "page": page},
        url=f"/{share.workspace.slug}/projects/{share.project_id}/pages/{share.page_id}?paneTab=client",
        actor=comment.author,
        project_id=share.project_id,
        email={
            "subject": f"{name} commented on {page}",
            "heading": f"{name} from {share.company.name} commented on {page}",
            "body": comment.text,
            "button": "Open the page",
        },
    )


def people_to_answer(share):
    """Emails of the client's people who wrote about the page, or of everyone there when nobody did."""
    everyone = joined_emails(share.company_id)
    wrote = set(share.comments.filter(is_client=True).values_list("author__email", flat=True))
    return [email for email in everyone if email in wrote] or everyone
