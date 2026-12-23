# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Time from a timer that was stopped before anyone said what it was for. Only its owner sees it."""

# Django imports
from django.db import transaction

# Third party imports
from rest_framework import status
from rest_framework.response import Response

# Module imports
from plane.app.permissions import allow_permission
from plane.app.views.base import BaseAPIView
from plane.app.views.time_tracking import TEAM, DaySerializer, EntrySerializer, make_entry, saved_entry
from plane.db.models import EntrySource, TimeEntry, Timer
from plane.utils.api import asked_page
from plane.utils.modules import NeedsModule
from plane.utils.time_tracking import unfinished_timers, work_item_label


def unfinished_data(timer):
    issue = timer.issue if timer.issue and timer.issue.deleted_at is None else None
    return {
        "id": str(timer.id),
        "minutes": timer.seconds // 60,
        "day": timer.day,
        "note": timer.note,
        "project_id": str(timer.project_id) if timer.project_id else None,
        "issue_id": str(issue.id) if issue else None,
        "work_item": work_item_label(issue) if issue else None,
    }


class UnfinishedTimeEndpoint(NeedsModule, BaseAPIView):
    module = "time"

    @allow_permission(TEAM, level="WORKSPACE")
    def get(self, request, slug):
        timers = unfinished_timers(request.user, slug).select_related("issue__project")
        page = timers.order_by("-stopped_at", "id")[asked_page(request)]
        return Response({"results": [unfinished_data(timer) for timer in page], "total": timers.count()})


class OneUnfinishedTimeEndpoint(NeedsModule, BaseAPIView):
    module = "time"

    @allow_permission(TEAM, level="WORKSPACE")
    def post(self, request, slug, timer_id):
        """Save it as time. The time gets the id of the timer, so asking twice saves it once."""
        serializer = EntrySerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        data = serializer.validated_data
        with transaction.atomic():
            timer = self.timers(slug).select_for_update(of=("self",)).filter(pk=timer_id).first()
            if timer:
                data.setdefault("note", timer.note)
                if not {"project_id", "issue_id"} & set(data):
                    issue = timer.issue if timer.issue and timer.issue.deleted_at is None else None
                    work = {"project_id": timer.project_id, "issue_id": issue and issue.id}
                    data.update({key: value for key, value in work.items() if value})
            elif not TimeEntry.objects.filter(pk=timer_id, workspace__slug=slug, created_by=request.user).exists():
                raise Timer.DoesNotExist
            entry_id, is_new = make_entry(request.user, slug, data, entry_id=timer_id, source=EntrySource.TIMER)
            if timer:
                timer.delete()
        return Response(
            saved_entry(entry_id, request.user, slug, DaySerializer.read(request)),
            status=status.HTTP_201_CREATED if is_new else status.HTTP_200_OK,
        )

    @allow_permission(TEAM, level="WORKSPACE")
    def delete(self, request, slug, timer_id):
        """Throw it away."""
        self.timers(slug).get(pk=timer_id).delete()
        return Response(status=status.HTTP_204_NO_CONTENT)

    def timers(self, slug):
        return unfinished_timers(self.request.user, slug).select_related("issue__project", "project")
