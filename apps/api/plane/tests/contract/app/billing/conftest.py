# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""A workspace that's ready to send invoices, with short ways to make them."""

import pytest

# Loaded before any test sets the clock, or throttles would keep the clock of that test
import rest_framework.throttling  # noqa: F401

from plane.tests.contract.app.budget.conftest import (  # noqa: F401
    HOUR,
    Person,
    admin,
    bakery,
    clock,
    item,
    make_client,
    make_item,
    make_project,
    person,
    web,
    ws as budget_ws,  # noqa: F401
)
from plane.tests.contract.app.budget.test_portal_budget import contact  # noqa: F401
from plane.utils.modules import turn_on

TODAY = "2026-12-22"


@pytest.fixture
def ws(budget_ws):  # noqa: F811
    turn_on(budget_ws, "billing")
    return budget_ws


@pytest.fixture(autouse=True)
def _today(clock):  # noqa: F811
    clock(f"{TODAY}T10:00")
