# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Everything that happens to a deal. The views and the client's answer to a proposal both go through here.

Whoever changes a deal holds it first with ``locked_deal``, and then its budget, lines and time, in that order.
The client and the project come last.
"""

# Module imports
from plane.db.models import Deal
from plane.utils.money import Money


class DealError(Exception):
    """Why something can't be done, in words for the person who tried. The views answer with ``payload``."""

    def __init__(self, message, *, field=None, code=None, status=400, **extra):
        super().__init__(message)
        self.status = status
        named = {"field": field, "code": code}
        self.payload = {"error": message, **{name: value for name, value in named.items() if value}, **extra}


def deals_for(user, slug):
    """The deals this person can open."""
    return Money(user, slug).deals()


def can_change(user, deal):
    return Money(user, deal.workspace.slug).changes_deal(deal)


def locked_deal(slug, deal_id, user=None):
    """The deal, held until the end of the transaction. With a ``user``, only one they can open."""
    deals = Deal.objects.filter(workspace__slug=slug) if user is None else deals_for(user, slug)
    # Without its relations: a row that changed while we waited would no longer match them
    deals.select_for_update(of=("self",)).get(pk=deal_id)
    return Deal.objects.select_related(
        "workspace", "stage", "owner", "main_contact", "budget__project", "client__workspace"
    ).get(pk=deal_id)
