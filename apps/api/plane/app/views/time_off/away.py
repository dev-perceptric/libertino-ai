# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Who's away, for everyone on the team."""

# Python imports
from datetime import timedelta

# Third party imports
from rest_framework import serializers
from rest_framework.response import Response

# Module imports
from plane.app.permissions import ROLE, allow_permission
from plane.app.views.time_off.base import TimeOffBaseView, for_all
from plane.utils.api import first_error, refuse
from plane.utils.approvals import today_of
from plane.utils.time_off.away import who_is_away

MOST_DAYS = 200
TWO_WEEKS = timedelta(days=13)
DAY = for_all("Pick the days.", "datetime")


class DaysSerializer(serializers.Serializer):
    first = serializers.DateField(required=False, error_messages=DAY)
    last = serializers.DateField(required=False, error_messages=DAY)

    def validate(self, data):
        first = data.get("first") or self.context["today"]
        if not 2000 <= first.year < 2100:
            raise serializers.ValidationError("Pick days from this century.")
        last = data.get("last") or first + TWO_WEEKS
        if last < first:
            raise serializers.ValidationError("The last day can't be before the first.")
        if (last - first).days >= MOST_DAYS:
            raise serializers.ValidationError(f"Ask for up to {MOST_DAYS} days at a time.")
        return {"first": first, "last": last}


class TimeOffAwayEndpoint(TimeOffBaseView):
    @allow_permission([ROLE.ADMIN, ROLE.MEMBER], level="WORKSPACE")
    def get(self, request, slug):
        """Today and two weeks, unless ``first`` and ``last`` say otherwise."""
        today = today_of(request.user)
        serializer = DaysSerializer(data=request.query_params, context={"today": today})
        if not serializer.is_valid():
            return refuse(first_error(serializer))
        people = who_is_away(self.workspace, self.reader, **serializer.validated_data)
        return Response({"today": today, "people": people})
