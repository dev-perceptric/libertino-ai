# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Keeping project templates: what a list shows, and saving, changing and deleting them."""

# Django imports
from django.db import transaction
from django.db.models import Q
from django.utils import timezone

# Module imports
from plane.bgtasks.project_template_task import copy_files
from plane.db.models import FileAsset, Profile, ProjectTemplate
from plane.utils.activity import changes_between, record_activity
from plane.utils.client_portal import person_name
from plane.utils.project_template_starters import starter_content, starter_text
from plane.utils.project_templates import TemplateError, collect_content
from plane.utils.work_item_copy import plan_image_copies, swap_images

IMAGE = "PRIVATE_PROJECT_TEMPLATE"


def language_of(user):
    return Profile.objects.filter(user=user).values_list("language", flat=True).first()


def summary_of(content):
    """What a list says about a template."""
    days = [row[end] for part in ("work_items", "modules") for row in content[part] for end in ("start", "due")]
    last = max((day for day in (*days, content["settings"].get("deadline")) if day is not None), default=-1)
    return {
        "roles": content["roles"],
        "counts": {
            "work_items": sum(row["parent"] is None for row in content["work_items"]),
            "modules": len(content["modules"]),
            "pages": len(content["pages"]),
        },
        # Day 0 is the first one
        "days": max(last + 1, 0),
    }


def content_of(template, language):
    return template.content or starter_content(template.starter, language)


def texts_of(template, language):
    """Name and description. A starter shows its own words for what nobody changed."""
    texts = {"name": template.name, "description": template.description}
    if template.starter and not (template.name and template.summary):
        own = starter_text(template.starter, language)
        # An empty description with content of its own was emptied on purpose
        texts = {"name": texts["name"] or own["name"], "description": texts["description"] or own["description"]}
    return texts


def template_data(template, *, language, user, is_admin):
    """Everything about a template except what's inside, which may come from a project the reader isn't in."""
    summary = template.summary or summary_of(starter_content(template.starter, language))
    return {
        "id": str(template.id),
        **texts_of(template, language),
        "kind": template.kind,
        "is_starter": bool(template.starter),
        "moves_weekends": template.moves_weekends,
        "archived": template.archived_at is not None,
        **summary,
        "created_by": person_name(template.created_by) if template.created_by else None,
        "updated_at": template.updated_at,
        "can_edit": is_admin or template.created_by_id == user.id,
    }


def _facts(template):
    """What the history compares."""
    return {
        "name": template.name,
        "description": template.description,
        "kind": template.kind,
        "moves_weekends": template.moves_weekends,
        "archived": template.archived_at is not None,
        "roles": [role["name"] for role in template.summary.get("roles", [])],
    }


def _locked(template):
    """The template as it is now, so two people changing it don't undo each other."""
    return ProjectTemplate.objects.select_for_update(of=("self",)).get(pk=template.pk)


@transaction.atomic
def change_template(template, data, *, actor, language):
    template = _locked(template)
    before = _facts(template)
    for field in ("name", "description", "kind", "moves_weekends"):
        if field in data:
            setattr(template, field, data[field])
    if "archived" in data:
        template.archived_at = (template.archived_at or timezone.now()) if data["archived"] else None
    if "roles" in data:
        _rename_roles(template, data["roles"], language)
    template.save()
    changes = changes_between(before, _facts(template))
    if changes:
        record_activity(template, "updated", actor=actor, changes=changes)
    return template


def _rename_roles(template, roles, language):
    content = content_of(template, language)
    names = {role["id"]: role["name"] for role in roles}
    if names.keys() - {role["id"] for role in content["roles"]}:
        raise TemplateError("This role isn't in the template anymore. Load the page again.", field="roles")
    roles = [{**role, "name": names.get(role["id"], role["name"])} for role in content["roles"]]
    if not template.content:
        # From here on it no longer follows the reader's language, so its texts stay with its content
        texts = texts_of(template, language)
        template.name, template.description = texts["name"], texts["description"]
    _set_content(template, {**content, "roles": roles})


def _set_content(template, content):
    template.content, template.summary = content, summary_of(content)


@transaction.atomic
def delete_template(template, *, actor):
    if template.starter:
        raise TemplateError("Archive this one instead. Then it's out of the way.")
    record_activity(template, "deleted", actor=actor)
    _delete_images(_images(template))
    template.delete()


def _images(template):
    return FileAsset.objects.filter(
        workspace_id=template.workspace_id, entity_type=IMAGE, entity_identifier=str(template.id)
    )


def _delete_images(images):
    images.update(is_deleted=True, deleted_at=timezone.now())


@transaction.atomic
def save_project_as_template(project, data, *, parts, roles, actor, template=None):
    """Save a project as a new template, or as the new content of ``template``."""
    verb = "updated" if template else "created"
    template = _locked(template) if template else ProjectTemplate(workspace_id=project.workspace_id)
    before = _facts(template)
    content = collect_content(project, parts=parts, start=data["start_date"], roles=roles)
    old_images = list(_images(template).values_list("id", flat=True))
    files = _take_images(template, content, project, actor)
    _delete_images(FileAsset.objects.filter(id__in=old_images))
    for field in ("name", "description", "kind", "moves_weekends"):
        setattr(template, field, data[field])
    _set_content(template, content)
    template.save()
    changes = changes_between(before, _facts(template)) if verb == "updated" else ()
    record_activity(template, verb, actor=actor, changes=changes)
    if files:
        transaction.on_commit(lambda: copy_files.delay(files))
    return template


def _take_images(template, content, project, actor):
    """Give the template its own images, so it doesn't lose them with the project."""
    rows = {f"{part}:{row['id']}": row for part in ("work_items", "pages") for row in content[part]}

    def make(_):
        return {"entity_type": IMAGE, "entity_identifier": str(template.id), "created_by": actor}

    source = Q(workspace_id=project.workspace_id, project_id=project.id, is_uploaded=True)
    new_ids, files = plan_image_copies({key: row["text"] for key, row in rows.items()}, source=source, make=make)
    for key, row in rows.items():
        row["text"] = swap_images(row["text"], new_ids.get(key, {}))
    return files
