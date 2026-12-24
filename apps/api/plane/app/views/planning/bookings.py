# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Booking people, and changing or deleting bookings. What may happen is decided in ``utils/planning/saver.py``."""

# Third party imports
from rest_framework import serializers, status
from rest_framework.response import Response

# Module imports
from plane.app.permissions import allow_permission
from plane.app.views.planning.base import TEAM, DayField, PlanBaseView, checked, same_error
from plane.db.models import BookingDivide
from plane.utils.api import body
from plane.utils.planning.errors import BookingError
from plane.utils.planning.saver import (
    MAX_BOOKINGS,
    NO_HOURS,
    NO_PERSON,
    ONE,
    SCOPES,
    SPLIT_DAY,
    TOO_LONG_A_DAY,
    TOO_MANY,
    WRONG_LINE,
    WRONG_WORK_ITEM,
)

PICK_DAYS = "Pick a first and a last day."
PICK_PROJECT = "Pick a project."
MAX_PEOPLE = 50
PICK_BOOKINGS = "Pick at least one booking."
HOW_FAR = "Pick how many days to move them."
HOW_OFTEN = "Repeat it every week or every month."
# Ten years
MAX_MOVE = 3660
NO_VERSION = "Load the plan again, then change this booking."


class PeopleField(serializers.ListField):
    def __init__(self, **kwargs):
        child = serializers.UUIDField(error_messages=same_error(NO_PERSON))
        super().__init__(child=child, required=False, error_messages=same_error(NO_PERSON), **kwargs)


class BookingValuesSerializer(serializers.Serializer):
    """The fields of a booking itself. With ``partial`` only those that were sent."""

    project_id = serializers.UUIDField(error_messages=same_error(PICK_PROJECT))
    first_day = DayField(PICK_DAYS)
    last_day = DayField(PICK_DAYS)
    divide = serializers.ChoiceField(
        choices=BookingDivide.choices,
        default=BookingDivide.FULL,
        error_messages=same_error("Pick full days, hours a day or a total.", "invalid_choice"),
    )
    minutes = serializers.IntegerField(
        required=False,
        allow_null=True,
        # Two years of 24 hours
        max_value=731 * 24 * 60,
        error_messages={**same_error(NO_HOURS), "max_value": TOO_LONG_A_DAY, "max_string_length": TOO_LONG_A_DAY},
    )
    is_firm = serializers.BooleanField(required=False, error_messages=same_error("Pick firm or maybe."))
    note = serializers.CharField(
        required=False,
        allow_blank=True,
        max_length=500,
        error_messages=same_error("Keep the note under 500 characters.", "max_length"),
    )
    issue_id = serializers.UUIDField(required=False, allow_null=True, error_messages=same_error(WRONG_WORK_ITEM))
    # Left out, a new booking gets the only line there is. One that gets other work keeps its line while that fits
    service_id = serializers.UUIDField(required=False, allow_null=True, error_messages=same_error(WRONG_LINE))


class RepeatSerializer(serializers.Serializer):
    every = serializers.ChoiceField(choices=["week", "month"], error_messages=same_error(HOW_OFTEN, "invalid_choice"))
    until = DayField("Pick when it stops repeating.")


class NewBookingSerializer(BookingValuesSerializer):
    user_ids = PeopleField()
    placeholder_ids = PeopleField()
    add_people = serializers.BooleanField(default=False)
    repeat = RepeatSerializer(required=False, allow_null=True, error_messages=same_error(HOW_OFTEN))

    def validate(self, data):
        count = len(data.get("user_ids", [])) + len(data.get("placeholder_ids", []))
        if count == 0:
            raise serializers.ValidationError(NO_PERSON)
        if count > MAX_PEOPLE:
            raise serializers.ValidationError(f"Pick up to {MAX_PEOPLE} people at a time.")
        return data


class VersionSerializer(serializers.Serializer):
    version = serializers.UUIDField(error_messages=same_error(NO_VERSION))


class ScopeSerializer(VersionSerializer):
    scope = serializers.ChoiceField(
        choices=SCOPES,
        default=ONE,
        error_messages=same_error("Pick this one, this and later ones, or all of them.", "invalid_choice"),
    )


class ChangedBookingSerializer(BookingValuesSerializer):
    user_id = serializers.UUIDField(required=False, allow_null=True, error_messages=same_error(NO_PERSON))
    placeholder_id = serializers.UUIDField(required=False, allow_null=True, error_messages=same_error(NO_PERSON))
    add_people = serializers.BooleanField(required=False)
    repeat = RepeatSerializer(required=False, allow_null=True, error_messages=same_error(HOW_OFTEN))


class PickedSerializer(serializers.Serializer):
    id = serializers.UUIDField(error_messages=same_error(PICK_BOOKINGS))
    version = serializers.UUIDField(error_messages=same_error(PICK_BOOKINGS))


class PickedField(serializers.ListField):
    """Bookings as someone saw them: pairs of id and version."""

    def __init__(self, **kwargs):
        errors = {**same_error(PICK_BOOKINGS, "empty"), "max_length": TOO_MANY}
        child = PickedSerializer(error_messages=same_error(PICK_BOOKINGS))
        super().__init__(child=child, allow_empty=False, max_length=MAX_BOOKINGS, error_messages=errors, **kwargs)

    def to_internal_value(self, data):
        # Counted before each of them is looked at
        if isinstance(data, list) and len(data) > MAX_BOOKINGS:
            raise serializers.ValidationError(TOO_MANY)
        return [(row["id"], row["version"]) for row in super().to_internal_value(data)]


class MoveSerializer(serializers.Serializer):
    bookings = PickedField()
    days = serializers.IntegerField(
        min_value=-MAX_MOVE,
        max_value=MAX_MOVE,
        error_messages=same_error(HOW_FAR, "min_value", "max_value", "max_string_length"),
    )

    def validate_days(self, value):
        if value == 0:
            raise serializers.ValidationError(HOW_FAR)
        return value


class WhoSerializer(serializers.Serializer):
    user_id = serializers.UUIDField(required=False, allow_null=True, error_messages=same_error(NO_PERSON))
    placeholder_id = serializers.UUIDField(required=False, allow_null=True, error_messages=same_error(NO_PERSON))
    add_people = serializers.BooleanField(default=False)


class BookingsEndpoint(PlanBaseView):
    @allow_permission(TEAM, level="WORKSPACE")
    def post(self, request, slug):
        span, saver = self.asked_span(request), self.saver(request, slug)
        values = checked(NewBookingSerializer(data=body(request)))
        people = {key: values.pop(key, []) for key in ("user_ids", "placeholder_ids")}
        extra = {"repeat": values.pop("repeat", None), "add_people": values.pop("add_people")}
        saved = saver.create(values, **people, **extra)
        return Response(self.saved_data(saved, saver, span), status=status.HTTP_201_CREATED)


class BookingEndpoint(PlanBaseView):
    @allow_permission(TEAM, level="WORKSPACE")
    def patch(self, request, slug, pk):
        span, saver = self.asked_span(request), self.saver(request, slug)
        which = checked(ScopeSerializer(data=body(request)))
        values = checked(ChangedBookingSerializer(data=body(request), partial=True))
        extra = {"repeat": values.pop("repeat", None), "add_people": values.pop("add_people", False)}
        saved = saver.change(pk, which["version"], values, scope=which["scope"], **extra)
        return Response(self.saved_data(saved, saver, span))

    @allow_permission(TEAM, level="WORKSPACE")
    def delete(self, request, slug, pk):
        span, saver = self.asked_span(request), self.saver(request, slug)
        which = checked(ScopeSerializer(data=request.query_params))
        saved = saver.delete(pk, which["version"], scope=which["scope"])
        return Response(self.saved_data(saved, saver, span))


class PickedBookingsSerializer(serializers.Serializer):
    bookings = PickedField()


class HandOverSerializer(WhoSerializer):
    bookings = PickedField(required=False)
    from_placeholder_id = serializers.UUIDField(required=False, allow_null=True)

    def validate(self, data):
        if not data.get("bookings") and not data.get("from_placeholder_id"):
            raise serializers.ValidationError(PICK_BOOKINGS)
        return data


class SplitSerializer(PickedBookingsSerializer):
    on = DayField(SPLIT_DAY)

    def validate_bookings(self, value):
        if len(value) > 1:
            raise serializers.ValidationError("Split one booking at a time.")
        return value


class CopyWeekSerializer(WhoSerializer):
    first_day = DayField("Pick the week to copy.")


def _hand_over(saver, bookings=None, from_placeholder_id=None, **who):
    if from_placeholder_id:
        return saver.hand_over_all(from_placeholder_id, **who)
    return saver.hand_over(bookings, **who)


# What can be done with several bookings: what has to be sent, and what does it
ACTIONS = {
    "move": (MoveSerializer, lambda saver, bookings, days: saver.move(bookings, days)),
    "hand_over": (HandOverSerializer, _hand_over),
    "delete": (PickedBookingsSerializer, lambda saver, bookings: saver.delete_many(bookings)),
    "split": (SplitSerializer, lambda saver, bookings, on: saver.split(bookings, on)),
    "copy_week": (CopyWeekSerializer, lambda saver, **values: saver.copy_week(**values)),
}


class BookingChangeEndpoint(PlanBaseView):
    @allow_permission(TEAM, level="WORKSPACE")
    def post(self, request, slug):
        span, data = self.asked_span(request), body(request)
        action = data.get("action")
        if not isinstance(action, str) or action not in ACTIONS:
            raise BookingError("Pick what to do with these bookings.")
        serializer, run = ACTIONS[action]
        saver = self.saver(request, slug)
        return Response(self.saved_data(run(saver, **checked(serializer(data=data))), saver, span))
