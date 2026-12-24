# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Deletes a record with everything under it, in a way that can be taken back.

All of it goes in one moment, and that moment is how it's found again. Something that was deleted before keeps its own,
so it stays gone. Rows elsewhere that pointed to it let go, and ``DeletedRecord`` remembers which ones those were.
"""

# Python imports
from collections import defaultdict

# Django imports
from django.apps import apps
from django.db import IntegrityError, models, transaction
from django.utils import timezone

# Module imports
from plane.db.models import Deal, DeletedRecord, FileAsset
from plane.utils.record_types import record_model

# How long it can be brought back. The nightly cleanup takes it for good after HARD_DELETE_AFTER_DAYS
RESTORE_DAYS = 30
# So many ids go into one query
BATCH = 1000


def put_away(record, *, by, links=()) -> DeletedRecord:
    """Delete it with everything under it. Call it inside a transaction, after writing "deleted" in the history.

    ``links`` are the ``note_links`` of rows that the caller lets go itself.
    """
    tree = _tree(_root(record), None)
    links = [*links, *_let_go(tree)]
    now = timezone.now()
    for model, ids in tree.items():
        for some in _in_parts(ids):
            model.all_objects.filter(id__in=some).update(deleted_at=now)
    record.deleted_at = now
    kept = DeletedRecord(
        **{"workspace_id": record.workspace_id, "record_type": record.RECORD_TYPE, "record_id": record.pk},
        **{"links": links, "created_by": by},
    )
    kept.save(disable_auto_set_user=True)
    return kept


def note_deleted(records, *, by) -> None:
    """For records that were deleted already and have nothing under them, such as bookings."""
    DeletedRecord.objects.bulk_create(
        DeletedRecord(workspace_id=row.workspace_id, record_type=row.RECORD_TYPE, record_id=row.pk, created_by=by)
        for row in records
    )


def came_back(record_type, record_ids) -> None:
    """These are there again in another way, such as undo."""
    DeletedRecord.objects.filter(record_type=record_type, record_id__in=record_ids).delete()


def bring_back(kept: DeletedRecord, *, leave=()):
    """Undo ``put_away``, and return the record. Call it inside a transaction, with ``kept`` locked.

    ``leave`` are the models whose links the caller puts back itself, because it isn't always right to.

    What can't come back stays gone: a work item that's for another client by now, or a link to a project that was
    deleted since. Raises an ``IntegrityError`` when that's the record itself.
    """
    record = record_model(kept.record_type).all_objects.get(pk=kept.record_id)
    waiting = _tree(_root(record), record.deleted_at)
    back, is_moving = defaultdict(set), True
    while is_moving:
        is_moving = False
        for model, ids in waiting.items():
            ready = _with_live_parents(model, ids)
            ids -= ready
            if alive := _revive(model, ready):
                back[model] |= alive
                is_moving = True
    # Only now, because rows of one tree also point to each other
    for model, ids in back.items():
        _drop_dead_links(model, ids)
    record.refresh_from_db()
    if record.deleted_at:
        raise IntegrityError(f"{kept.record_type} can't come back")
    links = [link for link in kept.links if link["model"] not in leave]
    for link in sorted(links, key=lambda link: _place_of(apps.get_model("db", link["model"]), link["field"])):
        _put_back(link)
    # Not ``kept.delete()``, which would start a task to look for rows under it
    DeletedRecord.objects.filter(pk=kept.pk).delete()
    return record


def note_links(rows, field: str) -> list[dict]:
    """Which of these rows point where with ``field``. Call it before the code that empties it."""
    found = defaultdict(list)
    for row_id, value in rows.filter(**{f"{field}__isnull": False}).order_by().values_list("id", f"{field}_id"):
        found[value].append(str(row_id))
    name = rows.model._meta.model_name
    return [{"model": name, "field": field, "value": str(value), "ids": ids} for value, ids in found.items()]


def _root(record):
    """Where the tree starts. A deal hangs under its budget, and they go together."""
    return record.budget if isinstance(record, Deal) else record


def _in_parts(ids):
    ids = list(ids)
    return [ids[start : start + BATCH] for start in range(0, len(ids), BATCH)]


def _is_kept(model) -> bool:
    return hasattr(model, "all_objects")


def _pointing_to(model):
    """The foreign keys of other tables to this one, also those without a name on this side."""
    for relation in model._meta.get_fields(include_hidden=True):
        if relation.auto_created and not relation.concrete and (relation.one_to_many or relation.one_to_one):
            if _is_kept(relation.related_model):
                yield relation.related_model, relation.field, relation.on_delete


def _tree(root, deleted_at) -> dict:
    """The ids of this record and of everything under it, by model. Only the live ones, or those of one moment."""
    tree, level = defaultdict(set), {type(root): {root.pk}}
    while level:
        below = defaultdict(set)
        for model, ids in level.items():
            tree[model] |= ids
        for model, ids in level.items():
            for child, field, on_delete in _pointing_to(model):
                if on_delete in (models.CASCADE, models.RESTRICT, models.PROTECT):
                    for some in _in_parts(ids):
                        rows = child.all_objects.filter(**{f"{field.name}__in": some, "deleted_at": deleted_at})
                        found = set(rows.values_list("id", flat=True)) - tree[child]
                        if found and on_delete is not models.CASCADE:
                            raise models.RestrictedError(f"{child.__name__} holds {model.__name__}", rows)
                        below[child] |= found
        level = {model: ids for model, ids in below.items() if ids}
    return dict(tree)


def _let_go(tree) -> list[dict]:
    """Empty what points to the tree from outside of it. Links inside of it stay, and come back with their rows."""
    links = []
    pointing = [
        (child, field, ids)
        for model, ids in tree.items()
        for child, field, on_delete in _pointing_to(model)
        if on_delete is models.SET_NULL
    ]
    # An expense can't have a line without a budget. So the last field goes first here, and comes back last
    pointing.sort(key=lambda link: _place_of(link[0], link[1].name), reverse=True)
    for child, field, ids in pointing:
        for some in _in_parts(ids):
            rows = child.all_objects.filter(**{f"{field.name}__in": some, "deleted_at": None})
            if inside := tree.get(child):
                rows = rows.exclude(id__in=inside)
            if noted := note_links(rows, field.name):
                links += noted
                rows.update(**{field.name: None})
    return links


def _place_of(model, name) -> int:
    return [field.name for field in model._meta.concrete_fields].index(name)


def _put_back(link) -> None:
    """Point these rows to it again, where that's still empty and it's there."""
    model = apps.get_model("db", link["model"])
    target = model._meta.get_field(link["field"]).related_model
    if not target.objects.filter(pk=link["value"]).exists():
        return
    for some in _in_parts(link["ids"]):
        rows = model.all_objects.filter(id__in=some, deleted_at=None, **{link["field"]: None})
        rows.update(**{f"{link['field']}_id": link["value"]})


def _parents(model, *on_delete):
    """The foreign keys of this table to records that can be deleted."""
    return [
        field
        for field in model._meta.concrete_fields
        if field.is_relation and field.remote_field.on_delete in on_delete and _is_kept(field.related_model)
    ]


def _with_live_parents(model, ids) -> set:
    found = set()
    for some in _in_parts(ids):
        rows = model.all_objects.filter(id__in=some)
        for field in _parents(model, models.CASCADE, models.RESTRICT, models.PROTECT):
            rows = rows.exclude(**{f"{field.name}__deleted_at__isnull": False})
        found.update(rows.values_list("id", flat=True))
    return found


def _revive(model, ids) -> set:
    """Take the mark off. A row that someone took the place of stays gone, and the others don't suffer from it."""
    if not ids:
        return set()
    try:
        with transaction.atomic():
            for some in _in_parts(ids):
                model.all_objects.filter(id__in=some).update(deleted_at=None)
        return set(ids)
    except IntegrityError:
        if len(ids) == 1:
            return set()
        ids = list(ids)
        half = len(ids) // 2
        return _revive(model, ids[:half]) | _revive(model, ids[half:])


def _drop_dead_links(model, ids) -> None:
    """They may point to something that was deleted since, which would have emptied them. Files are marked on their
    own, so whoever restores the record looks after those."""
    for field in _parents(model, models.SET_NULL):
        if field.related_model is FileAsset:
            continue
        for some in _in_parts(ids):
            dead = field.related_model.all_objects.filter(deleted_at__isnull=False)
            model.all_objects.filter(id__in=some, **{f"{field.name}__in": dead}).update(**{field.name: None})
