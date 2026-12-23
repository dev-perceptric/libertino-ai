# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Milestones as a client sees them."""

# Third party imports
from rest_framework.response import Response

# Module imports
from plane.app.views.plain_errors import PlainErrors
from plane.app.views.portal.client import PortalBaseView
from plane.utils.milestones import portal_milestones_data


class PortalMilestonesEndpoint(PlainErrors, PortalBaseView):
    def get(self, request, slug):
        return Response({"projects": portal_milestones_data([company.id for company in self.companies])})
