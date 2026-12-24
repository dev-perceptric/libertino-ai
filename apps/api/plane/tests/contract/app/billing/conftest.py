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
from plane.db.models import BillingSettings, ClientCompany, ClientContact
from plane.tests.contract.app.budget.test_portal_budget import contact  # noqa: F401
from plane.tests.contract.app.test_document_app import files, live  # noqa: F401
from plane.utils.modules import turn_on

TODAY = "2026-12-22"
IBAN = "NL91ABNA0417164300"
ADDRESS = {"line1": "Kade 1", "postal_code": "1011 AB", "city": "Amsterdam", "country": "NL"}


@pytest.fixture
def ws(budget_ws):  # noqa: F811
    turn_on(budget_ws, "billing")
    return budget_ws


@pytest.fixture(autouse=True)
def _today(clock):  # noqa: F811
    clock(f"{TODAY}T10:00")


@pytest.fixture(autouse=True)
def on_its_way(monkeypatch):
    """The invoices that wait for a worker, in place of a queue. ``deliver_invoice`` does the work."""
    waiting = []
    monkeypatch.setattr("plane.utils.invoice_sending.deliver_invoice.delay", waiting.append)
    monkeypatch.setattr("plane.bgtasks.invoice_task.SECONDS_BETWEEN", 0)
    return waiting


@pytest.fixture
def ready(ws, bakery, live):  # noqa: F811
    """Everything an invoice for the bakery needs: our details, theirs, someone who gets it, and a PDF."""
    BillingSettings.objects.create(
        workspace=ws,
        legal_name="Northside BV",
        address=ADDRESS,
        tax_number="NL001234567B01",
        payment_days=30,
        answered_tax=True,
        bank={"holder": "Northside BV", "iban": IBAN, "bic": "ABNANL2A"},
    )
    return with_details(bakery)


def with_details(client):
    ClientCompany.objects.filter(pk=client.pk).update(billing_address={**ADDRESS, "line1": "Oven 1"})
    email = f"books@{client.name.lower().replace(' ', '')}.test"
    return ClientContact.objects.create(company=client, name="Cleo Park", email=email, handles_invoices=True)


def sending(person, draft, **fields):  # noqa: F811
    """Press Send, with the draft as it was last seen."""
    data = {"version": draft["version"], "total": draft["total"], "how": "email", "emails": ["books@bakery.test"]}
    return person.call("post", f"invoices/{draft['id']}/send/", {**data, **fields})


def sent(person, draft, **fields):  # noqa: F811
    answer = sending(person, draft, **fields)
    assert answer.status_code == 200, answer.data
    return answer.data
