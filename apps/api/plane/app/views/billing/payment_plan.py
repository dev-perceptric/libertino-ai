# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""The payment plan of a fixed price, also on the budget of an open deal."""

# Django imports
from django.db import transaction

# Third party imports
from rest_framework import serializers
from rest_framework.exceptions import PermissionDenied
from rest_framework.response import Response

# Module imports
from plane.app.permissions import allow_permission
from plane.app.views.billing.base import TEAM, BillingBaseView, checked, refuse
from plane.app.views.budget.base import amount_text
from plane.app.views.budget.detail import BudgetDetailView
from plane.app.views.plain_errors import PlainErrors
from plane.db.models import Invoice, MilestoneState, PartWhen, PaymentPlanPart, Service
from plane.utils.budget_periods import today_in
from plane.utils.payment_plans import (
    ABOVE_ZERO,
    MOST_PARTS,
    equal_parts,
    invoice_of,
    make_part_draft,
    milestone_of,
    part_state,
    plans_of,
    price_of,
    save_plan,
    shown_share,
    work_out,
)


class PartSerializer(serializers.Serializer):
    # Of a part that's there already
    id = serializers.UUIDField(required=False)
    text = serializers.CharField(max_length=200, error_messages={"blank": "Say what this part is for."})
    share = serializers.DecimalField(max_digits=5, decimal_places=2, allow_null=True, required=False)
    amount = serializers.DecimalField(max_digits=14, decimal_places=2, allow_null=True, required=False)
    when = serializers.ChoiceField(choices=PartWhen.choices, default=PartWhen.CLICK)
    on = serializers.DateField(allow_null=True, required=False)
    milestone_id = serializers.UUIDField(allow_null=True, required=False)

    def validate(self, data):
        given = [data[name] for name in ("share", "amount") if data.get(name) is not None]
        if not given:
            raise serializers.ValidationError({"amount": "Say how much it is: a percentage or an amount."})
        if any(value <= 0 for value in given):
            raise serializers.ValidationError({"amount": ABOVE_ZERO})
        if data.get("share") is not None:
            # A page sends back what the percentage came to. The percentage counts
            data.pop("amount", None)
        return data


class PlanSerializer(serializers.Serializer):
    parts = PartSerializer(many=True, required=False, max_length=MOST_PARTS)
    # So many parts of the same size
    equal = serializers.IntegerField(min_value=2, max_value=MOST_PARTS, required=False)
    # Only work it out
    is_check = serializers.BooleanField(default=False)

    def validate_parts(self, parts):
        ids = [part["id"] for part in parts if "id" in part]
        if len(set(ids)) != len(ids):
            raise serializers.ValidationError("This part is in here twice.")
        return parts

    def validate(self, data):
        if not data.get("parts") and "equal" not in data:
            raise serializers.ValidationError({"parts": "Add at least one part."})
        return data


class PaymentPlanEndpoint(PlainErrors, BudgetDetailView):
    # Whoever can open a budget or a deal is decided there. The plan itself belongs to Billing
    module = "billing"

    def get_line(self, budget, line_id, for_update=False):
        lines = Service.objects.select_for_update(no_key=True, of=("self",)) if for_update else Service.objects.all()
        line = lines.get(pk=line_id, budget=budget)
        line.budget = budget
        return line

    @allow_permission(TEAM, level="WORKSPACE")
    def get(self, request, slug, budget_id, line_id):
        return self.answer(budget_id, line_id)

    def answer(self, budget_id, line_id):
        budget = self.get_budget(budget_id)
        if not self.money.sees(budget):
            raise PermissionDenied("Ask an admin if you need to see payment plans.")
        line = self.get_line(budget, line_id)
        return Response(self.data_of(line, plans_of([line.id]).get(line.id, [])))

    @allow_permission(TEAM, level="WORKSPACE")
    def put(self, request, slug, budget_id, line_id):
        """Save the whole plan. With ``is_check`` it only says what the parts would come to."""
        with transaction.atomic():
            budget = self.budget_to_change(budget_id, for_update=True)
            line = self.get_line(budget, line_id, for_update=True)
            asked = checked(PlanSerializer, request.data)
            parts = equal_parts(line, asked["equal"]) if "equal" in asked else asked["parts"]
            if asked["is_check"]:
                return Response(self.data_of(line, work_out(line, parts)[1]))
            save_plan(line, parts, by=request.user)
        return self.answer(budget_id, line_id)

    @allow_permission(TEAM, level="WORKSPACE")
    def delete(self, request, slug, budget_id, line_id):
        with transaction.atomic():
            budget = self.budget_to_change(budget_id, for_update=True)
            save_plan(self.get_line(budget, line_id, for_update=True), [], by=request.user)
        return self.answer(budget_id, line_id)

    def data_of(self, line, parts):
        price, currency = price_of(line), line.budget.currency
        difference = price - sum(part.amount for part in parts) if parts else 0
        invoices = {part.id: invoice_of(part) for part in parts if not part._state.adding}
        invoices = {part_id: invoice for part_id, invoice in invoices.items() if invoice}
        # One with a budget of someone else on it isn't theirs to open
        readable = Invoice.readable_by(self.request.user, self.kwargs["slug"]).filter(
            id__in={invoice.id for invoice in invoices.values()}
        )
        readable = set(readable.values_list("id", flat=True)) if invoices else set()
        today = today_in(line.budget.workspace)
        return {
            "price": amount_text(price, currency),
            "currency": currency,
            "adds_up": not difference,
            "difference": amount_text(difference, currency),
            "parts": [self.part_data(part, price, currency, invoices, readable, today) for part in parts],
        }

    @staticmethod
    def part_data(part, price, currency, invoices, readable, today):
        share, milestone, invoice = shown_share(part, price, currency), milestone_of(part), invoices.get(part.id)
        is_new = part._state.adding
        return {
            "id": None if is_new else str(part.id),
            "text": part.text,
            "share": None if share is None else f"{share:.2f}",
            "amount": amount_text(part.amount, currency),
            "when": str(part.when),
            "on": part.on.isoformat() if part.on else None,
            "milestone": milestone
            and {
                "id": str(milestone.id),
                "name": milestone.name,
                "date": milestone.date.isoformat(),
                "is_done": milestone.state == MilestoneState.DONE,
            },
            "state": None if is_new else part_state(part, today),
            "invoice": {"id": str(invoice.id), "number": invoice.number}
            if invoice and invoice.id in readable
            else None,
        }


class PaymentPlanDraftEndpoint(BillingBaseView):
    @allow_permission(TEAM, level="WORKSPACE")
    def post(self, request, slug, budget_id, part_id):
        """Someone says it's time for this part."""
        self.check_sees_some()
        budget = self.own_budgets().get(pk=budget_id)
        part = PaymentPlanPart.objects.get(pk=part_id, service__budget=budget, service__deleted_at__isnull=True)
        part.service.budget = budget
        if budget.client.archived_at:
            refuse(f"{budget.client.name} is archived. Restore the client first.")
        return Response({"invoice_id": str(make_part_draft(part, by=request.user).id)})
