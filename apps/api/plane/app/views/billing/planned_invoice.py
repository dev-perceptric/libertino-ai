# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""When a retainer makes its invoices by itself, and which months are billed."""

# Django imports
from django.db import transaction

# Third party imports
from rest_framework import serializers
from rest_framework.response import Response

# Module imports
from plane.app.permissions import allow_permission
from plane.app.views.billing.base import TEAM, BillingBaseView, checked, refuse
from plane.app.views.budget.base import amount_text
from plane.db.models import BillsAs, BillsAt, BudgetKind
from plane.utils.activity import changes_between
from plane.utils.budget_history import record_changes
from plane.utils.budget_periods import period_of, retainer_periods
from plane.utils.invoices import NOTHING_TO_BILL
from plane.utils.planned_invoices import (
    billed_months,
    invoices_by_month,
    make_retainer_invoice,
    next_invoice,
    why_a_draft,
)

SETTINGS = ("bills_at", "bills_as", "bills_from", "approval_wait_days")
# How many months the page shows, the newest first
MOST_MONTHS = 24


class SettingsSerializer(serializers.Serializer):
    # Empty: someone does it by hand
    bills_at = serializers.ChoiceField(choices=BillsAt.choices, allow_blank=True, required=False)
    bills_as = serializers.ChoiceField(choices=BillsAs.choices, required=False)
    # A day in the first month that's billed by itself
    bills_from = serializers.DateField(required=False)
    approval_wait_days = serializers.IntegerField(min_value=0, max_value=30, required=False)


class PeriodSerializer(serializers.Serializer):
    period_id = serializers.UUIDField()


class RetainerBaseView(BillingBaseView):
    def get_retainer(self, budget_id, for_update=False):
        self.check_sees_some()
        budgets = self.own_budgets()
        if for_update:
            budgets = budgets.select_for_update(no_key=True, of=("self",))
        budget = budgets.get(pk=budget_id)
        if budget.kind != BudgetKind.RETAINER:
            refuse("Only a retainer has this.")
        return budget

    def months_of(self, budget):
        return retainer_periods([budget], self.today)[budget.id], billed_months([budget])[budget.id]


class InvoicingEndpoint(RetainerBaseView):
    @allow_permission(TEAM, level="WORKSPACE")
    def get(self, request, slug, budget_id):
        return self.page(budget_id)

    @allow_permission(TEAM, level="WORKSPACE")
    def patch(self, request, slug, budget_id):
        with transaction.atomic():
            budget = self.get_retainer(budget_id, for_update=True)
            data = checked(SettingsSerializer, request.data)
            before = {name: getattr(budget, name) for name in SETTINGS}
            for name, value in data.items():
                setattr(budget, name, value)
            if budget.bills_from:
                budget.bills_from = period_of(budget.bills_from, budget.every)[0]
            if budget.bills_at and not budget.bills_from:
                refuse("Pick the first month.", field="bills_from")
            is_turned_off = data.keys() == {"bills_at"} and not budget.bills_at
            if budget.bills_as == BillsAs.SEND and not is_turned_off:
                self.check_sees_all("let invoices go out by themselves")
            changes = changes_between(before, {name: getattr(budget, name) for name in SETTINGS})
            if changes:
                budget.save(update_fields=[*SETTINGS, "updated_at", "updated_by"])
                record_changes(budget, changes, actor=request.user)
        return self.page(budget_id)

    def page(self, budget_id):
        budget = self.get_retainer(budget_id)
        months, billed = self.months_of(budget)
        coming, invoices = next_invoice(budget, months, billed, self.today), invoices_by_month(budget)
        shown = [month for month in months if month.period.starts_on <= self.today][::-1][:MOST_MONTHS]
        # One with a budget of someone else on it isn't theirs to open
        ids = {invoice.id for rows in invoices.values() for invoice in rows}
        readable = set(self.invoices().filter(id__in=ids).values_list("id", flat=True)) if ids else set()
        return Response(
            {
                "bills_at": budget.bills_at,
                "bills_as": budget.bills_as,
                "bills_from": budget.bills_from.isoformat() if budget.bills_from else None,
                "approval_wait_days": budget.approval_wait_days,
                "currency": budget.currency,
                "every": budget.every,
                # Whether this person may let them go out by themselves
                "can_send": self.money.sees_all,
                "problems": why_a_draft(budget),
                "next": coming and self.next_data(coming, budget.currency),
                "months": [
                    self.month_data(month, invoices.get(month.period.starts_on, ()), readable) for month in shown
                ],
            }
        )

    @staticmethod
    def next_data(coming, currency):
        return {
            "on": coming.on.isoformat(),
            "month": coming.month.isoformat(),
            "amount": amount_text(coming.amount, currency),
            # Of that amount
            "extra": amount_text(coming.extra, currency),
            "is_estimate": coming.is_estimate,
            "waits_until": coming.waits_until.isoformat() if coming.waits_until else None,
        }

    @staticmethod
    def month_data(month, invoices, readable):
        amounts = {"fee": month.fee, "extra": month.extra, "invoiced": month.invoiced, "open": month.to_invoice}
        return {
            "period_id": str(month.period.id),
            "starts_on": month.period.starts_on.isoformat(),
            **{name: amount_text(amount, month.budget.currency) for name, amount in amounts.items()},
            "invoices": [
                {"id": str(invoice.id), "number": invoice.number, "state": invoice.state}
                for invoice in invoices
                if invoice.id in readable
            ],
        }


class RetainerDraftEndpoint(RetainerBaseView):
    @allow_permission(TEAM, level="WORKSPACE")
    def post(self, request, slug, budget_id):
        """The invoice of one month, now. Also for one that was credited."""
        budget = self.get_retainer(budget_id)
        period = budget.periods.get(pk=checked(PeriodSerializer, request.data)["period_id"])
        months, billed = self.months_of(budget)
        invoice = make_retainer_invoice(budget, period, months, billed, self.today, by=request.user)
        if invoice is None:
            refuse(NOTHING_TO_BILL)
        return Response({"invoice_id": str(invoice.id)})
