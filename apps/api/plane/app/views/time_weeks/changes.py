# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Changing many entries at once, and what was changed that way."""

# Third party imports
from rest_framework import serializers
from rest_framework.response import Response

# Module imports
from plane.app.permissions import allow_permission
from plane.app.views.base import BaseAPIView
from plane.app.views.time_tracking import TEAM
from plane.db.models import TimeChange
from plane.utils.api import asked_page, person_data
from plane.utils.modules import NeedsModule
from plane.utils.time_changes import MAX_AT_ONCE, change_many
from plane.utils.time_errors import refuse, valid
from plane.utils.time_tracking import MAX_MINUTES


class BilledField(serializers.IntegerField):
    """A number of minutes, or "worked" for as many as each entry has."""

    def to_internal_value(self, data):
        return data if data == "worked" else super().to_internal_value(data)

    def run_validators(self, value):
        if value != "worked":
            super().run_validators(value)


class ChangesSerializer(serializers.Serializer):
    # Empty: no line, or no work item
    service_id = serializers.UUIDField(required=False, allow_null=True)
    issue_id = serializers.UUIDField(required=False, allow_null=True)
    is_billable = serializers.BooleanField(required=False)
    billable_minutes = BilledField(min_value=0, max_value=MAX_MINUTES, required=False)


class ChangeManySerializer(serializers.Serializer):
    entry_ids = serializers.ListField(child=serializers.UUIDField(), min_length=1, max_length=MAX_AT_ONCE)
    changes = ChangesSerializer(required=False)
    delete = serializers.BooleanField(required=False, default=False)


def change_data(change):
    return {
        "id": str(change.id),
        "by": person_data(change.created_by),
        "at": change.created_at,
        "what": change.what,
        "values": change.values,
        "count": change.count,
    }


class ChangeManyEndpoint(NeedsModule, BaseAPIView):
    module = "time"

    @allow_permission(TEAM, level="WORKSPACE")
    def post(self, request, slug):
        data = valid(ChangeManySerializer, request.data)
        changes = data.get("changes") or {}
        if bool(changes) == data["delete"]:
            refuse("Pick what to change, or delete these hours.", field="changes")
        return Response(
            change_many(data["entry_ids"], changes, user=request.user, slug=slug, delete=data["delete"]),
        )


class TimeChangesEndpoint(NeedsModule, BaseAPIView):
    module = "time"

    @allow_permission(TEAM, level="WORKSPACE")
    def get(self, request, slug):
        # What each entry was is only in the detail
        rows = TimeChange.readable_by(request.user, slug).select_related("created_by__avatar_asset").defer("entries")
        page = rows.order_by("-created_at", "id")[asked_page(request)]
        return Response({"results": [change_data(row) for row in page], "total": rows.count()})


class TimeChangeEndpoint(NeedsModule, BaseAPIView):
    module = "time"

    @allow_permission(TEAM, level="WORKSPACE")
    def get(self, request, slug, change_id):
        change = TimeChange.readable_by(request.user, slug).select_related("created_by__avatar_asset").get(pk=change_id)
        return Response({**change_data(change), "entries": change.entries})
