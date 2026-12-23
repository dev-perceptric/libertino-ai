# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Making invoices, and changing them while they're drafts."""

# Third party imports
from rest_framework import serializers
from rest_framework.response import Response

# Module imports
from plane.app.permissions import allow_permission
from plane.app.views.billing.base import TEAM, BillingBaseView, checked, refuse
from plane.app.views.budget.base import amount_text
from plane.db.models import BudgetState
from plane.utils.invoice_sources import choices_of, work_of

AMOUNTS = {"amount", "over_amount", "agreed", "left", "fee", "extra_amount"}


class ChoicesSerializer(serializers.Serializer):
    client = serializers.UUIDField(required=False)
    budget = serializers.UUIDField(required=False)
    # Hours after this day stay on the budget. Left out: today
    until = serializers.DateField(required=False)

    def validate(self, data):
        if not data.keys() & {"client", "budget"}:
            raise serializers.ValidationError({"client": "Pick a client or a budget first."})
        return data


def choice_data(choice, currency):
    return {key: amount_text(value, currency) if key in AMOUNTS else value for key, value in choice.items()}


class InvoiceChoicesEndpoint(BillingBaseView):
    @allow_permission(TEAM, level="WORKSPACE")
    def get(self, request, slug):
        """What can be billed, with the amount of each choice."""
        self.check_sees_some()
        asked = checked(ChoicesSerializer, request.query_params)
        until = asked.get("until") or self.today
        budgets = self.own_budgets()
        if "budget" in asked:
            budgets = [budgets.get(pk=asked["budget"])]
            client = budgets[0].client
            if asked.get("client", client.id) != client.id:
                refuse("This budget is for another client.", field="budget")
        else:
            client = self.get_client(asked["client"])
            budgets = list(budgets.filter(client=client).order_by("created_at"))
        rows = []
        for work in work_of(budgets, self.today, until).values():
            choices, unpriced = choices_of(work), [line.line.name for line in work.unpriced]
            if choices or unpriced or "budget" in asked:
                rows.append(self.budget_data(work.budget, choices, unpriced))
        return Response(
            {
                "client_id": str(client.id),
                "currency": budgets[0].currency if "budget" in asked else client.pays_in,
                "until": until.isoformat(),
                "budgets": rows,
            }
        )

    @staticmethod
    def budget_data(budget, choices, unpriced):
        return {
            "id": str(budget.id),
            "name": budget.name,
            "number": budget.number,
            "currency": budget.currency,
            "is_finished": budget.state == BudgetState.FINISHED,
            "choices": [choice_data(choice, budget.currency) for choice in choices],
            "unpriced_lines": unpriced,
        }
