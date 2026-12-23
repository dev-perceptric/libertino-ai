# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Fixtures of the budget tests, with Sales turned on."""

import pytest

from plane.tests.contract.app.budget.conftest import (  # noqa: F401
    admin,
    bakery,
    clock,
    item,
    make_client,
    make_item,
    make_project,
    person,
    web,
)
from plane.tests.contract.app.budget.conftest import ws as budget_ws  # noqa: F401
from plane.utils.modules import turn_on


@pytest.fixture
def ws(budget_ws):  # noqa: F811
    turn_on(budget_ws, "sales")
    return budget_ws
