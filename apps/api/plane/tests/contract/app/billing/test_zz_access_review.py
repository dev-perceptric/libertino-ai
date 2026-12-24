# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Throwaway: the access review. Each test shows what happens now, so a pass means the leak is there."""

from datetime import date
from decimal import Decimal as D

import pytest
from django.core import mail

from plane.bgtasks.reminders_task import send_reminders
from plane.db.models import Budget, Invoice, InvoiceReminder, RecordActivity, WorkspaceMember
from plane.tests.contract.app.billing.conftest import draft_with, send_draft
from plane.tests.factories import UserFactory, WorkspaceMemberFactory
from plane.utils.payments import record_payment

pytestmark = [pytest.mark.contract, pytest.mark.django_db]


def own_budget(own, web, name="Site"):
    made = own.make_budget([{"name": "Website", "billing": "fixed", "price": "5000"}], name=name, project_id=str(web.id))
    return Budget.objects.get(pk=made["id"])


def test_credit_from_invoices_they_cannot_open(admin, person, web, bakery, sent_invoice):
    other = sent_invoice(total="1000.00")
    fields = {"date": date(2026, 12, 22), "how": "transfer", "by": admin.user}
    record_payment(other, kind="payment", amount=D("1234.56"), **fields)
    own = person(money="own", projects=[web])
    assert own.call("get", f"invoices/{other.id}/").status_code == 404
    draft = draft_with(bakery, "3000.00", by=own.user, budget=own_budget(own, web))
    seen = own.ok("get", f"invoices/{draft.id}/")
    print("client_credit:", seen["client_credit"], "content:", seen["content"].get("credit_used"), seen["content"].get("to_pay"))
    assert seen["client_credit"] is None
    assert seen["content"]["credit_used"] == "234.56"


def test_reminder_gives_the_link_and_another_number(admin, person, web, bakery, sent_invoice, clock, commit):
    own = person(money="own", projects=[web])
    first = sent_invoice(total="100", due_date="2027-01-15")
    theirs = sent_invoice(total="200", due_date="2027-01-16", budget=own_budget(own, web))
    assert own.call("get", f"invoices/{first.id}/").status_code == 404
    assert own.ok("get", f"invoices/{theirs.id}/")["link"] is None
    InvoiceReminder.objects.filter(days=-3).delete()
    clock("2027-01-18T10:00")
    commit(send_reminders)
    assert len(mail.outbox) == 1
    found = own.ok("get", f"invoices/{theirs.id}/reminders/")["reminders"][0]
    print(found)
    assert theirs.link_token in found["text"]
    assert first.number in found["subject"]


def test_nobody_hears_that_stripe_was_connected(ws, admin, stripe, messages, commit):
    second = UserFactory()
    WorkspaceMemberFactory(workspace=ws, member=second, role=20)
    before = RecordActivity.objects.count()
    from plane.tests.contract.app.budget.conftest import Person

    rogue = Person(second)
    commit(rogue.ok, "post", "payment-account/")
    [account] = stripe.accounts
    stripe.finish_form(account)
    assert commit(rogue.ok, "post", "payment-account/check/")["state"] == "ready"
    commit(rogue.ok, "delete", "payment-account/")
    assert messages == [] and mail.outbox == [] and RecordActivity.objects.count() == before
    assert WorkspaceMember.objects.filter(workspace=ws, role=20).count() == 2


def test_budget_name_when_the_client_sees_nothing(admin, web, bakery, contact, ready):
    line = {"name": "Website", "billing": "fixed", "price": "6000"}
    made = admin.make_budget([line], name="Low margin, last chance", project_id=str(web.id))
    base = f"budgets/{made['id']}/"
    parts = admin.ok("put", f"{base}lines/{made['lines'][0]['id']}/payment-plan/", {"equal": 2})["parts"]
    drafted = admin.ok("post", f"{base}payment-plan-parts/{parts[0]['id']}/draft/")
    invoice = send_draft(Invoice.objects.get(pk=drafted["invoice_id"]), by=admin.user)
    cleo = contact(bakery, handles_invoices=True)
    assert Budget.objects.get(pk=made["id"]).client_sees == "nothing"
    assert "Low margin" not in str(cleo.ok("get", f"invoices/{invoice.id}/"))
    [plan] = cleo.ok("get", "payment-plans/")["results"]
    print(plan)
    assert plan["budget_name"] == "Low margin, last chance"
