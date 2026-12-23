# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Hands each change to whoever listens: automations, webhooks and what comes later."""

# Python imports
import json
from uuid import UUID, uuid4

# Third party imports
from celery import shared_task

# Django imports
from django.core.serializers.json import DjangoJSONEncoder
from django.utils import timezone

# Module imports
from plane.db.models import Issue
from plane.utils import registry
from plane.utils.exception_logger import log_exception


SOURCES = ("app", "api", "bulk", "import", "template", "rule")
# These tell about a change to the work item itself. Reactions, votes, drafts and the like don't
UPDATES = ("issue.activity.updated", "cycle.", "module.", "link.", "attachment.", "issue_relation.")


def as_json(value):
    """The value as it's stored and sent: dates and ids as text, amounts as text with their cents."""
    return json.loads(json.dumps(value, cls=DjangoJSONEncoder))


def make_event(
    *,
    workspace,
    project_id,
    record_type,
    record_id,
    verb,
    actor_id,
    changes=(),
    source="app",
    depth=0,
    id=None,
    at=None,
) -> dict:
    """The one shape of an event. ``changes`` are ``{field, old, new, is_money}``."""
    return as_json(
        {
            "id": id or uuid4(),
            "workspace_id": workspace.id,
            "slug": workspace.slug,
            "project_id": project_id,
            "record_type": record_type,
            "record_id": record_id,
            "verb": verb,
            "changes": list(changes),
            "actor_id": actor_id,
            "at": at or timezone.now(),
            "source": source,
            "depth": depth,
        }
    )


def _origin(requested_data) -> dict:
    """Where a change to a work item came from, passed along as ``_source`` and ``_depth``."""
    data = json.loads(requested_data) if requested_data else {}
    source, depth = (data.get("_source"), data.get("_depth")) if isinstance(data, dict) else (None, None)
    return {"source": source if source in SOURCES else "app", "depth": depth if type(depth) is int else 0}


def _side(name, identifier):
    if identifier and name:
        return {"id": identifier, "name": name}
    return name or None


def _change(row, issue_id, type):
    old_id, new_id = row.old_identifier, row.new_identifier
    if type.startswith("issue_relation."):
        # These rows don't always name the other work item, so take it from the pair
        old_id = new_id = issue_id if str(row.issue_id) != str(issue_id) else row.old_identifier
    return {
        "field": row.field,
        "old": _side(row.old_value, old_id),
        "new": _side(row.new_value, new_id),
        "is_money": False,
    }


def work_item_events(type, rows, issue_id, actor_id, project, requested_data) -> list[dict]:
    """The events of one ``issue_activity`` call. ``rows`` are the history rows it wrote."""
    shared = {
        "workspace": project.workspace,
        "record_type": "work_item",
        "actor_id": actor_id,
        **_origin(requested_data),
    }
    verbs = {
        "issue.activity.created": "created",
        "issue.activity.deleted": "deleted",
        "comment.activity.created": "commented",
    }
    if type in verbs:
        return [make_event(project_id=project.id, record_id=issue_id, verb=verbs[type], **shared)]
    if not type.startswith(UPDATES):
        return []
    changes = {}
    for row in rows:
        if row.issue_id:
            changes.setdefault(str(row.issue_id), []).append(_change(row, issue_id, type))
    # A relation can reach into another project
    projects = dict(Issue.all_objects.filter(id__in=changes).values_list("id", "project_id"))
    return [
        make_event(
            project_id=projects.get(UUID(key), project.id), record_id=key, verb="updated", changes=changed, **shared
        )
        for key, changed in changes.items()
    ]


@shared_task
def publish_event(event: dict) -> None:
    """Runs once for every change, after it's saved. A listener that fails doesn't stop the next."""
    for path in registry.EVENT_LISTENERS:
        try:
            [listener] = registry.load([path])
            listener(event)
        except Exception as e:
            log_exception(e)
