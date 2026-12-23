# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""The plan of whoever asks. Nobody else's can be asked for here."""

# Third party imports
from rest_framework import serializers
from rest_framework.response import Response

# Module imports
from plane.app.permissions import allow_permission
from plane.app.views.planning.base import DAY_NEEDED, TEAM, DayField, PlanBaseView, checked
from plane.utils.planning.own import own_plan_data


class FirstDaySerializer(serializers.Serializer):
    first = DayField(DAY_NEEDED)


class MyPlanEndpoint(PlanBaseView):
    @allow_permission(TEAM, level="WORKSPACE")
    def get(self, request, slug):
        first = checked(FirstDaySerializer(data=request.query_params))["first"]
        return Response(own_plan_data(self.access(request, slug), first))
