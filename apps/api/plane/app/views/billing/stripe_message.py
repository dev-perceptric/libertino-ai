# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Where Stripe tells us that something happened."""

# Django imports
from django.db import transaction

# Third party imports
from rest_framework import status
from rest_framework.permissions import AllowAny
from rest_framework.response import Response
from rest_framework.views import APIView

# Module imports
from plane.bgtasks.stripe_task import handle_message
from plane.db.models import StripeMessage
from plane.utils import stripe_gate


class StripeMessageEndpoint(APIView):
    """Keeps that there was a message, and answers right away. A worker looks at what it's about."""

    authentication_classes = ()
    permission_classes = [AllowAny]
    # Stripe sends many at once. The signature is checked before anything is stored
    throttle_classes = ()
    parser_classes = ()

    def post(self, request):
        gate = stripe_gate.gate()
        # The signature is over these exact bytes, so nothing may read them first
        body, signature = request._request.body, request.headers.get("Stripe-Signature", "")
        try:
            if gate is None:
                raise stripe_gate.BadSignature
            facts = gate.read_message(body, signature)
        except stripe_gate.BadSignature:
            return Response({"error": "This isn't a message from Stripe."}, status=status.HTTP_400_BAD_REQUEST)
        # One address gets both, and test messages say nothing about real money
        if facts.is_live != gate.is_live:
            return Response({})
        with transaction.atomic():
            message = StripeMessage(
                event_id=facts.id,
                kind=facts.kind[:100],
                account=facts.account,
                object_id=facts.object_id,
                is_live=facts.is_live,
            )
            StripeMessage.objects.bulk_create([message], ignore_conflicts=True)
            # Sent twice, only the first one is there
            if StripeMessage.objects.filter(pk=message.pk).exists():
                transaction.on_commit(lambda: handle_message.delay(str(message.pk)), robust=True)
        return Response({})
