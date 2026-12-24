# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Sent invoices in the history of a client and a deal, and what's left of a person who got one."""

import pytest
from django.utils import timezone

from plane.db.models import ClientContact, InvoiceEmail, InvoiceQuestion, SentDocument
from plane.tests.contract.app.billing.conftest import HOUR, sent
from plane.tests.contract.app.billing.test_budget_invoiced import FIXED, HOURS, Books
from plane.tests.contract.app.billing.test_drafts import make, pick
from plane.utils.client_portal import FORMER_CONTACT
from plane.utils.modules import turn_on
from plane.utils.person_data import export_person, person_of, remove_person

pytestmark = [pytest.mark.contract, pytest.mark.django_db]


def events(person, path):
    rows = person.ok("get", f"{path}/timeline/")["results"]
    return [(row["verb"], row["title"]) for row in rows if row["kind"] == "event" and row["record_type"] == "invoice"]


def test_the_history_of_a_client(ws, admin, item, bakery, ready, person, web):
    turn_on(ws, "sales")
    books = Books(admin, item).budget(HOURS)
    books.work(HOUR)
    invoice = make(admin, bakery, pick(books))
    # A draft can still go away
    assert events(admin, f"clients/{bakery.id}") == []
    invoice = sent(admin, invoice)
    assert events(admin, f"clients/{bakery.id}") == [("sent", invoice["number"])]
    # The budget isn't theirs
    mia = person(money="own", projects=[web], name="Mia")
    assert events(mia, f"clients/{bakery.id}") == []


def test_the_history_of_a_deal(ws, admin, bakery, ready):
    turn_on(ws, "sales")
    deals = [admin.ok("post", "deals/", {"name": name, "client_id": str(bakery.id)}) for name in ("Site", "Shop")]
    for deal in deals:
        admin.ok("post", f"budgets/{deal['budget_id']}/lines/", {"lines": [FIXED]})
        admin.ok("post", f"deals/{deal['id']}/win/", {"start": None})
    choice = {"budget_id": deals[0]["budget_id"], "choices": [{"key": "part", "percent": "50"}]}
    invoice = sent(admin, make(admin, bakery, choice))
    assert events(admin, f"deals/{deals[0]['id']}") == [("sent", invoice["number"])]
    assert events(admin, f"deals/{deals[1]['id']}") == []


def test_someone_who_got_an_invoice(admin, item, bakery, ready):
    books = Books(admin, item).budget(HOURS)
    books.work(HOUR)
    email = ready.email
    invoice = sent(admin, make(admin, bakery, pick(books)), emails=[email.upper(), "boss@bakery.test"])
    rows = InvoiceEmail.objects.filter(invoice=invoice["id"])
    rows.update(state="sent", sent_at=timezone.now())
    InvoiceEmail.objects.create(invoice_id=invoice["id"], email=email, state="failed")
    InvoiceQuestion.objects.create(
        invoice_id=invoice["id"], contact=ready, name=ready.name, email=email, text=f"Why so much? {ready.name}"
    )
    person = person_of(ClientContact.objects.get(pk=ready.pk))
    known = export_person(person)["invoice"]
    assert [row["number"] for row in known] == [invoice["number"]] * 2
    assert "boss@" not in str(known)
    papers = SentDocument.objects.count()
    remove_person(person, by=admin.user, email=email)
    assert sorted((row.name, row.email, row.state) for row in rows.all()) == [
        ("", "boss@bakery.test", "sent"),
        (FORMER_CONTACT, "", "sent"),
    ]
    question = InvoiceQuestion.objects.get()
    assert (question.name, question.email, question.contact) == (FORMER_CONTACT, "", None)
    assert question.text == f"Why so much? {FORMER_CONTACT}"
    # The invoice itself has to be kept
    assert SentDocument.objects.count() == papers
    assert admin.ok("get", f"invoices/{invoice['id']}/")["number"] == invoice["number"]
