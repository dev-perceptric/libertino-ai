# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Documents in the client portal: pages the team shares, read as they are now."""

# Django imports
from django.db import transaction
from django.http import HttpResponseRedirect

# Third party imports
from rest_framework import status
from rest_framework.exceptions import NotFound, PermissionDenied
from rest_framework.response import Response

# Module imports
from plane.app.views.plain_errors import PlainErrors
from plane.app.views.portal.client import PortalBaseView
from plane.db.models import FileAsset
from plane.settings.storage import S3Storage
from plane.utils.client_page_html import client_page_html, page_file_ids
from plane.utils.milestones import clean
from plane.utils.shared_pages import (
    CommentSerializer,
    add_comment,
    comment_data,
    comment_page,
    document_data,
    documents,
    part_of,
    visible_shares,
)

# Sharing can stop at any moment, so a link to a picture doesn't outlive it for long
PICTURE_LINK_SECONDS = 60
NOT_SHARED = "This document isn't shared with you anymore."


class PortalDocumentsBaseView(PlainErrors, PortalBaseView):
    @property
    def shares(self):
        return visible_shares([company.id for company in self.companies])

    def get_share(self, share_id, shares):
        share = shares.filter(pk=share_id).first()
        if share is None:
            raise NotFound(NOT_SHARED)
        return share


class PortalDocumentsEndpoint(PortalDocumentsBaseView):
    def get(self, request, slug):
        rows, total = part_of(documents(self.shares), request)
        return Response({"results": [document_data(share) for share in rows], "total": total})


class PortalDocumentEndpoint(PortalDocumentsBaseView):
    def get(self, request, slug, share_id):
        share = self.get_share(share_id, documents(self.shares))
        html = client_page_html(share.page, company_ids=[share.company_id], slug=slug)
        return Response({**document_data(share), "html": html})


class PortalDocumentCommentsEndpoint(PortalDocumentsBaseView):
    def get(self, request, slug, share_id):
        return Response(comment_page(self.get_share(share_id, self.shares), request))

    def post(self, request, slug, share_id):
        share = self.get_share(share_id, documents(self.shares))
        if share.project.archived_at:
            raise PermissionDenied("This project is closed. You can still read everything here.")
        if not share.can_comment:
            raise PermissionDenied("Comments are off for this document.")
        text = clean(CommentSerializer(data=request.data))["text"]
        with transaction.atomic():
            comment = add_comment(share, request.user, text, is_client=True)
        return Response(comment_data(comment), status=status.HTTP_201_CREATED)


class PortalDocumentFileEndpoint(PortalDocumentsBaseView):
    def get(self, request, slug, share_id, asset_id):
        """A picture in the document, through a link that stops working after a minute."""
        share = self.get_share(share_id, self.shares.select_related("page"))
        picture = FileAsset.objects.filter(pk=asset_id, page_id=share.page_id).first()
        if picture is None or str(picture.id) not in page_file_ids(share.page):
            raise NotFound(NOT_SHARED)
        url = S3Storage(request=request).generate_presigned_url(
            object_name=picture.asset.name,
            expiration=PICTURE_LINK_SECONDS,
            disposition="inline",
            filename=picture.attributes.get("name"),
            content_type=picture.attributes.get("type"),
        )
        return HttpResponseRedirect(url)
