# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

# Third party imports
from rest_framework.throttling import SimpleRateThrottle

LINK_HEADER = "X-Proposal-Link"


class ProposalLinkThrottle(SimpleRateThrottle):
    """Limits how often one address opens proposals without signing in."""

    scope = "proposal_link"

    def get_cache_key(self, request, view):
        return f"throttle_proposal_link_{self.get_ident(request)}"
