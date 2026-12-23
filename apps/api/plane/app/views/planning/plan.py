# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""The plan itself."""

# Third party imports
from rest_framework.response import Response

# Module imports
from plane.app.permissions import allow_permission
from plane.app.views.planning.base import TEAM, PlanBaseView
from plane.utils.planning.board import plan_data


class PlanEndpoint(PlanBaseView):
    @allow_permission(TEAM, level="WORKSPACE")
    def get(self, request, slug):
        first, days = self.span(request)
        return Response(plan_data(self.access(request, slug), first, days))
