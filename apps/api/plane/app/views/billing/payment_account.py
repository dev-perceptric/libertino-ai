# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Connecting an agency's own Stripe account, so clients can pay online."""

# Third party imports
from rest_framework import serializers, status
from rest_framework.response import Response

# Module imports
from plane.app.permissions import ROLE, allow_permission
from plane.app.views.billing.base import BillingBaseView, checked, refuse
from plane.utils.online_payments import PayRefused, account_data, account_of, connect, disconnect, look_at_account
from plane.utils.stripe_gate import GateError

# Money "Everything" isn't enough: this decides where the money goes
ADMIN = [ROLE.ADMIN]
NOT_CONNECTED = "Connect Stripe first."


class AccountSerializer(serializers.Serializer):
    allows_part = serializers.BooleanField()


class PaymentAccountBaseView(BillingBaseView):
    def handle_exception(self, exc):
        if isinstance(exc, PayRefused):
            return Response(exc.payload, status=exc.status)
        return super().handle_exception(exc)

    def account(self):
        account = account_of(self.workspace)
        if account is None:
            refuse(NOT_CONNECTED)
        return account

    def data(self):
        return Response(account_data(self.workspace))


class PaymentAccountEndpoint(PaymentAccountBaseView):
    @allow_permission(ADMIN, level="WORKSPACE")
    def get(self, request, slug):
        return self.data()

    @allow_permission(ADMIN, level="WORKSPACE")
    def post(self, request, slug):
        """Start, or go on where they stopped. The address works once, for a few minutes."""
        return Response({"url": connect(self.workspace, request.user)})

    @allow_permission(ADMIN, level="WORKSPACE")
    def patch(self, request, slug):
        data, account = checked(AccountSerializer, request.data), self.account()
        account.allows_part = data["allows_part"]
        account.save(update_fields=["allows_part", "updated_at"])
        return self.data()

    @allow_permission(ADMIN, level="WORKSPACE")
    def delete(self, request, slug):
        disconnect(self.account(), by=request.user)
        return self.data()


class PaymentAccountCheckEndpoint(PaymentAccountBaseView):
    @allow_permission(ADMIN, level="WORKSPACE")
    def post(self, request, slug):
        try:
            look_at_account(self.account())
        except GateError:
            text = "Stripe didn't answer. Try again in a minute."
            return Response({"error": text}, status=status.HTTP_502_BAD_GATEWAY)
        return self.data()
