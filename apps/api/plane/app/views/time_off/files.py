# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""The one file of a request, such as a doctor's note. Only these endpoints open it."""

# Python imports
import uuid

# Django imports
from django.conf import settings
from django.db import transaction
from django.http import HttpResponseRedirect
from django.utils import timezone

# Third party imports
from rest_framework import status
from rest_framework.response import Response

# Module imports
from plane.app.permissions import ROLE, allow_permission
from plane.app.views.time_off.requests import CLOSED, ONLY_THEIRS, RequestBaseView, request_data
from plane.bgtasks.storage_metadata_task import get_asset_object_metadata
from plane.db.models import FileAsset, TimeOff
from plane.settings.storage import S3Storage
from plane.utils.activity import Change
from plane.utils.api import body, refuse
from plane.utils.path_validator import sanitize_filename
from plane.utils.time_off.requests import TimeOffError, remember

PRIVATE = "PRIVATE_TIME_OFF"
LINK_SECONDS = 300
NO_FILE = "There's no file here."


class TimeOffFileEndpoint(RequestBaseView):
    def get_mine(self, pk) -> TimeOff:
        """The person themselves and admins add files, also after a yes: a doctor's note can come later."""
        row = self.get_row(pk)
        if row.person_id != self.request.user.id and not self.reader.is_admin:
            raise TimeOffError(ONLY_THEIRS, status.HTTP_403_FORBIDDEN)
        return row

    def files(self, pk):
        return FileAsset.objects.filter(workspace=self.workspace, entity_type=PRIVATE, entity_identifier=str(pk))

    @allow_permission([ROLE.ADMIN, ROLE.MEMBER], level="WORKSPACE")
    def get(self, request, slug, pk):
        """Check access, then redirect to a link that stops working after a few minutes."""
        row = self.get_row(pk)
        asset = row.file if self.reader.knows_all_of(row.person_id) else None
        if asset is None:
            return refuse(NO_FILE, status.HTTP_404_NOT_FOUND)
        return HttpResponseRedirect(
            S3Storage(request=request).generate_presigned_url(
                object_name=asset.asset.name,
                expiration=LINK_SECONDS,
                disposition="attachment",
                filename=asset.attributes.get("name"),
                content_type=asset.attributes.get("type"),
            )
        )

    @allow_permission([ROLE.ADMIN, ROLE.MEMBER], level="WORKSPACE")
    def post(self, request, slug, pk):
        """Start an upload. The file counts once it's finished with PATCH."""
        row, data = self.get_mine(pk), body(request)
        if row.state in CLOSED:
            return refuse("This time off is canceled, so it takes no files.")
        name, file_type, size = sanitize_filename(data.get("name")) or "unnamed", data.get("type"), data.get("size")
        if not isinstance(file_type, str) or file_type not in settings.ATTACHMENT_MIME_TYPES:
            return refuse("This type of file can't be uploaded.")
        if not isinstance(size, int) or not 0 < size <= settings.FILE_SIZE_LIMIT:
            return refuse(f"Files can be up to {settings.FILE_SIZE_LIMIT // (1024 * 1024)} MB.")
        asset = FileAsset.objects.create(
            attributes={"name": name, "type": file_type, "size": size},
            asset=f"{self.workspace.id}/{uuid.uuid4().hex}-{name}",
            size=size,
            workspace=self.workspace,
            created_by=request.user,
            entity_type=PRIVATE,
            entity_identifier=str(row.id),
        )
        upload_data = S3Storage(request=request).generate_presigned_post(
            object_name=asset.asset.name, file_type=file_type, file_size=size
        )
        return Response({"upload_data": upload_data, "asset_id": str(asset.id)}, status=status.HTTP_201_CREATED)

    @allow_permission([ROLE.ADMIN, ROLE.MEMBER], level="WORKSPACE")
    def patch(self, request, slug, pk):
        """Finish an upload of your own. It takes the place of the file before it."""
        self.get_mine(pk)
        try:
            asset_id = uuid.UUID(str(body(request).get("asset_id")))
        except ValueError:
            return refuse(NO_FILE, status.HTTP_404_NOT_FOUND)
        with transaction.atomic():
            row = TimeOff.objects.select_for_update().get(pk=pk)
            asset = self.files(pk).filter(pk=asset_id, created_by=request.user, is_uploaded=False).first()
            if asset is None:
                return refuse(NO_FILE, status.HTTP_404_NOT_FOUND)
            asset.is_uploaded = True
            asset.save(update_fields=["is_uploaded"])
            self.replace(row, asset)
            transaction.on_commit(lambda: get_asset_object_metadata.delay(asset_id=str(asset.id)), robust=True)
        return Response(request_data(self.get_row(pk), self.reader))

    @allow_permission([ROLE.ADMIN, ROLE.MEMBER], level="WORKSPACE")
    def delete(self, request, slug, pk):
        self.get_mine(pk)
        with transaction.atomic():
            row = TimeOff.objects.select_for_update().get(pk=pk)
            if row.file_id is None:
                return refuse(NO_FILE, status.HTTP_404_NOT_FOUND)
            self.replace(row, None)
        return Response(request_data(self.get_row(pk), self.reader))

    def replace(self, row: TimeOff, asset: FileAsset | None) -> None:
        """The history only says that the file changed."""
        FileAsset.objects.filter(pk=row.file_id).update(is_deleted=True, deleted_at=timezone.now())
        row.file = asset
        row.save(update_fields=["file", "updated_at"])
        remember(row, "updated", actor=self.request.user, changes=[Change("file", None, None)])
