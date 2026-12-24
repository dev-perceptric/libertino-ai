# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Invoices for the client: in the portal, and one of them with the link from the email.

What's in the answers is decided in ``plane.utils.portal_invoices``. They work with Billing off, because what was
sent still has to be paid.
"""

# Third party imports
from rest_framework import serializers, status
from rest_framework.exceptions import NotFound
from rest_framework.permissions import AllowAny
from rest_framework.response import Response

# Module imports
from plane.app.views.base import BaseAPIView
from plane.app.views.billing.base import checked
from plane.app.views.billing.file import download_link
from plane.app.views.plain_errors import PlainErrors
from plane.app.views.portal.client import PortalBaseView
from plane.bgtasks.invoice_task import document_of
from plane.throttles.invoice import LINK_HEADER, InvoiceLinkThrottle, InvoiceQuestionThrottle
from plane.utils.api import asked_page
from plane.utils.budget_periods import today_in
from plane.utils.documents import DocumentError, document_response
from plane.utils.invoice_files import files_of
from plane.utils.invoices import InvoiceConflict
from plane.utils.modules import module_on
from plane.utils.online_payments import payable
from plane.utils.portal_invoices import (
    ask,
    client_invoice_data,
    client_invoices,
    client_row,
    linked_invoice,
    mark_opened,
    readable_companies,
    standings,
    still_due,
)

GONE = "This link doesn't work anymore. Ask for a new one."
CLOSED = "You can't ask here right now. Reply to the email that came with the invoice."


class ListSerializer(serializers.Serializer):
    due = serializers.BooleanField(default=False)


class QuestionSerializer(serializers.Serializer):
    LONG = "Use up to 2,000 letters."

    text = serializers.CharField(
        max_length=2000,
        error_messages={"max_length": LONG, "blank": "Write your question.", "required": "Write your question."},
    )


class LinkQuestionSerializer(QuestionSerializer):
    ADDRESS = "Add your email address, so they can answer."

    name = serializers.CharField(max_length=255, allow_blank=True, default="")
    email = serializers.EmailField(
        max_length=255, error_messages={"blank": ADDRESS, "required": ADDRESS, "null": ADDRESS}
    )


class ClientInvoiceViews(PlainErrors):
    """What the page of an invoice asks for. Who's asking decides how the invoice is found."""

    by_link = False

    def get_invoice(self):
        raise NotImplementedError

    def page(self):
        invoice = self.get_invoice()
        stand = None if invoice.is_credit else standings([invoice])[invoice.id]
        is_preview = getattr(self, "is_preview", False)
        today = today_in(invoice.workspace)
        return Response(
            client_invoice_data(invoice, stand, today, with_related=not self.by_link, can_ask=not is_preview)
        )

    def pdf(self):
        invoice = self.get_invoice()
        try:
            return document_response(document_of(invoice), inline=bool(self.request.query_params.get("inline")))
        except DocumentError as error:
            return Response({"error": str(error)}, status=status.HTTP_400_BAD_REQUEST)

    def file(self, asset_id):
        asset = files_of(self.get_invoice()).filter(pk=asset_id).first()
        if asset is None:
            raise NotFound("File not found")
        return Response({"url": download_link(asset, self.request)})

    def opened(self):
        mark_opened(self.get_invoice(), self.request.user)
        return Response(status=status.HTTP_204_NO_CONTENT)

    def question(self, serializer, **fields):
        invoice = self.get_invoice()
        if not module_on(invoice.workspace.slug, "billing"):
            raise InvoiceConflict("closed", CLOSED)
        data = checked(serializer, self.request.data)
        throttle = InvoiceQuestionThrottle()
        if not throttle.allow_request(self.request, self):
            self.throttled(self.request, throttle.wait())
        ask(invoice, **data, **fields)
        return Response(status=status.HTTP_201_CREATED)


class PortalInvoiceBaseView(ClientInvoiceViews, PortalBaseView):
    @property
    def invoices(self):
        return client_invoices(readable_companies(self))

    def get_invoice(self):
        invoice = self.invoices.filter(pk=self.kwargs["invoice_id"]).first()
        if invoice is None:
            raise NotFound("Invoice not found")
        return invoice


class PortalInvoicesEndpoint(PortalInvoiceBaseView):
    def get(self, request, slug):
        invoices = self.invoices.order_by("-date", "-sent_at", "-id")
        if checked(ListSerializer, request.query_params)["due"]:
            # What has to be paid first comes first
            invoices = still_due(invoices).order_by("due_date", "sent_at", "id")
        page, today = list(invoices[asked_page(request)]), today_in(self.workspace)
        to_pay = [invoice for invoice in page if not invoice.is_credit]
        stands = standings(to_pay)
        can_pay = payable(self.workspace, to_pay, {key: stand.settled for key, stand in stands.items()})
        rows = [
            {**client_row(invoice, stands.get(invoice.id), today), "can_pay": invoice.id in can_pay} for invoice in page
        ]
        return Response({"results": rows, "total": invoices.count()})


class PortalInvoiceEndpoint(PortalInvoiceBaseView):
    def get(self, request, slug, invoice_id):
        return self.page()


class PortalInvoicePdfEndpoint(PortalInvoiceBaseView):
    def get(self, request, slug, invoice_id):
        return self.pdf()


class PortalInvoiceFileEndpoint(PortalInvoiceBaseView):
    def get(self, request, slug, invoice_id, asset_id):
        return self.file(asset_id)


class PortalInvoiceOpenedEndpoint(PortalInvoiceBaseView):
    def post(self, request, slug, invoice_id):
        return self.opened()


class PortalInvoiceQuestionsEndpoint(PortalInvoiceBaseView):
    def post(self, request, slug, invoice_id):
        client_id = self.get_invoice().client_id
        contact = next(row for row in self.contacts if row.company_id == client_id and row.handles_invoices)
        return self.question(QuestionSerializer, contact=contact)


class InvoiceLinkBaseView(ClientInvoiceViews, BaseAPIView):
    """Whoever has the link reads this one invoice. The link is in a header, so no log of addresses keeps it."""

    by_link = True
    permission_classes = [AllowAny]
    throttle_classes = [InvoiceLinkThrottle]

    def get_invoice(self):
        invoice = linked_invoice(self.kwargs["slug"], self.request.headers.get(LINK_HEADER))
        if invoice is None:
            raise NotFound(GONE)
        return invoice

    def finalize_response(self, request, response, *args, **kwargs):
        response = super().finalize_response(request, response, *args, **kwargs)
        response["Cache-Control"], response["X-Robots-Tag"] = "no-store", "noindex"
        return response


class InvoiceLinkEndpoint(InvoiceLinkBaseView):
    def get(self, request, slug):
        return self.page()


class InvoiceLinkPdfEndpoint(InvoiceLinkBaseView):
    def get(self, request, slug):
        return self.pdf()


class InvoiceLinkFileEndpoint(InvoiceLinkBaseView):
    def get(self, request, slug, asset_id):
        return self.file(asset_id)


class InvoiceLinkOpenedEndpoint(InvoiceLinkBaseView):
    def post(self, request, slug):
        return self.opened()


class InvoiceLinkQuestionsEndpoint(InvoiceLinkBaseView):
    def post(self, request, slug):
        return self.question(LinkQuestionSerializer)
