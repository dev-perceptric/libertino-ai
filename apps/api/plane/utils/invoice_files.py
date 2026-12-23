# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""The files that go along with an invoice."""

# Django imports
from django.utils import timezone

# Module imports
from plane.db.models import FileAsset

# Private: they only open through their invoice
PRIVATE_INVOICE_FILE = "PRIVATE_INVOICE_FILE"
MOST_FILES = 5


def files_of(invoice):
    """The files on it, in the order they were added. One that's still uploading isn't on it yet."""
    return FileAsset.objects.filter(
        workspace_id=invoice.workspace_id,
        entity_type=PRIVATE_INVOICE_FILE,
        entity_identifier=str(invoice.id),
        is_uploaded=True,
        is_deleted=False,
    ).order_by("created_at", "id")


def file_refs(invoice) -> list[dict]:
    return [
        {"id": str(asset.id), "name": asset.attributes.get("name", ""), "size": int(asset.size)}
        for asset in files_of(invoice)
    ]


def add_files(invoice, files, *, by) -> None:
    """Put files on it that are in the storage already: pairs of the one they're a copy of, and their own key."""
    for asset, key in files:
        FileAsset(
            **{name: getattr(asset, name) for name in ("attributes", "size", "storage_metadata", "workspace_id")},
            asset=key,
            entity_type=PRIVATE_INVOICE_FILE,
            entity_identifier=str(invoice.id),
            is_uploaded=True,
            created_by=by,
        ).save(disable_auto_set_user=True)


def remove_files(assets) -> None:
    now = timezone.now()
    assets.update(is_deleted=True, deleted_at=now, updated_at=now)
