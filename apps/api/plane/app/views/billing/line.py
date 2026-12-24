# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""The lines of a draft invoice: typed ones, hours and parts of a fixed price."""

# Python imports
from decimal import Decimal

# Django imports
from django.db import transaction

# Third party imports
from rest_framework import serializers, status

# Module imports
from plane.app.permissions import allow_permission
from plane.app.views.billing.base import TEAM, BillingBaseView, VersionSerializer, checked, refuse
from plane.app.views.billing.invoice import PickSerializer
from plane.app.views.budget.base import check_price
from plane.db.models import InvoiceLine, PriceUnit, Service, TaxRate
from plane.utils.activity import Change
from plane.utils.billing import rate_for
from plane.utils.budget import ZERO, round_money
from plane.utils.invoice_sums import discounted
from plane.utils.invoices import (
    GROUPS,
    NOTHING_TO_BILL,
    OverAgreed,
    add_picks,
    amount_of,
    bill_over,
    can_take_budgets,
    fixed_left,
    follow_one,
    lock_budgets,
    lock_budgets_of,
    put_in_order,
    regroup,
    save_live,
    share_amounts,
)

FOLLOWS = "This follows the invoice it's about. Delete it and start again if it isn't right."


class LineSerializer(serializers.Serializer):
    text = serializers.CharField(max_length=2000)
    quantity = serializers.DecimalField(max_digits=10, decimal_places=4, min_value=0)
    unit = serializers.ChoiceField(choices=PriceUnit.choices, required=False)
    price = serializers.DecimalField(max_digits=12, decimal_places=2, min_value=0)
    # Left out: the client's own. Empty: no tax
    tax_rate_id = serializers.UUIDField(allow_null=True, required=False)


class LineChangeSerializer(LineSerializer, VersionSerializer):
    # Empty: follow the hours again
    amount = serializers.DecimalField(max_digits=14, decimal_places=2, min_value=0, allow_null=True)
    discount = serializers.DecimalField(max_digits=5, decimal_places=2, min_value=0, max_value=100)
    is_confirmed = serializers.BooleanField()


class NewPickSerializer(PickSerializer):
    is_confirmed = serializers.BooleanField(default=False)


class LineBaseView(BillingBaseView):
    def draft_with_lines(self, invoice_id):
        """A draft whose lines can change."""
        draft = self.draft_to_change(invoice_id)
        if draft.is_credit:
            refuse(FOLLOWS)
        return draft

    def rate(self, rate_id):
        if rate_id is None:
            return None
        rate = TaxRate.objects.filter(workspace=self.workspace, pk=rate_id).first()
        if rate is None:
            refuse("Pick a tax rate from the list.", field="tax_rate_id")
        return rate

    def get_line(self, draft, line_id):
        return draft.lines.select_related("tax_rate").get(pk=line_id)


class InvoiceLinesEndpoint(LineBaseView):
    @allow_permission(TEAM, level="WORKSPACE")
    def post(self, request, slug, invoice_id):
        """Type a line, or bill more of a budget."""
        with transaction.atomic():
            draft = self.draft_with_lines(invoice_id)
            is_pick = "budget_id" in request.data
            lines = self.bill(draft, request.data) if is_pick else [self.type(draft, request.data)]
            self.save_draft(draft, [Change("line_added", None, line.text) for line in lines])
        return self.answer(invoice_id, status.HTTP_201_CREATED)

    def bill(self, draft, data):
        if not can_take_budgets(draft):
            refuse("Send this one first. Then make a new invoice for the rest.")
        data = checked(NewPickSerializer, data)
        picks = self.picks([data])
        budgets = lock_budgets([*draft.lines.values_list("budget_id", flat=True), data["budget_id"]])
        lines = add_picks(draft, picks, budgets, until=self.today, is_confirmed=data["is_confirmed"])
        if not lines:
            refuse(NOTHING_TO_BILL)
        return lines

    def type(self, draft, data):
        data = checked(LineSerializer, data)
        check_price(data["price"], draft.currency)
        usual = round_money(data["quantity"] * data["price"], draft.currency)
        has_rate = "tax_rate_id" in data
        return InvoiceLine.objects.create(
            invoice=draft,
            text=data["text"],
            quantity=data["quantity"],
            unit=data.get("unit", PriceUnit.PIECE),
            price=data["price"],
            tax_rate=self.rate(data["tax_rate_id"]) if has_rate else rate_for(draft.client),
            usual=usual,
            amount=usual,
            sort_order=draft.lines.count(),
        )


class InvoiceLineEndpoint(LineBaseView):
    @allow_permission(TEAM, level="WORKSPACE")
    def patch(self, request, slug, invoice_id, line_id):
        with transaction.atomic():
            draft = self.draft_with_lines(invoice_id)
            line = self.get_line(draft, line_id)
            data = checked(LineChangeSerializer, request.data, partial=True)
            for name in ("price", "amount"):
                check_price(data.get(name), draft.currency, field=name)
            before = self.values(line)
            if data.get("text", line.text) != line.text:
                line.text, line.is_text_typed = data["text"], True
            if "tax_rate_id" in data:
                line.tax_rate = self.rate(data["tax_rate_id"])
            if "discount" in data:
                line.discount = data["discount"]
            if line.group_by:
                self.change_hours(draft, line, data)
            elif line.times.filter(expense__isnull=False).exists():
                self.change_expense(draft, line, data)
            elif line.budget_id:
                self.change_part(draft, line, data)
            else:
                self.change_typed(draft, line, data)
            line.save()
            after = self.values(line)
            changes = [
                Change(f"line_{name}", before[name], value, is_money=name in ("price", "discount", "amount"))
                for name, value in after.items()
                if value != before[name]
            ]
            self.save_draft(draft, changes)
        return self.answer(invoice_id)

    @staticmethod
    def values(line):
        return {
            "text": line.text,
            # Hours say these themselves
            **({} if line.budget_id else {"quantity": line.quantity, "price": line.price}),
            "amount": line.amount,
            "discount": line.discount,
            "tax_rate": line.tax_rate.name if line.tax_rate else None,
        }

    def change_hours(self, draft, line, data):
        if data.keys() & {"quantity", "price"}:
            refuse("The hours say how much this is. Change the amount instead.")
        if "amount" not in data:
            line.amount = amount_of(line, line.minutes, line.usual, draft.currency)
            share_amounts([line], draft.currency)
            return
        amount = data["amount"]
        line.is_custom = amount is not None
        # A typed amount is what it comes to, also when there was a discount on it
        line.price = amount
        if line.is_custom and "discount" not in data:
            line.discount = ZERO
        line.save()
        lock_budgets_of(draft)
        live = follow_one(draft)
        found = next(row for row in live.lines if row.line.id == line.id)
        if line.is_custom and found.is_empty:
            refuse("The hours of this line are gone. Delete it, and add a new line instead.", field="amount")
        save_live(live, [found])
        line.refresh_from_db()

    def change_part(self, draft, line, data):
        """Another amount bills another part of the price. The rest stays to be invoiced."""
        if data.keys() & {"quantity", "price"}:
            refuse("This is part of a fixed price. Change the amount instead.")
        if data.get("amount") is not None:
            amount = data["amount"]
            if "discount" not in data:
                line.discount = ZERO
            lock_budgets_of(draft)
            over = max(ZERO, amount - fixed_left(draft, line))
            if over and amount > line.usual and not data.get("is_confirmed"):
                raise OverAgreed(over, draft.currency)
            line.is_over = over > 0
            line.usual = amount
        line.amount = discounted(line.usual, line.discount, draft.currency)
        line.times.update(usual=line.usual, amount=line.amount)

    @staticmethod
    def change_expense(draft, line, data):
        """All of the expense goes on the invoice, for what it came to or for what someone types."""
        if data.keys() & {"quantity", "price"}:
            refuse("This is an expense. Change the amount instead.")
        if "amount" in data:
            line.price, line.is_custom = data["amount"], data["amount"] is not None
            if line.is_custom and "discount" not in data:
                line.discount = ZERO
        amount = line.price if line.is_custom else line.usual
        line.amount = discounted(amount, line.discount, draft.currency)
        line.times.update(amount=line.amount)

    def change_typed(self, draft, line, data):
        if data.get("amount") is not None:
            # One of them at that price, so the document still adds up
            line.quantity, line.unit, line.price = Decimal(1), PriceUnit.PIECE, data["amount"]
            if "discount" not in data:
                line.discount = ZERO
        for name in ("quantity", "unit", "price"):
            if name in data:
                setattr(line, name, data[name])
        line.usual = round_money(line.quantity * line.price, draft.currency)
        line.amount = discounted(line.usual, line.discount, draft.currency)

    @allow_permission(TEAM, level="WORKSPACE")
    def delete(self, request, slug, invoice_id, line_id):
        with transaction.atomic():
            draft = self.draft_with_lines(invoice_id)
            line = self.get_line(draft, line_id)
            others = draft.lines.filter(budget__isnull=False).exclude(pk=line.pk)
            if line.budget_id and not self.money.sees_all and not others.exists():
                refuse("Leave at least one of your budgets on it.")
            line.delete(soft=False)
            self.save_draft(draft, [Change("line_removed", line.text, None)])
        return self.answer(invoice_id)


class OrderSerializer(VersionSerializer):
    line_ids = serializers.ListField(child=serializers.UUIDField(), max_length=1000)


class InvoiceOrderEndpoint(LineBaseView):
    @allow_permission(TEAM, level="WORKSPACE")
    def post(self, request, slug, invoice_id):
        with transaction.atomic():
            draft = self.draft_with_lines(invoice_id)
            ids = checked(OrderSerializer, request.data)["line_ids"]
            lines = draft.lines.in_bulk()
            if len(ids) != len(lines) or set(ids) != set(lines):
                refuse("Send every line of the invoice once, in the new order.", field="line_ids")
            put_in_order([lines[line_id] for line_id in ids])
            self.save_draft(draft)
        return self.answer(invoice_id)


class GroupSerializer(VersionSerializer):
    budget_id = serializers.UUIDField()
    by = serializers.ChoiceField(choices=GROUPS)


class InvoiceGroupEndpoint(LineBaseView):
    @allow_permission(TEAM, level="WORKSPACE")
    def post(self, request, slug, invoice_id):
        """Put the hours of a budget together in another way."""
        with transaction.atomic():
            draft = self.draft_with_lines(invoice_id)
            data = checked(GroupSerializer, request.data)
            budget = lock_budgets_of(draft).get(data["budget_id"])
            if budget is None:
                refuse("This budget isn't on the invoice.", field="budget_id")
            regroup(draft, budget, data["by"], actor=request.user)
            self.save_draft(draft)
        return self.answer(invoice_id)


class OverSerializer(VersionSerializer):
    service_id = serializers.UUIDField()


class InvoiceOverEndpoint(LineBaseView):
    @allow_permission(TEAM, level="WORKSPACE")
    def post(self, request, slug, invoice_id):
        """Bill the hours past the ceiling of a line too."""
        with transaction.atomic():
            draft = self.draft_with_lines(invoice_id)
            budgets = lock_budgets_of(draft)
            service_id = checked(OverSerializer, request.data)["service_id"]
            service = Service.objects.filter(budget__in=budgets, pk=service_id).select_related("budget").first()
            if service is None:
                refuse("This line isn't from a budget on the invoice.", field="service_id")
            bill_over(draft, service, actor=request.user)
            self.save_draft(draft)
        return self.answer(invoice_id)


class InvoiceSeenEndpoint(LineBaseView):
    @allow_permission(TEAM, level="WORKSPACE")
    def post(self, request, slug, invoice_id):
        """The hours that changed are fine."""
        with transaction.atomic():
            draft = self.draft_to_change(invoice_id)
            lock_budgets_of(draft)
            live = follow_one(draft)
            save_live(live, [line for line in live.lines if line.changed])
            self.save_draft(draft)
        return self.answer(invoice_id)
