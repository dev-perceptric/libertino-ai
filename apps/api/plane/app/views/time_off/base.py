# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""What all views of time off share."""

# Python imports
from datetime import date
from decimal import Decimal

# Django imports
from django.utils.functional import cached_property

# Third party imports
from rest_framework import serializers, status

# Module imports
from plane.app.permissions import ROLE
from plane.app.views.base import BaseAPIView
from plane.db.models import TimeOffSettings, User, Workspace, WorkspaceMember
from plane.utils.api import refuse
from plane.utils.approvals import ApprovalError
from plane.utils.client_portal import person_name
from plane.utils.modules import NeedsModule
from plane.utils.time_off.access import Reader
from plane.utils.time_off.kinds import set_up
from plane.utils.time_off.requests import NO_KIND, TimeOffError

NOT_ON_THE_TEAM = "Pick someone from your team."
NO_NUMBER = "Fill in a number from 0 to 999."
FOR_ADMINS = "Only admins can do this."


def number(value: Decimal | None) -> float | None:
    """Days and hours as the app gets them."""
    return None if value is None else round(float(value), 2)


def year_data(year) -> dict[str, date]:
    return {"first_day": year.first_day, "last_day": year.last_day}


def for_all(text, *more):
    """The same text for whatever is wrong with a field."""
    return {key: text for key in ("required", "null", "invalid", "blank", *more)}


class NumberField(serializers.DecimalField):
    """Days or hours per year."""

    def __init__(self, **kwargs):
        texts = for_all(NO_NUMBER, "max_digits", "max_whole_digits", "max_decimal_places", "max_string_length")
        texts |= {"min_value": NO_NUMBER, "max_value": NO_NUMBER}
        super().__init__(max_digits=6, decimal_places=2, min_value=0, max_value=999, error_messages=texts, **kwargs)


class TimeOffBaseView(NeedsModule, BaseAPIView):
    module = "time_off"

    @cached_property
    def workspace(self) -> Workspace:
        return Workspace.objects.get(slug=self.kwargs["slug"])

    @cached_property
    def time_off_settings(self) -> TimeOffSettings:
        """Made on the first look, together with the four kinds."""
        return set_up(self.workspace)

    @cached_property
    def reader(self) -> Reader:
        return Reader(self.request.user, self.kwargs["slug"])

    def asks(self, person: User) -> list[str]:
        """The names of who answers this person. Empty for the only admin, who asks nobody."""
        users = self.reader.team.of(person)
        return [] if users == [person] else [person_name(user) for user in users]

    def team(self, slug):
        rows = WorkspaceMember.objects.filter(
            workspace__slug=slug,
            role__gte=ROLE.MEMBER.value,
            is_active=True,
            member__is_active=True,
            member__is_bot=False,
        )
        return rows.select_related("member__avatar_asset")

    def handle_exception(self, exc):
        if isinstance(exc, (TimeOffError, ApprovalError)):
            return refuse(exc.message, exc.status)
        return super().handle_exception(exc)

    @staticmethod
    def no_kind():
        return refuse(NO_KIND, status.HTTP_404_NOT_FOUND)

    @staticmethod
    def not_on_the_team():
        return refuse(NOT_ON_THE_TEAM, status.HTTP_404_NOT_FOUND)

    @staticmethod
    def for_admins():
        return refuse(FOR_ADMINS, status.HTTP_403_FORBIDDEN)
