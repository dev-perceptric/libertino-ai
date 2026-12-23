# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Reading what someone sent, with an error at its field that says what to do."""

# Third party imports
from rest_framework.exceptions import PermissionDenied

# Module imports
from plane.app.views.budget.base import refuse
from plane.utils.api import first_error


def read(serializer_class, data, **options) -> dict:
    """The checked fields. Else a 400 with ``error``, and ``field`` for the first one that's wrong."""
    serializer = serializer_class(data=data, **options)
    if not serializer.is_valid():
        refuse(first_error(serializer), field=next(iter(serializer.errors)))
    return serializer.validated_data


def deny(message):
    raise PermissionDenied({"error": message})


def texts(message, *keys):
    """The same words for every way a value can be wrong."""
    usual = ("required", "null", "blank", "invalid", "invalid_choice", "datetime", "min_value", "max_value")
    numbers = ("max_digits", "max_decimal_places", "max_whole_digits", "max_string_length", "max_length")
    return dict.fromkeys((*usual, *numbers, *keys), message)
