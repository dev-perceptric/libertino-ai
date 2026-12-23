# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Remembers the last things someone did in the plan, so they can take them back."""

# Module imports
from plane.bgtasks.event_task import as_json
from plane.db.models import Booking, PlanChange

KEPT = 10
# Everything else of a booking is in a snapshot, fields that are added later too
LEFT_OUT = {"created_at", "updated_at", "created_by_id", "updated_by_id", "workspace_id", "deleted_at"}
SNAPSHOT_FIELDS = [field.attname for field in Booking._meta.concrete_fields if field.attname not in LEFT_OUT]


def snapshot(booking) -> dict:
    values = {name: getattr(booking, name) for name in SNAPSHOT_FIELDS}
    return as_json({**values, "is_deleted": booking.deleted_at is not None})


def is_same(booking, kept: dict) -> bool:
    """Whether nobody touched it since. The same stamp is the same content."""
    return str(booking.stamp) == kept["stamp"] and (booking.deleted_at is not None) == kept["is_deleted"]


def restore(booking, kept: dict) -> None:
    """Make it what it was, stamp included, so the change before this one can be undone as well."""
    for name in SNAPSHOT_FIELDS:
        field = next(field for field in Booking._meta.concrete_fields if field.attname == name)
        setattr(booking, name, field.to_python(kept.get(name)))
    booking.deleted_at = None


def last_change(user, workspace) -> PlanChange | None:
    """The one that can be undone now."""
    return PlanChange.objects.filter(workspace=workspace, user=user).order_by("-created_at").first()


def undo_data(user, workspace) -> dict | None:
    change = last_change(user, workspace)
    return {"id": str(change.id), "action": change.action, "count": change.count} if change else None


def keep_change(user, workspace, action, before: list[dict], after: list[dict]) -> PlanChange:
    """Remember a change, and forget all but the last ten."""
    change = PlanChange(
        workspace=workspace, user=user, created_by=user, action=action, count=len(after), before=before, after=after
    )
    change.save(disable_auto_set_user=True)
    own = PlanChange.objects.filter(workspace=workspace, user=user).order_by("-created_at")
    PlanChange.objects.filter(id__in=list(own.values_list("id", flat=True)[KEPT:])).delete(soft=False)
    return change
