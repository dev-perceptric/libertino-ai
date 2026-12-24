# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""A workspace that's ready to send invoices, with short ways to make them."""

import socket
from datetime import date
from decimal import Decimal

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
from plane.bgtasks import stripe_task
from plane.db.models import BillingSettings, ClientCompany, ClientContact, Invoice, InvoiceLine, PaymentAccount
from plane.tests.contract.app.billing.fake_stripe import FakeStripe
from plane.tests.contract.app.budget.test_portal_budget import contact  # noqa: F401
from plane.tests.contract.app.test_document_app import files, live  # noqa: F401
from plane.utils.invoice_sending import send
from plane.utils.invoices import make_draft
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


@pytest.fixture(autouse=True)
def nothing_leaves(monkeypatch):
    """No test reaches another machine, Stripe least of all."""
    connect = socket.create_connection

    def only_here(address, *args, **kwargs):
        if address[0] not in ("127.0.0.1", "localhost"):
            raise AssertionError(f"A test wanted to reach {address[0]}")
        return connect(address, *args, **kwargs)

    monkeypatch.setattr(socket, "create_connection", only_here)


def draft_with(client, total="1000.00", *, by, currency="USD", budget=None, **fields) -> Invoice:
    """A draft with one typed line."""
    draft = make_draft(client, currency, [], by=by)
    for name, value in fields.items():
        setattr(draft, name, value)
    draft.save()
    amount = Decimal(total)
    InvoiceLine.objects.create(invoice=draft, budget=budget, text="Design", usual=amount, amount=amount)
    return draft


def send_draft(draft, *, by, total=None, due_date="2027-01-21", **fields) -> Invoice:
    """Through the real sending, without an email."""
    if total is None:
        total = sum(draft.lines.values_list("amount", flat=True))
    fields = {"how": "self", "due_date": date.fromisoformat(due_date), **fields}
    invoice = send(draft.id, by=by, version=draft.version, total=Decimal(total), **fields)
    return Invoice.objects.select_related("workspace", "client").get(pk=invoice.pk)


@pytest.fixture
def sent_invoice(admin, bakery, ready):  # noqa: F811
    """Make an invoice for so much, and send it. The client is the bakery, unless you say another one."""

    def make(client=None, total="1000.00", currency="USD", due_date="2027-01-21", budget=None, **fields):
        draft = draft_with(client or bakery, total, by=admin.user, currency=currency, budget=budget, **fields)
        return send_draft(draft, by=admin.user, due_date=due_date)

    return make


@pytest.fixture
def stripe(monkeypatch):
    """This server has a key, and Stripe is in memory."""
    fake = FakeStripe()
    monkeypatch.setattr("plane.utils.stripe_gate.gate", lambda: fake)
    return fake


@pytest.fixture(autouse=True)
def later(monkeypatch):
    """What waits for a worker, in place of a queue: the name of the task, and what it's about."""
    waiting = []
    for name in ("handle_message", "close_page", "send_receipt", "send_failure"):
        monkeypatch.setattr(
            f"plane.bgtasks.stripe_task.{name}.delay", lambda about, name=name: waiting.append((name, about))
        )
    monkeypatch.setattr(
        "plane.bgtasks.invoice_export_task.make_invoice_export.delay", lambda about: waiting.append(("export", about))
    )
    return waiting


@pytest.fixture
def commit(django_capture_on_commit_callbacks):
    """Do something, and what waits until it's saved."""

    def run(job, *args, **kwargs):
        with django_capture_on_commit_callbacks(execute=True):
            return job(*args, **kwargs)

    return run


@pytest.fixture
def work(later, commit):
    """Do what waits for a worker, and what that leads to."""

    def run():
        while later:
            name, about = later.pop(0)
            commit(getattr(stripe_task, name), about)

    return run


@pytest.fixture
def messages(monkeypatch):
    """The emails to our own people: who gets them, and what they say."""
    found = []

    def keep(user_ids, workspace_id, url, **email):
        found.append({"to": sorted(user_ids), "url": url, **email})

    monkeypatch.setattr("plane.utils.notify.send_record_emails.delay", keep)
    return found


@pytest.fixture
def account(ws, stripe, admin):  # noqa: F811
    """Northside takes payments online."""
    admin.ok("post", "payment-account/")
    [stripe_account] = stripe.accounts
    stripe.finish_form(stripe_account)
    admin.ok("post", "payment-account/check/")
    return PaymentAccount.objects.get(workspace=ws)


def sending(person, draft, **fields):  # noqa: F811
    """Press Send, with the draft as it was last seen."""
    data = {"version": draft["version"], "total": draft["total"], "how": "email", "emails": ["books@bakery.test"]}
    return person.call("post", f"invoices/{draft['id']}/send/", {**data, **fields})


def sent(person, draft, **fields):  # noqa: F811
    answer = sending(person, draft, **fields)
    assert answer.status_code == 200, answer.data
    return answer.data
