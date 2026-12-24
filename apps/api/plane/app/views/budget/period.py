# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""The months of a retainer: open the next one early, correct carried hours, and what a first month costs."""

# Django imports
from django.db import transaction
from django.utils import timezone

# Third party imports
from rest_framework import serializers, status
from rest_framework.exceptions import PermissionDenied
from rest_framework.response import Response

# Module imports
from plane.app.permissions import allow_permission
from plane.app.views.budget.base import TEAM, BudgetBaseView, amount_text, refuse, refuse_proposed
from plane.app.views.budget.detail import MAX_AHEAD, BudgetDetailView
from plane.db.models import Billing, BudgetKind, PeriodLength, PeriodState, PriceUnit, ServicePeriod
from plane.utils.budget_history import record_correction, record_period
from plane.utils.budget_limits import budget_changed
from plane.utils.budget_periods import (
    arrange_periods,
    first_terms,
    next_start,
    period_name,
    period_of,
    retainer_periods,
    today_in,
)

# In either direction. No month has more hours than this
MAX_CORRECTION = 60 * 10_000


class FirstMonthSerializer(serializers.Serializer):
    every = serializers.ChoiceField(choices=PeriodLength.choices)
    starts_on = serializers.DateField()
    quantity = serializers.DecimalField(max_digits=10, decimal_places=2, min_value=0)
    unit = serializers.ChoiceField(choices=PriceUnit.choices, default=PriceUnit.HOUR)
    price = serializers.DecimalField(max_digits=14, decimal_places=2, min_value=0)
    currency = serializers.RegexField(r"^[A-Z]{3}$")


class CorrectionSerializer(serializers.Serializer):
    minutes = serializers.IntegerField(min_value=-MAX_CORRECTION, max_value=MAX_CORRECTION)
    note = serializers.CharField(max_length=500)


class FirstMonthEndpoint(BudgetBaseView):
    @allow_permission(TEAM, level="WORKSPACE")
    def get(self, request, slug):
        """What a first month that starts halfway comes to, in full and by the day. Nothing is saved."""
        if not self.money.sees_some:
            raise PermissionDenied("Ask an admin if you need to make budgets.")
        serializer = FirstMonthSerializer(data=request.query_params)
        serializer.is_valid(raise_exception=True)
        data = serializer.validated_data
        first, last = period_of(data["starts_on"], data["every"])

        def costs(quantity, amount):
            return {"quantity": str(quantity), "amount": amount_text(amount, data["currency"])}

        agreed = [data[name] for name in ("quantity", "price")]
        by_day = first_terms(*agreed, data["unit"], data["starts_on"], data["every"])

        return Response(
            {
                "starts_on": data["starts_on"],
                "ends_on": last,
                "is_partial": data["starts_on"] != first,
                "days": (last - data["starts_on"]).days + 1,
                "of_days": (last - first).days + 1,
                "full": costs(data["quantity"], data["quantity"] * data["price"]),
                "by_day": costs(*by_day),
            }
        )


class BudgetPeriodsEndpoint(BudgetDetailView):
    @allow_permission(TEAM, level="WORKSPACE")
    def post(self, request, slug, budget_id):
        """Open the next month now, to plan it."""
        with transaction.atomic():
            budget = self.budget_to_change(budget_id, for_update=True)
            refuse_proposed(budget)
            if budget.kind != BudgetKind.RETAINER:
                refuse("Only a retainer has months.")
            months = retainer_periods([budget], self.today)[budget.id]
            if sum(month.period.starts_on > self.day_there(budget) for month in months) >= MAX_AHEAD:
                refuse(f"You can open three {budget.every}s ahead.")
            starts_on = next_start(budget, months, today_in(budget.workspace))
            if starts_on is None:
                refuse(self.why_not(budget))
            arrange_periods(budget, through=starts_on)
            opened = budget.periods.get(starts_on=starts_on)
            opened.budget = budget
            record_period(opened, actor=request.user)
        return self.detail(budget_id, status.HTTP_201_CREATED)

    @staticmethod
    def why_not(budget):
        if not budget.starts_on:
            return f"Pick a first day, and the first {budget.every} opens."
        if budget.paused_from and budget.paused_until is None:
            return f"This retainer is paused. Resume it first, and the next {budget.every} opens."
        return f"This retainer stops after {period_name(budget.ends_on, budget.every)}."


class CorrectionEndpoint(BudgetDetailView):
    """The hours a line carries into a month, set by hand. They stay until someone takes the correction away."""

    def change(self, budget_id, period_id, line_id, fields):
        budget = self.budget_to_change(budget_id, for_update=True)
        refuse_proposed(budget)
        if not self.money.sees_all:
            raise PermissionDenied("Ask an admin to correct these hours.")
        row = (
            ServicePeriod.objects.select_for_update(of=("self",))
            .select_related("service", "period")
            .exclude(period__state=PeriodState.SKIPPED)
            .get(
                period_id=period_id,
                service_id=line_id,
                service__budget=budget,
                period__budget=budget,
                period__deleted_at__isnull=True,
                service__deleted_at__isnull=True,
            )
        )
        if row.service.billing != Billing.HOURS:
            refuse("Only hours can be carried on.")
        before = (row.corrected_minutes, row.correction_note)
        for name, value in fields.items():
            setattr(row, name, value)
        row.save(update_fields=[*fields, "updated_at", "updated_by"])
        row.service.budget = budget
        record_correction(row, before, actor=self.request.user)
        budget_changed(budget.id)

    @allow_permission(TEAM, level="WORKSPACE")
    def put(self, request, slug, budget_id, period_id, line_id):
        serializer = CorrectionSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        fields = {
            "corrected_minutes": serializer.validated_data["minutes"],
            "correction_note": serializer.validated_data["note"],
            "corrected_by": request.user,
            "corrected_at": timezone.now(),
        }
        with transaction.atomic():
            self.change(budget_id, period_id, line_id, fields)
        return self.detail(budget_id)

    @allow_permission(TEAM, level="WORKSPACE")
    def delete(self, request, slug, budget_id, period_id, line_id):
        """Go back to what was worked out from the time."""
        fields = {"corrected_minutes": None, "correction_note": "", "corrected_by": None, "corrected_at": None}
        with transaction.atomic():
            self.change(budget_id, period_id, line_id, fields)
        return self.detail(budget_id)
