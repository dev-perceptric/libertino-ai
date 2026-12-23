# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Planned and worked hours next to a list of work items, for the lists that are asked for them."""

# Module imports
from plane.app.permissions import ROLE
from plane.db.models import Issue, ProjectMember
from plane.utils.modules import module_on
from plane.utils.planned_hours import line_names, list_hours, tree_hours

LINE = "line"


def _ids(results):
    """The ids of the work items on a page, also when it's in groups."""
    if isinstance(results, dict):
        return [item_id for group in results.values() for item_id in _ids(group["results"])]
    return [str(row["id"]) for row in results]


class HoursMixin:
    """Put it before the base class of a list. It adds ``hours`` when someone asks with ``?with_hours=true``, and the
    budget line of each work item with ``?with_hours=line``.

    Hours are for the team, so only for projects where this person is a member or an admin. A guest, someone with
    Budgets off or a client gets the list as it always was.
    """

    def hours_projects(self) -> set:
        """The projects whose hours this person may see in this list. Empty: none, or nobody asked."""
        if not hasattr(self, "_hours_projects"):
            slug, project_id = self.kwargs["slug"], self.kwargs.get("project_id")
            self._hours_projects = set()
            if self.request.query_params.get("with_hours") in ("true", LINE) and module_on(slug, "budgets"):
                mine = ProjectMember.objects.filter(
                    workspace__slug=slug, member=self.request.user, is_active=True, role__gte=ROLE.MEMBER.value
                )
                if project_id:
                    mine = mine.filter(project=project_id)
                self._hours_projects = set(mine.values_list("project_id", flat=True))
        return self._hours_projects

    def hours_of_items(self, item_ids) -> dict:
        """Planned and worked minutes by id, sub-items included, and the name of the line when it's asked for. The
        ones without any of it are left out."""
        items = Issue.objects.filter(id__in=item_ids, project__in=self.hours_projects())
        with_lines = self.request.query_params["with_hours"] == LINE
        names = line_names(self.hours_projects()) if with_lines else {}
        return {
            str(item_id): [hours.planned_total, hours.worked_total, *([names.get(item_id)] if with_lines else [])]
            for item_id, hours in tree_hours(items.values_list("id", flat=True)).items()
            if hours.planned_total or hours.worked_total or item_id in names
        }

    def paginate(self, request, *args, **kwargs):
        response = super().paginate(request, *args, **kwargs)
        if projects := self.hours_projects():
            hours = {"items": self.hours_of_items(_ids(response.data["results"]))}
            if not response.data["prev_page_results"]:
                groups = kwargs.get("group_by_field_name"), kwargs.get("sub_group_by_field_name")
                hours |= list_hours(kwargs["queryset"], *groups, project_ids=projects)
            response.data["hours"] = hours
        return response
