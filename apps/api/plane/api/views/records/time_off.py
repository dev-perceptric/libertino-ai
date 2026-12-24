# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

# Module imports
from plane.api.views.records.base import PAGE, READ_ONLY, KeyView, Shape
from plane.app.views.time_off.requests import (
    AskSerializer,
    TimeOffRequestEndpoint,
    TimeOffRequestsEndpoint,
    TimeOffWithdrawEndpoint,
)

# Whoever gets a request sees all of it in the app. The note and the file stay there
TIME_OFF = Shape(
    *("id", "first_day", "last_day", "first_is_half", "last_is_half", "minutes", "amount", "state"),
    person=Shape("id", "name"),
    kind=Shape("id", "name", "preset", "unit"),
)


class TimeOffListAPI(KeyView, TimeOffRequestsEndpoint):
    shape = TIME_OFF
    http_method_names = [*READ_ONLY, "post"]
    # Only for yourself. Time off for someone else counts right away, so that takes the app
    takes = {"post": frozenset(AskSerializer().fields) - {"person_id"}}
    reads = PAGE | {"scope", "state", "person", "first", "last"}


class TimeOffAPI(KeyView, TimeOffRequestEndpoint):
    shape = TIME_OFF
    http_method_names = READ_ONLY


class TimeOffWithdrawAPI(KeyView, TimeOffWithdrawEndpoint):
    shape = TIME_OFF
    http_method_names = ["post", "options"]
    takes = {"post": frozenset()}
