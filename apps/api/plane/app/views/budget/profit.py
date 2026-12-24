# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""What a budget earned after people and expenses. Only for people who see all money."""

# Third party imports
from rest_framework import serializers
from rest_framework.exceptions import PermissionDenied
from rest_framework.response import Response

# Module imports
from plane.app.permissions import allow_permission
from plane.app.views.budget.base import TEAM, ReaderSerializer, amount_text
from plane.app.views.budget.detail import BudgetDetailView
from plane.db.models import BudgetKind, User
from plane.utils.client_portal import person_name
from plane.utils.profit import add_profit

EVERY_MONTH = "all"


class PeriodField(serializers.UUIDField):
    """A month of a retainer, or every one of them."""

    def to_internal_value(self, data):
        return EVERY_MONTH if data == EVERY_MONTH else super().to_internal_value(data)


class ProfitReaderSerializer(ReaderSerializer):
    period = PeriodField(required=False)


def _text(number):
    return None if number is None else str(number)


def profit_data(numbers):
    return {
        **{
            name: amount_text(getattr(numbers, name), numbers.currency)
            for name in ("earned", "cost", "people_cost", "expense_cost", "profit")
        },
        "margin": _text(numbers.margin),
        "worked_minutes": numbers.worked,
        "hour_brought_in": amount_text(numbers.hour_brought_in, numbers.currency),
    }


def other_costs_data(numbers):
    """What people cost in other currencies. It's why there's no profit."""
    return [
        {"currency": currency, "amount": amount_text(amount, currency)}
        for currency, amount in sorted(numbers.other_costs.items())
    ]


def profit_columns(sums):
    """What the list of budgets shows on top."""
    numbers = sums.after_cost
    return {
        "cost": amount_text(numbers.cost, numbers.currency),
        "profit": amount_text(numbers.profit, numbers.currency),
        "margin": _text(numbers.margin),
        "other_costs": other_costs_data(numbers),
        # How many people work on it for nothing, as far as these numbers know
        "people_without_cost": len(numbers.people_without),
    }


class BudgetProfitEndpoint(BudgetDetailView):
    reader_class = ProfitReaderSerializer
    with_cost = True

    @allow_permission(TEAM, level="WORKSPACE")
    def get(self, request, slug, budget_id):
        if not self.money.sees_all:
            raise PermissionDenied({"error": "Only people who see all money can open this."})
        budget = self.get_budget(budget_id)
        is_retainer = budget.kind == BudgetKind.RETAINER
        months = self.months_of(budget)
        if self.period_id == EVERY_MONTH:
            self.period_id = None
            if is_retainer:
                return Response(self.answer(budget, months, None))
        sums = self.sums_of(budget, months)
        return Response(self.answer(budget, [sums], sums.period))

    def answer(self, budget, months, period):
        """The numbers of these months together. A one-off budget has one of them."""
        lines = {}
        for month in months:
            for line in month.lines:
                lines.setdefault(line.line.id, []).append(line)
        off_lines = add_profit(budget.currency, [month.off_lines_after_cost for month in months])
        rows = [(own, add_profit(budget.currency, [line.after_cost for line in own])) for own in lines.values()]
        rows.sort(key=lambda row: (row[0][-1].line.sort_order, row[0][-1].line.created_at))
        total = add_profit(budget.currency, [*(numbers for _, numbers in rows), off_lines])
        month = months[0] if period else None
        return {
            "currency": budget.currency,
            "total": profit_data(total),
            # As it's agreed in the last of these months
            "lines": [self.line_data(own[-1], numbers) for own, numbers in rows],
            "off_lines": self.off_lines_data(off_lines),
            "other_costs": other_costs_data(total),
            "people_without_cost": self.people_data(total.people_without),
            **(
                {
                    "period": period
                    and {
                        "id": str(period.id),
                        "starts_on": period.starts_on,
                        "ends_on": period.ends_on,
                        "previous_id": str(month.previous.id) if month.previous else None,
                        "next_id": str(month.next.id) if month.next else None,
                    }
                }
                if budget.kind == BudgetKind.RETAINER
                else {}
            ),
        }

    @staticmethod
    def line_data(line, numbers):
        return {
            "id": str(line.line.id),
            "name": line.line.name,
            "billing": line.line.billing,
            **profit_data(numbers),
            "hour_agreed": amount_text(line.hour_agreed, line.currency),
        }

    @staticmethod
    def off_lines_data(numbers):
        """Null without expenses there."""
        if not (numbers.earned or numbers.cost):
            return None
        return {name: amount_text(getattr(numbers, name), numbers.currency) for name in ("earned", "cost", "profit")}

    @staticmethod
    def people_data(people_without):
        """People whose hours count as zero, by name."""
        people = User.objects.filter(id__in=people_without)
        rows = [
            {"user_id": str(user.id), "name": person_name(user), "minutes": people_without[user.id]} for user in people
        ]
        return sorted(rows, key=lambda row: row["name"])
