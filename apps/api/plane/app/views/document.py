# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""The settings page for the look of documents. Sent documents are served by the page of their record."""

# Django imports
from django.utils import timezone

# Third party imports
from rest_framework import serializers, status
from rest_framework.response import Response

# Module imports
from plane.app.permissions import ROLE, allow_permission
from plane.app.views.base import BaseAPIView
from plane.db.models import DocumentStyle, Workspace
from plane.db.models.document import DocumentFont, DocumentPageSize
from plane.utils.client_portal import DEFAULT_ACCENT_COLOR, portal_settings_data
from plane.utils.documents import DocumentError, document_style, pdf_response, render_pdf, saved_style

STYLE_ERRORS = {
    "accent_color": "Pick a color from the list or enter one like #0f766e.",
    "font": "Pick a font from the list.",
    "page_size": "Pick A4 or Letter.",
    "footer": "Keep the footer under 300 characters.",
}


class DocumentStyleSerializer(serializers.Serializer):
    accent_color = serializers.RegexField(r"^(#[0-9a-fA-F]{6})?\Z", allow_blank=True, required=False)
    font = serializers.ChoiceField(choices=DocumentFont.choices, required=False)
    page_size = serializers.ChoiceField(choices=DocumentPageSize.choices, required=False)
    footer = serializers.CharField(max_length=300, allow_blank=True, required=False)


def style_error(serializer):
    field = next(iter(serializer.errors))
    if field not in STYLE_ERRORS:
        return Response({"error": "Check what you entered and try again."}, status=status.HTTP_400_BAD_REQUEST)
    return Response({"error": STYLE_ERRORS[field], "field": field}, status=status.HTTP_400_BAD_REQUEST)


def style_data(workspace):
    """The look, with the workspace's own color apart from the portal's, so the page can show both."""
    return {
        **document_style(workspace),
        "accent_color": saved_style(workspace).accent_color,
        "portal_accent_color": portal_settings_data(workspace)["accent_color"] or DEFAULT_ACCENT_COLOR,
    }


class DocumentStyleEndpoint(BaseAPIView):
    @allow_permission([ROLE.ADMIN], level="WORKSPACE")
    def get(self, request, slug):
        return Response(style_data(Workspace.objects.get(slug=slug)))

    @allow_permission([ROLE.ADMIN], level="WORKSPACE")
    def patch(self, request, slug):
        serializer = DocumentStyleSerializer(data=request.data)
        if not serializer.is_valid():
            return style_error(serializer)
        workspace = Workspace.objects.get(slug=slug)
        DocumentStyle.objects.update_or_create(workspace=workspace, defaults=serializer.validated_data)
        return Response(style_data(workspace))


class DocumentPreviewEndpoint(BaseAPIView):
    @allow_permission([ROLE.ADMIN], level="WORKSPACE")
    def post(self, request, slug):
        """A sample document with the look as it's typed. Nothing is saved."""
        serializer = DocumentStyleSerializer(data=request.data)
        if not serializer.is_valid():
            return style_error(serializer)
        workspace = Workspace.objects.get(slug=slug)
        style = {**document_style(workspace), **serializer.validated_data}
        # Without a color of its own a document takes the portal's
        style["accent_color"] = style["accent_color"] or style_data(workspace)["portal_accent_color"]
        language = request.data.get("language")
        if not isinstance(language, str) or not 0 < len(language) <= 10:
            language = "en"
        try:
            pdf = render_pdf(
                workspace,
                "sample",
                {"date": timezone.localdate(), "currency": "USD"},
                language=language,
                style=style,
            )
        except DocumentError as e:
            return Response({"error": str(e)}, status=status.HTTP_503_SERVICE_UNAVAILABLE)
        return pdf_response(pdf, "sample.pdf", inline=True)
