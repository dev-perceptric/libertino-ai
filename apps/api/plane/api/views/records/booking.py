# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

# Third party imports
from rest_framework import serializers, status
from rest_framework.response import Response

# Module imports
from plane.api.views.records.base import PAGE, READ_ONLY, TEAM, KeyView, Shape
from plane.app.permissions import allow_permission
from plane.app.views.planning.base import DayField, checked
from plane.app.views.planning.bookings import (
    PICK_DAYS,
    BookingEndpoint,
    BookingsEndpoint,
    ChangedBookingSerializer,
    NewBookingSerializer,
)
from plane.db.models import Booking, Workspace
from plane.utils.api import asked_page
from plane.utils.openapi.decorators import record_docs
from plane.utils.planning.errors import BookingError
from plane.utils.planning.saver import BookingSaver

ADDS_PEOPLE = "Someone here isn't on this project yet. Send add_people to add them to it."
BOOKING = Shape(
    *("id", "version", "project_id", "user_id", "placeholder_id", "first_day", "last_day", "divide", "minutes"),
    "is_firm",
)


class FiltersSerializer(serializers.Serializer):
    person = serializers.UUIDField(required=False)
    project = serializers.UUIDField(required=False)

    def get_fields(self):
        # The first is a word of Python, so it can't be written as a field
        return {**super().get_fields(), **{name: DayField(PICK_DAYS, required=False) for name in ("from", "to")}}


def booking_row(booking) -> dict:
    return {
        "id": str(booking.id),
        # Goes along with a change, so nobody writes over one they haven't seen
        "version": str(booking.stamp),
        "project_id": str(booking.project_id),
        "user_id": str(booking.user_id) if booking.user_id else None,
        "placeholder_id": str(booking.placeholder_id) if booking.placeholder_id else None,
        "first_day": booking.first_day,
        "last_day": booking.last_day,
        "divide": str(booking.divide),
        "minutes": booking.minutes,
        "is_firm": booking.is_firm,
    }


class BookingView(KeyView):
    """The app answers a change with a part of the plan, this with the bookings themselves."""

    shape = BOOKING
    http_method_names = READ_ONLY

    def handle_exception(self, exc):
        if isinstance(exc, BookingError) and exc.extra.get("code") == "adds_people":
            # The app asks with the name of the project, which can be a private one
            exc = BookingError(ADDS_PEOPLE, exc.status, code="adds_people")
        return super().handle_exception(exc)

    @staticmethod
    def saver(request, slug) -> BookingSaver:
        # Several bookings in one go would say "bulk" otherwise
        return BookingSaver(request.user, Workspace.objects.get(slug=slug), source="api")

    @staticmethod
    def saved_data(saved, saver, span) -> dict:
        """Read again, because the stamp that a change needs is made while saving."""
        ids = [booking.id for booking in saved.bookings]
        found = Booking.objects.in_bulk(ids)
        return {"results": [booking_row(found[booking_id]) for booking_id in ids], "total": len(ids)}


class BookingsAPI(BookingView, BookingsEndpoint):
    # Repeating is done in the app, where the days it leaves out are on screen
    http_method_names = [*READ_ONLY, "post"]
    takes = {"post": frozenset(NewBookingSerializer().fields) - {"repeat"}}
    reads = PAGE | {"from", "to", "person", "project"}

    @record_docs(operation_id="list_bookings", summary="List bookings")
    @allow_permission(TEAM, level="WORKSPACE")
    def get(self, request, slug):
        """The bookings this person sees by name. The app shows a plan in place of a list."""
        page, asked = asked_page(request), checked(FiltersSerializer(data=request.query_params))
        found = self.access(request, slug).bookings()
        if "from" in asked:
            found = found.filter(last_day__gte=asked["from"])
        if "to" in asked:
            found = found.filter(first_day__lte=asked["to"])
        if "person" in asked:
            found = found.filter(user_id=asked["person"])
        if "project" in asked:
            found = found.filter(project_id=asked["project"])
        rows = found.order_by("first_day", "created_at", "id")[page]
        return Response({"results": [booking_row(booking) for booking in rows], "total": found.count()})


class BookingAPI(BookingView, BookingEndpoint):
    """Changes and deletes this one booking, also when it's part of a repeat."""

    http_method_names = [*READ_ONLY, "patch", "delete"]
    takes = {"patch": (frozenset(ChangedBookingSerializer().fields) | {"version"}) - {"repeat"}}
    reads = frozenset({"version"})

    @record_docs(operation_id="get_booking", summary="Get a booking")
    @allow_permission(TEAM, level="WORKSPACE")
    def get(self, request, slug, pk):
        booking = self.access(request, slug).bookings().filter(pk=pk).first()
        if booking is None:
            raise BookingError("There's no booking here that you can open.", 404)
        return Response(booking_row(booking))

    @allow_permission(TEAM, level="WORKSPACE")
    def patch(self, request, slug, pk):
        [row] = super().patch(request, slug=slug, pk=pk).data["results"]
        return Response(row)

    @allow_permission(TEAM, level="WORKSPACE")
    def delete(self, request, slug, pk):
        super().delete(request, slug=slug, pk=pk)
        return Response(status=status.HTTP_204_NO_CONTENT)
