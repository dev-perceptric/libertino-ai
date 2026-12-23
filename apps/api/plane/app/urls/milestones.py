# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

from django.urls import path

from plane.app.views.milestones import MilestoneEndpoint, MilestonesEndpoint
from plane.app.views.portal.milestones import PortalMilestonesEndpoint

MILESTONES = "workspaces/<str:slug>/projects/<uuid:project_id>/milestones/"

urlpatterns = [
    path(MILESTONES, MilestonesEndpoint.as_view(), name="milestones"),
    path(f"{MILESTONES}<uuid:milestone_id>/", MilestoneEndpoint.as_view(), name="milestone"),
    path("portal/<str:slug>/milestones/", PortalMilestonesEndpoint.as_view(), name="portal-milestones"),
]
