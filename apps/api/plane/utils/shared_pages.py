# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Pages shared with a client: who they're shared with, and what the client and the team write about them."""

# Django imports
from django.db.models import Count, Exists, OuterRef, Subquery
from django.db.models.functions import Coalesce
from django.utils import timezone

# Third party imports
from rest_framework import serializers

# Module imports
from plane.db.models import ClientCompanyProject, Page, PageShare, PageShareComment, ProjectPage
from plane.utils.activity import Change, record_activity
from plane.utils.client_page_html import EMOJI_HOST
from plane.utils.client_portal import PortalError, person_name
from plane.utils.milestones import WRONG_ANSWER, WRONG_CLIENT, clean, project_clients, says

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
    offset = serializers.IntegerField(min_value=0, default=0)


class AlreadyShared(Exception):
    """Someone was first."""


def part_of(rows, request):
    """One part of a sorted list, as ``(rows, total)``."""
    part = clean(PartSerializer(data=request.query_params))
    return rows[part["offset"] : part["offset"] + part["limit"]], rows.count()


def active_shares(page_id):
    return PageShare.objects.filter(page_id=page_id, ended_at__isnull=True, company__deleted_at__isnull=True)


def visible_shares(company_ids):
    """The pages clients of these companies may read now. Checked on every request, so nothing has to be
    cleaned up when sharing stops, the page goes away or the client leaves the project."""
    return PageShare.objects.filter(
        Exists(ClientCompanyProject.objects.filter(company=OuterRef("company"), project=OuterRef("project"))),
        Exists(ProjectPage.objects.filter(page=OuterRef("page"), project=OuterRef("project"))),
        company_id__in=company_ids,
        company__deleted_at__isnull=True,
        ended_at__isnull=True,
        page__access=Page.PUBLIC_ACCESS,
        page__archived_at__isnull=True,
        page__deleted_at__isnull=True,
        project__archived_at__isnull=True,
        project__deleted_at__isnull=True,
    )


def with_details(shares):
    """Shares with everything ``share_data`` reads."""
    comments = PageShareComment.objects.filter(share=OuterRef("pk")).order_by().values("share")
    return shares.select_related("company", "shared_by").annotate(
        comment_count=Coalesce(Subquery(comments.annotate(count=Count("id")).values("count")), 0)
    )


def documents(shares):
    """Shares with everything ``document_data`` reads, the newest change first. The text loads when it's used."""
    text = [f"page__{field}" for field in PAGE_TEXT]
    text += ["project__description", "project__description_text", "project__description_html"]
    return with_details(shares).select_related("page", "project").defer(*text).order_by("-page__updated_at", "id")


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
        "comment_count": share.comment_count,
    }


def logo_data(logo):
    """The icon of a page, from the fields it's drawn with."""
    kind = logo.get("in_use")
    fields = {"emoji": ("value", "url"), "icon": ("name", "color", "background_color")}.get(kind)
    if not fields:
        return {}
    values = {field: value for field, value in (logo.get(kind) or {}).items() if field in fields}
    if not str(values.get("url") or "").startswith(EMOJI_HOST):
        values.pop("url", None)
    return {"in_use": kind, kind: values}


def document_data(share):
    """A shared page as its client sees it in a list."""
    return {
        "id": str(share.id),
        "name": share.page.name,
        "logo": logo_data(share.page.logo_props or {}),
        "project_name": share.project.name,
        "company_name": share.company.name,
        "shared_by": person_name(share.shared_by),
        "updated_at": share.page.updated_at,
        "can_comment": share.can_comment,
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
        "author": person_name(comment.author),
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
    comment = PageShareComment.objects.create(
        share=share, project=share.project, author=user, text=text, is_client=is_client
    )
    record_activity(share, "commented", actor=user)
    return comment
