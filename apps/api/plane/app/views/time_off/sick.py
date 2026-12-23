# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Your own sick days, with one button. It's always about whoever asks."""

# Third party imports
from rest_framework import serializers, status
from rest_framework.response import Response

# Module imports
from plane.app.permissions import ROLE, allow_permission
from plane.app.views.time_off.base import for_all
from plane.app.views.time_off.requests import RequestBaseView, request_data
from plane.utils.api import body, first_error, refuse
from plane.utils.time_off.requests import call_in_sick, end_sick, sick_now


class EndSerializer(serializers.Serializer):
    last_day = serializers.DateField(error_messages=for_all("Pick your last sick day.", "datetime"))
    last_is_half = serializers.BooleanField(default=False, error_messages=for_all("Say if it's half a day."))


class TimeOffSickEndpoint(RequestBaseView):
    def data(self, row):
        return request_data(self.get_row(row.id), self.reader)

    @allow_permission([ROLE.ADMIN, ROLE.MEMBER], level="WORKSPACE")
    def get(self, request, slug):
        row = sick_now(request.user, self.workspace)
        return Response({"request": self.data(row) if row else None})

    @allow_permission([ROLE.ADMIN, ROLE.MEMBER], level="WORKSPACE")
    def post(self, request, slug):
        return Response(self.data(call_in_sick(request.user, self.workspace)), status=status.HTTP_201_CREATED)

    @allow_permission([ROLE.ADMIN, ROLE.MEMBER], level="WORKSPACE")
    def patch(self, request, slug):
        """Say which day was, or will be, the last one."""
        serializer = EndSerializer(data=body(request))
        if not serializer.is_valid():
            return refuse(first_error(serializer))
        return Response(self.data(end_sick(request.user, self.workspace, **serializer.validated_data)))
