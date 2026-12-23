# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Changing many work items at once. The rules are in ``plane.utils.bulk_changes``."""

# Third party imports
from rest_framework import status
from rest_framework.response import Response

# Module imports
from plane.app.permissions import ROLE, allow_permission
from plane.app.views.base import BaseAPIView
from plane.db.models import BulkChange, BulkChangeKind, BulkChangeState, Workspace
from plane.utils.bulk_changes import (
    BulkError,
    change_data,
    clean_ids,
    clean_request,
    current_change,
    handler_for,
    plan_items,
    preview_data,
    settle,
    skipped_data,
    split_items,
    start_bulk_change,
    undo_bulk_change,
)
from plane.utils.host import base_host

TEAM = [ROLE.ADMIN, ROLE.MEMBER]


class BulkChangeBaseView(BaseAPIView):
    def handle_exception(self, exc):
        if isinstance(exc, BulkError):
            return Response(exc.payload, status=exc.status)
        return super().handle_exception(exc)


class BulkChangesEndpoint(BulkChangeBaseView):
    @allow_permission(TEAM, level="WORKSPACE")
    def get(self, request, slug):
        change = current_change(request.user, slug)
        return Response({"change": change_data(change, request.user) if change else None})

    @allow_permission(TEAM, level="WORKSPACE")
    def post(self, request, slug):
        kind = request.data.get("kind")
        if not isinstance(kind, str) or kind not in BulkChangeKind.values:
            raise BulkError("Pick what you'd like to change.")
        ids = clean_ids(request.data.get("issue_ids"))
        is_preview = request.data.get("preview") is True
        issues, skipped = split_items(ids, request.user, slug)
        if not issues:
            if is_preview:
                return Response({"preview": preview_data(None, [], skipped, request.user)})
            self.refuse_all(skipped)
        cleaned = clean_request(kind, request.data, issues, request.user, slug)
        handler = handler_for(kind, cleaned, request.user)
        if handler.needs_member:
            issues, skipped = split_items(ids, request.user, slug, needs_member=True)
        planned, unplanned = plan_items(handler, issues)
        skipped += unplanned
        if is_preview:
            return Response({"preview": preview_data(handler, planned, skipped, request.user)})
        if not planned:
            self.refuse_all(skipped)
        handler.check_request(planned)
        change = start_bulk_change(
            workspace=Workspace.objects.get(slug=slug),
            actor=request.user,
            kind=kind,
            request={**cleaned, "origin": base_host(request=request, is_app=True)},
            issues=[issue for issue, _ in planned],
            skipped=skipped,
        )
        is_waiting = change.state == BulkChangeState.WAITING
        return Response(
            {"change": change_data(change, request.user)},
            status=status.HTTP_202_ACCEPTED if is_waiting else status.HTTP_201_CREATED,
        )

    def refuse_all(self, skipped):
        raise BulkError("None of these work items can be changed.", skipped=skipped_data(skipped, self.request.user))


class BulkChangeEndpoint(BulkChangeBaseView):
    """How far a change is. Only for whoever made it."""

    def get_change(self, slug, change_id):
        changes = BulkChange.objects.select_related("workspace")
        return changes.get(pk=change_id, workspace__slug=slug, actor=self.request.user)

    @allow_permission(TEAM, level="WORKSPACE")
    def get(self, request, slug, change_id):
        change = settle(self.get_change(slug, change_id))
        return Response({"change": change_data(change, request.user)})


class BulkChangeUndoEndpoint(BulkChangeEndpoint):
    http_method_names = ["post", "options"]

    @allow_permission(TEAM, level="WORKSPACE")
    def post(self, request, slug, change_id):
        change = undo_bulk_change(self.get_change(slug, change_id), actor=request.user)
        is_running = change.state == BulkChangeState.UNDOING
        return Response(
            {"change": change_data(change, request.user)},
            status=status.HTTP_202_ACCEPTED if is_running else status.HTTP_200_OK,
        )
