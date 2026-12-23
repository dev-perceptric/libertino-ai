# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""One budget with its lines and everything that says what's left."""

# Third party imports
from rest_framework import status
from rest_framework.response import Response

# Module imports
from plane.app.views.budget.base import BudgetBaseView, budget_data, line_data
from plane.db.models import Billing, BudgetState
from plane.utils.budget import live_time, pace_per_week, runs_out_on, use_per_week
from plane.utils.budget_lines import LinePicker
from plane.utils.time_tracking import ProjectClients, entries_with_client


def days_of(budget):
    """The used minutes of each entry with its line and date."""
    entries = live_time().filter(service__budget=budget).order_by()
    return [
        (line_id, day, billed if billing == Billing.HOURS else minutes)
        for line_id, day, minutes, billed, billing in entries.values_list(
            "service_id", "date", "minutes", "billable_minutes", "service__billing"
        )
    ]


def unplaced_time(budget):
    """Time for this client in this project that isn't on a budget, and that could go on this one."""
    slug = budget.workspace.slug
    entries = entries_with_client(slug)
    if not budget.project_id or budget.state != BudgetState.ACTIVE:
        return entries.none()
    entries = entries.filter(project_id=budget.project_id, service__isnull=True)
    if budget.starts_on:
        entries = entries.filter(date__gte=budget.starts_on)
    if budget.ends_on:
        entries = entries.filter(date__lte=budget.ends_on)
    return ProjectClients(slug).filter(entries, budget.client_id)


class BudgetDetailView(BudgetBaseView):
    """Every change answers with the whole budget, so the numbers on screen always belong together."""

    def detail(self, budget_id, status_code=status.HTTP_200_OK):
        return Response(self.detail_data(budget_id), status=status_code)

    def gets_time_by_itself(self, budget):
        """Whether time in its project lands here without anybody picking a line, see ``LinePicker.pick``."""
        picker = LinePicker(self.money.slug)
        if picker.clients.client_id(None, budget.project_id) != budget.client_id:
            return False
        lines = picker.lines(budget.project_id, budget.client_id, self.today).filter(budget__project_id__isnull=False)
        return [line.budget_id for line in lines] == [budget.id]

    def detail_data(self, budget_id):
        budget = self.get_budget(budget_id)
        sums = self.sums_of(budget)
        with_money = self.money.sees(budget)
        days = days_of(budget)
        # Only lines with planned hours can run out
        planned = {line.line.id for line in sums.lines if line.planned_minutes}
        planned_days = [(day, minutes) for line_id, day, minutes in days if line_id in planned]
        is_active = budget.state == BudgetState.ACTIVE
        return {
            **budget_data(budget, sums, with_money),
            "sections": [
                {"id": str(section.id), "name": section.name, "text": section.text} for section in budget.sections.all()
            ],
            "lines": [line_data(line, with_money) for line in sums.lines],
            "weeks": use_per_week([(day, minutes) for _, day, minutes in days], self.today, self.week_start),
            "pace_minutes": pace_per_week(budget, sums.planned_minutes),
            "runs_out_on": runs_out_on(planned_days, sums.left_minutes, self.today) if is_active else None,
            "can_set_owner": self.money.sees_all,
            "can_place_time": self.can_place_time(budget),
            "gets_time_by_itself": self.gets_time_by_itself(budget),
            "unplaced_minutes": sum(unplaced_time(budget).values_list("minutes", flat=True)),
        }
