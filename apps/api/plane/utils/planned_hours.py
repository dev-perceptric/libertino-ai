# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""How many hours people planned for a work item, next to what was worked. A work item counts its sub-items too.

They're for the team: the client reads them only where a budget says so, see ``plane.utils.portal_budget``.
"""

# Python imports
from collections import defaultdict
from typing import NamedTuple
from uuid import UUID

# Django imports
from django.db import connection
from django.db.models import Case, F, Func, IntegerField, OuterRef, Subquery, When
from django.utils import timezone

# Module imports
from plane.db.models import ClientWorkItem, WorkItemService
from plane.utils.budget_lines import LinePicker

MAX_MINUTES = 10_000 * 60
# How many parents to look through for a line. Two that are each other's parent would never end
MAX_PARENTS = 50


class Hours(NamedTuple):
    """In minutes. The totals have the sub-items in them. ``planned`` is None when nobody planned the item itself."""

    planned: int | None = None
    worked: int = 0
    planned_total: int = 0
    worked_total: int = 0

    @property
    def is_over(self) -> bool:
        return 0 < self.planned_total < self.worked_total


# Each work item with everything below it in the same project. UNION leaves out what was there already, so parents in
# a circle end. Archived sub-items count: that work was still planned and done
TREE = """
    WITH RECURSIVE tree(root, id, project_id) AS (
        SELECT issues.id, issues.id, issues.project_id FROM issues WHERE issues.id = {ids}
        UNION
        SELECT tree.root, child.id, child.project_id
        FROM issues child JOIN tree ON child.parent_id = tree.id
        WHERE child.project_id = tree.project_id AND child.deleted_at IS NULL AND NOT child.is_draft
    )
"""


def tree_hours(issue_ids) -> dict[UUID, Hours]:
    """The hours of each of these work items, in one query. One without any is there too."""
    issue_ids = list(issue_ids)
    if not issue_ids:
        return {}
    query = f"""
        {TREE.format(ids="ANY(%s)")}
        SELECT
            tree.root,
            SUM(plan.planned_minutes) FILTER (WHERE tree.id = tree.root),
            COALESCE(SUM(work.minutes) FILTER (WHERE tree.id = tree.root), 0),
            COALESCE(SUM(plan.planned_minutes), 0),
            COALESCE(SUM(work.minutes), 0)
        FROM tree
        LEFT JOIN work_item_services plan ON plan.issue_id = tree.id AND plan.deleted_at IS NULL
        LEFT JOIN LATERAL (
            SELECT SUM(time_entries.minutes) AS minutes FROM time_entries
            WHERE time_entries.issue_id = tree.id AND time_entries.deleted_at IS NULL
        ) work ON TRUE
        GROUP BY tree.root
    """
    with connection.cursor() as cursor:
        cursor.execute(query, [issue_ids])
        rows = cursor.fetchall()
    return {
        root: Hours(None if planned is None else int(planned), *map(int, numbers)) for root, planned, *numbers in rows
    }


def set_planned(issue, minutes: int | None) -> None:
    """Zero or None takes the hours away. The line of the work item stays."""
    if minutes:
        WorkItemService.objects.update_or_create(
            issue=issue, defaults={"planned_minutes": minutes, "project_id": issue.project_id}
        )
        return
    rows = WorkItemService.objects.filter(issue=issue)
    rows.filter(service__isnull=True).delete()
    rows.update(planned_minutes=None, updated_at=timezone.now())


# Each work item with planned hours, and the line that it or its closest parent has
LINES = """
    WITH RECURSIVE up(item, minutes, parent_id, service_id, depth) AS (
        SELECT issues.id, plan.planned_minutes, issues.parent_id, plan.service_id, 0
        FROM work_item_services plan JOIN issues ON issues.id = plan.issue_id
        WHERE plan.project_id = ANY(%s) AND plan.deleted_at IS NULL AND plan.planned_minutes > 0
            AND issues.deleted_at IS NULL AND NOT issues.is_draft
        UNION ALL
        SELECT up.item, up.minutes, parent.parent_id, own.service_id, up.depth + 1
        FROM up JOIN issues parent ON parent.id = up.parent_id
        LEFT JOIN work_item_services own ON own.issue_id = parent.id AND own.deleted_at IS NULL
        WHERE up.service_id IS NULL AND up.depth < %s
    )
    SELECT DISTINCT ON (item) item, minutes, service_id FROM up ORDER BY item, depth DESC
"""


def planned_on_lines(budget) -> dict[UUID, int]:
    """Minutes that are planned on the work items of each line of this budget.

    A work item belongs to the line that it or its closest parent has. Else it goes where its time would go by
    itself: to the only open line in the project for its client.
    """
    picker = LinePicker(budget.workspace.slug)
    project_ids = [budget.project_id] if budget.project_id else list(picker.clients.projects_of[budget.client_id])
    with connection.cursor() as cursor:
        cursor.execute(LINES, [project_ids, MAX_PARENTS])
        rows = cursor.fetchall()
    line_ids = set(budget.services.values_list("id", flat=True))
    minutes, loose = defaultdict(int), {}
    for item_id, planned, line_id in rows:
        if line_id in line_ids:
            minutes[line_id] += planned
        elif line_id is None:
            loose[item_id] = planned
    only_line = _only_line(picker, budget.project_id, budget.client_id) if loose and budget.project_id else None
    if only_line in line_ids:
        given = dict(
            ClientWorkItem.objects.filter(issue__in=loose, company__deleted_at__isnull=True).values_list(
                "issue_id", "company_id"
            )
        )
        minutes[only_line] += sum(
            planned
            for item_id, planned in loose.items()
            if picker.clients.client_id(given.get(item_id), budget.project_id) == budget.client_id
        )
    return dict(minutes)


def _only_line(picker, project_id, client_id) -> UUID | None:
    lines = picker.lines(project_id, client_id).filter(budget__project=project_id)
    ids = list(lines.values_list("id", flat=True)[:2])
    return ids[0] if len(ids) == 1 else None


def line_id_of(issue, slug, client_id) -> UUID | None:
    """The line this work item is on for this client, the way ``planned_on_lines`` counts it."""
    picker = LinePicker(slug)
    line, _ = picker.set_line(issue)
    return line.id if line else _only_line(picker, issue.project_id, client_id)


# Every work item of these projects that has hours, or a parent that may count its hours
ROWS = """
    SELECT issues.id, issues.project_id, issues.parent_id, COALESCE(plan.planned_minutes, 0), COALESCE(work.minutes, 0)
    FROM issues
    LEFT JOIN work_item_services plan ON plan.issue_id = issues.id AND plan.deleted_at IS NULL
    LEFT JOIN (
        SELECT time_entries.issue_id, SUM(time_entries.minutes) AS minutes FROM time_entries
        WHERE time_entries.project_id = ANY(%s) AND time_entries.deleted_at IS NULL
        GROUP BY time_entries.issue_id
    ) work ON work.issue_id = issues.id
    WHERE issues.project_id = ANY(%s) AND issues.deleted_at IS NULL AND NOT issues.is_draft
        AND (issues.parent_id IS NOT NULL OR plan.planned_minutes IS NOT NULL OR work.minutes IS NOT NULL)
"""


def list_hours(queryset, group_by=None, sub_group_by=None, *, project_ids) -> dict:
    """What a whole list comes to: ``groups`` and ``total``, each as planned and worked minutes. Takes two queries.

    The hours of a work item count once: in its own group when it's in the list, else in the group of its closest
    parent that is. One with two labels counts in both, and once in the total.
    """
    fields = [field for field in (group_by, sub_group_by) if field]
    listed, projects = defaultdict(set), {}
    rows = queryset.filter(project__in=project_ids).order_by().values_list("id", "project_id", *fields)
    for item_id, project_id, *values in rows:
        listed[item_id].add("_".join(map(str, values)))
        projects[item_id] = project_id
    ids = list(project_ids)
    with connection.cursor() as cursor:
        cursor.execute(ROWS, [ids, ids])
        found = {item_id: row for item_id, *row in cursor.fetchall()}

    def place_of(item_id):
        seen = set()
        while item_id is not None and item_id not in seen:
            if item_id in listed:
                return item_id
            seen.add(item_id)
            project_id, parent_id, *_ = found.get(item_id, (None, None))
            parent_project = found[parent_id][0] if parent_id in found else projects.get(parent_id)
            # A sub-item in another project doesn't count for its parent
            item_id = parent_id if parent_project == project_id else None
        return None

    groups, total = defaultdict(lambda: [0, 0]), [0, 0]
    for item_id, (_, _, *minutes) in found.items():
        place = place_of(item_id) if any(minutes) else None
        if place is None:
            continue
        for sums in (total, *(groups[group] for group in listed[place])):
            sums[0] += minutes[0]
            sums[1] += minutes[1]
    return {"groups": dict(groups) if fields else {}, "total": total}


class TreeTotal(Func):
    """The planned or worked minutes of a work item with its sub-items, to sort by. Empty when there are none."""

    output_field = IntegerField()
    template = """(
        WITH RECURSIVE tree(id, project_id) AS (
            SELECT %(expressions)s
            UNION
            SELECT child.id, child.project_id FROM issues child JOIN tree ON child.parent_id = tree.id
            WHERE child.project_id = tree.project_id AND child.deleted_at IS NULL AND NOT child.is_draft
        )
        SELECT NULLIF(SUM(hours.%(column)s), 0) FROM tree
        JOIN %(table)s hours ON hours.issue_id = tree.id AND hours.deleted_at IS NULL
    )"""


ORDERS = {
    "planned_minutes": TreeTotal(F("id"), F("project_id"), table="work_item_services", column="planned_minutes"),
    "worked_minutes": TreeTotal(F("id"), F("project_id"), table="time_entries", column="minutes"),
    "budget_line": Subquery(
        WorkItemService.objects.filter(issue=OuterRef("pk"), service__deleted_at__isnull=True)
        .order_by()
        .values("service__name")[:1]
    ),
}


def order_by_hours(queryset, order_by_param, project_ids):
    """The list in this order, and the name to give the paginator. None when it's another order.

    Work items in projects where this person may not see hours come last, like the ones without any.
    """
    name = (order_by_param or "").removeprefix("-")
    if name not in ORDERS:
        return None
    queryset = queryset.annotate(hours_order=Case(When(project__in=project_ids, then=ORDERS[name])))
    is_down = order_by_param.startswith("-")
    order = F("hours_order").desc(nulls_last=True) if is_down else F("hours_order").asc(nulls_last=True)
    return queryset.order_by(order, "-created_at"), "-hours_order" if is_down else "hours_order"
