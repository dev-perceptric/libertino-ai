# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

from rest_framework.throttling import SimpleRateThrottle


class AIRateThrottle(SimpleRateThrottle):
    """Caps how often one person can ask, so a stuck button can't use up the month."""

    scope = "ai"

    def get_cache_key(self, request, view):
        if request.method != "POST" or not request.user.is_authenticated:
            return None
        return f"throttle_ai_{request.user.pk}"
