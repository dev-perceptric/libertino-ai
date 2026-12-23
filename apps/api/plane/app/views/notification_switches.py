# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Which messages about new kinds of records someone wants, in one workspace."""

# Third party imports
from rest_framework import serializers
from rest_framework.response import Response

# Module imports
from plane.app.permissions import ROLE, allow_permission
from plane.app.views.base import BaseAPIView
from plane.db.models import NotificationSwitch, Workspace
from plane.utils import notify
from plane.utils.api import body, refuse
from plane.utils.modules import modules_on


class SwitchSerializer(serializers.Serializer):
    in_app = serializers.BooleanField(required=False)
    email = serializers.BooleanField(required=False)


def notifying(slug):
    on = modules_on(slug)
    return [key for key in notify.NOTIFYING if key == notify.WORKSPACE or key in on]


def switches_data(user, slug):
    rows = {row.module: row for row in NotificationSwitch.objects.filter(workspace__slug=slug, user=user)}
    default = NotificationSwitch()
    return {
        "switches": [
            {"module": key, "in_app": rows.get(key, default).in_app, "email": rows.get(key, default).email}
            for key in notifying(slug)
        ]
    }


class NotificationSwitchesEndpoint(BaseAPIView):
    """Always the caller's own."""

    @allow_permission([ROLE.ADMIN, ROLE.MEMBER], level="WORKSPACE")
    def get(self, request, slug):
        return Response(switches_data(request.user, slug))

    @allow_permission([ROLE.ADMIN, ROLE.MEMBER], level="WORKSPACE")
    def patch(self, request, slug):
        module = body(request).get("module")
        if module not in notifying(slug):
            return refuse("There are no notifications with that name.")
        serializer = SwitchSerializer(data=request.data)
        if not serializer.is_valid() or not serializer.validated_data:
            return refuse("Say whether you want these in the app and by email.")
        NotificationSwitch.objects.update_or_create(
            workspace=Workspace.objects.get(slug=slug),
            user=request.user,
            module=module,
            defaults=serializer.validated_data,
        )
        return Response(switches_data(request.user, slug))
