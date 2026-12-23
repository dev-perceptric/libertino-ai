# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""What the views of the plan share."""

# Third party imports
from rest_framework import serializers
from rest_framework.response import Response

# Module imports
from plane.app.permissions import ROLE
from plane.app.views.base import BaseAPIView
from plane.db.models import Workspace
from plane.utils.api import first_error
from plane.utils.modules import NeedsModule
from plane.utils.planning.access import PlanAccess
from plane.utils.planning.errors import BookingError

TEAM = [ROLE.ADMIN, ROLE.MEMBER]
MAX_DAYS = 27 * 7
DAY_NEEDED = "Pick a first day."
SPAN_ERROR = "Show between 1 and 189 days."


def day_errors(message):
    return {key: message for key in ("required", "null", "invalid", "datetime")}


class DayField(serializers.DateField):
    """A date near enough to plan with."""

    def __init__(self, message, **kwargs):
        super().__init__(error_messages=day_errors(message), **kwargs)

    def to_internal_value(self, value):
        day = super().to_internal_value(value)
        if not 2000 <= day.year < 2100:
            self.fail("invalid", format="YYYY-MM-DD")
        return day


class SpanSerializer(serializers.Serializer):
    first = DayField(DAY_NEEDED)
    days = serializers.IntegerField(
        min_value=1,
        max_value=MAX_DAYS,
        error_messages={key: SPAN_ERROR for key in ("required", "invalid", "min_value", "max_value")},
    )


def checked(serializer) -> dict:
    """The values that were sent, or the first thing that's wrong with them."""
    if not serializer.is_valid():
        raise BookingError(first_error(serializer))
    return serializer.validated_data


class PlanBaseView(NeedsModule, BaseAPIView):
    module = "planning"

    def handle_exception(self, exc):
        if isinstance(exc, BookingError):
            return Response({"error": exc.message, **exc.extra}, status=exc.status)
        return super().handle_exception(exc)

    def access(self, request, slug) -> PlanAccess:
        return PlanAccess(request.user, Workspace.objects.get(slug=slug))

    @staticmethod
    def span(request) -> tuple:
        """The first day on screen and how many there are."""
        data = checked(SpanSerializer(data=request.query_params))
        return data["first"], data["days"]
