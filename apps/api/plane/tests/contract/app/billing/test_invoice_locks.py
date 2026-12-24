# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""What's on a sent invoice stays put: its hours, budgets, lines and client. Drafts lock no hours."""

import pytest
from django.db import connection
from django.utils import timezone

from plane.db.models import Budget, ClientCompany, ClientCompanyProject, Invoice, InvoiceTime, Service, TimeEntry
from plane.tests.contract.app.billing.conftest import HOUR
from plane.tests.contract.app.billing.test_budget_invoiced import FIXED, HOURS, Books
from plane.tests.contract.app.billing.test_drafts import make, pick
from plane.tests.team import while_open

pytestmark = [pytest.mark.contract, pytest.mark.django_db]

HOURS_STAY = "This time is on INV-0042, so only the note can change. Credit the invoice first if the hours are wrong."
ASK_AN_ADMIN = (
    "This time is on an invoice your client has, so only the note can change. Ask an admin if the hours are wrong."
)
ON_A_DRAFT = "This is on a draft invoice for Bakery. Delete the draft first."


@pytest.fixture
def books(admin, item):
    return Books(admin, item)


@pytest.fixture
def entry(books):
    return books.budget(HOURS).work(2 * HOUR)


def out(draft):
    """Mark a draft as sent."""
    InvoiceTime.objects.filter(line__invoice=draft["id"], entry__isnull=False).update(price=100)
    Invoice.objects.filter(pk=draft["id"]).update(
        number="INV-0042", sent_at=timezone.now(), state="sent", date="2026-12-22", subtotal=200, tax=0, total=200
    )
    return Invoice.objects.get(pk=draft["id"])


@pytest.fixture
def sent(books, entry, admin, bakery):
    return out(make(admin, bakery, pick(books)))


CHANGES = [{"minutes": 180}, {"billable_minutes": 60}, {"date": "2026-12-02"}, {"service_id": None}]


class TestHours:
    @pytest.mark.parametrize("data", CHANGES)
    def test_sent_hours_stay(self, admin, entry, sent, data):
        assert admin.refused("patch", f"time/entries/{entry.id}/", data)[0] == HOURS_STAY
        entry.refresh_from_db()
        assert (entry.minutes, entry.billable_minutes, entry.service_id is None) == (120, 120, False)

    def test_deleting(self, admin, entry, sent):
        assert admin.refused("delete", f"time/entries/{entry.id}/")[0] == HOURS_STAY
        assert TimeEntry.objects.filter(pk=entry.pk).exists()

    def test_a_note_can_change(self, admin, entry, sent):
        admin.ok("patch", f"time/entries/{entry.id}/", {"note": "With the new logo"})
        entry.refresh_from_db()
        assert entry.note == "With the new logo"

    def test_someone_without_money(self, person, web, entry, sent):
        for money in ("none", "own"):
            omar = person(money=money, projects=[web])
            TimeEntry.objects.update(user=omar.user)
            assert omar.refused("patch", f"time/entries/{entry.id}/", {"minutes": 5})[0] == ASK_AN_ADMIN
            assert omar.refused("delete", f"time/entries/{entry.id}/")[0] == ASK_AN_ADMIN
        Budget.objects.update(owner=omar.user)
        assert omar.refused("delete", f"time/entries/{entry.id}/")[0] == HOURS_STAY

    @pytest.mark.parametrize("data", CHANGES)
    def test_drafts_lock_nothing(self, books, admin, bakery, entry, data):
        make(admin, bakery, pick(books))
        admin.ok("patch", f"time/entries/{entry.id}/", data)
        admin.ok("delete", f"time/entries/{entry.id}/")

    def test_after_bill_again(self, books, admin, entry, sent):
        books.credit(sent)
        admin.ok("patch", f"time/entries/{entry.id}/", {"minutes": 60})
        admin.ok("delete", f"time/entries/{entry.id}/")

    def test_a_gift_keeps_them(self, books, admin, entry, sent):
        books.credit(sent, "50")
        assert admin.refused("patch", f"time/entries/{entry.id}/", {"minutes": 60})[0] == HOURS_STAY

    def test_the_time_list_says_what_is_invoiced(self, books, admin, person, web, entry, sent):
        books.work(HOUR, day=2)

        def rows(someone):
            path = f"projects/{web.id}/issues/{books.item.id}/time/"
            return {row["date"].day: row for row in someone.ok("get", path)["entries"]}

        seen = rows(admin)
        assert (seen[1]["locked"]["reason"], seen[2]["locked"]) == ("invoiced", None)
        assert seen[1]["locked"]["params"] == {"number": "INV-0042", "invoice_id": str(sent.id)}
        # Someone who sees no amounts doesn't hear which invoice it is
        locked = rows(person(projects=[web]))[1]["locked"]
        assert (locked["reason"], locked["params"]) == ("invoiced", {})
        assert "INV" not in str(locked)

    def test_moving_the_work_item_keeps_the_invoice(self, admin, books, entry, sent, make_project, bakery):
        shop = make_project("SHOP")
        ClientCompanyProject.objects.create(company=bakery, project=shop)
        TimeEntry.objects.filter(pk=entry.pk).update(project=shop)
        assert books.sums.invoiced == 200
        assert admin.refused("patch", f"time/entries/{entry.id}/", {"minutes": 5})[0] == HOURS_STAY


class TestTogether:
    pytestmark = pytest.mark.django_db(transaction=True)

    def test_what_counts_is_what_the_database_has_now(self, admin, books, entry):
        """Someone changed the entry between the look and the save. The save starts again, and nothing is lost."""

        def other():
            TimeEntry.objects.select_for_update().get(pk=entry.pk)
            TimeEntry.objects.filter(pk=entry.pk).update(minutes=300, billable_minutes=300)

        _, answer = while_open(other, lambda: admin.call("patch", f"time/entries/{entry.id}/", {"note": "Hello"}))
        assert answer.status_code == 204, answer.data
        entry.refresh_from_db()
        assert (entry.minutes, entry.note) == (300, "Hello")

    def test_twice_is_too_often(self, admin, entry, monkeypatch):
        from plane.app.views import time_tracking

        counted = iter(range(1000))
        monkeypatch.setattr(time_tracking.EntrySaver, "what_counts", staticmethod(lambda entry: (next(counted),) * 4))
        monkeypatch.setattr(time_tracking.EntrySaver, "billed", lambda *args: 60)
        answer = admin.call("patch", f"time/entries/{entry.id}/", {"note": "x"})
        assert (answer.status_code, answer.data["error"]) == (409, "Someone changed these hours just now. Look again.")

    def test_an_entry_that_is_going_out(self, admin, books, entry, bakery):
        """The invoice goes out while someone saves the entry."""
        draft = make(admin, bakery, pick(books))

        def send():
            TimeEntry.objects.select_for_update().get(pk=entry.pk)
            out(draft)

        _, answer = while_open(send, lambda: admin.call("patch", f"time/entries/{entry.id}/", {"minutes": 5}))
        assert (answer.status_code, answer.data["error"]) == (400, HOURS_STAY)
        _, answer = while_open(
            lambda: TimeEntry.objects.select_for_update().get(pk=entry.pk),
            lambda: admin.call("delete", f"time/entries/{entry.id}/"),
        )
        assert (answer.status_code, answer.data["error"]) == (400, HOURS_STAY)
        connection.close()


class TestBudgets:
    def test_deleting(self, books, admin, bakery, entry):
        path = f"budgets/{books.line.budget_id}/"
        draft = make(admin, bakery, pick(books))
        assert admin.refused("delete", path)[0] == ON_A_DRAFT
        assert TimeEntry.objects.get().service_id
        sent = out(draft)
        text = "This budget is on an invoice, so it can't be deleted. Finish it instead."
        assert admin.refused("delete", path)[0] == text
        books.credit(sent)
        assert admin.refused("delete", path)[0] == text

    def test_deleting_after_the_draft_is_gone(self, books, admin, bakery, entry):
        draft = make(admin, bakery, pick(books))
        admin.ok("delete", f"invoices/{draft['id']}/")
        admin.ok("delete", f"budgets/{books.line.budget_id}/")

    def test_deleting_a_line(self, books, admin, bakery):
        books.budget(FIXED)
        path = f"budgets/{books.line.budget_id}/lines/{books.line.id}/"
        draft = make(admin, bakery, pick(books, [{"key": "part", "percent": "50"}]))
        assert admin.refused("delete", path)[0] == ON_A_DRAFT
        out(draft)
        assert admin.refused("delete", path)[0] == "This line is on an invoice. Close it instead."

    def test_client_and_currency(self, books, admin, bakery, make_client, entry):
        budget = admin.make_budget([], client_id=str(bakery.id))
        lumen = make_client("Lumen")
        text = "This budget is on an invoice, so its client and currency stay."
        draft = admin.ok("post", "invoices/", {"client_id": str(bakery.id), "currency": "USD"})
        Invoice.objects.get(pk=draft["id"]).lines.create(budget_id=budget["id"], text="Fee")
        for data, field in (({"client_id": str(lumen.id)}, "client_id"), ({"currency": "EUR"}, "currency")):
            assert admin.refused("patch", f"budgets/{budget['id']}/", data) == (text, field)
        admin.ok("patch", f"budgets/{budget['id']}/", {"name": "Other", "client_id": str(bakery.id)})
        admin.ok("delete", f"invoices/{draft['id']}/")
        admin.ok("patch", f"budgets/{budget['id']}/", {"client_id": str(lumen.id), "currency": "EUR"})

    @pytest.mark.parametrize("data", [{"unit": "day"}, {"billing": "fixed", "unit": "piece"}])
    def test_how_a_line_is_billed(self, books, admin, bakery, entry, data):
        def change():
            line = Service.objects.get(pk=books.line.pk)
            path = f"budgets/{line.budget_id}/lines/{line.id}/"
            return admin.call("patch", path, {"version": line.version, "is_confirmed": True, **data})

        draft = make(admin, bakery, pick(books))
        assert change().data["error"] == ON_A_DRAFT
        sent = out(draft)
        assert change().data["error"] == "This line was invoiced. Close it, and add a new one instead."
        books.credit(sent)
        assert change().status_code == 200

    def test_a_price_change_leaves_the_invoice_alone(self, books, admin, sent):
        line = Service.objects.get(pk=books.line.pk)
        data = {"version": line.version, "price": "120", "is_confirmed": True}
        admin.ok("patch", f"budgets/{line.budget_id}/lines/{line.id}/", data)
        assert admin.ok("get", f"invoices/{sent.id}/")["lines"][0]["price"] == "100.00"
        assert books.numbers == ("4760.00", "200.00", "0.00", "200.00")


class TestClients:
    def test_deleting_a_client(self, admin, bakery, make_client):
        lumen = make_client("Lumen")
        draft = make(admin, lumen)
        path = f"clients/{lumen.id}/"
        answer = admin.call("delete", path)
        assert answer.data["error"] == "This client has invoices, so they can't be deleted. Archive them instead."
        assert "invoices" in answer.data["blocked_by"]
        ClientCompany.objects.filter(pk=lumen.pk).update(archived_at=timezone.now())
        assert admin.call("delete", path).data["error"] == (
            "This client has invoices, so they can't be deleted. They stay with your archived clients."
        )
        assert admin.ok("get", f"invoices/{draft['id']}/")["client_name"] == "Lumen"
        admin.ok("delete", f"invoices/{draft['id']}/")
        assert admin.call("delete", path).status_code == 204
