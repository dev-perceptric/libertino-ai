# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Which line of a budget time lands on."""

# Django imports
from django.db.models import Exists, OuterRef, Q
from django.utils import timezone

# Module imports
from plane.db.models import (
    BudgetKind,
    BudgetPeriod,
    BudgetState,
    ClientWorkItem,
    Issue,
    PeriodState,
    Service,
    ServicePeriod,
    TimeEntry,
    WorkItemService,
)
from plane.utils.time_tracking import ProjectClients


def covers(budget, day):
    """Whether this day is inside the dates of the budget."""
    return (not budget.starts_on or budget.starts_on <= day) and (not budget.ends_on or day <= budget.ends_on)


def states(with_closed):
    """The months of a retainer that take time. Only an admin can still put some in a closed one."""
    return [PeriodState.OPEN, PeriodState.CLOSED] if with_closed else [PeriodState.OPEN]


def in_a_month(line, day, with_closed=False):
    """A condition: this line of a retainer was agreed for the month ``day`` is in, and that month takes time."""
    return Exists(
        ServicePeriod.objects.filter(
            service=line,
            period__starts_on__lte=day,
            period__ends_on__gte=day,
            period__state__in=states(with_closed),
            period__deleted_at__isnull=True,
        )
    )


def in_any_month(budget, day, with_closed=False):
    """The same for the whole budget, whichever line it was."""
    return Exists(
        BudgetPeriod.objects.filter(budget=budget, starts_on__lte=day, ends_on__gte=day, state__in=states(with_closed))
    )


def takes(line, day, with_closed=False):
    """Whether time on this day can go on this line. One that was added in July has no June."""
    if not covers(line.budget, day):
        return False
    return (
        line.budget.kind != BudgetKind.RETAINER
        or Service.objects.filter(in_a_month(line.pk, day, with_closed), pk=line.pk).exists()
    )


def forget_line(rows):
    """Take the line off these work items. The hours that were planned for them stay."""
    rows.filter(planned_minutes__isnull=True).delete()
    rows.update(service=None, updated_at=timezone.now())


class LinePicker:
    """Finds the lines time can go on. Work for one client never gets a line of another."""

    def __init__(self, slug, clients=None):
        self.slug = slug
        self.clients = clients or ProjectClients(slug)

    def client_of(self, issue):
        """Who the work is for. None when nobody said so in a project with two clients."""
        item = ClientWorkItem.objects.filter(issue=issue, company__deleted_at__isnull=True).first()
        return self.clients.client_id(item.company_id if item else None, issue.project_id)

    def lines(self, project_id, client_id, day=None, with_closed=False):
        """Lines that take time for this client in this project, or in none. With a day, only those open on it.

        ``with_closed`` also gives the lines of a retainer for a day in a month that closed already.
        """
        if not client_id:
            return Service.objects.none()
        lines = Service.objects.filter(
            Q(budget__project_id=project_id) | Q(budget__project__isnull=True),
            budget__workspace__slug=self.slug,
            budget__deleted_at__isnull=True,
            budget__client_id=client_id,
            budget__state=BudgetState.ACTIVE,
            closed_at__isnull=True,
        )
        if day:
            lines = lines.filter(
                Q(budget__starts_on__isnull=True) | Q(budget__starts_on__lte=day),
                Q(budget__ends_on__isnull=True) | Q(budget__ends_on__gte=day),
                ~Q(budget__kind=BudgetKind.RETAINER) | in_a_month(OuterRef("pk"), day, with_closed),
            )
        return lines.select_related("budget__client__workspace").order_by("budget__number", "sort_order", "created_at")

    def lines_for(self, issue, day=None, with_closed=False):
        return self.lines(issue.project_id, self.client_of(issue), day, with_closed)

    def set_line(self, issue):
        """The line someone gave this work item, or the closest parent that has one, with where it came from."""
        seen = set()
        while issue and issue.id not in seen:
            seen.add(issue.id)
            # A row with only planned hours says nothing about the line
            rows = WorkItemService.objects.filter(issue=issue, service__isnull=False)
            row = rows.select_related("service__budget").first()
            if row:
                return row.service, issue
            issue = Issue.objects.filter(pk=issue.parent_id).first() if issue.parent_id else None
        return None, None

    def pick(self, issue, user, day):
        """The line for time on this work item: its own, the only one there is, the last one this person used."""
        lines = list(self.lines_for(issue, day))
        if not lines:
            return None
        by_id = {line.id: line for line in lines}
        line, _ = self.set_line(issue)
        if line and line.id in by_id:
            return by_id[line.id]
        in_project = {line.id: line for line in lines if line.budget.project_id == issue.project_id}
        if len(in_project) == 1:
            return next(iter(in_project.values()))
        last = (
            TimeEntry.objects.filter(user=user, project_id=issue.project_id, service_id__in=by_id)
            .order_by("-created_at")
            .first()
        )
        return by_id[last.service_id] if last else None
