# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""What the budget endpoints share: who can open a budget, and what an answer may hold."""

# Django imports
from django.utils import timezone

# Third party imports
from rest_framework import serializers
from rest_framework.exceptions import PermissionDenied

# Module imports
from plane.app.permissions import ROLE
from plane.app.views.base import BaseAPIView
from plane.db.models import BudgetState
from plane.utils.budget import budget_sums, decimals, round_money
from plane.utils.client_portal import person_name
from plane.utils.money import Money

TEAM = [ROLE.ADMIN, ROLE.MEMBER]


def refuse(message, **extra):
    raise serializers.ValidationError({"error": message, **extra})


def amount_text(amount, currency):
    """Amounts travel as text with the cents of their currency, so nothing is lost on the way."""
    return None if amount is None else str(round_money(amount, currency))


def check_price(price, currency, field="price"):
    if price is not None and not decimals(currency) and price != price.to_integral_value():
        refuse(f"{currency} has no cents. Use a whole number.", field=field)


class ReaderSerializer(serializers.Serializer):
    """The reader's own day, and the first day of their week, where Sunday is 0."""

    today = serializers.DateField(required=False)
    week_start = serializers.IntegerField(min_value=0, max_value=6, default=1)


class BudgetBaseView(BaseAPIView):
    def initial(self, request, *args, **kwargs):
        super().initial(request, *args, **kwargs)
        self.money = Money(request.user, kwargs["slug"])
        reader = ReaderSerializer(data=request.query_params)
        reader.is_valid(raise_exception=True)
        self.today = reader.validated_data.get("today") or timezone.now().date()
        self.week_start = reader.validated_data["week_start"]

    def budgets(self):
        """Budgets this person can open."""
        return self.money.budgets().select_related("workspace", "client__workspace", "project", "owner")

    def get_budget(self, budget_id):
        return self.budgets().get(pk=budget_id)

    def budget_to_change(self, budget_id, is_locked_when_finished=True):
        budget = self.get_budget(budget_id)
        if not self.money.sees(budget):
            raise PermissionDenied("Only the owner of this budget and admins can change it.")
        if is_locked_when_finished and budget.state == BudgetState.FINISHED:
            refuse("This budget is finished. Reopen it to change it.")
        return budget

    def sums_of(self, budget):
        return budget_sums([budget], self.today)[budget.id]


def hours_data(sums):
    return {
        "worked_minutes": sums.worked,
        "used_minutes": sums.used_minutes,
        "planned_minutes": sums.planned_minutes,
        "left_minutes": sums.left_minutes,
    }


def money_data(sums):
    currency = sums.budget.currency
    return {name: amount_text(getattr(sums, name), currency) for name in ("total", "used", "earned", "left")}


def budget_data(budget, sums, with_money):
    """One budget. Without access to money, everything about amounts is left out."""
    return {
        "id": str(budget.id),
        "number": budget.number,
        "name": budget.name,
        "state": budget.state,
        "client_id": str(budget.client_id),
        "client_name": budget.client.name,
        "project_id": str(budget.project_id) if budget.project_id else None,
        "project_name": budget.project.name if budget.project else None,
        "currency": budget.currency,
        "starts_on": budget.starts_on,
        "ends_on": budget.ends_on,
        "owner_id": str(budget.owner_id) if budget.owner_id else None,
        "owner_name": person_name(budget.owner) if budget.owner else None,
        "attention": sums.attention(with_money),
        "can_edit": with_money,
        **hours_data(sums),
        **({**money_data(sums), "po_number": budget.po_number, "note": budget.note} if with_money else {}),
    }


def line_data(sums, with_money):
    line = sums.line
    return {
        "id": str(line.id),
        "section_id": str(line.section_id) if line.section_id else None,
        "name": line.name,
        "text": line.text,
        "kind_id": str(line.kind_id) if line.kind_id else None,
        "billing": line.billing,
        "has_ceiling": line.has_ceiling,
        "quantity": None if line.quantity is None else str(line.quantity),
        "unit": line.unit,
        "is_closed": line.closed_at is not None,
        "version": line.version,
        **hours_data(sums),
        "given_away_minutes": sums.given_away_minutes,
        **(
            {**money_data(sums), "price": amount_text(line.price, sums.currency), "discount": str(line.discount)}
            if with_money
            else {}
        ),
    }
