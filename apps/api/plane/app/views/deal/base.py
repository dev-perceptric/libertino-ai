# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""What the endpoints of deals share: who may see them, and how they answer."""

# Django imports
from django.utils.functional import cached_property

# Third party imports
from rest_framework.exceptions import PermissionDenied
from rest_framework.response import Response

# Module imports
from plane.app.permissions import ROLE
from plane.app.views.base import BaseAPIView
from plane.db.models import Workspace
from plane.utils.api import body, first_error
from plane.utils.budget_periods import today_in
from plane.utils.client_portal import PortalError
from plane.utils.deal_data import DealRows, deals_with_relations
from plane.utils.deals import DealError, locked_deal
from plane.utils.modules import NeedsModule
from plane.utils.money import Money

SHOWS_DEAL = ("already_won", "already_started")
TEAM = [ROLE.ADMIN, ROLE.MEMBER]


class ChecksInput:
    """For views that answer an error with its text and the field it's about."""

    def handle_exception(self, exc):
        if isinstance(exc, DealError):
            return Response({**exc.payload, **self.about(exc)}, status=exc.status)
        if isinstance(exc, PortalError):
            return Response(exc.payload, status=400)
        return super().handle_exception(exc)

    def about(self, error) -> dict:
        """What else the answer to an error says."""
        return {}

    def checked(self, serializer_class, *, data=None, **options) -> dict:
        """The fields that were sent, once they make sense."""
        serializer = serializer_class(data=body(self.request) if data is None else data, **options)
        if not serializer.is_valid():
            raise DealError(first_error(serializer), field=next(iter(serializer.errors)))
        return serializer.validated_data


class DealBaseView(ChecksInput, NeedsModule, BaseAPIView):
    module = "sales"

    def initial(self, request, *args, **kwargs):
        super().initial(request, *args, **kwargs)
        self.money = Money(request.user, kwargs["slug"])

    @cached_property
    def workspace(self):
        return Workspace.objects.get(slug=self.kwargs["slug"])

    @cached_property
    def today(self):
        """Deals look at the calendar of the workspace, so everyone sees the same ones as late."""
        return today_in(self.workspace)

    def deals(self):
        """Deals this person can open, with what an answer needs of them."""
        return deals_with_relations(self.money.deals())

    def deal_to_change(self, deal_id):
        """The deal, held until the end of the transaction."""
        deal = locked_deal(self.money.slug, deal_id, self.request.user)
        self.check_change(deal)
        return deal

    def check_change(self, deal):
        if not self.money.changes_deal(deal):
            raise PermissionDenied("Only the owner of this deal and admins can change it.")

    def detail(self, deal_id, status=200):
        return Response(self.page(deal_id), status=status)

    def page(self, deal_id):
        deal = self.deals().get(pk=deal_id)
        return DealRows([deal], self.money, self.today).page(deal)

    def about(self, error):
        """Someone else was first, so the answer shows how the deal is now."""
        return {"deal": self.page(self.kwargs["deal_id"])} if error.payload.get("code") in SHOWS_DEAL else {}

    def check_money(self):
        """For what's about deals in general. Someone without access to money has none."""
        if not self.money.sees_some:
            raise PermissionDenied("Ask an admin if you need to see deals.")
