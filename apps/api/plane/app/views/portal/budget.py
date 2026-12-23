# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Budgets in the client portal. They only read, and what's in them is decided in ``plane.utils.portal_budget``."""

# Third party imports
from rest_framework import serializers
from rest_framework.exceptions import NotFound
from rest_framework.response import Response

# Module imports
from plane.app.views.budget.receipt import open_receipt
from plane.app.views.plain_errors import PlainErrors
from plane.app.views.portal.client import PortalBaseView
from plane.db.models import BudgetKind, TimeEntry
from plane.utils.api import asked_page
from plane.utils.budget_periods import today_in
from plane.utils.client_portal import visible_client_items
from plane.utils.modules import NeedsModule
from plane.utils.portal_budget import (
    client_budget_data,
    client_chart,
    client_entries,
    client_periods,
    client_receipt_data,
    client_receipts,
    client_time_data,
    handles_money,
    newest_change,
    shown_month,
    visible_budgets,
)


class PeriodSerializer(serializers.Serializer):
    period = serializers.UUIDField(required=False)


class PortalBudgetsBaseView(PlainErrors, NeedsModule, PortalBaseView):
    module = "budgets"
    http_method_names = ["get", "head", "options"]

    @property
    def budgets(self):
        # The ones that are going on come first
        budgets = visible_budgets(self.companies).select_related("client__workspace", "workspace")
        return budgets.order_by("state", "-created_at", "id")

    def get_budget(self, budget_id):
        """The budget, its months, and the one that was asked for."""
        budget = self.budgets.filter(pk=budget_id).first()
        if budget is None:
            raise NotFound("This budget isn't shared with you anymore.")
        serializer = PeriodSerializer(data=self.request.query_params)
        serializer.is_valid(raise_exception=True)
        period_id = serializer.validated_data.get("period")
        today = today_in(self.workspace)
        months = client_periods([budget], today)[budget.id]
        if not period_id:
            return budget, months, shown_month(budget, months, today)
        asked = [month for month in months if month.period and month.period.id == period_id]
        if not asked:
            raise NotFound("This month isn't there anymore.")
        return budget, months, asked[0]

    def data(self, budget, sums, months, entries):
        with_money = handles_money(budget, self.contacts, self.is_preview)
        return client_budget_data(budget, sums, with_money, months, newest_change(entries))


class PortalBudgetsEndpoint(PortalBudgetsBaseView):
    def get(self, request, slug):
        budgets, today = self.budgets, today_in(self.workspace)
        page = list(budgets[asked_page(request)])
        months = client_periods(page, today)
        shown = {budget.id: shown_month(budget, months[budget.id], today) for budget in page}
        entries = client_entries(list(shown.values()))
        rows = [self.data(budget, shown[budget.id], months[budget.id], entries[budget.id]) for budget in page]
        return Response({"results": rows, "total": budgets.count()})


class PortalBudgetEndpoint(PortalBudgetsBaseView):
    def get(self, request, slug, budget_id):
        budget, months, sums = self.get_budget(budget_id)
        entries = client_entries([sums])[budget.id]
        chart = client_chart(sums, months) if budget.kind == BudgetKind.RETAINER else []
        data = {**self.data(budget, sums, months, entries), "periods": chart}
        if handles_money(budget, self.contacts, self.is_preview):
            data["receipts"] = [client_receipt_data(expense) for expense in client_receipts(budget, [sums])]
        return Response(data)


class PortalReceiptEndpoint(PortalBudgetsBaseView):
    def get(self, request, slug, budget_id, expense_id):
        """The file, under the same conditions as the list. Every month they can look at counts."""
        budget, months, _ = self.get_budget(budget_id)
        expense = None
        if handles_money(budget, self.contacts, self.is_preview):
            expense = client_receipts(budget, months).select_related("receipt").filter(pk=expense_id).first()
        if expense is None:
            raise NotFound("This receipt isn't shared with you anymore.")
        return open_receipt(request, expense.receipt)


class PortalBudgetTimeEndpoint(PortalBudgetsBaseView):
    def get(self, request, slug, budget_id):
        """What the hours went to, the newest first. It adds up to what the page says is used."""
        budget, _, sums = self.get_budget(budget_id)
        rows = client_entries([sums])[budget.id]
        page = {entry_id: minutes for entry_id, minutes, _ in rows[asked_page(request)]}
        entries = TimeEntry.objects.select_related("service", "user").in_bulk(list(page))
        issue_ids = {entry.issue_id for entry in entries.values() if entry.issue_id}
        shared = visible_client_items([budget.client_id]).filter(issue_id__in=issue_ids)
        items = {item.issue_id: item for item in shared}
        return Response(
            {
                "results": [
                    client_time_data(entries[entry_id], minutes, budget, items)
                    for entry_id, minutes in page.items()
                    if entry_id in entries
                ],
                "total": len(rows),
                "total_minutes": sum(minutes for _, minutes, _ in rows),
            }
        )
