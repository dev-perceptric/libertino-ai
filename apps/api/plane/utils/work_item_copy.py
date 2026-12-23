# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Copying what's inside work items: texts, images and files. Used by project templates and repeating work."""

# Python imports
from uuid import uuid4

# Third party imports
from bs4 import BeautifulSoup

# Module imports
from plane.db.models import FileAsset
from plane.utils.path_validator import sanitize_filename
from plane.utils.uuid import is_valid_uuid

EMPTY_TEXT = "<p></p>"


def _parse(html):
    return BeautifulSoup(html, "html.parser")


def _task_lists(soup):
    return soup.find_all("ul", attrs={"data-type": "taskList"})


def fresh_text(html, *, keep_text=True, keep_checklists=True, mention=None, items=None):
    """A text for a new work item or page, with every checklist empty again.

    ``mention(user id)`` gives the words for a mention, or None to leave it. ``items`` maps embedded work items
    to their copies, and the ones it doesn't know are removed. Without it they stay as they are.
    """
    if not html or html == EMPTY_TEXT:
        return EMPTY_TEXT
    soup = _parse(html)
    if not keep_checklists:
        for task_list in _task_lists(soup):
            task_list.decompose()
    if not keep_text:
        kept = [str(row) for row in _task_lists(soup) if row.find_parent("ul", attrs={"data-type": "taskList"}) is None]
        soup = _parse("".join(kept))
    for task in soup.find_all(attrs={"data-checked": True}):
        task["data-checked"] = "false"
    for box in soup.find_all("input", checked=True):
        del box["checked"]
    if mention:
        for tag in soup.find_all("mention-component", attrs={"entity_name": "user_mention"}):
            words = mention(tag.get("entity_identifier"))
            if words is not None:
                tag.replace_with(words)
    if items is not None:
        for tag in soup.find_all("issue-embed-component"):
            new_id = items.get(tag.get("entity_identifier"))
            if new_id:
                tag["entity_identifier"] = str(new_id)
            else:
                tag.decompose()
    return str(soup) or EMPTY_TEXT


def image_ids(html):
    """The uploaded images in a text. Ones from the web have an address instead of an id."""
    if not html or "<image-component" not in html:
        return set()
    return {tag["src"] for tag in _parse(html).find_all("image-component", src=True) if is_valid_uuid(tag["src"])}


def swap_images(html, new_ids):
    """Point a text at the copies of its images. An image without a copy is removed."""
    if not image_ids(html):
        return html
    soup = _parse(html)
    for tag in soup.find_all("image-component", src=True):
        if tag["src"] in new_ids:
            tag["src"] = new_ids[tag["src"]]
        elif is_valid_uuid(tag["src"]):
            tag.decompose()
    return str(soup) or EMPTY_TEXT


def _copy_of(old, **fields):
    attributes = {key: old.attributes.get(key) for key in ("name", "type", "size")}
    name = (sanitize_filename(str(attributes["name"] or "")) or "file")[-200:]
    return FileAsset(
        **{
            **fields,
            "attributes": attributes,
            "asset": f"{old.workspace_id}/{uuid4().hex}-{name}",
            "size": old.size,
            "workspace_id": old.workspace_id,
            "storage_metadata": old.storage_metadata,
        }
    )


def _save_copies(rows):
    """Save (old, new) rows and list what copy_files has to do once they're there."""
    FileAsset.objects.bulk_create([new for _, new in rows], batch_size=500)
    return [(old.asset.name, new.asset.name, str(new.id)) for old, new in rows]


def plan_image_copies(html_by_owner, *, source, make):
    """New rows for the images in these texts, and the files to copy after the commit.

    ``source`` says which files may be copied. Anyone can type an id into a text, so an image from anywhere else
    is left out. ``make(owner)`` gives the fields that tie a copy to its new place. Answers {owner: {old id: new id}}.
    """
    wanted = {owner: ids for owner, html in html_by_owner.items() if (ids := image_ids(html))}
    if not wanted:
        return {}, []
    assets = {
        str(asset.id): asset
        for asset in FileAsset.objects.filter(source, id__in=set().union(*wanted.values()), is_deleted=False)
    }
    new_ids, rows = {}, []
    for owner, ids in wanted.items():
        for old_id in sorted(ids & assets.keys()):
            new = _copy_of(assets[old_id], **make(owner))
            new_ids.setdefault(owner, {})[old_id] = str(new.id)
            rows.append((assets[old_id], new))
    return new_ids, _save_copies(rows) if rows else []


def plan_file_copies(issue_ids, *, project, actor):
    """New rows for the attachments of these work items, and the files to copy after the commit."""
    kind = FileAsset.EntityTypeContext.ISSUE_ATTACHMENT
    attachments = FileAsset.objects.filter(
        workspace_id=project.workspace_id,
        project_id=project.id,
        issue_id__in=issue_ids,
        entity_type=kind,
        is_uploaded=True,
        is_deleted=False,
    )
    return _save_copies(
        [
            (old, _copy_of(old, entity_type=kind, project=project, issue_id=issue_ids[old.issue_id], created_by=actor))
            for old in attachments
        ]
    )
