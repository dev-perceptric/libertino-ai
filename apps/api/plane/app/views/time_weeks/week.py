# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""One person's week."""

# Django imports
from django.utils.functional import cached_property

# Third party imports
from rest_framework import serializers
from rest_framework.exceptions import PermissionDenied
from rest_framework.response import Response

# Module imports
from plane.app.permissions import ROLE, allow_permission
from plane.app.views.base import BaseAPIView
from plane.app.views.time_tracking import TEAM
from plane.db.models import User, Workspace, WorkspaceMember
from plane.utils.api import person_data
from plane.utils.approvals import Approvers, today_of
from plane.utils.modules import NeedsModule
from plane.utils.time_weeks import grid, week_of


class WeekQuerySerializer(serializers.Serializer):
    # Any day of the week. Left out: this week
    day = serializers.DateField(required=False)
    # Left out: the reader's own
    user_id = serializers.UUIDField(required=False)


class WeekBaseView(NeedsModule, BaseAPIView):
    module = "time"

    @cached_property
    def workspace(self):
        return Workspace.objects.get(slug=self.kwargs["slug"])

    @cached_property
    def team(self):
        return Approvers(self.workspace)

    @property
    def is_admin(self):
        member = self.team.members.get(self.request.user.id)
        return member is not None and member.role == ROLE.ADMIN.value

    def person(self, user_id):
        """Whose week it is: their own, anyone's for an admin, and that of someone they manage."""
        reader = self.request.user
        if user_id is None or user_id == reader.id:
            return reader
        # Someone who left keeps their weeks
        members = WorkspaceMember.objects.filter(workspace=self.workspace, role__gte=ROLE.MEMBER.value)
        person = User.objects.get(id__in=members.filter(member_id=user_id).values("member_id"))
        if not self.is_admin and not self.team.manages(reader, person.id):
            raise PermissionDenied("You can only see your own week and those of people you manage.")
        return person


class WeekEndpoint(WeekBaseView):
    @allow_permission(TEAM, level="WORKSPACE")
    def get(self, request, slug):
        serializer = WeekQuerySerializer(data=request.query_params)
        serializer.is_valid(raise_exception=True)
        query = serializer.validated_data
        person = self.person(query.get("user_id"))
        first_day, _ = week_of(query.get("day") or today_of(person), self.workspace)
        return Response(grid(person, self.workspace, first_day, request.user, is_admin=self.is_admin))


class WeekPeopleEndpoint(WeekBaseView):
    """Whose weeks this person can look at, next to their own."""

    @allow_permission(TEAM, level="WORKSPACE")
    def get(self, request, slug):
        others = [row.member for row in self.team.members.values() if row.member_id != request.user.id]
        shown = others if self.is_admin else [person for person in others if self.team.manages(request.user, person.id)]
        people = sorted((person_data(person) for person in shown), key=lambda person: person["name"].casefold())
        return Response({"results": people, "total": len(people)})
