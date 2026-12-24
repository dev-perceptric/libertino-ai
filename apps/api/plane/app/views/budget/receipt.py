# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""The receipt of an expense. Only these endpoints and the client's portal open it."""

# Python imports
import uuid

# Django imports
from django.conf import settings
from django.db import transaction
from django.http import HttpResponseRedirect

# Third party imports
from rest_framework import status
from rest_framework.response import Response

# Module imports
from plane.app.permissions import allow_permission
from plane.app.views.budget.base import TEAM
from plane.app.views.budget.expense import ExpenseBaseView
from plane.bgtasks.storage_metadata_task import get_asset_object_metadata
from plane.db.models import FileAsset
from plane.settings.storage import S3Storage
from plane.utils.api import body, refuse
from plane.utils.path_validator import sanitize_filename

PRIVATE = "PRIVATE_EXPENSE_RECEIPT"
# Nothing a browser would run
RECEIPT_TYPES = {"image/jpeg", "image/png", "image/webp", "application/pdf"}
LINK_SECONDS = 300
NO_RECEIPT = "This expense has no receipt."


def open_receipt(request, asset):
    """A link that stops working after a few minutes."""
    return HttpResponseRedirect(
        S3Storage(request=request).generate_presigned_url(
            object_name=asset.asset.name,
            expiration=LINK_SECONDS,
            disposition="inline",
            filename=asset.attributes.get("name"),
            content_type=asset.attributes.get("type"),
        )
    )


class ReceiptEndpoint(ExpenseBaseView):
    @staticmethod
    def not_found():
        return refuse(NO_RECEIPT, status.HTTP_404_NOT_FOUND)

    @allow_permission(TEAM, level="WORKSPACE")
    def get(self, request, slug, expense_id):
        expense = self.get_expense(expense_id)
        return open_receipt(request, expense.receipt) if expense.receipt else self.not_found()

    @allow_permission(TEAM, level="WORKSPACE")
    def post(self, request, slug, expense_id):
        """Start an upload. The file counts once it's finished with PATCH."""
        expense, data = self.get_expense(expense_id), body(request)
        self.saver.check_open(expense)
        name, file_type, size = sanitize_filename(data.get("name")) or "receipt", data.get("type"), data.get("size")
        if not isinstance(file_type, str) or file_type not in RECEIPT_TYPES:
            return refuse("Use a photo or a PDF.")
        if type(size) is not int or size <= 0:
            return refuse("This file is empty. Pick another one.")
        if size > settings.FILE_SIZE_LIMIT:
            limit = settings.FILE_SIZE_LIMIT // (1024 * 1024)
            return refuse(f"This file is too big. The limit is {limit} MB.")
        asset = FileAsset.objects.create(
            attributes={"name": name, "type": file_type, "size": size},
            asset=f"{expense.workspace_id}/{uuid.uuid4().hex}-{name}",
            size=size,
            workspace=expense.workspace,
            created_by=request.user,
            entity_type=PRIVATE,
            entity_identifier=str(expense.id),
        )
        upload_data = S3Storage(request=request).generate_presigned_post(
            object_name=asset.asset.name, file_type=file_type, file_size=size
        )
        return Response({"upload_data": upload_data, "asset_id": str(asset.id)}, status=status.HTTP_201_CREATED)

    @allow_permission(TEAM, level="WORKSPACE")
    def patch(self, request, slug, expense_id):
        """Finish an upload of your own. It takes the place of the receipt before it."""
        expense = self.get_expense(expense_id)
        try:
            asset_id = uuid.UUID(str(body(request).get("asset_id")))
        except ValueError:
            return self.not_found()
        with transaction.atomic():
            started = FileAsset.objects.select_for_update(of=("self",)).filter(
                **{"workspace": expense.workspace, "entity_type": PRIVATE, "entity_identifier": str(expense.id)},
                **{"pk": asset_id, "created_by": request.user, "is_uploaded": False},
            )
            asset = started.first()
            if asset is None:
                return self.not_found()
            asset.is_uploaded = True
            asset.save(update_fields=["is_uploaded"])
            self.saver.set_receipt(expense, asset)
            transaction.on_commit(lambda: get_asset_object_metadata.delay(asset_id=str(asset.id)), robust=True)
        return self.answer(expense_id)

    @allow_permission(TEAM, level="WORKSPACE")
    def delete(self, request, slug, expense_id):
        expense = self.get_expense(expense_id)
        if expense.receipt is None:
            return self.not_found()
        with transaction.atomic():
            self.saver.set_receipt(expense, None)
        return self.answer(expense_id)
