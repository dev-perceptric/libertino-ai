# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

from rest_framework.throttling import SimpleRateThrottle


class DocumentDrawThrottle(SimpleRateThrottle):
    """Limits how many documents one person can have drawn. All workspaces share one queue for it."""

    scope = "document_draw"

    def get_cache_key(self, request, view):
        if request.method not in ("POST", "PATCH") or not request.user.is_authenticated:
            return None
        # Previews made while typing leave room for saving
        return f"throttle_document_{request.method}_{request.user.pk}"
