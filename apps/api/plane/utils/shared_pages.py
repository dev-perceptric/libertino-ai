# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Pages shared with a client: who they're shared with, and what the client and the team write about them."""

# Django imports
from django.db.models import Count, Q
from django.utils import timezone

# Third party imports
from rest_framework import serializers

# Module imports
from plane.db.models import Page, PageShare, PageShareComment
from plane.utils.activity import Change, record_activity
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


def with_details(shares):
    """Shares with everything ``share_data`` reads."""
    return shares.select_related("company", "shared_by").annotate(
        comment_count=Count("comments", filter=Q(comments__deleted_at__isnull=True))
    )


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
