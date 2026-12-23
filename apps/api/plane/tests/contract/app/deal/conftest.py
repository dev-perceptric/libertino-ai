# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Fixtures of the budget tests, with Sales turned on."""

from datetime import date

import pytest
from django.db import transaction

from plane.db.models import Budget, Deal, DealStage, Service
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
from plane.utils.numbers import next_number


@pytest.fixture
def ws(budget_ws):  # noqa: F811
    turn_on(budget_ws, "sales")
    return budget_ws


@pytest.fixture
def propose(ws):
    """A deal with a proposed budget, straight into the database: for tests that aren't about making one."""

    def make(owner, client, *lines, name="Secret pitch", kind="one_off", **fields):
        with transaction.atomic():
            number = next_number(ws, "budget", date(2026, 12, 15))
        budget = Budget.objects.create(
            **{"workspace": ws, "client": client, "owner": owner.user, "name": name, "number": number},
            **{"state": "proposed", "currency": client.pays_in, "kind": kind},
            every="month" if kind == "retainer" else "",
        )
        for position, line in enumerate(lines, start=1):
            Service.objects.create(budget=budget, sort_order=position, **line)
        stage = DealStage.objects.filter(workspace=ws, kind="open").first() or DealStage.objects.create(
            workspace=ws, key="new", kind="open", chance=10
        )
        fields = {"stage": stage, "opened_on": date(2026, 12, 1), **fields}
        return Deal.objects.create(
            workspace=ws, client=client, budget=budget, owner=owner.user, name=name, **fields
        )

    return make
