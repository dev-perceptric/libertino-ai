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
from django.conf import settings
from django.core.serializers.json import DjangoJSONEncoder
from django.db.models import Q
from django.utils import timezone

# Module imports
from plane.bgtasks.webhook_task import webhook_send_task
from plane.db.models import Issue, User, Webhook
from plane.utils import registry
from plane.utils.exception_logger import log_exception
from plane.utils.record_types import record_model


SOURCES = ("app", "api", "bulk", "import", "template", "rule")
# These tell about a change to the work item itself. Reactions, votes, drafts and the like don't
UPDATES = ("issue.activity.updated", "cycle.", "module.", "link.", "attachment.", "issue_relation.")

# These fields hold the name of a project or of work in it, which can be private
NAMELESS = ("project", "work_item")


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
    """Where a change to a work item came from, passed along as ``_source`` and ``_depth``.

    Only server code sets them: ``plane.utils.parsers`` takes them out of every request.
    """
    data = json.loads(requested_data) if requested_data else {}
    source, depth = (data.get("_source"), data.get("_depth")) if isinstance(data, dict) else (None, None)
    return {
        "source": source if source in SOURCES else "app",
        "depth": depth if type(depth) is int and depth > 0 else 0,
    }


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
        # Which comment it was. What it says stays with the comment
        changes = [
            {"field": "comment", "old": None, "new": str(row.issue_comment_id), "is_money": False}
            for row in rows
            if verbs[type] == "commented" and row.issue_comment_id
        ]
        return [make_event(project_id=project.id, record_id=issue_id, verb=verbs[type], changes=changes, **shared)]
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


def _webhook_data(event) -> dict:
    """The record as webhooks get it. Only its id once it's deleted."""
    model = record_model(event["record_type"])
    record = None
    if model and event["verb"] != "deleted":
        record = model.objects.filter(pk=event["record_id"]).first()
    data = record.webhook_data() if hasattr(record, "webhook_data") else {}
    return {"id": event["record_id"], **data}


def without_names(change: dict) -> dict:
    """A webhook gets the id of a project or a work item. Who may know its name isn't up to the webhook."""
    if change["field"] not in NAMELESS:
        return change

    def side(value):
        return {"id": value["id"]} if isinstance(value, dict) and "id" in value else None

    return {**change, "old": side(change["old"]), "new": side(change["new"])}


def send_to_webhooks(event: dict) -> None:
    """Send a change to the webhooks that asked for this kind of record.

    Money changes never leave. Other fields only do when the model lists them in ``WEBHOOK_FIELDS``, so a note or a
    reason can't slip out. The rest of the message still says that something changed.
    """
    record_type, verb = event["record_type"], event["verb"]
    if record_type == "work_item" or (record_type == "project" and verb in ("created", "updated", "deleted")):
        # These go out through webhook_activity already
        return
    changes = [change for change in event["changes"] if not change["is_money"]]
    if verb == "updated" and not changes:
        return
    public = getattr(record_model(record_type), "WEBHOOK_FIELDS", ())
    changes = [
        without_names({key: change[key] for key in ("field", "old", "new")})
        for change in changes
        if change["field"] in public
    ]
    wanted = (
        Q(project=True) if record_type == "project" else Q(records__contains=[record_type]) | Q(records__contains=["*"])
    )
    webhooks = list(
        Webhook.objects.filter(wanted, workspace_id=event["workspace_id"], is_active=True).values_list("id", flat=True)
    )
    if not webhooks:
        return
    actor = User.objects.filter(pk=event["actor_id"]).first() if event["actor_id"] else None
    message = as_json(
        {
            "slug": event["slug"],
            "event": record_type,
            "event_data": _webhook_data(event),
            "action": verb,
            "current_site": settings.WEB_URL,
            "activity": {
                "changes": changes,
                "actor": {"id": actor.id, "display_name": actor.display_name} if actor else None,
                "at": event["at"],
                "source": event["source"],
            },
        }
    )
    for webhook_id in webhooks:
        webhook_send_task.delay(webhook_id=str(webhook_id), **message)


@shared_task
def publish_event(event: dict) -> None:
    """Runs once for every change, after it's saved. A listener that fails doesn't stop the next."""
    for path in registry.EVENT_LISTENERS:
        try:
            [listener] = registry.load([path])
            listener(event)
        except Exception as e:
            log_exception(e)
    try:
        send_to_webhooks(event)
    except Exception as e:
        log_exception(e)
