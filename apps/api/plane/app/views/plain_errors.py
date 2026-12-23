# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

# Third party imports
from rest_framework import status
from rest_framework.exceptions import NotFound, PermissionDenied
from rest_framework.response import Response

# Module imports
from plane.utils.client_portal import PortalError


class PlainErrors:
    """Answers every refusal as ``{"error": text}``, so a screen can show it as it is. Goes before the base view."""

    def handle_exception(self, exc):
        if isinstance(exc, PortalError):
            return Response(exc.payload, status=status.HTTP_400_BAD_REQUEST)
        response = super().handle_exception(exc)
        if isinstance(exc, (NotFound, PermissionDenied)):
            response.data = {"error": str(exc.detail)}
        return response
