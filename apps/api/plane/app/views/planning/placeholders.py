# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Placeholders: roles to plan with until someone is hired or picked. Only admins change them."""

# Django imports
from django.db import transaction

# Third party imports
from rest_framework import serializers, status
from rest_framework.response import Response

# Module imports
from plane.app.permissions import allow_permission
from plane.app.views.planning.base import TEAM, PlanBaseView, checked, name_field, same_error
from plane.db.models import Booking, Placeholder
from plane.utils.activity import changes_between, record_activity
from plane.utils.api import body
from plane.utils.planning.board import placeholder_data
from plane.utils.planning.errors import BookingError
from plane.utils.planning.saver import remove_bookings

HOURS = "Fill in the hours, or leave them empty."
MAX_WEEK = 7 * 24 * 60


class PlaceholderSerializer(serializers.Serializer):
    name = name_field()
    role = serializers.CharField(
        required=False,
        allow_blank=True,
        max_length=100,
        error_messages=same_error("Keep the role under 100 characters.", "max_length"),
    )
    color = serializers.RegexField(r"^#[0-9a-fA-F]{6}\Z", required=False, error_messages=same_error("Pick a color."))
    minutes_per_week = serializers.IntegerField(
        required=False,
        allow_null=True,
        min_value=1,
        max_value=MAX_WEEK,
        error_messages={
            **same_error(HOURS, "min_value", "max_string_length"),
            "max_value": "A week has at most 168 hours.",
        },
    )


class PlaceholderBaseView(PlanBaseView):
    def only_admins(self, request, slug):
        access = self.access(request, slug)
        if not access.is_admin:
            raise BookingError("Only admins can change placeholders.", 403)
        return access.workspace


class PlaceholdersEndpoint(PlaceholderBaseView):
    @allow_permission(TEAM, level="WORKSPACE")
    def post(self, request, slug):
        workspace = self.only_admins(request, slug)
        values = checked(PlaceholderSerializer(data=body(request)))
        with transaction.atomic():
            row = Placeholder.objects.create(workspace=workspace, **values)
            record_activity(row, "created", actor=request.user)
        return Response(placeholder_data(row), status=status.HTTP_201_CREATED)


class PlaceholderEndpoint(PlaceholderBaseView):
    @staticmethod
    def locked(workspace, pk):
        row = Placeholder.objects.select_for_update().filter(workspace=workspace, pk=pk).first()
        if row is None:
            raise BookingError("This placeholder isn't there anymore.", 404)
        row.workspace = workspace
        return row

    @allow_permission(TEAM, level="WORKSPACE")
    def patch(self, request, slug, pk):
        workspace = self.only_admins(request, slug)
        values = checked(PlaceholderSerializer(data=body(request), partial=True))
        with transaction.atomic():
            row = self.locked(workspace, pk)
            changes = changes_between({name: getattr(row, name) for name in values}, values)
            for name, value in values.items():
                setattr(row, name, value)
            if changes:
                row.save()
                record_activity(row, "updated", actor=request.user, changes=changes)
        return Response(placeholder_data(row))

    @allow_permission(TEAM, level="WORKSPACE")
    def delete(self, request, slug, pk):
        workspace = self.only_admins(request, slug)
        with transaction.atomic():
            # Its bookings first, as every other change does. Then nobody can book it until this is through
            bookings = Booking.objects.filter(workspace=workspace, placeholder=pk)
            list(bookings.select_for_update(of=("self",)).order_by("id"))
            row = self.locked(workspace, pk)
            count = bookings.count()
            if count and request.query_params.get("with_bookings") != "true":
                what, them = ("1 booking", "it") if count == 1 else (f"{count} bookings", "them")
                message = f"{row.name} has {what}. Give {them} to someone first, or delete {them} too."
                raise BookingError(message, 409, bookings=count)
            remove_bookings(bookings, actor=request.user)
            row.delete()
            record_activity(row, "deleted", actor=request.user)
        return Response(status=status.HTTP_204_NO_CONTENT)
