# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Small things most team endpoints do the same way."""

# Third party imports
from rest_framework import serializers, status
from rest_framework.response import Response

# Module imports
from plane.utils.client_portal import person_name


def refuse(message, status_code=status.HTTP_400_BAD_REQUEST, **extra):
    """An error people can read: what went wrong and what to do."""
    return Response({"error": message, **extra}, status=status_code)


def body(request) -> dict:
    """The fields that were sent. A list or a bare value counts as nothing."""
    return request.data if isinstance(request.data, dict) else {}


def first_error(serializer) -> str:
    """The first message of a serializer that isn't valid."""
    error = next(iter(serializer.errors.values()))
    while isinstance(error, (list, dict)):
        error = next(iter(error.values())) if isinstance(error, dict) else next(row for row in error if row)
    return str(error)


def person_ref(user) -> dict | None:
    """A person as the history keeps them."""
    return {"id": str(user.id), "name": person_name(user)} if user else None


def person_data(user) -> dict | None:
    return {"id": str(user.id), "name": person_name(user), "avatar_url": user.avatar_url} if user else None


class PageSerializer(serializers.Serializer):
    limit = serializers.IntegerField(min_value=1, default=50)
    offset = serializers.IntegerField(min_value=0, default=0)

    def validate_limit(self, value):
        return min(value, 200)


def asked_page(request) -> slice:
    """The part of a long list that was asked for with ``limit`` and ``offset``, at most 200 rows."""
    serializer = PageSerializer(data=request.query_params)
    serializer.is_valid(raise_exception=True)
    data = serializer.validated_data
    return slice(data["offset"], data["offset"] + data["limit"])
