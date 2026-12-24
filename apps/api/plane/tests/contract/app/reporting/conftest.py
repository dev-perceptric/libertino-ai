# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""The workspace of the money reports. ``agency`` is the one from the plan, with numbers that were worked out by hand."""

import pytest

# Loaded before any test sets the clock, or throttles would keep the clock of that test
import rest_framework.throttling  # noqa: F401

from plane.db.models import WorkspaceMember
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
    ws as budget_ws,
)
from plane.tests.contract.app.budget.test_portal_budget import contact  # noqa: F401
from plane.tests.contract.app.test_document_app import files, live  # noqa: F401
from plane.utils.modules import turn_on

MODULES = ("budgets", "billing", "sales", "planning", "reports")


@pytest.fixture
def ws(budget_ws):  # noqa: F811
    for module in MODULES:
        turn_on(budget_ws, module)
    return budget_ws


@pytest.fixture
def stranger(other_ws):
    """The admin of another workspace, who asks in this one with ids from here."""
    for module in MODULES:
        turn_on(other_ws, module)
    return Person(other_ws.owner, base="/api/workspaces/southside")


@pytest.fixture(autouse=True)
def _today(clock):  # noqa: F811
    clock("2026-12-31T12:00")


def set_money(person, access):  # noqa: F811
    WorkspaceMember.objects.filter(member=person.user).update(money_access=access)
