# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

# Python imports
import hashlib

# Third party imports
from rest_framework.throttling import SimpleRateThrottle

LINK_HEADER = "X-Invoice-Link"


class InvoiceLinkThrottle(SimpleRateThrottle):
    """Limits how often one address opens invoices without signing in."""

    scope = "invoice_link"

    def get_cache_key(self, request, view):
        return f"throttle_invoice_link_{self.get_ident(request)}"


class InvoiceQuestionThrottle(SimpleRateThrottle):
    """Limits how many questions one reader asks about one invoice. The view counts those that were filled in right."""

    scope = "invoice_question"

    def get_cache_key(self, request, view):
        invoice_id = view.kwargs.get("invoice_id")
        if invoice_id:
            return f"throttle_invoice_question_{request.user.pk}_{invoice_id}"
        # The link opens the invoice, so it's never kept as it is
        link = hashlib.sha256(request.headers.get(LINK_HEADER, "").encode()).hexdigest()
        return f"throttle_invoice_question_{self.get_ident(request)}_{link}"


class InvoicePayThrottle(InvoiceQuestionThrottle):
    """Limits how often one reader presses Pay on one invoice."""

    scope = "invoice_pay"

    def get_cache_key(self, request, view):
        return super().get_cache_key(request, view).replace("invoice_question", self.scope)
