# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""When weeks start, and when people hear that hours are missing."""

# Django imports
from django.db import transaction

# Third party imports
from rest_framework import serializers
from rest_framework.response import Response

# Module imports
from plane.app.permissions import ROLE, allow_permission
from plane.app.views.time_weeks.week import WeekBaseView
from plane.db.models import TimeSettings
from plane.utils.activity import changes_between, record_activity
from plane.utils.time_errors import refuse, valid
from plane.utils.time_locks import approval_is_on
from plane.utils.time_weeks import hours_are_set, settings_of, start_weeks_on, was_sent

DAYS = ("Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday")


class SettingsSerializer(serializers.Serializer):
    # Sunday is 0
    week_starts_on = serializers.IntegerField(min_value=0, max_value=6, required=False)
    # Empty: no reminders about missing hours
    reminder_weekday = serializers.IntegerField(min_value=0, max_value=6, required=False, allow_null=True)
    reminder_time = serializers.TimeField(required=False)

    def validate_reminder_time(self, value):
        """The task that sends them looks every fifteen minutes, see ``plane.bgtasks.time_task``."""
        if value.minute % 15 or value.second or value.microsecond:
            raise serializers.ValidationError("Pick a quarter of an hour, such as 9:00 or 9:15.")
        return value


def values_of(settings):
    return {
        "week_starts_on": settings.week_starts_on,
        "reminder_weekday": settings.reminder_weekday,
        "reminder_time": f"{settings.reminder_time:%H:%M}",
    }


class TimeSettingsEndpoint(WeekBaseView):
    def answer(self):
        workspace = self.workspace
        return Response(
            {
                **values_of(settings_of(workspace)),
                "can_change_week_start": not was_sent(workspace),
                "timezone": workspace.timezone,
                # Without working hours there's nothing to compare anyone's time with
                "hours_are_set": any(hours_are_set(workspace, list(self.team.members)).values()),
                "approval_is_on": approval_is_on(workspace.id),
            }
        )

    @allow_permission([ROLE.ADMIN], level="WORKSPACE")
    def get(self, request, slug):
        return self.answer()

    @allow_permission([ROLE.ADMIN], level="WORKSPACE")
    def patch(self, request, slug):
        data = valid(SettingsSerializer, request.data)
        with transaction.atomic():
            TimeSettings.objects.get_or_create(workspace=self.workspace)
            settings = TimeSettings.objects.select_for_update().get(workspace=self.workspace)
            before = values_of(settings)
            starts_on = data.pop("week_starts_on", settings.week_starts_on)
            if starts_on != settings.week_starts_on:
                if was_sent(self.workspace):
                    day = DAYS[settings.week_starts_on]
                    refuse(f"Someone has already sent a week, so weeks keep starting on {day}.", field="week_starts_on")
                start_weeks_on(settings, starts_on)
            for field, value in data.items():
                setattr(settings, field, value)
            settings.save()
            changes = changes_between(before, values_of(settings))
            record_activity(settings, "updated", actor=request.user, changes=changes)
        return self.answer()
