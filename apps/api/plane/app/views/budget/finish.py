# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Finish a budget, or many at once."""

# Third party imports
from rest_framework import serializers, status
from rest_framework.exceptions import PermissionDenied
from rest_framework.response import Response

# Module imports
from plane.app.permissions import allow_permission
from plane.app.views.budget.asked import read, texts
from plane.app.views.budget.base import TEAM, amount_text, refuse_proposed
from plane.app.views.budget.detail import BudgetDetailView
from plane.db.models import Budget, BudgetState
from plane.utils.budget_periods import today_in
from plane.utils.finishing import (
    AlreadyFinished,
    CantFinish,
    check_day,
    finish_budget,
    open_checks,
    open_things,
    rest_of,
    total_without_more,
)
from plane.utils.invoiced import knows_invoices

MAX_BUDGETS = 100
GONE = {"text_key": "budget_actions.refused.gone"}
DENIED = {"text_key": "budget_actions.refused.denied"}


class DaySerializer(serializers.Serializer):
    # Left out: today in the workspace
    on = serializers.DateField(required=False, error_messages=texts("Pick today or an earlier day."))


class FinishSerializer(DaySerializer):
    # Left out while there are bookings after that day: someone has to say
    remove_bookings = serializers.BooleanField(required=False, allow_null=True, default=None)
    nothing_more = serializers.BooleanField(default=False)
    note = serializers.CharField(
        max_length=2000, allow_blank=True, default="", error_messages=texts("Use up to 2,000 characters.")
    )


class FinishManySerializer(DaySerializer):
    ids = serializers.ListField(
        child=serializers.UUIDField(),
        min_length=1,
        max_length=MAX_BUDGETS,
        error_messages={
            **dict.fromkeys(("required", "null", "not_a_list", "empty", "min_length"), "Pick at least one budget."),
            "max_length": f"Pick up to {MAX_BUDGETS} budgets at a time.",
        },
    )
    remove_bookings = serializers.BooleanField(required=False, allow_null=True, default=None)


class FinishingView(BudgetDetailView):
    def handle_exception(self, exc):
        if isinstance(exc, AlreadyFinished):
            return Response({"error": exc.text}, status=status.HTTP_409_CONFLICT)
        if isinstance(exc, CantFinish):
            answer = {
                "error": exc.text,
                **({"field": exc.field} if exc.field else {}),
                **({"open": exc.open} if exc.open else {}),
            }
            return Response(answer, status=status.HTTP_400_BAD_REQUEST)
        return super().handle_exception(exc)


class FinishBudgetEndpoint(FinishingView):
    @allow_permission(TEAM, level="WORKSPACE")
    def get(self, request, slug, budget_id):
        """What's still open, and what would be earned on that day. Nothing changes."""
        budget = self.budget_to_change(budget_id, is_locked_when_finished=False)
        refuse_proposed(budget)
        if budget.state == BudgetState.FINISHED:
            raise AlreadyFinished()
        has_invoices = knows_invoices(slug)
        on = read(DaySerializer, request.query_params).get("on") or today_in(budget.workspace)
        check_day(budget, on)
        opened = open_things(budget, on, open_checks(budget, on, self.money))
        return Response(
            {
                "on": on,
                "can_finish": not any(row["blocks"] for row in opened),
                "rest": amount_text(rest_of(budget, on), budget.currency),
                "can_stop_invoicing": has_invoices,
                **(
                    {"total_without_more": amount_text(total_without_more(budget, on), budget.currency)}
                    if has_invoices
                    else {}
                ),
                "open": opened,
            }
        )

    @allow_permission(TEAM, level="WORKSPACE")
    def post(self, request, slug, budget_id):
        refuse_proposed(self.budget_to_change(budget_id, is_locked_when_finished=False))
        finish_budget(budget_id, money=self.money, **read(FinishSerializer, request.data))
        return self.detail(budget_id)


class FinishBudgetsEndpoint(FinishingView):
    @allow_permission(TEAM, level="WORKSPACE")
    def post(self, request, slug):
        """Finish many. Each goes on its own, so one that can't doesn't hold up the others."""
        data = read(FinishManySerializer, request.data)
        wanted = list(dict.fromkeys(data.pop("ids")))
        names = dict(self.budgets().filter(id__in=wanted).values_list("id", "name"))
        finished, refused = [], []
        for budget_id in wanted:
            row = {"id": str(budget_id), "name": names.get(budget_id)}
            if budget_id not in names:
                refused.append({"id": str(budget_id), "reasons": [GONE]})
                continue
            try:
                finish_budget(budget_id, money=self.money, **data)
            except CantFinish as error:
                refused.append({**row, "reasons": error.reasons})
            except Budget.DoesNotExist:
                refused.append({"id": str(budget_id), "reasons": [GONE]})
            except PermissionDenied:
                refused.append({**row, "reasons": [DENIED]})
            else:
                finished.append(row)
        return Response({"finished": finished, "refused": refused})
