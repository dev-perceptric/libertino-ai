# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Move a line to another budget of the same client, or only some of what's on it."""

# Django imports
from django.db import transaction

# Third party imports
from rest_framework import serializers, status
from rest_framework.response import Response

# Module imports
from plane.app.permissions import allow_permission
from plane.app.views.budget.asked import read, texts
from plane.app.views.budget.base import TEAM
from plane.app.views.budget.detail import BudgetDetailView
from plane.db.models import Budget, Service
from plane.utils.expenses import hold_budgets
from plane.utils.line_moves import CantMove, move_entries, move_line, preview_move

MAX_MOVED = 500
PICK_SOME = "Pick some time or expenses to move."


def picked_ids():
    return serializers.ListField(
        child=serializers.UUIDField(),
        max_length=MAX_MOVED,
        default=list,
        error_messages={
            **texts(PICK_SOME),
            "not_a_list": PICK_SOME,
            "max_length": f"Pick up to {MAX_MOVED} at a time.",
        },
    )


class MoveLineSerializer(serializers.Serializer):
    budget_id = serializers.UUIDField(error_messages=texts("Pick a budget of the same client."))
    # Only say what would go along
    preview = serializers.BooleanField(default=False)


class MoveEntriesSerializer(serializers.Serializer):
    service_id = serializers.UUIDField(error_messages=texts("Pick a line that's open."))
    entry_ids = picked_ids()
    expense_ids = picked_ids()

    def validate(self, data):
        if not data["entry_ids"] and not data["expense_ids"]:
            raise serializers.ValidationError({"entry_ids": PICK_SOME})
        return data


class MoveBaseView(BudgetDetailView):
    def handle_exception(self, exc):
        if isinstance(exc, CantMove):
            answer = {"error": exc.text, **({"field": exc.field} if exc.field else {})}
            code = status.HTTP_409_CONFLICT if exc.is_gone else status.HTTP_400_BAD_REQUEST
            return Response(answer, status=code)
        return super().handle_exception(exc)

    def hold_both(self, budget_id, target_id):
        """The two budgets, always locked in the same order. Someone has to look after both."""
        # A 404 or 403 before anyone waits
        self.budget_to_change(budget_id, is_locked_when_finished=False)
        budgets = hold_budgets([budget_id, target_id])
        for one in (budget_id, target_id):
            budget = budgets.get(one)
            if budget is None or budget.workspace.slug != self.money.slug or not self.money.sees(budget):
                raise Budget.DoesNotExist
        return budgets[budget_id], budgets[target_id]


class MoveLineEndpoint(MoveBaseView):
    @allow_permission(TEAM, level="WORKSPACE")
    def post(self, request, slug, budget_id, line_id):
        data = read(MoveLineSerializer, request.data)
        with transaction.atomic():
            source, target = self.hold_both(budget_id, data["budget_id"])
            line = Service.objects.select_for_update().get(pk=line_id, budget=source)
            line.budget = source
            if data["preview"]:
                return Response(preview_move(line, target, actor=request.user))
            move_line(line, target, actor=request.user)
        return Response({"budget": self.detail(target.id).data})


class MoveEntriesEndpoint(MoveBaseView):
    @allow_permission(TEAM, level="WORKSPACE")
    def post(self, request, slug, budget_id):
        data = read(MoveEntriesSerializer, request.data)
        # Which budget to hold. It's read again once nobody can move the line
        target_id = Service.objects.filter(pk=data["service_id"], budget__workspace__slug=slug).values_list(
            "budget_id", flat=True
        )
        with transaction.atomic():
            source, target = self.hold_both(budget_id, target_id.get())
            line = Service.objects.select_for_update().get(pk=data["service_id"], budget=target)
            line.budget = target
            move_entries(
                source,
                line,
                data["entry_ids"],
                data["expense_ids"],
                actor=request.user,
                with_closed=self.money.is_admin,
            )
        return Response({"budget": self.detail(target.id).data})
