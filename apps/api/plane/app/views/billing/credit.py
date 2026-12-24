# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Putting a sent invoice right: credit a part of it, or fix all of it."""

# Third party imports
from rest_framework import serializers, status

# Module imports
from plane.app.permissions import allow_permission
from plane.app.views.billing.base import TEAM, checked
from plane.app.views.billing.file import copy_files, drop_copies
from plane.app.views.billing.send import SendingBaseView
from plane.app.views.budget.base import check_price
from plane.utils.invoice_credits import CreditPick, make_credit, make_fix


class CreditLineSerializer(serializers.Serializer):
    line_id = serializers.UUIDField()
    # Empty: everything that's left of the line
    amount = serializers.DecimalField(max_digits=14, decimal_places=2, allow_null=True, default=None)
    bill_again = serializers.BooleanField(default=False)

    def validate_amount(self, amount):
        if amount is not None and amount <= 0:
            raise serializers.ValidationError("Use an amount above zero.")
        return amount


class CreditSerializer(serializers.Serializer):
    lines = CreditLineSerializer(
        many=True,
        allow_empty=False,
        error_messages={"empty": "Pick what to credit.", "required": "Pick what to credit."},
    )
    note = serializers.CharField(max_length=2000, allow_blank=True, default="")

    def validate_lines(self, lines):
        if len({line["line_id"] for line in lines}) != len(lines):
            raise serializers.ValidationError("Pick each line once.")
        return lines


class InvoiceCreditEndpoint(SendingBaseView):
    @allow_permission(TEAM, level="WORKSPACE")
    def post(self, request, slug, invoice_id):
        """Make a draft credit note for some of its lines."""
        invoice = self.to_send(invoice_id)
        data = checked(CreditSerializer, request.data)
        for line in data["lines"]:
            check_price(line["amount"], invoice.currency, field="amount")
        picks = [CreditPick(**line) for line in data["lines"]]
        credit = make_credit(invoice.id, picks, by=request.user, note=data["note"])
        return self.answer(credit.id, status.HTTP_201_CREATED)


class InvoiceFixEndpoint(SendingBaseView):
    @allow_permission(TEAM, level="WORKSPACE")
    def post(self, request, slug, invoice_id):
        """Make a credit note for all of it, and a new draft with the same on it."""
        invoice = self.to_send(invoice_id)
        # Before anything is locked, because copying takes a while
        files = copy_files(invoice, request) if invoice.sent_at else []
        try:
            draft = make_fix(invoice.id, by=request.user, files=files)
        except Exception:
            drop_copies(files, request)
            raise
        return self.answer(draft.id, status.HTTP_201_CREATED)
