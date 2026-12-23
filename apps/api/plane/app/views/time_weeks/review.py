# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Sending a week, and what the approver does with it."""

# Python imports
from collections import Counter
from datetime import timedelta

# Third party imports
from rest_framework import serializers
from rest_framework.exceptions import PermissionDenied
from rest_framework.response import Response

# Module imports
from plane.app.permissions import allow_permission
from plane.app.views.time_tracking import TEAM, EntrySaver, entry_data
from plane.app.views.time_weeks.week import WeekBaseView
from plane.db.models import ApprovalState, EntryApproval, TimeEntry, TimeWeek
from plane.utils.api import person_data
from plane.utils.approvals import ApprovalError
from plane.utils.modules import module_on
from plane.utils.time_approval import latest_approval, send, take_back
from plane.utils.time_changes import MAX_AT_ONCE
from plane.utils.time_errors import valid
from plane.utils.time_locks import locks_for
from plane.utils.time_review import (
    approve_unmarked,
    can_answer,
    decide_week,
    reopen_entry,
    reopen_week,
    send_back_from_budget,
)
from plane.utils.time_summary import Summaries
from plane.utils.time_tracking import team_project_ids

NOTE = {"max_length": 500, "allow_blank": True, "required": False, "default": ""}


class FirstDaySerializer(serializers.Serializer):
    # Any day of the week will do
    first_day = serializers.DateField()


class NoteSerializer(serializers.Serializer):
    note = serializers.CharField(**NOTE)


class SentBackSerializer(NoteSerializer):
    entry_id = serializers.UUIDField()


class DecideWeekSerializer(serializers.Serializer):
    # What the page said, so nobody approves hours they didn't see
    version = serializers.CharField(
        error_messages={key: "Reload the page, so you see the newest hours." for key in ("required", "null", "blank")}
    )
    # Nothing: approve all of it
    send_back = SentBackSerializer(many=True, required=False, default=list)


class SomeWeeksSerializer(serializers.Serializer):
    # Each week is looked at and decided on its own, which takes a moment. A page of the inbox has this many
    week_ids = serializers.ListField(child=serializers.UUIDField(), min_length=1, max_length=50)


class SendBackSerializer(NoteSerializer):
    entry_ids = serializers.ListField(child=serializers.UUIDField(), min_length=1, max_length=MAX_AT_ONCE)


class ReviewBaseView(WeekBaseView):
    def handle_exception(self, exc):
        if isinstance(exc, ApprovalError):
            return Response({"error": exc.message, "code": exc.code}, status=exc.status)
        return super().handle_exception(exc)

    def read(self, serializer_class):
        return valid(serializer_class, self.request.data)

    def get_week(self, week_id):
        return TimeWeek.objects.select_related("workspace", "user__avatar_asset").get(
            pk=week_id, workspace=self.workspace
        )

    def get_entry(self, entry_id):
        return TimeEntry.objects.select_related("workspace", "user").get(
            pk=entry_id, workspace=self.workspace, project__deleted_at__isnull=True
        )

    def respond(self, week):
        """A week as its approver reads it. It has no amounts."""
        week = self.get_week(week.id)
        reader = self.request.user
        summaries, saver = Summaries([week]), EntrySaver(reader, self.workspace.slug)
        summary, asked = summaries.of(week), latest_approval(week)
        can_answer_it = can_answer(self.team, reader, week.user)
        reachable = None if self.is_admin else team_project_ids(reader, self.workspace.slug)
        locks = locks_for(summary.entries, reader)
        minutes, by_day = Counter(), {}
        for entry in summary.entries:
            minutes[entry.date] += entry.minutes
            can_open = reachable is None or entry.project_id in reachable
            knows_name = can_open or entry.user_id != reader.id
            was = entry.sent_back_was
            if was and not knows_name:
                was = {**was, "work_item": entry.work_item}
            can_edit = self.is_admin or entry.project_id in saver.admin_of or (entry.user_id == reader.id and can_open)
            by_day.setdefault(entry.date, []).append(
                {
                    **entry_data(
                        entry,
                        summary.client_of(entry),
                        can_edit,
                        saver.can_bill(entry.project_id),
                        worth=False,
                        has_lines=saver.has_lines,
                        lock=locks.get(entry.id),
                        knows_name=knows_name,
                    ),
                    "project_name": entry.project.name,
                    "sent_back_note": entry.sent_back_note,
                    # Someone can approve hours in a project they aren't in, and can't open its work
                    "can_open": can_open,
                    # The line, the work item, the note and whether it's billed
                    "can_fix": can_answer_it and entry.approval == EntryApproval.WAITING,
                    "marks": summary.entry_marks.get(entry.id, []),
                    # How it was when it was sent back
                    "was": was,
                }
            )
        is_waiting = asked is not None and asked.state == ApprovalState.WAITING
        return Response(
            {
                "id": str(week.id),
                "person": person_data(week.user),
                "first_day": week.first_day,
                "last_day": week.first_day + timedelta(days=6),
                "state": week.state,
                "sent_at": week.sent_at,
                "version": summaries.version(week),
                "can_decide": is_waiting and can_answer_it,
                "can_reopen": can_answer_it
                and any(entry.approval == EntryApproval.APPROVED for entry in summary.entries),
                "total_minutes": summary.total,
                "billed_minutes": summary.billed,
                "billed_share": summary.share,
                "room_minutes": summary.room,
                "marks": summary.marks,
                "days": [{**day, "entries": by_day.get(day["date"], [])} for day in summary.days.data(minutes)],
            }
        )


class SendWeekEndpoint(ReviewBaseView):
    """Always the caller's own week."""

    act = staticmethod(send)

    @allow_permission(TEAM, level="WORKSPACE")
    def post(self, request, slug):
        week = self.act(request.user, self.workspace, self.read(FirstDaySerializer)["first_day"])
        return Response({"week_id": str(week.id), "state": week.state, "sent_at": week.sent_at})


class WithdrawWeekEndpoint(SendWeekEndpoint):
    act = staticmethod(take_back)


class OneWeekEndpoint(ReviewBaseView):
    @allow_permission(TEAM, level="WORKSPACE")
    def get(self, request, slug, week_id):
        week = self.get_week(week_id)
        # Their own, and otherwise only for who can answer it
        if week.user_id != request.user.id and not can_answer(self.team, request.user, week.user):
            raise PermissionDenied("You can only see your own week and those of people you manage.")
        return self.respond(week)


class DecideWeekEndpoint(ReviewBaseView):
    @allow_permission(TEAM, level="WORKSPACE")
    def post(self, request, slug, week_id):
        week, data = self.get_week(week_id), self.read(DecideWeekSerializer)
        notes = {row["entry_id"]: row["note"] for row in data["send_back"]}
        decide_week(week, by=request.user, version=data["version"], notes=notes, team=self.team)
        return self.respond(week)


class ApproveUnmarkedEndpoint(ReviewBaseView):
    @allow_permission(TEAM, level="WORKSPACE")
    def post(self, request, slug):
        week_ids = list(dict.fromkeys(self.read(SomeWeeksSerializer)["week_ids"]))
        weeks = TimeWeek.objects.filter(workspace=self.workspace, id__in=week_ids).select_related("workspace", "user")
        found = {week.id: week for week in weeks}
        approved, left_out = approve_unmarked(
            [found[week_id] for week_id in week_ids if week_id in found], by=request.user, team=self.team
        )
        gone = [
            {"week_id": str(week_id), "text": "It isn't there anymore."} for week_id in week_ids if week_id not in found
        ]
        return Response({"approved": approved, "left_out": [*left_out, *gone]})


class ReopenWeekEndpoint(ReviewBaseView):
    @allow_permission(TEAM, level="WORKSPACE")
    def post(self, request, slug, week_id):
        week, data = self.get_week(week_id), self.read(NoteSerializer)
        return Response(reopen_week(week, by=request.user, note=data["note"], team=self.team))


class ReopenEntryEndpoint(ReviewBaseView):
    @allow_permission(TEAM, level="WORKSPACE")
    def post(self, request, slug, entry_id):
        entry, data = self.get_entry(entry_id), self.read(NoteSerializer)
        reopen_entry(entry, by=request.user, note=data["note"], team=self.team)
        return Response({"approval": EntryApproval.SENT_BACK})


class SendBackEndpoint(ReviewBaseView):
    """For the owner of the budget these hours are on."""

    @allow_permission(TEAM, level="WORKSPACE")
    def post(self, request, slug):
        data = self.read(SendBackSerializer)
        if not module_on(slug, "budgets"):
            raise TimeEntry.DoesNotExist
        count = send_back_from_budget(
            data["entry_ids"], by=request.user, slug=slug, is_admin=self.is_admin, note=data["note"]
        )
        return Response({"sent_back": count})
