# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Writing a proposal and sending it.

The caller of what changes a draft holds its deal, see ``plane.utils.deals``.
"""

# Django imports
from django.db.models import Max

# Module imports
from plane.db.models import Proposal, ProposalState, StageKind
from plane.utils.activity import record_activity
from plane.utils.deal_rules import DealError
from plane.utils.proposal_page import standard_parts

SENT_STAYS = "This version was sent, so it stays as it is. Make a new version to change something."
CHANGED = "Someone else changed this proposal. Reload to see their version."
# What the next version takes over. Its message, its people and its last day are chosen again
TAKEN_OVER = ("title", "parts", "price_shows", "shows_hours", "shows_not_billed", "language", "starts_on", "ends_on")


# Drafts
def new_version(deal, *, by) -> Proposal:
    """A first draft from the deal, or the next version with the texts of the newest one."""
    if deal.stage.kind != StageKind.OPEN:
        raise DealError("This deal is closed. Reopen it to make a new version.")
    versions = Proposal.objects.filter(deal=deal)
    newest = versions.order_by("-version").first()
    if versions.filter(state=ProposalState.DRAFT).exists():
        raise DealError("There's a draft already. Finish that one or delete it.", code="has_draft", status=409)
    if newest:
        fields = {name: getattr(newest, name) for name in TAKEN_OVER}
    else:
        fields = {"title": deal.name, "parts": standard_parts(), "language": _language_of(deal.client)}
    proposal = Proposal.objects.create(
        workspace=deal.workspace,
        deal=deal,
        version=(versions.aggregate(last=Max("version"))["last"] or 0) + 1,
        number=newest.number if newest else "",
        **fields,
    )
    record_activity(proposal, "created", actor=by)
    return proposal


def _language_of(client) -> str:
    """The one of the last proposal they got, else their own."""
    sent = Proposal.objects.filter(deal__client=client, sent_at__isnull=False).order_by("-sent_at")
    return sent.values_list("language", flat=True).first() or client.language or "en"


def check_draft(proposal) -> None:
    if proposal.state != ProposalState.DRAFT:
        raise DealError(SENT_STAYS)


def change_draft(proposal, *, revision, **fields) -> None:
    """``revision`` is the one that was on the screen. Drafts save themselves while someone types, so no history."""
    check_draft(proposal)
    if revision != proposal.revision:
        raise DealError(CHANGED, code="changed", status=409)
    for name, value in fields.items():
        setattr(proposal, name, value)
    if proposal.starts_on and proposal.ends_on and proposal.ends_on < proposal.starts_on:
        raise DealError("The last day can't be before the first.", field="ends_on")
    proposal.revision += 1
    proposal.save()


def delete_draft(proposal, *, by) -> None:
    check_draft(proposal)
    record_activity(proposal, "deleted", actor=by)
    proposal.delete()
