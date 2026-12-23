# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Files on an invoice: terms, a report, a purchase order. They're the team's until it's sent."""

# Python imports
import uuid

# Django imports
from django.conf import settings
from django.db import transaction
from django.http import HttpResponseRedirect

# Third party imports
from rest_framework import status
from rest_framework.exceptions import NotFound
from rest_framework.response import Response

# Module imports
from plane.app.permissions import allow_permission
from plane.app.views.billing.base import TEAM, BillingBaseView, refuse
from plane.bgtasks.storage_metadata_task import get_asset_object_metadata
from plane.db.models import FileAsset
from plane.settings.storage import S3Storage
from plane.utils.activity import Change
from plane.utils.invoice_files import MOST_FILES, PRIVATE_INVOICE_FILE, files_of, remove_files
from plane.utils.path_validator import sanitize_filename

DOWNLOAD_LINK_SECONDS = 60
FULL = "An invoice takes five files at most."


def new_key(workspace, name):
    return f"{workspace.id}/{uuid.uuid4().hex}-{name}"


def copy_files(invoice, request) -> list[tuple]:
    """Copy the files on a sent invoice for another one, or refuse. They can't change anymore, so nothing is locked."""
    storage, copies = S3Storage(request=request), []
    for asset in files_of(invoice):
        key = new_key(invoice.workspace, asset.attributes["name"])
        if storage.copy_object(asset.asset.name, key) is None:
            drop_copies(copies, request)
            refuse(f"We couldn't copy {asset.attributes['name']} to the new invoice. Try again in a minute.")
        copies.append((asset, key))
    return copies


def drop_copies(copies, request) -> None:
    if copies:
        S3Storage(request=request).delete_files([key for _, key in copies])


class InvoiceFilesEndpoint(BillingBaseView):
    @allow_permission(TEAM, level="WORKSPACE")
    def post(self, request, slug, invoice_id):
        """Start an upload. The file is on the invoice once the upload is finished."""
        with transaction.atomic():
            draft = self.draft_to_change(invoice_id, needs_version=False)
            name, file_type, size = self.checked_file(request.data)
            if files_of(draft).count() >= MOST_FILES:
                refuse(FULL)
            asset = FileAsset.objects.create(
                attributes={"name": name, "type": file_type, "size": size},
                asset=new_key(self.workspace, name),
                size=size,
                workspace=self.workspace,
                created_by=request.user,
                entity_type=PRIVATE_INVOICE_FILE,
                entity_identifier=str(draft.id),
            )
        upload_data = S3Storage(request=request).generate_presigned_post(
            object_name=asset.asset.name, file_type=file_type, file_size=size
        )
        return Response({"upload_data": upload_data, "asset_id": str(asset.id)}, status=status.HTTP_201_CREATED)

    @staticmethod
    def checked_file(data):
        name = sanitize_filename(data.get("name")) or "unnamed"
        try:
            size = int(data.get("size"))
        except (TypeError, ValueError):
            size = 0
        if data.get("type") not in settings.ATTACHMENT_MIME_TYPES:
            refuse("This type of file can't be uploaded.", field="type")
        if not 0 < size <= settings.FILE_SIZE_LIMIT:
            refuse(f"Files can be up to {settings.FILE_SIZE_LIMIT // (1024 * 1024)} MB.", field="size")
        return name, data["type"], size


class InvoiceFileEndpoint(BillingBaseView):
    @allow_permission(TEAM, level="WORKSPACE")
    def patch(self, request, slug, invoice_id, asset_id):
        """Finish an upload, and put the file on the invoice."""
        with transaction.atomic():
            draft = self.draft_to_change(invoice_id, needs_version=False)
            asset = self.uploading(draft, asset_id)
        # The address of the upload works for an hour, also after the invoice went out. So what's kept is a copy
        first, kept = asset.asset.name, new_key(self.workspace, asset.attributes["name"])
        storage = S3Storage(request=request)
        if storage.copy_object(first, kept) is None:
            refuse("The file didn't arrive. Try it again.")
        with transaction.atomic():
            draft = self.draft_to_change(invoice_id, needs_version=False)
            asset = self.uploading(draft, asset_id)
            if files_of(draft).count() >= MOST_FILES:
                refuse(FULL)
            asset.asset, asset.is_uploaded = kept, True
            asset.save(update_fields=["asset", "is_uploaded", "updated_at"])
            self.save_draft(draft, [Change("file", None, asset.attributes["name"])])
        get_asset_object_metadata.delay(asset_id=str(asset.id))
        storage.delete_files([first])
        return self.answer(invoice_id)

    def uploading(self, draft, asset_id):
        asset = FileAsset.objects.filter(
            pk=asset_id,
            workspace=self.workspace,
            entity_type=PRIVATE_INVOICE_FILE,
            entity_identifier=str(draft.id),
            created_by=self.request.user,
            is_uploaded=False,
            is_deleted=False,
        ).first()
        if asset is None:
            raise NotFound("File not found")
        return asset

    @allow_permission(TEAM, level="WORKSPACE")
    def get(self, request, slug, invoice_id, asset_id):
        """Check access, then redirect to a link that stops working after a minute."""
        asset = files_of(self.invoices().get(pk=invoice_id)).filter(pk=asset_id).first()
        if asset is None:
            raise NotFound("File not found")
        return HttpResponseRedirect(download_link(asset, request))

    @allow_permission(TEAM, level="WORKSPACE")
    def delete(self, request, slug, invoice_id, asset_id):
        with transaction.atomic():
            draft = self.draft_to_change(invoice_id, needs_version=False)
            found = files_of(draft).filter(pk=asset_id)
            asset = found.first()
            if asset is None:
                raise NotFound("File not found")
            remove_files(found)
            self.save_draft(draft, [Change("file", asset.attributes["name"], None)])
        return self.answer(invoice_id)


def download_link(asset, request):
    return S3Storage(request=request).generate_presigned_url(
        object_name=asset.asset.name,
        expiration=DOWNLOAD_LINK_SECONDS,
        disposition="attachment",
        filename=asset.attributes.get("name"),
        content_type=asset.attributes.get("type"),
    )
