# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""How changes to time are refused."""

# Third party imports
from rest_framework import serializers, status
from rest_framework.exceptions import APIException

# Module imports
from plane.utils.api import first_error


def refuse(message, **extra):
    raise serializers.ValidationError({"error": message, **extra})


def valid(serializer_class, data) -> dict:
    """The checked fields of a request. What's wrong comes back as one text, with the field it's about."""
    serializer = serializer_class(data=data)
    if not serializer.is_valid():
        refuse(first_error(serializer), field=next(iter(serializer.errors)))
    return serializer.validated_data


class Conflict(APIException):
    """Someone was first, or it changed since. Answers 409."""

    status_code = status.HTTP_409_CONFLICT

    def __init__(self, error, **extra):
        # Not through the base class, which turns numbers and booleans into text
        self.detail = {"error": error, **extra}
