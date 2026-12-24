# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""What was deleted in the last 30 days, and bringing it back."""

# Python imports
from datetime import timedelta

# Django imports
from django.core.exceptions import ObjectDoesNotExist

# Third party imports
from rest_framework import serializers, status
from rest_framework.response import Response

# Module imports
from plane.app.permissions import ROLE, allow_permission
from plane.app.views.base import BaseAPIView
from plane.db.models import Workspace
from plane.utils.api import asked_page, person_ref, refuse
from plane.utils.restores import CantRestore, DeletedRecords, days_to_restore

TEAM = [ROLE.ADMIN, ROLE.MEMBER]
NOT_HERE = "There's nothing here that you can bring back."
SOMEONE_WAS_FIRST = "Someone brought this back a moment ago. Load the page again."


class FilterSerializer(serializers.Serializer):
    type = serializers.CharField(required=False)

    def validate_type(self, value):
        if value not in self.context["types"]:
            raise serializers.ValidationError("Pick one of the kinds in the list.")
        return value


class DeletedEndpoint(BaseAPIView):
    @allow_permission(TEAM, level="WORKSPACE")
    def get(self, request, slug):
        page, deleted = (asked_page(request), DeletedRecords(request.user, Workspace.objects.get(slug=slug)))
        serializer = FilterSerializer(data=request.query_params, context={"types": deleted.restores})
        serializer.is_valid(raise_exception=True)
        found = deleted.rows(serializer.validated_data.get("type"))
        rows, about = list(found[page]), {}
        for key, restore in deleted.restores.items():
            ids = [row.record_id for row in rows if row.record_type == key]
            about.update(restore.describe(ids) if ids else {})
        return Response({"results": [self.row(row, about[row.record_id]) for row in rows], "total": found.count()})

    @staticmethod
    def row(kept, about) -> dict:
        return {
            "id": str(kept.id),
            "record_type": kept.record_type,
            "record_id": str(kept.record_id),
            "name": about["name"],
            "detail": about["detail"],
            "deleted_at": kept.created_at,
            "deleted_by": person_ref(kept.created_by),
            "until": kept.created_at + timedelta(days=days_to_restore()),
            # Who can open the client portal again
            "people": about.get("people", []),
        }


class RestoreEndpoint(BaseAPIView):
    @allow_permission(TEAM, level="WORKSPACE")
    def post(self, request, slug, row_id):
        """``left_out`` is how many things that belonged to it couldn't come along."""
        deleted = DeletedRecords(request.user, Workspace.objects.get(slug=slug))
        if not deleted.rows().filter(pk=row_id).exists():
            return refuse(NOT_HERE, status.HTTP_404_NOT_FOUND)
        try:
            kept, left_out = deleted.restore(row_id)
        except ObjectDoesNotExist:
            return refuse(SOMEONE_WAS_FIRST, status.HTTP_409_CONFLICT)
        except CantRestore as error:
            return refuse(str(error))
        return Response({"record_type": kept.record_type, "record_id": str(kept.record_id), "left_out": left_out})
