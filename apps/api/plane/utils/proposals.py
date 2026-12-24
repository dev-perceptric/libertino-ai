# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""What deals ask about proposals.

``plane.utils.deals`` imports this file, so nothing here may import it back.
"""

# Module imports
from plane.db.models import Proposal, ProposalState
from plane.utils.activity import record_activity


def open_proposal(deal) -> dict | None:
    """The version the client can still answer, as people read it, or None. Also after its last day."""
    proposal = Proposal.objects.filter(deal=deal, state=ProposalState.SENT).first()
    if proposal is None:
        return None
    return {
        "id": str(proposal.id),
        "number": proposal.number,
        "version": proposal.version,
        "title": proposal.title,
    }


def close_proposals(deal, *, by) -> int:
    """Close what's still open, because the deal is decided. Drafts stay. Answers how many there were.

    The caller holds the deal.
    """
    proposals = Proposal.objects.select_for_update().filter(deal=deal, state=ProposalState.SENT)
    for proposal in proposals:
        proposal.state = ProposalState.CLOSED
        proposal.save(update_fields=["state", "updated_at", "updated_by"])
        record_activity(proposal, "closed", actor=by)
    return len(proposals)


def client_is_fixed(deal) -> bool:
    """Whether a proposal went out. From then on the deal stays with this client."""
    return Proposal.objects.filter(deal=deal, sent_at__isnull=False).exists()


def agreed_start(deal):
    """The first day in the version the client said yes to, if it has one."""
    accepted = Proposal.objects.filter(deal=deal, state=ProposalState.ACCEPTED).order_by("-version")
    return accepted.values_list("starts_on", flat=True).first()
