# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""How invoices and other documents are numbered."""

# Django imports
from django.utils import timezone

# Third party imports
from rest_framework import serializers, status
from rest_framework.response import Response

# Module imports
from plane.app.permissions import ROLE, allow_permission
from plane.app.views.base import BaseAPIView
from plane.db.models import NumberSeries, Workspace
from plane.utils.api import body, first_error, refuse
from plane.utils.modules import modules_on
from plane.utils.numbers import SERIES, SeriesError, change_series, ensure_series, example, next_of


class YearSerializer(serializers.Serializer):
    year = serializers.IntegerField(min_value=2000, max_value=9999, required=False)


class SeriesSerializer(serializers.Serializer):
    PREFIX = {key: "Use up to 8 letters and digits." for key in ("blank", "null", "invalid", "max_length")}
    NUMBER = {key: "Use a whole number from 1 up." for key in ("null", "invalid", "min_value", "max_string_length")}

    prefix = serializers.CharField(required=False, max_length=50, error_messages=PREFIX)
    next_number = serializers.IntegerField(required=False, min_value=1, error_messages=NUMBER)
    has_year = serializers.BooleanField(required=False)
    restarts_yearly = serializers.BooleanField(required=False)

    def validate_next_number(self, value):
        # True counts as 1 otherwise
        if isinstance(self.initial_data["next_number"], bool):
            raise serializers.ValidationError(self.NUMBER["invalid"])
        return value


def series_in_use(slug):
    on = modules_on(slug)
    return [key for key, series in SERIES.items() if series.in_use and series.module in on]


class NumberSeriesEndpoint(BaseAPIView):
    def initial(self, request, *args, **kwargs):
        super().initial(request, *args, **kwargs)
        serializer = YearSerializer(data=request.query_params)
        serializer.is_valid(raise_exception=True)
        # The app sends the reader's year. On New Year's Eve the server's can be another one
        self.year = serializer.validated_data.get("year") or timezone.now().year

    def answer(self, slug):
        keys = series_in_use(slug)
        if keys:
            ensure_series(Workspace.objects.get(slug=slug), keys)
        rows = {row.series: row for row in NumberSeries.objects.filter(workspace__slug=slug, series__in=keys)}
        return Response(
            {
                "series": [
                    {
                        "id": str(rows[key].id),
                        "series": key,
                        "prefix": rows[key].prefix,
                        "next_number": next_of(rows[key], self.year),
                        "has_year": rows[key].has_year,
                        "restarts_yearly": rows[key].restarts_yearly,
                        "example": example(rows[key], self.year),
                    }
                    for key in keys
                ]
            }
        )

    @allow_permission([ROLE.ADMIN], level="WORKSPACE")
    def get(self, request, slug):
        return self.answer(slug)

    @allow_permission([ROLE.ADMIN], level="WORKSPACE")
    def patch(self, request, slug):
        series = body(request).get("series")
        if series not in series_in_use(slug):
            return refuse("There are no numbers with that name.", status.HTTP_404_NOT_FOUND)
        serializer = SeriesSerializer(data=request.data)
        if not serializer.is_valid():
            return refuse(first_error(serializer))
        try:
            change_series(
                Workspace.objects.get(slug=slug), series, serializer.validated_data, by=request.user, year=self.year
            )
        except SeriesError as error:
            return refuse(str(error))
        return self.answer(slug)
