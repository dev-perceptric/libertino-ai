# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""The tables of invoices, and that a sent one refuses every change."""

from datetime import date, timedelta
from decimal import Decimal

import pytest
from django.db import IntegrityError, transaction
from django.utils import timezone

from plane.bgtasks.deletion_task import hard_delete, soft_delete_related_objects
from plane.db.models import (
    Budget,
    ClientCompany,
    Invoice,
    InvoiceEmail,
    InvoiceLine,
    InvoiceQuestion,
    InvoiceTime,
    Payment,
    TaxRate,
    TimeEntry,
    Workspace,
)

pytestmark = [pytest.mark.contract, pytest.mark.django_db]


def make_invoice(client, budget=None, entry=None, sent=False, **fields):
    """An invoice with a line and a row, straight into the tables."""
    invoice = Invoice.objects.create(workspace=client.workspace, client=client, currency="USD", **fields)
    line = InvoiceLine.objects.create(
        invoice=invoice, budget=budget, service=budget and budget.services.first(), text="Design", amount=100, usual=100
    )
    InvoiceTime.objects.create(line=line, service=line.service, entry=entry, minutes=60, usual=100, amount=100)
    if sent:
        invoice.sent_at, invoice.state = timezone.now(), "sent"
        invoice.save()
    return invoice


@pytest.fixture
def budget(admin, web, bakery):
    data = admin.make_budget([{"name": "Design", "price": "100"}], project_id=str(web.id))
    return Budget.objects.get(pk=data["id"])


@pytest.fixture
def entry(admin, item, budget):
    return TimeEntry.objects.get(pk=admin.logged(item)["id"])


def test_deleting_a_workspace_takes_its_invoices(ws, bakery, budget, entry, admin):
    old = make_invoice(bakery, budget, entry, sent=True, number="INV-0001")
    Payment.objects.create(workspace=ws, invoice=old, amount=10, date=date(2026, 12, 22))
    credit = make_invoice(bakery, budget, sent=True, number="CN-2026-0001", kind="credit_note", credits=old)
    InvoiceLine.objects.create(invoice=make_invoice(bakery, budget, replaces=old), credits_line=credit.lines.first())
    InvoiceEmail.objects.create(invoice=old, email="books@bakery.test")
    InvoiceQuestion.objects.create(invoice=old, text="What's this?")
    ws.delete()
    soft_delete_related_objects("db", "workspace", ws.pk)
    assert not Invoice.objects.exists() and not InvoiceLine.objects.exists() and not Payment.objects.exists()
    Workspace.all_objects.filter(pk=ws.pk).update(deleted_at=timezone.now() - timedelta(days=100))
    hard_delete()
    models = (Workspace, Invoice, InvoiceLine, InvoiceTime, InvoiceEmail, InvoiceQuestion, Payment, ClientCompany)
    assert [model.all_objects.count() for model in models] == [0] * len(models)


def test_two_drafts_without_a_number_are_fine(bakery):
    make_invoice(bakery)
    make_invoice(bakery)
    assert Invoice.objects.filter(number="").count() == 2


def test_a_number_is_used_once(bakery):
    make_invoice(bakery, number="INV-0001")
    with pytest.raises(IntegrityError), transaction.atomic():
        make_invoice(bakery, number="INV-0001")


def test_a_payment_is_above_zero(ws, bakery):
    invoice = make_invoice(bakery, sent=True)
    with pytest.raises(IntegrityError), transaction.atomic():
        Payment.objects.create(workspace=ws, invoice=invoice, amount=0, date=date(2026, 12, 22))


def test_one_default_rate_per_workspace(ws, other_ws):
    TaxRate.objects.create(workspace=ws, name="VAT 21%", percent=21, is_default=True)
    TaxRate.objects.create(workspace=other_ws, name="VAT 21%", percent=21, is_default=True)
    with pytest.raises(IntegrityError), transaction.atomic():
        TaxRate.objects.create(workspace=ws, name="VAT 9%", percent=9, is_default=True)


def test_readable_by(ws, admin, bakery, budget, person, web, other_ws):
    mia = person(money="own", projects=[web])
    mine = Budget.objects.get(pk=mia.make_budget([{"name": "Mine"}], project_id=str(web.id))["id"])
    own, mixed, empty = make_invoice(bakery, mine), make_invoice(bakery, mine), make_invoice(bakery)
    InvoiceLine.objects.create(invoice=mixed, budget=budget)
    # Something typed by hand next to her own budget is fine
    InvoiceLine.objects.create(invoice=own, text="Licence")
    assert set(Invoice.readable_by(admin.user, "northside")) == {own, mixed, empty}
    assert set(Invoice.readable_by(person(money="all").user, "northside")) == {own, mixed, empty}
    assert set(Invoice.readable_by(mia.user, "northside")) == {own}
    Budget.objects.filter(pk=budget.pk).update(owner=None)
    assert set(Invoice.readable_by(mia.user, "northside")) == {own}
    assert not Invoice.readable_by(person(projects=[web]).user, "northside")
    assert not Invoice.readable_by(admin.user, "southside")
    assert not Invoice.readable_by(other_ws.owner, "northside")


INVOICE_FIELDS = {
    "kind": "credit_note", "number": "INV-9999", "currency": "EUR", "date": date(2020, 1, 1),
    "due_date": date(2020, 1, 1), "reference": "x", "po_number": "x", "note": "x", "shows_hours": True,
    "subtotal": Decimal(1), "tax": Decimal(1), "total": Decimal(1), "content": {"total": "1.00"}, "sent_at": None,
    "uses_credit": False,
}  # fmt: skip
LINE_FIELDS = {
    "month": date(2020, 1, 1), "text": "x", "minutes": 1, "quantity": Decimal(1), "unit": "day", "price": Decimal(1),
    "discount": Decimal(1), "usual": Decimal(1), "amount": Decimal(1), "is_custom": True, "is_over": True,
    "is_text_typed": True, "group_by": "week", "bill_again": True, "sort_order": 9.0,
}  # fmt: skip
TIME_FIELDS = {"minutes": 1, "price": Decimal(1), "usual": Decimal(1), "amount": Decimal(1)}
WRITES = [
    (model, field, value)
    for model, fields in ((Invoice, INVOICE_FIELDS), (InvoiceLine, LINE_FIELDS), (InvoiceTime, TIME_FIELDS))
    for field, value in fields.items()
]


class TestSentStays:
    @pytest.fixture
    def sent(self, bakery, budget, entry):
        return make_invoice(bakery, budget, entry, sent=True, number="INV-0001")

    @pytest.mark.parametrize("model, field, value", WRITES, ids=lambda value: getattr(value, "__name__", None))
    def test_a_sent_invoice_refuses_every_write(self, sent, model, field, value):
        before = model.objects.values().get()
        row = model.objects.get()
        setattr(row, field, value)
        for write in (
            row.save,
            lambda: row.save(update_fields=[field]),
            lambda: model.objects.filter(pk=row.pk).update(**{field: value}),
            lambda: model.objects.bulk_update([row], [field]),
        ):
            with pytest.raises(ValueError, match="stays as it is"), transaction.atomic():
                write()
        assert model.objects.values().get() == before

    def test_every_field_is_in_the_list(self):
        """A new field is either frozen and tested above, or free on purpose."""
        links = {"id", "workspace", "client", "credits", "replaces", "sent_by", "owner", "invoice", "budget", "service"}
        links |= {"created_at", "tax_rate", "credits_line", "line", "entry", "expense", "send_on", "send_plan"}
        for model, fields in ((Invoice, INVOICE_FIELDS), (InvoiceLine, LINE_FIELDS), (InvoiceTime, TIME_FIELDS)):
            names = {field.name for field in model._meta.concrete_fields}
            assert names - model.MAY_CHANGE - links == set(fields)

    def test_another_record_behind_it(self, sent, bakery, make_client):
        other = make_client("Lumen")
        sent.client = other
        with pytest.raises(ValueError):
            sent.save()
        with pytest.raises(ValueError):
            Invoice.objects.filter(pk=sent.pk).update(client=other)
        theirs = Budget.objects.create(workspace=other.workspace, client=other, name="x", number="x")
        with pytest.raises(ValueError):
            sent.lines.update(budget=theirs)

    def test_nothing_is_deleted_or_added(self, sent):
        line, time = sent.lines.get(), InvoiceTime.objects.get()
        for write in (
            sent.delete,
            lambda: sent.delete(soft=False),
            Invoice.objects.filter(pk=sent.pk).delete,
            line.delete,
            lambda: sent.lines.all().delete(soft=False),
            time.delete,
            line.times.all().delete,
            lambda: InvoiceLine.objects.create(invoice=sent, text="More"),
            lambda: InvoiceLine.objects.bulk_create([InvoiceLine(invoice=sent, text="More")]),
            lambda: InvoiceTime.objects.create(line=line, minutes=60),
            lambda: InvoiceTime.objects.bulk_create([InvoiceTime(line=line, minutes=60)]),
        ):
            with pytest.raises(ValueError, match="stays as it is"):
                write()
        assert (InvoiceLine.objects.count(), InvoiceTime.objects.count()) == (1, 1)

    def test_what_happens_to_it_afterwards_does_change(self, sent, admin):
        now = timezone.now()
        for field, value in {
            "state": "paid", "link_token": "abc", "first_opened_at": now, "owner": admin.user, "version": 7,
            "paid_on": date(2027, 1, 18), "reminders_paused": "person",
        }.items():  # fmt: skip
            setattr(sent, field, value)
            sent.save()
            Invoice.objects.filter(pk=sent.pk).update(**{field: value})
        stored = Invoice.objects.get()
        assert (stored.state, stored.link_token, stored.version, stored.owner) == ("paid", "abc", 7, admin.user)

    def test_records_that_are_gone_only_empty_the_link(self, sent, budget, entry):
        entry.delete(soft=False)
        assert InvoiceTime.objects.get().entry_id is None
        soft_delete_related_objects("db", "service", budget.services.get().pk)
        budget.delete(soft=False)
        line, time = InvoiceLine.objects.get(), InvoiceTime.objects.get()
        assert (line.budget_id, line.service_id, time.service_id) == (None, None, None)
        assert (line.amount, time.minutes, time.amount) == (100, 60, 100)

    def test_a_draft_changes_freely(self, bakery, budget):
        draft = make_invoice(bakery, budget)
        draft.note = "Hello"
        draft.save()
        draft.lines.update(text="Other")
        draft.delete(soft=False)
        assert not Invoice.all_objects.exists() and not InvoiceTime.all_objects.exists()
