# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Sending an invoice, trying an address again, its link, and its PDF."""

# Django imports
from django.db import transaction

# Third party imports
from rest_framework import serializers, status
from rest_framework.response import Response

# Module imports
from plane.app.permissions import allow_permission
from plane.app.views.billing.base import TEAM, BillingBaseView, VersionSerializer, checked, refuse
from plane.app.views.billing.data import without_credit
from plane.bgtasks.invoice_task import TEMPLATE, deliver_invoice, document_of
from plane.db.models import ClientContact, EmailState, Invoice, InvoiceEmail
from plane.utils.activity import Change, record_activity
from plane.utils.documents import DocumentError, document_response, pdf_response, render_pdf
from plane.utils.invoice_content import draft_content
from plane.utils.invoice_sending import MOST_RECIPIENTS, Recipient, new_token, schedule, send, unschedule
from plane.utils.invoices import InvoiceConflict, follow_one, hide_names

TOO_MANY = f"Send it to {MOST_RECIPIENTS} addresses at most."


class SendSerializer(VersionSerializer):
    total = serializers.DecimalField(max_digits=14, decimal_places=2)
    how = serializers.ChoiceField(choices=["email", "self"], default="email")
    contact_ids = serializers.ListField(child=serializers.UUIDField(), default=list)
    emails = serializers.ListField(child=serializers.EmailField(max_length=255), default=list)
    message = serializers.CharField(max_length=2000, allow_blank=True, default="")
    date = serializers.DateField(allow_null=True, default=None)
    due_date = serializers.DateField(allow_null=True, default=None)
    send_on = serializers.DateField(allow_null=True, default=None)
    is_confirmed = serializers.BooleanField(default=False)
    # Send back what was paid too much, or keep it for a next invoice
    money_over = serializers.ChoiceField(choices=["refund", "credit"], allow_null=True, default=None)


class EmailsSerializer(serializers.Serializer):
    # Those that failed, to try again
    ids = serializers.ListField(child=serializers.UUIDField(), default=list)
    # Someone else
    emails = serializers.ListField(child=serializers.EmailField(max_length=255), default=list)

    def validate(self, data):
        if not data["ids"] and not data["emails"]:
            raise serializers.ValidationError({"emails": "Add an address."})
        if len(data["emails"]) > MOST_RECIPIENTS:
            raise serializers.ValidationError({"emails": TOO_MANY})
        return data


class SendingBaseView(BillingBaseView):
    def to_send(self, invoice_id) -> Invoice:
        """An invoice of this workspace, for someone who may send it."""
        self.check_sees_all()
        return self.invoices().select_related("client").get(pk=invoice_id)

    def handle_exception(self, exc):
        if isinstance(exc, InvoiceConflict) and exc.detail["code"] == "changed" and "invoice" not in exc.detail:
            # So the Send window can show the new total
            exc.detail["invoice"] = self.data_of(self.kwargs["invoice_id"])
        return super().handle_exception(exc)


def own_recipients(client, contact_ids, emails) -> list[Recipient]:
    """Everyone once, also when someone typed the address of a contact."""
    contacts = ClientContact.objects.filter(company=client).in_bulk(contact_ids)
    if len(contacts) < len(set(contact_ids)):
        refuse("Pick contacts of this client.", field="contact_ids")
    rows = [
        Recipient(contact.email, contact.name, str(contact.id), contact.handles_invoices)
        for contact in (contacts[contact_id] for contact_id in contact_ids)
    ]
    rows += [Recipient(email) for email in emails]
    found = {}
    for row in rows:
        if row.email:
            found.setdefault(row.email.lower(), row)
    if len(found) > MOST_RECIPIENTS:
        refuse(TOO_MANY, field="emails")
    return list(found.values())


class InvoiceSendEndpoint(SendingBaseView):
    @allow_permission(TEAM, level="WORKSPACE")
    def post(self, request, slug, invoice_id):
        """Send it now, or on a day that's still to come."""
        invoice = self.to_send(invoice_id)
        data = checked(SendSerializer, request.data)
        if data["date"] and data["date"] > self.today:
            refuse("The date can't be in the future.", field="date")
        fields = {name: data[name] for name in ("version", "total", "how", "message", "due_date", "is_confirmed")}
        fields["recipients"] = own_recipients(invoice.client, data["contact_ids"], data["emails"])
        if data["send_on"]:
            schedule(invoice.id, by=request.user, send_on=data["send_on"], **fields)
        else:
            send(invoice.id, by=request.user, on=data["date"], money_over=data["money_over"], **fields)
        return self.answer(invoice_id)

    @allow_permission(TEAM, level="WORKSPACE")
    def delete(self, request, slug, invoice_id):
        """Don't let it go out by itself. It's a draft again."""
        unschedule(self.to_send(invoice_id).id, by=request.user)
        return self.answer(invoice_id)


class SentBaseView(SendingBaseView):
    def sent_invoice(self, invoice_id) -> Invoice:
        """Held until this is saved."""
        invoice = Invoice.objects.select_for_update(no_key=True, of=("self",)).get(pk=self.to_send(invoice_id).pk)
        if not invoice.sent_at:
            raise InvoiceConflict("draft", "Send the invoice first.")
        return invoice


class InvoiceEmailsEndpoint(SentBaseView):
    @allow_permission(TEAM, level="WORKSPACE")
    def post(self, request, slug, invoice_id):
        """Try the ones that failed again, or send it to someone else."""
        with transaction.atomic():
            invoice = self.sent_invoice(invoice_id)
            data = checked(EmailsSerializer, request.data)
            found = {email.id: email for email in invoice.emails.all()}
            if any(email_id not in found for email_id in data["ids"]):
                raise InvoiceEmail.DoesNotExist
            again = [found[email_id] for email_id in set(data["ids"]) if found[email_id].state == EmailState.FAILED]
            there = {email.email.lower() for email in found.values()}
            new = {email.lower(): email for email in data["emails"]}
            for key, email in new.items():
                if key in there:
                    refuse(f"{email} is on the list already. Copy the link if they lost the email.", field="emails")
            for email in again:
                email.state, email.problem = EmailState.WAITING, ""
                email.save()
            message = next((email.message for email in found.values() if email.message), "")
            InvoiceEmail.objects.bulk_create(
                InvoiceEmail(invoice=invoice, email=email, message=message) for email in new.values()
            )
            transaction.on_commit(lambda: deliver_invoice.delay(str(invoice.id)), robust=True)
        return self.answer(invoice_id)


class InvoiceLinkEndpoint(SentBaseView):
    @allow_permission(TEAM, level="WORKSPACE")
    def post(self, request, slug, invoice_id):
        """A new link. The old one stops right away."""
        with transaction.atomic():
            invoice = self.sent_invoice(invoice_id)
            invoice.link_token = new_token()
            invoice.save()
            # Not the link itself: whoever has it opens the invoice
            record_activity(invoice, "updated", actor=request.user, changes=[Change("link", None, None)])
        return self.answer(invoice_id)


class InvoicePdfEndpoint(BillingBaseView):
    @allow_permission(TEAM, level="WORKSPACE")
    def get(self, request, slug, invoice_id):
        """The stored file, or of a draft how it looks now."""
        invoice = self.get_invoice(invoice_id)
        inline = bool(request.query_params.get("inline"))
        try:
            if invoice.sent_at:
                return document_response(document_of(invoice), inline=inline)
            live = follow_one(invoice)
            hide_names(invoice, live)
            content = {**without_credit(draft_content(invoice, live), self.money), "is_draft": True}
            pdf = render_pdf(invoice.workspace, TEMPLATE, content, language=content["language"])
        except DocumentError as error:
            return Response({"error": str(error)}, status=status.HTTP_400_BAD_REQUEST)
        return pdf_response(pdf, f"{invoice.client.name}.pdf", inline=inline)
