# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""What someone may read in the history of a booking they see now.

The history is written for everyone, and a booking can have been out of sight before: on a project that's private by
now, or as a maybe-booking that only some people see.
"""

# Django imports
from django.db.models import Q

# Module imports
from plane.db.models import Issue, Project, RecordActivity


class BookingHistory:
    def __init__(self, access, booking):
        self.access, self.booking = access, booking
        self._became_firm = None

    def visible(self, rows):
        """The rows this person may read. Without the time when the booking was a maybe that they don't see."""
        if self.access.would_see_as_maybe(self.booking):
            return rows
        self._became_firm = rows.filter(field="is_firm", new_value=True).order_by("-created_at").first()
        if self._became_firm is None:
            return rows
        return rows.filter(Q(event_id=self._became_firm.event_id) | Q(created_at__gt=self._became_firm.created_at))

    def clean(self, rows) -> None:
        """Take out values of a project they can't name, and what a hidden maybe was like before it became firm."""
        if self.access.is_admin:
            return
        if self._became_firm:
            for row in rows:
                if row.event_id == self._became_firm.event_id and row.field != "is_firm":
                    row.old_value = None
        self._clean_projects([row for row in rows if row.field in {"project", "work_item", "line", "note"}])

    def _clean_projects(self, rows) -> None:
        # A row knows the project after the change. The one before is only written down when it changed too
        moves = RecordActivity.objects.filter(
            workspace=self.access.workspace,
            record_type=self.booking.RECORD_TYPE,
            record_id=self.booking.pk,
            field="project",
            event_id__in={row.event_id for row in rows},
        )
        came_from = {row.event_id: _id_of(row.old_value) for row in moves}
        items = {_id_of(value) for row in rows if row.field == "work_item" for value in (row.old_value, row.new_value)}
        project_of = _projects_of(items - {None})
        ids = {*came_from.values(), *project_of.values(), *(str(row.project_id) for row in rows)} - {None}
        projects = Project.all_objects.filter(workspace=self.access.workspace, id__in=ids)
        named = {str(project.id) for project in projects if self.access.names(project)}

        def shown(row, value, project_id):
            if row.field == "work_item" and value:
                return value if {project_id, project_of.get(value["id"], project_id)} <= named else None
            return value if project_id in named else None

        for row in rows:
            project_id = str(row.project_id)
            row.old_value = shown(row, row.old_value, came_from.get(row.event_id, project_id))
            row.new_value = shown(row, row.new_value, project_id)


def _id_of(value) -> str | None:
    return value["id"] if value else None


def _projects_of(issue_ids) -> dict[str, str]:
    """Where these work items are now."""
    if not issue_ids:
        return {}
    rows = Issue.all_objects.filter(id__in=issue_ids).values_list("id", "project_id")
    return {str(issue_id): str(project_id) for issue_id, project_id in rows}
