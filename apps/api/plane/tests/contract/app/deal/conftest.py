# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

# The fixtures of the budget tests work here too, and a fixture that uses one repeats its name
# ruff: noqa: F811

"""Fixtures of the budget tests, with Sales turned on."""

import json
from datetime import date, timedelta
from unittest import mock

import pytest
from django.core.cache.backends.locmem import LocMemCache
from django.db import transaction
from django.utils import timezone

from rest_framework.test import APIClient

from plane.db.models import Budget, ClientContact, Deal, Proposal, Service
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
from plane.tests.contract.app.test_client_portal_app import eager  # noqa: F401
from plane.tests.contract.app.test_document_app import FakeStorage
from plane.tests.deals import FIXED, HOURS, offer
from plane.tests.factories import UserFactory
from plane.utils import proposal_sending
from plane.utils.budget_periods import today_in
from plane.utils.deals import stages_of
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
        fields = {"stage": stages_of(ws)[0], "opened_on": date(2026, 12, 1), **fields}
        return Deal.objects.create(workspace=ws, client=client, budget=budget, owner=owner.user, name=name, **fields)

    return make


@pytest.fixture
def mia(person, web):
    return person(money="own", projects=[web], name="Mia")


@pytest.fixture
def noor(person, web):
    return person(money="own", projects=[web], name="Noor")


@pytest.fixture
def no_money(person, web):
    """Works on the project, and sees hours only."""
    return person(projects=[web], name="Nina")


@pytest.fixture
def make_deal(bakery):
    """A deal through the API, with services on its budget. Returns the page of the deal."""

    def make(person, client=bakery, lines=(), **fields):
        if client is not None:
            fields["client_id"] = str(client.id)
        deal = person.ok("post", "deals/", {"name": "New website", **fields})
        if lines:
            person.ok("post", f"budgets/{deal['budget_id']}/lines/", {"lines": list(lines)})
            deal = person.ok("get", f"deals/{deal['id']}/")
        return deal

    return make


@pytest.fixture
def make_contact():
    """Someone at a client. ``user`` lets them into the portal."""

    def make(company, name, user=None, **fields):
        now = timezone.now() if user else None
        fields = {"email": f"{name.split()[0].lower()}@{company.name.split()[0].lower()}.test", **fields}
        return ClientContact.objects.create(
            company=company, name=name, user=user, invited_at=now, joined_at=now, **fields
        )

    return make


@pytest.fixture
def version_of():
    """A version of a proposal, straight into the database: for tests that aren't about writing or sending one."""

    def make(deal, version=1, state="draft", **fields):
        if state != "draft":
            fields = {"sent_at": timezone.now(), "number": "PRO-0001", **fields}
        fields = {"title": deal.name, **fields}
        return Proposal.objects.create(
            workspace=deal.workspace, deal=deal, version=version, state=state, language="en", **fields
        )

    return make


@pytest.fixture
def riverside(make_client):
    return make_client("Riverside Coffee")


@pytest.fixture
def cleo(riverside, make_contact):
    """Decides at Riverside, and is in the portal."""
    return make_contact(riverside, "Cleo Park", UserFactory(first_name="Cleo", last_name="Park"))


@pytest.fixture
def ben(riverside, make_contact):
    """Reads along, and can't say yes."""
    return make_contact(riverside, "Ben Ode", UserFactory(first_name="Ben", last_name="Ode"), can_approve=False)


@pytest.fixture
def ada(riverside, make_contact):
    """Pays the invoices."""
    return make_contact(riverside, "Ada Lind", UserFactory(first_name="Ada", last_name="Lind"), handles_invoices=True)


@pytest.fixture
def lumen(make_client):
    return make_client("Lumen")


@pytest.fixture
def dana(lumen, make_contact):
    return make_contact(lumen, "Dana Lee", UserFactory(first_name="Dana", last_name="Lee"), handles_invoices=True)


@pytest.fixture
def deal(riverside, mia, cleo):
    """Mia's deal with Riverside: 40 hours at $100 and a homepage for $6,000."""
    return offer(HOURS, FIXED, client=riverside, owner=mia.user)


class FakePdfs:
    """Stands in for the live app and the storage. A PDF is the JSON of what's on it, so a test can read it back."""

    def __init__(self):
        self.drawn, self.problems, self.while_drawing = [], [], lambda: None

    def draw(self, template, data, language, look, timeout=None):
        self.while_drawing()
        if self.problems and (problem := self.problems.pop(0)):
            raise problem
        self.drawn.append(data)
        return b"%PDF " + json.dumps({"template": template, "language": language, "data": data, "look": look}).encode()

    @staticmethod
    def read(pdf):
        return json.loads(bytes(pdf).removeprefix(b"%PDF "))


@pytest.fixture
def pdf():
    """``problems`` are the errors of the next drawings, or None for one that works."""
    fake, storage = FakePdfs(), FakeStorage()
    with (
        mock.patch("plane.utils.documents._draw", fake.draw),
        mock.patch("plane.utils.documents.S3Storage", storage),
    ):
        yield fake


@pytest.fixture
def sent(pdf, eager, django_capture_on_commit_callbacks):  # noqa: F811
    """Sends the next version of a deal, as its owner would. The PDF is stored and the emails are out."""

    def make(deal, to, **fields):
        with transaction.atomic():
            deal.refresh_from_db()
            draft = proposal_sending.new_version(deal, by=deal.owner)
            proposal_sending.change_draft(draft, revision=draft.revision, **fields)
        with django_capture_on_commit_callbacks(execute=True):
            proposal = proposal_sending.send(
                draft.id,
                by=deal.owner,
                contact_ids=[contact.id for contact in to],
                message="Hi, here it is.",
                valid_until=today_in(deal.workspace) + timedelta(days=30),
                revision=draft.revision,
            )
        proposal.refresh_from_db()
        return proposal

    return make


@pytest.fixture
def calm(monkeypatch):
    """Throttles start at zero. What comes back does that again, between the cases of one test."""
    from rest_framework.throttling import SimpleRateThrottle

    cache = LocMemCache("proposals", {})
    monkeypatch.setattr(SimpleRateThrottle, "cache", cache)
    cache.clear()
    return cache.clear


class LinkReader(APIClient):
    """Someone who opens a proposal with the link from the email. With a ``user`` they're signed in too."""

    def __init__(self, token, user=None, slug="northside", ip="203.0.113.7"):
        super().__init__(HTTP_X_PROPOSAL_LINK=token, REMOTE_ADDR=ip, HTTP_USER_AGENT="Firefox 140 on macOS")
        self.base = f"/api/portal/{slug}/proposal-link/"
        if user:
            self.force_authenticate(user=user)

    def call(self, method, path="", data=None):
        return getattr(self, method)(self.base + path, data, format="json")


@pytest.fixture
def link(calm):
    def make(proposal, user=None, **fields):
        return LinkReader(proposal.link_token, user, **fields)

    return make
