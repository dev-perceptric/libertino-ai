# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Settings > Modules: what the workspace uses."""

# Third party imports
from rest_framework.response import Response

# Module imports
from plane.app.permissions import ROLE, allow_permission
from plane.app.views.base import BaseAPIView
from plane.db.models import Workspace
from plane.utils import modules
from plane.utils.api import body, refuse


def switches_data(slug, changed=()):
    on = modules.modules_on(slug)
    return {
        "modules": [
            {
                "key": key,
                "is_on": key in on,
                "can_switch": key != "projects",
                "needs": modules.NEEDS.get(key),
                "needed_by": [other for other in modules.needed_by(key) if other in modules.AVAILABLE],
            }
            for key in modules.AVAILABLE
        ],
        "changed": [key for key in modules.MODULES if key in changed],
    }


class ModuleSwitchesEndpoint(BaseAPIView):
    @allow_permission([ROLE.ADMIN, ROLE.MEMBER], level="WORKSPACE")
    def get(self, request, slug):
        return Response(switches_data(slug))

    @allow_permission([ROLE.ADMIN], level="WORKSPACE")
    def patch(self, request, slug):
        key, is_on = body(request).get("key"), body(request).get("is_on")
        if key not in modules.AVAILABLE:
            return refuse("There's no module with that name here.")
        if not isinstance(is_on, bool):
            return refuse("Say whether the module is on or off.")
        if key == "projects" and not is_on:
            return refuse("Projects can't be turned off. Everything else builds on it.")
        workspace = Workspace.objects.get(slug=slug)
        changed = modules.turn_on(workspace, key) if is_on else modules.turn_off(workspace, key)
        return Response(switches_data(slug, changed))
