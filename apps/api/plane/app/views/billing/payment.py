# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""The payments of an invoice, as people type them."""

# Third party imports
from rest_framework import serializers, status
from rest_framework.response import Response

# Module imports
from plane.app.permissions import allow_permission
from plane.app.views.billing.base import TEAM, BillingBaseView, checked
from plane.app.views.budget.base import amount_text
from plane.db.models import InvoiceKind, InvoiceState, Payment, PaymentHow, PaymentKind, RefundAnswer
from plane.utils.bank_lines import BankLine, OpenInvoice, count_equal, fingerprint, match_lines
from plane.utils.invoices import InvoiceRefusal
from plane.utils.payments import (
    TYPED,
    answer_refund,
    check_takes_money,
    correct_payment,
    pay_with_credit,
    payments_data,
    record_payment,
    remove_payment,
    settled,
)

RECORD = "record payments"
MOST_LINES = 500


class AmountSerializer(serializers.Serializer):
    amount = serializers.DecimalField(max_digits=14, decimal_places=2)


class PaymentChangeSerializer(serializers.Serializer):
    amount = serializers.DecimalField(max_digits=14, decimal_places=2, required=False)
    date = serializers.DateField(required=False)
    # Of a write-off it's empty
    how = serializers.ChoiceField(choices=PaymentHow.choices, allow_blank=True, required=False)
    note = serializers.CharField(max_length=500, allow_blank=True, required=False)


class PaymentSerializer(AmountSerializer):
    kind = serializers.ChoiceField(choices=[str(kind) for kind in TYPED], default="payment")
    date = serializers.DateField()
    how = serializers.ChoiceField(choices=PaymentHow.choices, allow_blank=True, default="")
    note = serializers.CharField(max_length=500, allow_blank=True, default="")
    write_off_rest = serializers.BooleanField(default=False)
    # Of a refund: what it was for, when they know
    answer = serializers.ChoiceField(choices=RefundAnswer.choices, allow_blank=True, default="")


class AnswerSerializer(serializers.Serializer):
    answer = serializers.ChoiceField(choices=RefundAnswer.choices)


class PaymentsBaseView(BillingBaseView):
    def initial(self, request, *args, **kwargs):
        super().initial(request, *args, **kwargs)
        # Not found for who can't open it, before anything else is said
        self.check_sees_some()
        self.invoice = self.get_invoice(kwargs["invoice_id"])

    def payment(self, payment_id):
        return Payment.objects.select_related("invoice").get(pk=payment_id, invoice=self.invoice)

    def payments(self, status_code=status.HTTP_200_OK):
        invoice = self.get_invoice(self.invoice.id)
        check_takes_money(invoice)
        return Response(payments_data(invoice, self.money), status=status_code)


class PaymentsEndpoint(PaymentsBaseView):
    @allow_permission(TEAM, level="WORKSPACE")
    def get(self, request, slug, invoice_id):
        return self.payments()

    @allow_permission(TEAM, level="WORKSPACE")
    def post(self, request, slug, invoice_id):
        self.check_sees_all(RECORD)
        record_payment(self.invoice, **checked(PaymentSerializer, request.data), by=request.user)
        return self.payments(status.HTTP_201_CREATED)


class PaymentEndpoint(PaymentsBaseView):
    @allow_permission(TEAM, level="WORKSPACE")
    def patch(self, request, slug, invoice_id, payment_id):
        self.check_sees_all(RECORD)
        payment = self.payment(payment_id)
        correct_payment(payment, dict(checked(PaymentChangeSerializer, request.data)), by=request.user)
        return self.payments()

    @allow_permission(TEAM, level="WORKSPACE")
    def delete(self, request, slug, invoice_id, payment_id):
        self.check_sees_all(RECORD)
        remove_payment(self.payment(payment_id), by=request.user)
        return self.payments()


class PaymentAnswerEndpoint(PaymentsBaseView):
    @allow_permission(TEAM, level="WORKSPACE")
    def post(self, request, slug, invoice_id, payment_id):
        self.check_sees_all(RECORD)
        payment = self.payment(payment_id)
        answer_refund(payment, checked(AnswerSerializer, request.data)["answer"], by=request.user)
        return self.payments()


class CurrencySerializer(serializers.Serializer):
    currency = serializers.RegexField(r"^[A-Z]{3}$", error_messages={"invalid": "Pick a currency from the list."})


class BankLineSerializer(AmountSerializer):
    date = serializers.DateField()
    text = serializers.CharField(max_length=1000, allow_blank=True, default="")


def _up_to_500(serializer, name):
    text = f"Do up to {MOST_LINES} {name} at a time."
    return serializer(many=True, allow_empty=False, max_length=MOST_LINES, error_messages={"max_length": text})


class BankLinesSerializer(CurrencySerializer):
    lines = _up_to_500(BankLineSerializer, "lines")


class CountedLineSerializer(BankLineSerializer):
    # Of equal lines on one statement, which one this is. The answer of ``MatchEndpoint`` says so
    nth = serializers.IntegerField(min_value=1, max_value=MOST_LINES, default=1)


class BankPaymentSerializer(AmountSerializer):
    invoice_id = serializers.UUIDField()
    date = serializers.DateField()
    note = serializers.CharField(max_length=500, allow_blank=True, default="")
    line = CountedLineSerializer()


class BankPaymentsSerializer(serializers.Serializer):
    payments = _up_to_500(BankPaymentSerializer, "payments")


class MatchEndpoint(BillingBaseView):
    @allow_permission(TEAM, level="WORKSPACE")
    def post(self, request, slug):
        """Which open invoices these lines of a bank statement are probably for. Nothing is recorded."""
        self.check_sees_all(RECORD)
        asked = checked(BankLinesSerializer, request.data)
        currency = asked["currency"]
        lines = {index: _bank_line(row) for index, row in enumerate(asked["lines"]) if row["amount"] > 0}
        nths = dict(zip(lines, count_equal(list(lines.values())), strict=True))
        marks = {index: fingerprint(line, nths[index]) for index, line in lines.items()}
        known = Payment.objects.filter(workspace=self.workspace, bank_line__in=set(marks.values()))
        known = set(known.values_list("bank_line", flat=True))
        new = [index for index in lines if marks[index] not in known]
        found = self.open_invoices(currency) if new else {}
        matches = dict(zip(new, match_lines([lines[index] for index in new], list(found.values())), strict=True))

        def data(match):
            invoice = found[match.invoice_id]
            return {
                "invoice_id": str(invoice.id),
                "number": invoice.number,
                "client_name": invoice.client_name,
                "left": amount_text(invoice.left, currency),
                "amount": amount_text(match.amount, currency),
                "why": match.why,
            }

        rows = [
            {
                "index": index,
                "nth": nths[index],
                "is_recorded": index not in matches,
                "matches": [data(match) for match in matches.get(index, [])],
            }
            for index in lines
        ]
        return Response({"lines": rows, "skipped": len(asked["lines"]) - len(lines)})

    def open_invoices(self, currency) -> dict:
        states = (InvoiceState.SENT, InvoiceState.PARTLY_PAID)
        invoices = self.invoices().filter(kind=InvoiceKind.INVOICE, currency=currency, state__in=states)
        invoices = list(invoices.select_related("client").order_by("due_date", "sent_at"))
        stands = settled(invoices)
        return {
            invoice.id: OpenInvoice(invoice.id, invoice.number, invoice.client.name, stands[invoice.id].still_to_pay)
            for invoice in invoices
        }


def _bank_line(row) -> BankLine:
    return BankLine(row["date"], row["amount"], row["text"])


class BulkPaymentsEndpoint(BillingBaseView):
    @allow_permission(TEAM, level="WORKSPACE")
    def post(self, request, slug):
        """Record what someone picked. Each on its own, so one that fails doesn't stop the others."""
        self.check_sees_all(RECORD)
        payments = checked(BankPaymentsSerializer, request.data)["payments"]
        invoices = self.invoices().in_bulk({row["invoice_id"] for row in payments})
        failed = []
        for index, row in enumerate(payments):
            try:
                if row["invoice_id"] not in invoices:
                    raise InvoiceRefusal("That invoice isn't here anymore.")
                record_payment(
                    invoices[row["invoice_id"]],
                    kind=PaymentKind.PAYMENT,
                    amount=row["amount"],
                    date=row["date"],
                    how=PaymentHow.TRANSFER,
                    note=row["note"],
                    by=request.user,
                    bank_line=fingerprint(_bank_line(row["line"]), row["line"]["nth"]),
                    bank_amount=row["line"]["amount"],
                )
            except InvoiceRefusal as refusal:
                failed.append({"index": index, "error": refusal.detail["error"]})
        return Response({"recorded": len(payments) - len(failed), "failed": failed})


class UseCreditEndpoint(PaymentsBaseView):
    @allow_permission(TEAM, level="WORKSPACE")
    def post(self, request, slug, invoice_id):
        self.check_sees_all(RECORD)
        pay_with_credit(self.invoice, checked(AmountSerializer, request.data)["amount"], by=request.user)
        return self.payments()
