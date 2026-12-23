# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Working hours of the workspace and of each person, with the date they start."""

# Python imports
from datetime import date

# Django imports
from django.db import transaction
from django.db.models import Q
from django.utils import timezone

# Third party imports
from rest_framework import serializers, status
from rest_framework.response import Response

# Module imports
from plane.app.permissions import ROLE, allow_permission
from plane.app.views.base import BaseAPIView
from plane.app.views.holidays import team_ids
from plane.db.models import (
    HolidayCalendar,
    RecordActivity,
    User,
    WorkingHours,
    WorkingHoursState,
    Workspace,
    WorkspaceMember,
)
from plane.utils.activity import changes_between, record_activity
from plane.utils.api import body, first_error, person_data, refuse
from plane.utils.approvals import Approvers, today_of
from plane.utils.client_portal import person_name
from plane.utils.notify import WORKSPACE, notify
from plane.utils.time_tracking import is_workspace_admin
from plane.utils.working_time import NORMAL_WEEK, WorkCalendar

NOT_ON_THE_TEAM = "Pick someone from your team."
NO_CALENDAR = "Pick a calendar from this workspace."
START = {key: "Pick the day these hours start." for key in ("required", "null", "invalid", "datetime")}


class MinutesField(serializers.Field):
    """Null: the same as everyone."""

    default_error_messages = {
        "days": "Fill in 7 days, or 14 for a two-week pattern.",
        "minutes": "A day has at most 24 hours.",
    }

    def __init__(self, **kwargs):
        days = self.default_error_messages["days"]
        super().__init__(error_messages={"required": days}, allow_null=True, **kwargs)

    def to_internal_value(self, data):
        if not isinstance(data, list) or len(data) not in (7, 14):
            self.fail("days")
        # True is an int as well
        if not all(type(minutes) is int and 0 <= minutes <= 24 * 60 for minutes in data):
            self.fail("minutes")
        return data

    def to_representation(self, value):
        return value


class WorkingHoursSerializer(serializers.Serializer):
    # Left out: your own. Null: the workspace's
    user_id = serializers.UUIDField(required=False, allow_null=True, error_messages={"invalid": NOT_ON_THE_TEAM})
    starts_on = serializers.DateField(error_messages=START)
    minutes = MinutesField()
    calendar_id = serializers.UUIDField(
        required=False, allow_null=True, default=None, error_messages={"invalid": NO_CALENDAR}
    )

    def validate_starts_on(self, value):
        if not 2000 <= value.year < 2100:
            raise serializers.ValidationError(START["invalid"])
        return value

    def validate(self, data):
        # Everyone's hours can't be the same as everyone's
        if data["minutes"] is None and data.get("user_id", True) is None:
            raise serializers.ValidationError(MinutesField.default_error_messages["days"])
        return data


def history_values(row):
    """Hours as their history shows them."""
    return {
        "minutes": row.minutes,
        "calendar": {"id": str(row.calendar.id), "name": row.calendar.name} if row.calendar else None,
    }


def hours_data(row, **extra):
    return {
        "id": str(row.id),
        "starts_on": row.starts_on,
        "minutes": row.minutes,
        "calendar_id": str(row.calendar_id) if row.calendar_id else None,
        "state": row.state,
        "by": person_name(row.confirmed_by) if row.confirmed_by else None,
        **extra,
    }


def current_data(row, calendar_row):
    return {
        "minutes": row.minutes if row else NORMAL_WEEK,
        "calendar_id": str(calendar_row.calendar_id) if calendar_row and calendar_row.calendar_id else None,
    }


def corrected_ids(rows):
    """Hours that were overwritten since they were made. Their history says what they were."""
    changed = RecordActivity.objects.filter(
        record_type=WorkingHours.RECORD_TYPE, record_id__in=[row.id for row in rows]
    ).exclude(field="")
    return set(changed.values_list("record_id", flat=True))


def next_holiday(hours, user_id, days):
    for day in days:
        if holiday := hours.holiday_row(user_id, day):
            return {"date": holiday.date, "name": holiday.name, "is_half_day": holiday.is_half_day}
    return None


def tell(receivers, workspace, row, text, actor, params, email):
    notify(
        receivers,
        workspace=workspace,
        module=WORKSPACE,
        record=row,
        text_key=f"working_hours.notify.{text}",
        params=params,
        url=f"/{workspace.slug}/settings/working-hours/",
        actor=actor,
        email={**email, "heading": email["subject"], "button": "Open working hours"},
    )


class WorkingHoursEndpoint(BaseAPIView):
    @allow_permission([ROLE.ADMIN, ROLE.MEMBER], level="WORKSPACE")
    def get(self, request, slug):
        workspace, today = Workspace.objects.get(slug=slug), today_of(request.user)
        can_edit = is_workspace_admin(request.user, slug)
        ids = team_ids(slug) if can_edit else [request.user.id]
        hours = WorkCalendar(workspace, ids, today, date(today.year + 1, 12, 31), absences=False)
        found = list(
            WorkingHours.objects.filter(Q(user_id__in=ids) | Q(user=None), workspace=workspace)
            .select_related("confirmed_by")
            .order_by("-starts_on")
        )
        rows, corrected = {}, corrected_ids(found)
        for row in found:
            rows.setdefault((row.user_id, row.state), []).append(row)

        def changes(user_id):
            confirmed = rows.get((user_id, WorkingHoursState.CONFIRMED), [])
            return [hours_data(row, is_corrected=row.id in corrected) for row in confirmed]

        def person(user):
            row = hours.row(user.id, today)
            suggested = rows.get((user.id, WorkingHoursState.SUGGESTED))
            about = person_data(user)
            return {
                "user_id": about.pop("id"),
                **about,
                **current_data(row, hours.calendar_row(user.id, today)),
                "is_own": bool(row and row.user_id),
                "next_holiday": next_holiday(hours, user.id, hours.holiday_dates),
                "changes": changes(user.id),
                "suggestion": hours_data(suggested[0]) if suggested else None,
            }

        people = [person(user) for user in User.objects.filter(id__in=ids).select_related("avatar_asset")]
        shared = rows.get((None, WorkingHoursState.CONFIRMED), [])
        shared_today = next((row for row in shared if row.starts_on <= today), None)
        return Response(
            {
                "can_edit": can_edit,
                "calendars": [
                    {"id": str(row.id), "name": row.name, "is_default": row.is_default}
                    for row in HolidayCalendar.objects.filter(workspace=workspace).order_by("-is_default", "name")
                ],
                "workspace": {
                    **current_data(shared_today, shared_today),
                    "changes": changes(None),
                },
                "people": sorted(people, key=lambda row: row["name"].lower()),
            }
        )

    @allow_permission([ROLE.ADMIN, ROLE.MEMBER], level="WORKSPACE")
    def post(self, request, slug):
        """An admin's hours count at once. A member's are a suggestion, and replace their open one."""
        serializer = WorkingHoursSerializer(data=body(request))
        if not serializer.is_valid():
            return refuse(first_error(serializer))
        data = serializer.validated_data
        user_id, is_admin = data.pop("user_id", request.user.id), is_workspace_admin(request.user, slug)
        if user_id != request.user.id and not is_admin:
            return refuse("You can only suggest your own hours.", status.HTTP_403_FORBIDDEN)
        if user_id and user_id not in team_ids(slug):
            return refuse(NOT_ON_THE_TEAM)
        calendar_id = data["calendar_id"]
        if calendar_id and not HolidayCalendar.objects.filter(workspace__slug=slug, pk=calendar_id).exists():
            return refuse(NO_CALENDAR)

        workspace = Workspace.objects.get(slug=slug)
        with transaction.atomic():
            if is_admin:
                values = {**data, "confirmed_by": request.user}
                row, is_new = WorkingHours.objects.select_for_update().get_or_create(
                    workspace=workspace,
                    user_id=user_id,
                    starts_on=values.pop("starts_on"),
                    state=WorkingHoursState.CONFIRMED,
                    defaults=values,
                )
                before = history_values(row)
                for field, value in values.items():
                    setattr(row, field, value)
                row.save()
                changes = changes_between(before, history_values(row))
                record_activity(row, "created" if is_new else "updated", actor=request.user, changes=changes)
            else:
                # One suggestion at a time per person. A new row, so an admin can't confirm what they haven't seen
                WorkspaceMember.objects.select_for_update(no_key=True).get(
                    workspace=workspace, member_id=user_id, is_active=True
                )
                own = {"workspace": workspace, "user_id": user_id, "state": WorkingHoursState.SUGGESTED}
                for replaced in WorkingHours.objects.filter(**own):
                    record_activity(replaced, "deleted", actor=request.user)
                    replaced.delete()
                row = WorkingHours.objects.create(**own, **data)
                record_activity(row, "created", actor=request.user)
                name = person_name(request.user)
                tell(
                    Approvers(workspace).admins,
                    workspace,
                    row,
                    "suggested",
                    request.user,
                    {"name": name, "date": row.starts_on.isoformat()},
                    {
                        "subject": f"{name} suggested new working hours",
                        "body": f"Have a look, and confirm them if they're right. This is about {workspace.name}.",
                    },
                )
        return Response(hours_data(row), status=status.HTTP_201_CREATED)


class WorkingHoursBaseView(BaseAPIView):
    def find(self, slug, pk):
        """The row, locked: two admins can answer a suggestion at the same moment.

        ``confirmed_by`` isn't joined, because the second one would get the empty join from before.
        """
        rows = WorkingHours.objects.select_for_update(of=("self",)).select_related("workspace", "user")
        return rows.filter(workspace__slug=slug, pk=pk).first()

    @staticmethod
    def not_found():
        return refuse("These hours aren't there anymore.", status.HTTP_404_NOT_FOUND)


class WorkingHoursConfirmEndpoint(WorkingHoursBaseView):
    @allow_permission([ROLE.ADMIN], level="WORKSPACE")
    @transaction.atomic
    def post(self, request, slug, pk):
        row = self.find(slug, pk)
        if row is None:
            return self.not_found()
        if row.state == WorkingHoursState.CONFIRMED:
            name = person_name(row.confirmed_by) if row.confirmed_by else "Someone"
            return refuse(f"{name} already confirmed these hours.", status.HTTP_409_CONFLICT)
        changes = []
        for replaced in WorkingHours.objects.filter(
            workspace=row.workspace,
            user=row.user,
            starts_on=row.starts_on,
            state=WorkingHoursState.CONFIRMED,
        ):
            changes = changes_between(history_values(replaced), history_values(row))
            record_activity(replaced, "deleted", actor=request.user)
            WorkingHours.objects.filter(pk=replaced.pk).update(deleted_at=timezone.now())
        record_activity(row, "approved", actor=request.user, changes=changes)
        row.state = WorkingHoursState.CONFIRMED
        row.confirmed_by = request.user
        row.save()
        tell(
            [row.user],
            row.workspace,
            row,
            "confirmed",
            request.user,
            {"name": person_name(request.user), "date": row.starts_on.isoformat()},
            {
                "subject": "Your working hours are confirmed",
                "body": f"{person_name(request.user)} confirmed the hours you suggested in {row.workspace.name}.",
            },
        )
        return Response(hours_data(row))


class WorkingHoursDetailEndpoint(WorkingHoursBaseView):
    @allow_permission([ROLE.ADMIN, ROLE.MEMBER], level="WORKSPACE")
    @transaction.atomic
    def delete(self, request, slug, pk):
        """Decline or take back a suggestion, or drop hours that haven't started."""
        row, is_admin = self.find(slug, pk), is_workspace_admin(request.user, slug)
        if row is None or (row.user_id != request.user.id and not is_admin):
            return self.not_found()
        if row.state == WorkingHoursState.CONFIRMED:
            if not is_admin:
                return refuse("Only admins can delete confirmed hours.", status.HTTP_403_FORBIDDEN)
            if row.starts_on <= today_of(request.user):
                return refuse("These hours are already in use. Add new ones with their own start date.")
        record_activity(row, "deleted", actor=request.user)
        row.delete()
        if row.state == WorkingHoursState.SUGGESTED:
            tell(
                [row.user],
                row.workspace,
                row,
                "declined",
                request.user,
                {"name": person_name(request.user), "date": row.starts_on.isoformat()},
                {
                    "subject": "Your working hours stay as they are",
                    "body": f"{person_name(request.user)} kept your current hours in {row.workspace.name}.",
                },
            )
        return Response(status=status.HTTP_204_NO_CONTENT)
