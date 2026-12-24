# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""What deals ask about proposals. Until proposals can be sent, a deal never has one."""


def open_proposal(deal) -> dict | None:
    """The proposal the client can still answer, as people read it, or None."""
    return None


def close_proposals(deal, *, by) -> int:
    """Close what's still open, because the deal is decided. Answers how many there were."""
    return 0


def client_is_fixed(deal) -> bool:
    """Whether a proposal went out. From then on the deal stays with this client."""
    return False
