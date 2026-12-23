# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""What the billing endpoints share: who can open what, and how a refusal looks."""

# Python imports
from functools import cached_property

# Third party imports
from rest_framework import serializers, status
from rest_framework.exceptions import PermissionDenied
from rest_framework.response import Response

# Module imports
from plane.app.permissions import ROLE
from plane.app.views.base import BaseAPIView
from plane.app.views.budget.base import ConflictError, refuse
from plane.app.views.plain_errors import PlainErrors
from plane.db.models import Budget, ClientCompany, Workspace
from plane.utils.budget_periods import today_in
from plane.utils.modules import NeedsModule
from plane.utils.money import Money

TEAM = [ROLE.ADMIN, ROLE.MEMBER]


class ReaderSerializer(serializers.Serializer):
    """The reader's own day."""

    today = serializers.DateField(required=False)


def _first(errors, field=None):
    """The first message, and the innermost field it's about."""
    while isinstance(errors, (list, dict)):
        if isinstance(errors, dict):
            name, errors = next(iter(errors.items()))
            field = field if name == "non_field_errors" else name
        else:
            errors = next(row for row in errors if row)
    return str(errors), field


def checked(serializer_class, data, **options) -> dict:
    """What was sent, or a 400 with the text and the field."""
    serializer = serializer_class(data=data, **options)
    if not serializer.is_valid():
        text, field = _first(serializer.errors)
        refuse(text, field=str(field) if field is not None else None)
    return serializer.validated_data


class BillingBaseView(PlainErrors, NeedsModule, BaseAPIView):
    module = "billing"

    def initial(self, request, *args, **kwargs):
        super().initial(request, *args, **kwargs)
        self.money = Money(request.user, kwargs["slug"])
        asked = checked(ReaderSerializer, request.query_params).get("today")
        there = today_in(self.workspace)
        # Their own day, as long as it can be today somewhere
        self.today = asked if asked and abs((asked - there).days) <= 1 else there

    def handle_exception(self, exc):
        if isinstance(exc, ConflictError):
            return Response(exc.payload, status=status.HTTP_409_CONFLICT)
        return super().handle_exception(exc)

    @cached_property
    def workspace(self):
        return Workspace.objects.get(slug=self.kwargs["slug"])

    def check_sees_some(self):
        if not self.money.sees_some:
            raise PermissionDenied("Ask an admin if you need to see invoices.")

    def check_sees_all(self, what="send and credit invoices"):
        if not self.money.sees_all:
            raise PermissionDenied(f"Only people who see all amounts can {what}.")

    def own_budgets(self):
        """Budgets this person can bill: all of them, or the ones they look after."""
        budgets = Budget.objects.filter(workspace=self.workspace).select_related("client__workspace")
        return budgets if self.money.sees_all else budgets.filter(owner=self.request.user)

    def get_client(self, company_id, for_update=False):
        clients = ClientCompany.objects.filter(workspace=self.workspace)
        if for_update:
            clients = clients.select_for_update(no_key=True, of=("self",))
        client = clients.select_related("tax_rate").get(pk=company_id)
        client.workspace = self.workspace
        return client
