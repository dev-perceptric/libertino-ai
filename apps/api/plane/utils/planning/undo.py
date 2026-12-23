# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Takes back the last things someone did in the plan."""

# Module imports
from plane.db.models import PlanChange


def last_change(user, workspace) -> PlanChange | None:
    """The one that can be undone now."""
    return PlanChange.objects.filter(workspace=workspace, user=user).order_by("-created_at").first()


def undo_data(user, workspace) -> dict | None:
    change = last_change(user, workspace)
    return {"id": str(change.id), "action": change.action, "count": change.count} if change else None
