# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""How many hours people planned for a work item, next to what was worked. A work item counts its sub-items too.

They're for the team: the client reads them only where a budget says so, see ``plane.utils.portal_budget``.
"""

# Python imports
import json
from collections import defaultdict
from typing import NamedTuple
from uuid import UUID

# Django imports
from django.db import connection
from django.db.models import F, Func, IntegerField, JSONField, TextField, Value
from django.db.models.functions import Cast
from django.utils import timezone

# Module imports
from plane.db.models import ClientCompany, ClientWorkItem, Issue, WorkItemService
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
# a circle end. Archived sub-items count: that work was still planned and done. ``limit`` can leave out branches
TREE = """
    WITH RECURSIVE tree(root, id, project_id) AS (
        SELECT issues.id, issues.id, issues.project_id FROM issues WHERE issues.id = {ids}
        UNION
        SELECT tree.root, child.id, child.project_id
        FROM issues child JOIN tree ON child.parent_id = tree.id
        WHERE child.project_id = tree.project_id AND child.deleted_at IS NULL AND NOT child.is_draft {limit}
    )
"""
# A sub-item that was given to someone else, with everything below it
FOR_CLIENT = f"""
        AND NOT EXISTS (
            SELECT 1 FROM {ClientWorkItem._meta.db_table} given
            JOIN {ClientCompany._meta.db_table} company ON company.id = given.company_id AND company.deleted_at IS NULL
            WHERE given.issue_id = child.id AND given.deleted_at IS NULL AND given.company_id <> %s
        )
"""


def tree_hours(issue_ids, client_id=None) -> dict[UUID, Hours]:
    """The hours of each of these work items, in one query. One without any is there too.

    With a client, sub-items that are for another client don't count.
    """
    issue_ids = list(issue_ids)
    if not issue_ids:
        return {}
    query = f"""
        {TREE.format(ids="ANY(%s)", limit=FOR_CLIENT if client_id else "")}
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
        cursor.execute(query, [issue_ids, client_id] if client_id else [issue_ids])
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


# Every work item of these projects that has hours, or a parent in the same project that counts them. A parent that was
# deleted counts nothing
ROWS = """
    SELECT issues.id, parent.id, COALESCE(plan.planned_minutes, 0), COALESCE(work.minutes, 0)
    FROM issues
    LEFT JOIN issues parent ON parent.id = issues.parent_id AND parent.project_id = issues.project_id
        AND parent.deleted_at IS NULL AND NOT parent.is_draft
    LEFT JOIN work_item_services plan ON plan.issue_id = issues.id AND plan.deleted_at IS NULL
    LEFT JOIN (
        SELECT time_entries.issue_id, SUM(time_entries.minutes) AS minutes FROM time_entries
        WHERE time_entries.project_id = ANY(%s) AND time_entries.deleted_at IS NULL
        GROUP BY time_entries.issue_id
    ) work ON work.issue_id = issues.id
    WHERE issues.project_id = ANY(%s) AND issues.deleted_at IS NULL AND NOT issues.is_draft
        AND (parent.id IS NOT NULL OR plan.planned_minutes IS NOT NULL OR work.minutes IS NOT NULL)
"""


def _path(item_id, parents):
    """The work item, its parent, and so on. Two that are each other's parent end it."""
    seen = set()
    while item_id is not None and item_id not in seen:
        seen.add(item_id)
        yield item_id
        item_id = parents.get(item_id)


class ProjectHours:
    """The hours of every work item in these projects, read in one query."""

    def __init__(self, project_ids):
        ids = list(project_ids)
        with connection.cursor() as cursor:
            cursor.execute(ROWS, [ids, ids])
            rows = cursor.fetchall()
        self.parents = {item_id: parent_id for item_id, parent_id, *_ in rows if parent_id}
        # Planned and worked minutes of the work item itself
        self.own = {item_id: (planned, int(worked)) for item_id, _, planned, worked in rows if planned or worked}

    def path(self, item_id):
        """The work item, its parent, and so on."""
        return _path(item_id, self.parents)

    def totals(self) -> dict[UUID, list[int]]:
        """Planned and worked minutes of each work item with its sub-items, like ``tree_hours``."""
        totals = defaultdict(lambda: [0, 0])
        for item_id, own in self.own.items():
            for place in self.path(item_id):
                _add(totals[place], own)
        return totals


def _add(sums, minutes):
    sums[0] += minutes[0]
    sums[1] += minutes[1]


def list_hours(queryset, group_by=None, sub_group_by=None, *, project_ids) -> dict:
    """What a whole list comes to: ``groups`` and ``total``, each as planned and worked minutes. Takes two queries.

    The hours of a work item count once: in its own group when it's in the list, else in the group of its closest
    parent that is. One with two labels counts in both, and once in the total.
    """
    fields = [field for field in (group_by, sub_group_by) if field]
    listed = defaultdict(set)
    for item_id, *values in queryset.filter(project__in=project_ids).order_by().values_list("id", *fields):
        listed[item_id].add("_".join(map(str, values)))
    hours = ProjectHours(project_ids)
    groups, total = defaultdict(lambda: [0, 0]), [0, 0]
    for item_id, own in hours.own.items():
        place = next((place for place in hours.path(item_id) if place in listed), None)
        if place is None:
            continue
        _add(total, own)
        for group in listed[place]:
            _add(groups[group], own)
    return {"groups": dict(groups) if fields else {}, "total": total}


class FromMap(Func):
    """The value of a work item in a map of ids, or nothing. Postgres looks it up fast, also in a very long one."""

    template = "(%(expressions)s)"
    arg_joiner = " ->> "

    def __init__(self, values):
        text = json.dumps({str(item_id): value for item_id, value in values.items()})
        super().__init__(
            Cast(Value(text, output_field=TextField()), JSONField()),
            Cast("id", TextField()),
            output_field=TextField(),
        )


def line_names(project_ids) -> dict[UUID, str]:
    """The name of the line that each work item, or else its closest parent, has. Without one it isn't in here."""
    rows = WorkItemService.objects.filter(project__in=project_ids, service__deleted_at__isnull=True)
    own = dict(rows.exclude(service=None).values_list("issue_id", "service__name"))
    if not own:
        return {}
    items = Issue.objects.filter(project__in=project_ids)
    parents = dict(items.exclude(parent=None).values_list("id", "parent_id"))
    names = {
        item_id: next((own[place] for place in _path(item_id, parents) if place in own), None) for item_id in parents
    }
    return {**own, **{item_id: name for item_id, name in names.items() if name is not None}}


def order_by_hours(queryset, order_by_param, project_ids):
    """The list in this order, and the name to give the paginator. None when it's another order.

    Work items in projects where this person may not see hours come last, like the ones without any. The numbers are
    worked out once here: a subquery for each row would run again for every query of the paginator.
    """
    name = (order_by_param or "").removeprefix("-")
    if name == "budget_line":
        value = FromMap(line_names(project_ids))
    elif name in ("planned_minutes", "worked_minutes"):
        place = 0 if name == "planned_minutes" else 1
        totals = ProjectHours(project_ids).totals()
        minutes = FromMap({item_id: hours[place] for item_id, hours in totals.items() if hours[place]})
        value = Cast(minutes, IntegerField())
    else:
        return None
    is_down = order_by_param.startswith("-")
    order = F("hours_order").desc(nulls_last=True) if is_down else F("hours_order").asc(nulls_last=True)
    ordered = queryset.annotate(hours_order=value).order_by(order, "-created_at")
    return ordered, "-hours_order" if is_down else "hours_order"
