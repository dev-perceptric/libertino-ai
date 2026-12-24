# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

# The fixtures of the deal tests work here too, and a fixture that uses one repeats its name
# ruff: noqa: F811

"""Fixtures of the deal tests, with every module turned on and webhooks that are only written down."""

import pytest

from plane.bgtasks.event_task import publish_event
from plane.bgtasks.webhook_task import webhook_send_task
from plane.db.models import Webhook
from plane.tests.contract.app.deal.conftest import (  # noqa: F401
    admin,
    bakery,
    budget_ws,
    calm,
    clock,
    deal,
    cleo,
    item,
    make_client,
    make_contact,
    make_deal,
    make_item,
    make_project,
    mia,
    no_money,
    noor,
    pdf,
    person,
    propose,
    riverside,
    version_of,
    web,
)
from plane.tests.contract.app.deal.conftest import ws as deal_ws  # noqa: F401
from plane.tests.contract.app.budget.conftest import invoices, southside, spent, worked  # noqa: F401
from plane.tests.contract.app.test_client_portal_app import eager  # noqa: F401
from plane.tests.contract.app.reach.records import one_of_each
from plane.utils.modules import turn_on

MODULES = ("billing", "planning", "time_off")


@pytest.fixture
def ws(deal_ws):  # noqa: F811
    for module in MODULES:
        turn_on(deal_ws, module)
    return deal_ws


@pytest.fixture
def everything(ws, mia):
    """One of each record in Northside. Mia looks after them, and only sees the money of her own."""
    return one_of_each(ws, ws.owner, mia.user)


@pytest.fixture
def elsewhere(southside):
    """The same in Southside, where nobody of Northside is."""
    return one_of_each(southside.client.workspace, southside.user)


@pytest.fixture
def sent(monkeypatch):
    """What webhooks would send, in place of real requests."""
    calls = []
    monkeypatch.setattr(webhook_send_task, "delay", lambda **kwargs: calls.append(kwargs))
    return calls


@pytest.fixture
def told(ws, events, sent):
    """Run something, and get what a webhook that listens to everything hears about it."""

    def run(change):
        Webhook.objects.get_or_create(workspace=ws, url="https://hooks.example/all", defaults={"records": ["*"]})
        sent.clear()
        for event in events(change):
            publish_event(event)
        return list(sent)

    return run
