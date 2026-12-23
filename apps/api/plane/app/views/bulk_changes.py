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
from plane.db.models import BulkChange, BulkChangeState, Workspace
from plane.utils.bulk_changes import (
    HANDLERS,
    BulkError,
    change_data,
    clean_ids,
    clean_request,
    current_change,
    handler_for,
    plan_items,
    settle,
    skipped_data,
    split_items,
    start_bulk_change,
)
from plane.utils.host import base_host

TEAM = [ROLE.ADMIN, ROLE.MEMBER]


class BulkChangeBaseView(BaseAPIView):
    def handle_exception(self, exc):
        if isinstance(exc, BulkError):
            return Response(exc.payload, status=exc.status)
        return super().handle_exception(exc)

    def respond(self, change):
        is_done = change.state not in (BulkChangeState.WAITING, BulkChangeState.UNDOING)
        return Response(
            {"change": change_data(change, self.request.user)},
            status=status.HTTP_201_CREATED if is_done else status.HTTP_202_ACCEPTED,
        )


class BulkChangesEndpoint(BulkChangeBaseView):
    @allow_permission(TEAM, level="WORKSPACE")
    def get(self, request, slug):
        change = current_change(request.user, slug)
        return Response({"change": change_data(change, request.user) if change else None})

    @allow_permission(TEAM, level="WORKSPACE")
    def post(self, request, slug):
        kind = request.data.get("kind")
        if not isinstance(kind, str) or kind not in HANDLERS:
            raise BulkError("Pick what you'd like to change.")
        ids = clean_ids(request.data.get("issue_ids"))
        issues, skipped = split_items(ids, request.user, slug)
        if not issues:
            self.refuse_all(skipped)
        cleaned = clean_request(kind, request.data, issues, request.user, slug)
        handler = handler_for(kind, cleaned, request.user)
        if handler.needs_member:
            issues, skipped = split_items(ids, request.user, slug, needs_member=True)
        planned, unplanned = plan_items(handler, issues)
        skipped += unplanned
        if not planned:
            self.refuse_all(skipped)
        change = start_bulk_change(
            workspace=Workspace.objects.get(slug=slug),
            actor=request.user,
            kind=kind,
            request={**cleaned, "origin": base_host(request=request, is_app=True)},
            issues=[issue for issue, _ in planned],
            skipped=skipped,
        )
        return self.respond(change)

    def refuse_all(self, skipped):
        raise BulkError("None of these work items can be changed.", skipped=skipped_data(skipped, self.request.user))


class BulkChangeEndpoint(BulkChangeBaseView):
    @allow_permission(TEAM, level="WORKSPACE")
    def get(self, request, slug, change_id):
        change = BulkChange.objects.select_related("workspace").get(
            pk=change_id, workspace__slug=slug, actor=request.user
        )
        return Response({"change": change_data(settle(change), request.user)})
