# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Paying an invoice online, in the portal or with the link from the email. It works with Billing off."""

# Third party imports
from rest_framework import serializers
from rest_framework.response import Response

# Module imports
from plane.app.views.billing.base import checked
from plane.app.views.portal.invoice import InvoiceLinkBaseView, PortalInvoiceBaseView
from plane.db.models import PageState, PaymentPage, PaymentState
from plane.throttles.invoice import InvoicePayThrottle
from plane.utils.exception_logger import log_exception
from plane.utils.online_payments import PayRefused, pay_state, refresh_page, start_payment
from plane.utils.payment_plans import visible_plans
from plane.utils.payments import check_takes_money


class PaySerializer(serializers.Serializer):
    # Only counts when the agency allows parts. Otherwise it's always what's left
    amount = serializers.DecimalField(max_digits=14, decimal_places=2, allow_null=True, required=False)


class PayViews:
    """What Pay asks for. The amount and where people come back are decided here, whatever the request says."""

    def handle_exception(self, exc):
        if isinstance(exc, PayRefused):
            return Response(exc.payload, status=exc.status)
        return super().handle_exception(exc)

    def back_to(self, invoice) -> str:
        raise NotImplementedError

    def reader(self):
        return None

    def state(self):
        invoice = self.get_invoice()
        check_takes_money(invoice)
        if self.request.query_params.get("returned"):
            self.ask_stripe(invoice)
        return Response(pay_state(invoice))

    @staticmethod
    def ask_stripe(invoice):
        """They come back before Stripe's message does."""
        pages = PaymentPage.objects.filter(invoice=invoice).exclude(stripe_session="")
        page = pages.select_related("account", "invoice").order_by("-created_at").first()
        is_waiting = page and page.payments.filter(state=PaymentState.WAITING).exists()
        if page and (page.state in (PageState.OPEN, PageState.CLOSED) or is_waiting):
            try:
                refresh_page(page)
            except Exception as error:
                # The message comes later
                log_exception(error)

    def pay(self):
        invoice = self.get_invoice()
        check_takes_money(invoice)
        throttle = InvoicePayThrottle()
        if not throttle.allow_request(self.request, self):
            self.throttled(self.request, throttle.wait())
        amount = checked(PaySerializer, self.request.data).get("amount")
        url = start_payment(invoice, amount=amount, back_to=self.back_to(invoice), by=self.reader())
        return Response({"url": url})


class PortalPayEndpoint(PayViews, PortalInvoiceBaseView):
    def back_to(self, invoice):
        return f"/portal/{invoice.workspace.slug}/invoices/{invoice.id}"

    def reader(self):
        return self.request.user

    def get(self, request, slug, invoice_id):
        return self.state()

    def post(self, request, slug, invoice_id):
        return self.pay()


class PortalPaymentPlansEndpoint(PortalInvoiceBaseView):
    def get(self, request, slug):
        """What's paid when, for each fixed price in parts."""
        plans = visible_plans(self.companies, self.contacts, self.is_preview)
        return Response({"results": plans, "total": len(plans)})


class InvoiceLinkPayEndpoint(PayViews, InvoiceLinkBaseView):
    def back_to(self, invoice):
        return f"/portal/{invoice.workspace.slug}/invoice/{invoice.link_token}"

    def get(self, request, slug):
        return self.state()

    def post(self, request, slug):
        return self.pay()
