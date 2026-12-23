# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""The team's side of sharing a page with a client. The rules are in ``plane.utils.shared_pages``."""

# Django imports
from django.db import transaction
from django.db.models import Q

# Third party imports
from rest_framework import status
from rest_framework.exceptions import NotFound, PermissionDenied
from rest_framework.response import Response

# Module imports
from plane.app.permissions import allow_permission
from plane.app.views.base import BaseAPIView
from plane.app.views.plain_errors import PlainErrors
from plane.app.views.portal.team import TEAM
from plane.app.views.project_overview import is_project_admin
from plane.db.models import Page, PageShare, Project
from plane.utils.milestones import clean, project_clients
from plane.utils.shared_pages import (
    PAGE_TEXT,
    AlreadyShared,
    CanCommentSerializer,
    CommentSerializer,
    ShareSerializer,
    active_shares,
    add_comment,
    change_share,
    comment_data,
    comment_page,
    share_data,
    start_sharing,
    stop_sharing,
    with_details,
)


def readable_pages(user):
    """Private pages are for their owner alone, whatever someone's role is."""
    return Q(page__access=Page.PUBLIC_ACCESS) | Q(page__owned_by=user)


class PageShareBaseView(PlainErrors, BaseAPIView):
    def check_can_share(self, slug, project_id):
        if not is_project_admin(self.request.user, slug, project_id):
            raise PermissionDenied("Only admins of this project can share its pages.")

    def get_page(self, slug, project_id, page_id):
        page = (
            Page.objects.defer(*PAGE_TEXT)
            .filter(
                Q(access=Page.PUBLIC_ACCESS) | Q(owned_by=self.request.user),
                pk=page_id,
                workspace__slug=slug,
                project_pages__project_id=project_id,
                project_pages__deleted_at__isnull=True,
                project_pages__project__archived_at__isnull=True,
            )
            .first()
        )
        if page is None:
            raise NotFound("This page isn't here anymore.")
        return page

    def get_share(self, slug, project_id, page_id, share_id, lock=False):
        page = self.get_page(slug, project_id, page_id)
        shares = active_shares(page.id).filter(project_id=project_id)
        if lock:
            shares = shares.select_for_update(of=("self",))
        share = shares.filter(pk=share_id).first()
        if share is None:
            raise NotFound("This page isn't shared with this client anymore.")
        return share

    def answer(self, share, status_code=status.HTTP_200_OK):
        row = with_details(PageShare.objects.filter(pk=share.pk)).get()
        return Response(share_data(row), status=status_code)


class PageShareEndpoint(PageShareBaseView):
    @allow_permission(TEAM)
    def get(self, request, slug, project_id, page_id):
        page = self.get_page(slug, project_id, page_id)
        shares = with_details(active_shares(page.id).filter(project_id=project_id)).order_by("company__name")
        return Response(
            {
                "can_share": is_project_admin(request.user, slug, project_id),
                "is_private": page.access == Page.PRIVATE_ACCESS,
                "clients": project_clients(project_id),
                "shares": [share_data(share) for share in shares],
            }
        )

    @allow_permission(TEAM)
    def post(self, request, slug, project_id, page_id):
        self.check_can_share(slug, project_id)
        page = self.get_page(slug, project_id, page_id)
        project = Project.objects.get(pk=project_id, workspace__slug=slug)
        data = clean(ShareSerializer(data=request.data))
        try:
            with transaction.atomic():
                share = start_sharing(page.id, project, data, actor=request.user)
        except AlreadyShared as e:
            return Response({"error": str(e)}, status=status.HTTP_409_CONFLICT)
        return self.answer(share, status.HTTP_201_CREATED)


class PageShareDetailEndpoint(PageShareBaseView):
    @allow_permission(TEAM)
    def patch(self, request, slug, project_id, page_id, share_id):
        self.check_can_share(slug, project_id)
        with transaction.atomic():
            share = self.get_share(slug, project_id, page_id, share_id, lock=True)
            data = clean(CanCommentSerializer(data=request.data))
            change_share(share, data["can_comment"], actor=request.user)
        return self.answer(share)

    @allow_permission(TEAM)
    def delete(self, request, slug, project_id, page_id, share_id):
        self.check_can_share(slug, project_id)
        with transaction.atomic():
            stop_sharing(self.get_share(slug, project_id, page_id, share_id, lock=True), actor=request.user)
        return Response(status=status.HTTP_204_NO_CONTENT)


class PageShareCommentsEndpoint(PageShareBaseView):
    @allow_permission(TEAM)
    def get(self, request, slug, project_id, page_id, share_id):
        return Response(comment_page(self.get_share(slug, project_id, page_id, share_id), request))

    @allow_permission(TEAM)
    def post(self, request, slug, project_id, page_id, share_id):
        share = self.get_share(slug, project_id, page_id, share_id)
        text = clean(CommentSerializer(data=request.data))["text"]
        with transaction.atomic():
            comment = add_comment(share, request.user, text, is_client=False)
        return Response(comment_data(comment), status=status.HTTP_201_CREATED)


class ProjectPageSharesEndpoint(PlainErrors, BaseAPIView):
    """Which pages of a project are shared, for the marks in the list of pages."""

    @allow_permission(TEAM)
    def get(self, request, slug, project_id):
        shares = PageShare.objects.filter(
            readable_pages(request.user),
            project_id=project_id,
            workspace__slug=slug,
            ended_at__isnull=True,
            company__deleted_at__isnull=True,
            page__deleted_at__isnull=True,
        )
        pages = {}
        for page_id, name in shares.order_by("company__name").values_list("page_id", "company__name"):
            pages.setdefault(str(page_id), []).append(name)
        return Response({"pages": pages})
