# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""The one place that saves bookings: the rows, the history of each, and what people hear about.

It doesn't check who may do what.
"""

# Python imports
from copy import copy

# Django imports
from django.utils import timezone

# Module imports
from plane.db.models import Booking, Issue, Placeholder, Project, Service, User
from plane.utils.activity import Change, record_activity
from plane.utils.api import person_ref
from plane.utils.planning.access import PRIVATE
from plane.utils.planning.messages import note_changes
from plane.utils.planning.undo import SNAPSHOT_FIELDS

NOT_CONTENT = {"id", "stamp", "series"}
CONTENT = [name for name in SNAPSHOT_FIELDS if name not in NOT_CONTENT]


def _is_private(record):
    return record.project.network == PRIVATE


def _person(booking):
    if booking.user_id:
        return person_ref(booking.user)
    return {"id": str(booking.placeholder_id), "name": booking.placeholder.name}


def _project(booking):
    return None if _is_private(booking) else {"id": str(booking.project_id), "name": booking.project.name}


def _work_item(booking):
    """By its key. Not everyone who reads the plan can open it, and it can be in another project by now."""
    if not booking.issue_id or _is_private(booking) or _is_private(booking.issue):
        return None
    return {"id": str(booking.issue_id), "name": f"{booking.issue.project.identifier}-{booking.issue.sequence_id}"}


def _line(booking):
    """The name only. Not everyone who reads the plan can open the budget."""
    if not booking.service_id or _is_private(booking):
        return None
    return {"id": str(booking.service_id), "name": booking.service.name}


def _note(booking):
    return None if _is_private(booking) else booking.note


# What the history shows of a booking: the columns behind a field, and how people read it. What belongs to a private
# project stays empty, because a booking that moves to another project takes its history along. What became private
# later is taken out in ``history.py``
HISTORY = {
    "person": (("user_id", "placeholder_id"), _person),
    "project": (("project_id",), _project),
    "work_item": (("issue_id",), _work_item),
    "line": (("service_id",), _line),
    **{name: ((name,), lambda booking, name=name: getattr(booking, name)) for name in ("first_day", "last_day")},
    **{name: ((name,), lambda booking, name=name: getattr(booking, name)) for name in ("divide", "minutes", "is_firm")},
    "note": (("note",), _note),
}


def differs(before, after, names=CONTENT) -> bool:
    return any(getattr(before, name) != getattr(after, name) for name in names)


def history_changes(before, after) -> list[Change]:
    return [
        Change(field, show(before), show(after))
        for field, (names, show) in HISTORY.items()
        if differs(before, after, names)
    ]


class Writer:
    """Saves changes to bookings of one workspace. ``actor`` is None when nobody did it, such as a daily task."""

    def __init__(self, workspace, actor, *, source="app", depth=0):
        self.workspace, self.actor, self.source, self.depth = workspace, actor, source, depth
        self._before = {}
        self._related = {model: {} for model in (Project, User, Placeholder, Issue, Service)}

    def lock(self, bookings) -> list[Booking]:
        """These rows as they are now, held until the transaction ends. Always in the same order, so nobody blocks.

        Nothing is joined: someone who had to wait would get the new row with the old join.
        """
        rows = list(bookings.select_for_update(of=("self",)).order_by("id"))
        self.attach(rows)
        self._before.update({row.id: copy(row) for row in rows})
        return rows

    def before(self, booking) -> Booking | None:
        """How it was when it was locked. None for a new one."""
        return self._before.get(booking.id)

    def remember(self, record) -> None:
        """Use this record for bookings, so it isn't loaded again."""
        self._related[type(record)][record.id] = record

    def _find(self, model, ids):
        known = self._related[model]
        missing = {key for key in ids if key} - set(known)
        if missing:
            rows = model.all_objects if hasattr(model, "all_objects") else model.objects
            rows = rows.select_related("project") if model is Issue else rows
            known.update(rows.in_bulk(missing))
        return known

    def attach(self, bookings) -> None:
        """Load everything the bookings point to, once for all of them."""
        projects = self._find(Project, {row.project_id for row in bookings})
        users = self._find(User, {row.user_id for row in bookings})
        placeholders = self._find(Placeholder, {row.placeholder_id for row in bookings})
        issues = self._find(Issue, {row.issue_id for row in bookings})
        lines = self._find(Service, {row.service_id for row in bookings})
        for row in bookings:
            row.workspace = self.workspace
            row.project = projects[row.project_id]
            row.user = users.get(row.user_id)
            row.placeholder = placeholders.get(row.placeholder_id)
            row.issue = issues.get(row.issue_id)
            row.service = lines.get(row.service_id)

    def write(self, saved=(), removed=(), *, keep_stamps=False, verb=None) -> list[Booking]:
        """Save new and changed bookings and delete the removed ones. Returns the ones that really changed.

        ``verb`` is what the history says in place of "created" for one that was deleted.
        """
        now = timezone.now()
        new = [row for row in saved if row.id not in self._before]
        changed = [row for row in saved if row.id in self._before and self._is_changed(row, keep_stamps)]
        for row in removed:
            row.deleted_at = now
        touched = [*new, *changed, *removed]
        self.attach(touched)
        for row in new:
            row.created_by = self.actor
        Booking.objects.bulk_create(new, batch_size=200)
        for row in [*changed, *removed]:
            row.updated_by = self.actor
            row.save(disable_auto_set_user=True, keep_stamp=keep_stamps)
        source = "bulk" if len(touched) > 1 and self.source == "app" else self.source
        for row in touched:
            self._record(row, source, verb)
        note_changes([(self.before(row), row) for row in touched], self.actor)
        return touched

    def _is_changed(self, row, keep_stamps):
        before = self._before[row.id]
        return differs(before, row, [*CONTENT, "series", "deleted_at", *(["stamp"] if keep_stamps else [])])

    def _record(self, row, source, back_again=None):
        before, changes = self._before.get(row.id), []
        if row.deleted_at:
            verb = "deleted"
        elif before is None or before.deleted_at:
            verb = (before and back_again) or "created"
        else:
            verb, changes = "updated", history_changes(before, row)
        record_activity(row, verb, actor=self.actor, changes=changes, source=source, depth=self.depth)
