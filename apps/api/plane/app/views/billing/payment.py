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
from plane.db.models import Payment, PaymentHow, RefundAnswer
from plane.utils.payments import (
    TYPED,
    answer_refund,
    check_takes_money,
    correct_payment,
    pay_with_credit,
    payments_data,
    record_payment,
    remove_payment,
)

RECORD = "record payments"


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


class UseCreditEndpoint(PaymentsBaseView):
    @allow_permission(TEAM, level="WORKSPACE")
    def post(self, request, slug, invoice_id):
        self.check_sees_all(RECORD)
        pay_with_credit(self.invoice, checked(AmountSerializer, request.data)["amount"], by=request.user)
        return self.payments()
