# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""One budget with its lines and everything that says what's left."""

# Django imports
from django.db.models import OuterRef

# Third party imports
from rest_framework import status
from rest_framework.exceptions import NotFound
from rest_framework.permissions import SAFE_METHODS
from rest_framework.response import Response

# Module imports
from plane.app.views.budget.base import BudgetBaseView, amount_text, budget_data, line_data
from plane.db.models import Billing, BudgetKind, BudgetState
from plane.utils.budget import budget_sums, live_time, pace_per_week, runs_out_on, use_per_week
from plane.utils.budget_lines import LinePicker, in_any_month
from plane.utils.budget_periods import (
    next_start,
    retainer_periods,
    shown_period,
    shown_sums,
    today_in,
    upcoming_terms,
    with_absent,
)
from plane.utils.time_tracking import ProjectClients, entries_with_client
from plane.utils.planned_hours import planned_on_lines

# The chart of a retainer, and how far ahead its months can be opened
MAX_MONTHS = 12
MAX_AHEAD = 3


def days_of(budget):
    """The used minutes of each entry with its line and date."""
    entries = live_time().filter(service__budget=budget).order_by()
    return [
        (line_id, day, billed if billing == Billing.HOURS else minutes)
        for line_id, day, minutes, billed, billing in entries.values_list(
            "service_id", "date", "minutes", "billable_minutes", "service__billing"
        )
    ]


def unplaced_time(budget, with_closed=False):
    """Time for this client in this project that isn't on a budget, and that could go on this one.

    ``with_closed`` counts time in the closed months of a retainer too, for people who can still place it.
    """
    slug = budget.workspace.slug
    entries = entries_with_client(slug)
    if not budget.project_id or budget.state != BudgetState.ACTIVE:
        return entries.none()
    entries = entries.filter(project_id=budget.project_id, service__isnull=True)
    if budget.starts_on:
        entries = entries.filter(date__gte=budget.starts_on)
    if budget.ends_on:
        entries = entries.filter(date__lte=budget.ends_on)
    if budget.kind == BudgetKind.RETAINER:
        entries = entries.filter(in_any_month(budget, OuterRef("date"), with_closed))
    return ProjectClients(slug).filter(entries, budget.client_id)


def off_lines_data(sums):
    """Expenses the client pays that are on none of the lines, so the lines and this add up to the budget."""
    billed = sums.off_lines.billed
    return {"used": amount_text(billed, sums.budget.currency)} if billed else None


def over_sold(sums, planned):
    """How much more was planned on the work items of this line than was sold. A line without a limit is never over."""
    if sums.planned_minutes is None:
        return 0
    return max(0, planned.get(sums.line.id, 0) - sums.planned_minutes)


class BudgetDetailView(BudgetBaseView):
    """Every change answers with the whole budget, so the numbers on screen always belong together."""

    # Whether the sums say what people cost, see ``BudgetProfitEndpoint``
    with_cost = False

    def detail(self, budget_id, status_code=status.HTTP_200_OK):
        return Response(self.detail_data(budget_id), status=status_code)

    def gets_time_by_itself(self, budget):
        """Whether time in its project lands here without anybody picking a line, see ``LinePicker.pick``."""
        picker = LinePicker(self.money.slug)
        if picker.clients.client_id(None, budget.project_id) != budget.client_id:
            return False
        lines = picker.lines(budget.project_id, budget.client_id, self.today).filter(budget__project_id__isnull=False)
        return [line.budget_id for line in lines] == [budget.id]

    def months_of(self, budget):
        """Every month of a retainer. A one-off budget has none."""
        if not budget.has_months:
            return []
        return retainer_periods([budget], self.today, with_cost=self.with_cost)[budget.id]

    def asked_month(self, months):
        """The month from ``?period=``. After a change it can be gone, and then the answer shows the usual one."""
        month = next((month for month in months if month.period.id == self.period_id), None)
        if month is None and self.request.method in SAFE_METHODS:
            raise NotFound({"error": "This month isn't there anymore."})
        return month

    def sums_of(self, budget, months):
        """The numbers to show: of a retainer, those of the month someone asked for or the one with today in it."""
        if not budget.has_months:
            if self.period_id:
                self.asked_month([])
            return budget_sums([budget], self.today, with_cost=self.with_cost)[budget.id]
        services = list(budget.services.select_related("kind"))
        for service in services:
            service.budget = budget
        month = self.asked_month(months) if self.period_id else None
        if month:
            return with_absent(month, services)
        return shown_sums(budget, months, services, self.today)

    def lines_data(self, budget, sums, months, with_money):
        """The lines in their order, also the ones that aren't in this month."""
        lines = [*sums.lines, *getattr(sums, "absent", ())]
        upcoming = {}
        if budget.has_months:
            lines.sort(key=lambda line: (line.line.sort_order, line.line.created_at))
            day = self.day_there(budget)
            for line in lines:
                service = line.row.service if line.row else line.line
                upcoming[line.line.id] = upcoming_terms(service, months, sums, day)
        # A month sells hours each time, and nobody planned a work item for only one of them
        planned = planned_on_lines(budget) if budget.kind != BudgetKind.RETAINER else {}
        return [
            {**line_data(line, with_money, upcoming.get(line.line.id)), "over_sold_minutes": over_sold(line, planned)}
            for line in lines
        ]

    def chart_of(self, months, sums):
        """The last twelve months until now, or until the one that's shown, and those that were opened early."""
        if not months:
            return []
        current = months.index(shown_period(months, self.today))
        last = current if sums in months[max(0, current + 1 - MAX_MONTHS) : current + 1] else months.index(sums)
        early = [month for month in months[last + 1 :] if month.period.starts_on > self.today]
        return [
            {
                "id": str(month.period.id),
                "starts_on": month.period.starts_on,
                "ends_on": month.period.ends_on,
                "state": month.period.state,
                "used_minutes": month.used_minutes - month.used_included_minutes,
                "available_minutes": month.planned_minutes,
                "extra_minutes": month.extra_minutes,
            }
            for month in [*months[max(0, last + 1 - MAX_MONTHS) : last + 1], *early]
        ]

    def can_open_next(self, budget, months):
        today = self.day_there(budget)
        ahead = sum(month.period.starts_on > today for month in months)
        return ahead < MAX_AHEAD and next_start(budget, months, today_in(budget.workspace)) is not None

    def runs_out_on(self, budget, sums, days):
        """When the hours are used up at this pace. In a retainer that only says something about this month."""
        # Only lines with planned hours can run out
        planned = {line.line.id for line in sums.planned_lines}
        day = runs_out_on(
            [(day, minutes) for line_id, day, minutes in days if line_id in planned], sums.left_minutes, self.today
        )
        period = sums.period
        if budget.state != BudgetState.ACTIVE or not day:
            return None
        return day if period is None or period.starts_on <= self.today and day <= period.ends_on else None

    def detail_data(self, budget_id):
        budget = self.get_budget(budget_id)
        is_retainer = budget.has_months
        months = self.months_of(budget)
        sums = self.sums_of(budget, months)
        with_money = self.money.sees(budget)
        days = days_of(budget)
        weeks = use_per_week([(day, minutes) for _, day, minutes in days], self.today, self.week_start)
        unplaced = unplaced_time(budget, self.money.is_admin)
        return {
            **budget_data(budget, sums, with_money, self.money.changes(budget), self.deals_of([budget]).get(budget.id)),
            "sections": [
                {"id": str(section.id), "name": section.name, "text": section.text} for section in budget.sections.all()
            ],
            "lines": self.lines_data(budget, sums, months, with_money),
            **({"off_lines": off_lines_data(sums)} if with_money else {}),
            # A retainer has a chart of its months instead
            "weeks": [] if is_retainer else weeks,
            "pace_minutes": None if is_retainer else pace_per_week(budget, sums.planned_minutes),
            "periods": self.chart_of(months, sums),
            "can_open_next": with_money and is_retainer and self.can_open_next(budget, months),
            "runs_out_on": self.runs_out_on(budget, sums, days),
            "can_set_owner": self.money.sees_all,
            "can_place_time": self.can_place_time(budget),
            "gets_time_by_itself": self.gets_time_by_itself(budget),
            "unplaced_minutes": sum(unplaced.values_list("minutes", flat=True)),
        }
