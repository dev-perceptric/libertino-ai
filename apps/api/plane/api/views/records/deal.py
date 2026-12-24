# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

# Module imports
from plane.api.views.records.base import PAGE, READ_ONLY, KeyView, Shape
from plane.app.views.deal.deal import (
    DealEndpoint,
    DealMoveEndpoint,
    DealSerializer,
    DealsEndpoint,
    MoveSerializer,
    NewDealSerializer,
)

ROW = (
    *("id", "name", "state", "stage_id", "kind", "months", "currency", "amount", "total", "chance"),
    "expected_close",
)
PARTS = {"client": Shape("id", "name"), "owner": Shape("id", "name")}
# Whoever opens a deal sees its prices, so there's nothing to leave out for some people
DEAL = Shape(*ROW, "budget_id", "source", "opened_on", "closed_at", **PARTS)


class DealsAPI(KeyView, DealsEndpoint):
    shape = DEAL
    http_method_names = [*READ_ONLY, "post"]
    takes = {"post": frozenset(NewDealSerializer().fields)}
    reads = PAGE | {"state", "stage", "owner", "client", "closes", "late_steps", "search", "sort", "contact"}


class DealAPI(KeyView, DealEndpoint):
    shape = DEAL
    http_method_names = [*READ_ONLY, "patch", "delete"]
    takes = {"patch": frozenset(DealSerializer().fields)}


class DealMoveAPI(KeyView, DealMoveEndpoint):
    shape = DEAL
    http_method_names = ["post", "options"]
    takes = {"post": frozenset(MoveSerializer().fields)}
