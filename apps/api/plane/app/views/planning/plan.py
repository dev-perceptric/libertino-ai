# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""The plan itself, and undo."""

# Third party imports
from rest_framework import serializers
from rest_framework.response import Response

# Module imports
from plane.app.permissions import allow_permission
from plane.app.views.planning.base import TEAM, PlanBaseView, checked, same_error
from plane.utils.api import body
from plane.utils.planning.board import plan_data


class PlanEndpoint(PlanBaseView):
    @allow_permission(TEAM, level="WORKSPACE")
    def get(self, request, slug):
        first, days = self.span(request)
        return Response(plan_data(self.access(request, slug), first, days))


class UndoSerializer(serializers.Serializer):
    change_id = serializers.UUIDField(error_messages=same_error("Load the plan again, then undo."))


class PlanUndoEndpoint(PlanBaseView):
    @allow_permission(TEAM, level="WORKSPACE")
    def post(self, request, slug):
        span, saver = self.asked_span(request), self.saver(request, slug)
        change_id = checked(UndoSerializer(data=body(request)))["change_id"]
        return Response(self.saved_data(saver.undo(change_id), saver, span))
