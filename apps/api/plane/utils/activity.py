# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""The history of records, and the events that notifications, webhooks and automations listen to.

A model takes part with two members, and six more if it needs them:

- ``RECORD_TYPE = "milestone"``: its name in the history and in events.
- ``readable_by(cls, user, slug) -> QuerySet``: the records this person can open. They can read their history.
- ``webhook_data(self) -> dict``: what webhooks send. No money, private notes or reasons.
- ``WEBHOOK_FIELDS = ("name", "date")``: the fields whose old and new values webhooks may send. None without it.
- ``shows_money_to(self, user) -> bool``: who reads its money changes. Without it, workspace admins do.
- ``hides_from(self, user, slug) -> hides(field, value) | None``: old and new values this person can't read.
- ``RECORD_MODULE = "planning"``: the history is gone while this module is off.
- ``history_for(self, user)``: when someone who opens the record may not read all of its history. What it returns has
  ``visible(rows) -> QuerySet`` for the rows they may read, and ``clean(rows)`` to take values out of a page of them.
- ``PUBLISHES_EVENTS = False``: keeps a history without publishing events.
"""

# Python imports
from collections.abc import Iterable
from dataclasses import asdict, dataclass
from datetime import timedelta
from typing import Any
from uuid import uuid4

# Django imports
from django.db import transaction
from django.utils import timezone

# Module imports
from plane.bgtasks.event_task import as_json, make_event, publish_event
from plane.db.models import Project, RecordActivity
from plane.utils.origin import current_source
from plane.utils.record_types import event_record_types, record_model  # noqa: F401


@dataclass(frozen=True)
class Change:
    """One field that changed. Use the values people read: ``{"id", "name"}`` for a person or a record."""

    field: str
    old: Any
    new: Any
    is_money: bool = False


def changes_between(before: dict, after: dict, money: Iterable[str] = frozenset()) -> list[Change]:
    """The fields of ``after`` that differ from ``before``, in the order of ``after``."""
    return [
        Change(field, before.get(field), new, is_money=field in money)
        for field, new in after.items()
        if before.get(field) != new
    ]


def record_activity(record, verb: str, *, actor, changes: Iterable[Change] = (), source="app", depth=0) -> None:
    """Write what happened to a record in its history, and publish it as one event once it's saved.

    Call it inside the transaction of the change itself, so there's never one without the other.
    ``actor`` is None when nobody did it, such as a daily task. ``depth`` counts automations in a row.
    An ``updated`` without changes is ignored. A change with an API key says so, whatever saves it.
    """
    source = current_source() if source == "app" else source
    changes = [as_json(asdict(change)) for change in changes]
    if verb == "updated" and not changes:
        return
    workspace, now, event_id = record.workspace, timezone.now(), uuid4()
    project_id = record.pk if isinstance(record, Project) else getattr(record, "project_id", None)
    with transaction.atomic():
        RecordActivity.objects.bulk_create(
            RecordActivity(
                workspace=workspace,
                project_id=project_id,
                record_type=record.RECORD_TYPE,
                record_id=record.pk,
                event_id=event_id,
                verb=verb,
                field=change["field"],
                old_value=change["old"],
                new_value=change["new"],
                is_money=change["is_money"],
                actor=actor,
                source=source,
                # The list is newest first. This keeps the fields of one change in the order they were given
                created_at=now - timedelta(microseconds=position),
            )
            for position, change in enumerate(changes or [as_json(asdict(Change("", None, None)))])
        )
        if not getattr(record, "PUBLISHES_EVENTS", True):
            return
        event = make_event(
            id=event_id,
            at=now,
            workspace=workspace,
            project_id=project_id,
            record_type=record.RECORD_TYPE,
            record_id=record.pk,
            verb=verb,
            changes=changes,
            actor_id=actor.pk if actor else None,
            source=source,
            depth=depth,
        )
        transaction.on_commit(lambda: publish_event.delay(event), robust=True)
