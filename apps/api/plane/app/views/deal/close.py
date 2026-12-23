# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""The end of a deal: it's won or lost, and both can be taken back."""

# Django imports
from django.db import transaction

# Third party imports
from rest_framework import serializers

# Module imports
from plane.app.permissions import allow_permission
from plane.app.views.deal.base import TEAM, DealBaseView
from plane.utils import deals


class WinSerializer(serializers.Serializer):
    # Yes to closing a proposal the client can still answer
    closes_proposal = serializers.BooleanField(default=False)


class DealWinEndpoint(DealBaseView):
    @allow_permission(TEAM, level="WORKSPACE")
    def post(self, request, slug, deal_id):
        with transaction.atomic():
            deal = self.deal_to_change(deal_id)
            deals.win_deal(deal, by=request.user, **self.checked(WinSerializer))
        return self.detail(deal_id)


class DealReopenEndpoint(DealBaseView):
    @allow_permission(TEAM, level="WORKSPACE")
    def post(self, request, slug, deal_id):
        with transaction.atomic():
            deals.reopen_deal(self.deal_to_change(deal_id), by=request.user)
        return self.detail(deal_id)
