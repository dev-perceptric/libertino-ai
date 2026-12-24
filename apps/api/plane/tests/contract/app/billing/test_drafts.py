# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Making a draft invoice, changing it, and how it follows the hours behind it."""

import json
from datetime import timedelta
from threading import Barrier, Thread

import pytest
from django.db import connection
from django.test.utils import CaptureQueriesContext
from django.utils import timezone

from plane.bgtasks.deletion_task import hard_delete, soft_delete_related_objects
from plane.bgtasks.invoice_task import deliver_invoice
from plane.db.models import (
    BillingSettings,
    Budget,
    ClientCompany,
    ClientWorkItem,
    DocumentStyle,
    Invoice,
    InvoiceLine,
    InvoiceTime,
    Issue,
    RecordActivity,
    TaxRate,
    TimeEntry,
)
from plane.tests.contract.app.billing.conftest import HOUR, Person, sent
from plane.tests.contract.app.billing.test_budget_invoiced import CEILING, FIXED, HOURS, Books
from plane.utils.modules import turn_on

pytestmark = [pytest.mark.contract, pytest.mark.django_db]

HOURS_SO_FAR = [{"key": "hours"}]


@pytest.fixture
def books(admin, item):
    return Books(admin, item)


def pick(books, choices=None, **fields):
    return {"budget_id": str(books.line.budget_id), "choices": choices or HOURS_SO_FAR, **fields}


def make(person, client, *picks, **fields):
    return person.ok(
        "post", "invoices/", {"client_id": str(client.id), "currency": "USD", "budgets": list(picks), **fields}
    )


def amounts(invoice):
    return [(line["text"], line["amount"]) for line in invoice["lines"]]


def change(person, invoice, path="", method="patch", **data):
    """Change a draft as it was last seen."""
    return person.ok(method, f"invoices/{invoice['id']}/{path}", {"version": invoice["version"], **data})


def get(person, invoice):
    return person.ok("get", f"invoices/{invoice['id']}/")


class TestMaking:
    def test_what_a_draft_says(self, books, admin, bakery):
        books.budget(HOURS, po_number="PO-5566").work(2 * HOUR)
        draft = make(admin, bakery, pick(books))
        expected = {
            **{"kind": "invoice", "number": "", "state": "draft", "is_overdue": False, "client_name": "Bakery"},
            **{"currency": "USD", "date": None, "due_date": None, "send_on": None, "still_to_pay": None, "version": 1},
            **{"subtotal": "200.00", "tax": "0.00", "total": "200.00", "can_edit": True, "can_send": True},
            **{"owner_name": "Tess Hill", "po_number": "PO-5566", "credits": None, "replaces": None},
        }
        assert {key: draft[key] for key in expected} == expected
        [line] = draft["lines"]
        assert {**line, "id": None, "budget_id": None, "service_id": None} == {
            **{"id": None, "budget_id": None, "service_id": None, "text": "Design", "minutes": 120, "quantity": "2"},
            **{"unit": "hour", "price": "100.00", "discount": "0.00", "tax_rate_id": None, "usual": "200.00"},
            **{"amount": "200.00", "is_custom": False, "is_over": False, "is_hours": True, "is_expense": False},
            "month": None,
            **{"changed": None, "left": None},
        }
        [budget] = draft["budgets"]
        assert {**budget, "id": None} == {
            **{"id": None, "name": "Website", "agreed": "4000.00", "invoiced": "0.00", "this_invoice": "200.00"},
            **{"left": "3800.00", "over_minutes": 0, "service_ids_over": [], "waiting_minutes": 0, "group_by": "line"},
            **{"extra": "0.00", "not_extra_anymore": 0},
        }
        assert [row["key"] for row in draft["missing"]] == [
            *("legal_name", "address", "bank", "payment_days", "tax", "client_address", "recipient")
        ]
        assert draft["missing"][0]["url"] == "/northside/settings/billing"
        assert draft["missing"][-1]["url"] == f"/northside/clients/{bakery.id}/?tab=billing"
        assert draft["content"]["lines"] == [
            {
                **{"text": "Design", "minutes": 120, "quantity": "2", "unit": "hour", "price": "100.00"},
                **{"discount": "0.00", "tax_percent": None, "amount": "200.00"},
            }
        ]
        assert draft["content"]["period"] == {"from": "2026-12-01", "to": "2026-12-01"}
        row = RecordActivity.objects.get(record_type="invoice")
        assert (row.verb, row.actor, str(row.record_id)) == ("created", admin.user, draft["id"])

    def test_part_of_a_fixed_price_next_to_hours(self, books, admin, bakery):
        books.budget(HOURS).work(HOUR)
        first = pick(books)
        books.budget(FIXED)
        draft = make(admin, bakery, first, pick(books, [{"key": "part", "percent": "50"}]))
        assert amounts(draft) == [("Design", "100.00"), ("Shop", "3000.00")]
        assert draft["lines"][1]["is_hours"] is False

    @pytest.mark.parametrize("key", ["hours", "rest"])
    def test_up_to_a_day(self, books, admin, bakery, key):
        books.budget(HOURS).work(10 * HOUR)
        books.work(5 * HOUR, day=20)
        path = f"invoices/choices/?budget={books.line.budget_id}&until=2026-12-05"
        [budget] = admin.ok("get", path)["budgets"]
        shown = next(choice["amount"] for choice in budget["choices"] if choice["key"] == key)
        assert shown == "1000.00"
        assert make(admin, bakery, pick(books, [{"key": key, "until": "2026-12-05"}]))["total"] == shown

    def test_tax(self, ws, books, admin, bakery):
        TaxRate.objects.create(workspace=ws, name="VAT 21%", percent=21, is_default=True)
        books.budget(HOURS).work(2 * HOUR)
        draft = make(admin, bakery, pick(books))
        assert (draft["subtotal"], draft["tax"], draft["total"]) == ("200.00", "42.00", "242.00")
        assert draft["content"]["taxes"] == [
            {"name": "VAT 21%", "percent": "21", "note": "", "subtotal": "200.00", "amount": "42.00"}
        ]

    def test_a_draft_without_a_budget(self, ws, admin, bakery, person):
        rate = TaxRate.objects.create(workspace=ws, name="VAT 21%", percent=21)
        draft = make(admin, bakery)
        assert (draft["lines"], draft["total"]) == ([], "0.00")
        line = {"text": "License", "quantity": "3", "unit": "piece", "price": "40", "tax_rate_id": str(rate.id)}
        draft = change(admin, draft, "lines/", "post", **line)
        assert (draft["subtotal"], draft["tax"], draft["total"]) == ("120.00", "25.20", "145.20")
        mia = person(money="own")
        assert mia.call("post", "invoices/", {"client_id": str(bakery.id), "currency": "USD"}).status_code == 403
        assert mia.call("get", f"invoices/{draft['id']}/").status_code == 404

    def test_nothing_to_bill(self, books, admin, bakery):
        books.budget(HOURS)
        data = {"client_id": str(bakery.id), "currency": "USD", "budgets": [pick(books)]}
        assert admin.refused("post", "invoices/", data)[0] == "There's nothing to bill here yet."
        assert not Invoice.objects.exists()

    def test_budgets_of_one_client_and_currency_only(self, books, admin, bakery, make_client):
        text = "Everything on an invoice has the same client and currency."
        books.budget(FIXED, currency="EUR")
        data = {"client_id": str(bakery.id), "currency": "USD", "budgets": [pick(books, [{"key": "rest"}])]}
        assert admin.refused("post", "invoices/", data)[0] == text
        lumen = make_client("Lumen")
        other = admin.make_budget([FIXED], client_id=str(lumen.id))
        data["budgets"] = [{"budget_id": other["id"], "choices": [{"key": "rest"}]}]
        assert admin.refused("post", "invoices/", data)[0] == text

    def test_ids_of_another_workspace(self, ws, books, admin, bakery, other_ws):
        turn_on(other_ws, "billing")
        olga = Person(other_ws.owner, base="/api/workspaces/southside")
        books.budget(HOURS).work(HOUR)
        draft = make(admin, bakery, pick(books))
        theirs = ClientCompany.objects.create(workspace=other_ws, name="Theirs")
        for client in (bakery, theirs):
            data = {"client_id": str(client.id), "currency": "USD", "budgets": [pick(books)]}
            assert olga.call("post", "invoices/", data).status_code == 404
        assert olga.call("get", f"invoices/{draft['id']}/").status_code == 404
        assert olga.ok("get", "invoices/") == {"results": [], "total": 0}
        their_draft = make(olga, theirs)
        path = f"invoices/{their_draft['id']}/"
        assert olga.call("post", f"{path}lines/", {"version": 1, **pick(books)}).status_code == 404
        rate = TaxRate.objects.create(workspace=ws, name="Ours", percent=1)
        line = {"version": 1, "text": "x", "quantity": "1", "price": "1", "tax_rate_id": str(rate.id)}
        assert olga.refused("post", f"{path}lines/", line)[1] == "tax_rate_id"
        assert olga.refused("patch", path, {"version": 1, "owner_id": str(admin.user.id)})[1] == "owner_id"
        our_line = draft["lines"][0]["id"]
        assert olga.call("patch", f"{path}lines/{our_line}/", {"version": 1, "text": "x"}).status_code == 404
        # A line of another invoice of our own neither
        mine = make(admin, bakery)
        path = f"invoices/{mine['id']}/lines/{our_line}/"
        assert admin.call("patch", path, {"version": 1, "text": "x"}).status_code == 404

    @pytest.mark.parametrize(
        "choices",
        [
            [{"key": "x"}],
            [{"key": "part"}],
            [{"key": "part", "percent": "0"}],
            [{"key": "part", "percent": "50", "amount": "5"}],
            [{"key": "rest"}, {"key": "hours"}],
            [{"key": "hours"}, {"key": "hours"}],
            [],
        ],
    )
    def test_choices_that_make_no_sense(self, books, admin, bakery, choices):
        books.budget(HOURS).work(HOUR)
        data = {"client_id": str(bakery.id), "currency": "USD"}
        data["budgets"] = [{"budget_id": str(books.line.budget_id), "choices": choices}]
        assert admin.call("post", "invoices/", data).status_code == 400


class TestGroups:
    def test_every_grouping_comes_to_the_same(self, ws, books, admin, bakery, make_item, web):
        """Table B: 20 minutes of each of three people."""
        from plane.tests.factories import UserFactory

        BillingSettings.objects.create(workspace=ws, names_people=True)
        books.budget(HOURS)
        for day, name in ((1, "Ann"), (8, "Bea"), (15, "Cas")):
            entry = books.work(20, day)
            entry.user, entry.issue = UserFactory(first_name=name, last_name="Lee"), make_item(web, bakery)
            entry.save()
        ClientWorkItem.objects.update(is_shared=True)
        for number, item in enumerate(Issue.objects.filter(client_items__isnull=False).order_by("created_at"), 1):
            Issue.objects.filter(pk=item.pk).update(name=f"Page {number}")
        draft = make(admin, bakery, pick(books))
        assert amounts(draft) == [("Design", "100.00")]
        budget_id = str(books.line.budget_id)
        thirds = ("33.33", "33.33", "33.34")
        for by, texts in {
            "person": ("Ann Lee", "Bea Lee", "Cas Lee"),
            "work_item": ("Page 1", "Page 2", "Page 3"),
            "week": ("Week of November 30", "Week of December 7", "Week of December 14"),
        }.items():
            draft = change(admin, draft, "group/", "post", budget_id=budget_id, by=by)
            assert amounts(draft) == list(zip(texts, thirds))
            assert (draft["total"], draft["budgets"][0]["group_by"]) == ("100.00", by)
        draft = change(admin, draft, "group/", "post", budget_id=budget_id, by="total")
        assert amounts(draft) == [("Website", "100.00")]
        assert InvoiceTime.all_objects.count() == 3

    def test_work_that_is_not_shared_has_no_name(self, books, admin, bakery):
        books.budget(HOURS).work(HOUR)
        Issue.objects.update(name="Secret plan")
        draft = make(admin, bakery, pick(books, group_by="work_item"))
        assert amounts(draft) == [("Other work", "100.00")]
        assert "Secret" not in json.dumps(draft, default=str)

    def test_names_need_a_yes(self, books, admin, bakery):
        books.budget(HOURS).work(HOUR)
        data = {"client_id": str(bakery.id), "currency": "USD", "budgets": [pick(books, group_by="person")]}
        text = "Names are switched off for invoices. An admin can change that in Billing."
        assert admin.refused("post", "invoices/", data)[0] == text
        draft = make(admin, bakery, pick(books))
        data = {"version": 1, "budget_id": str(books.line.budget_id), "by": "person"}
        assert admin.refused("post", f"invoices/{draft['id']}/group/", data)[0] == text

    def test_one_price_or_no_price(self, books, admin, bakery):
        books.budget(HOURS)
        budget = admin.make_budget([HOURS, {"name": "Advice", "price": "150"}], project_id=str(books.item.project_id))
        for books.line in Budget.objects.get(pk=budget["id"]).services.all():
            books.work(HOUR)
        draft = make(admin, bakery, pick(books, group_by="total"))
        [line] = draft["lines"]
        assert (line["amount"], line["minutes"], line["quantity"], line["price"]) == ("250.00", 120, None, None)
        draft = change(admin, draft, "group/", "post", budget_id=budget["id"], by="line")
        assert [(row["quantity"], row["price"]) for row in draft["lines"]] == [("1", "100.00"), ("1", "150.00")]

    def test_what_stays_and_goes_when_regrouping(self, ws, books, admin, bakery):
        rate = TaxRate.objects.create(workspace=ws, name="VAT 9%", percent=9)
        books.budget(HOURS).work(2 * HOUR)
        draft = make(admin, bakery, pick(books))
        path = f"lines/{draft['lines'][0]['id']}/"
        draft = change(admin, draft, path, amount="150", text="Nice work", tax_rate_id=str(rate.id))
        draft = change(admin, draft, path, discount="10")
        draft = change(admin, draft, "group/", "post", budget_id=str(books.line.budget_id), by="week")
        [line] = draft["lines"]
        assert (line["text"], line["discount"], line["amount"], line["is_custom"]) == (
            *("Week of November 30", "10.00", "180.00", False),
        )
        assert line["tax_rate_id"] == str(rate.id)


class TestFollowing:
    def test_a_draft_follows_its_hours(self, books, admin, bakery):
        entry = books.budget(HOURS).work(2 * HOUR)
        draft = make(admin, bakery, pick(books))
        TimeEntry.objects.filter(pk=entry.pk).update(minutes=300, billable_minutes=300)
        with CaptureQueriesContext(connection) as queries:
            found = get(admin, draft)
        assert found["total"] == "500.00" == found["content"]["total"]
        assert found["lines"][0]["changed"] == {
            **{"minutes_before": 120, "price_before": None, "amount_before": "200.00"}
        }
        assert not [query for query in queries if query["sql"].startswith(("UPDATE", "INSERT", "DELETE"))]
        assert InvoiceLine.objects.get().minutes == 120
        assert [row["total"] for row in admin.ok("get", "invoices/")["results"]] == ["500.00"]
        seen = change(admin, found, "seen/", "post")
        assert (seen["lines"][0]["changed"], seen["total"]) == (None, "500.00")
        assert (InvoiceLine.objects.get().minutes, InvoiceTime.objects.get().minutes) == (300, 300)

    def test_another_price(self, books, admin, bakery):
        books.budget(HOURS).work(2 * HOUR)
        draft = make(admin, bakery, pick(books))
        books.price(120)
        found = get(admin, draft)
        assert (found["total"], found["lines"][0]["price"]) == ("240.00", "120.00")
        assert found["lines"][0]["changed"]["price_before"] == "100.00"

    def test_a_typed_amount_stays(self, books, admin, bakery):
        entry = books.budget(HOURS).work(2 * HOUR)
        draft = make(admin, bakery, pick(books))
        path = f"lines/{draft['lines'][0]['id']}/"
        draft = change(admin, draft, path, amount="180")
        assert (draft["total"], draft["lines"][0]["is_custom"]) == ("180.00", True)
        TimeEntry.objects.filter(pk=entry.pk).update(minutes=300, billable_minutes=300)
        found = get(admin, draft)
        assert (found["total"], found["lines"][0]["changed"]["minutes_before"]) == ("180.00", 120)
        assert (found["content"]["lines"][0]["quantity"], found["content"]["lines"][0]["price"]) == (None, None)
        found = change(admin, found, path, amount=None)
        assert (found["total"], found["lines"][0]["is_custom"]) == ("500.00", False)

    def test_hours_that_moved_away_free_the_draft(self, books, admin, bakery):
        entry = books.budget(HOURS).work(2 * HOUR)
        draft = make(admin, bakery, pick(books))
        first = books.line
        books.budget({**HOURS, "name": "Other"})
        TimeEntry.objects.filter(pk=entry.pk).update(service=books.line)
        found = get(admin, draft)
        assert (found["total"], found["lines"][0]["minutes"], found["content"]["lines"]) == ("0.00", 0, [])
        assert "lines" in [row["key"] for row in found["missing"]]
        assert make(admin, bakery, pick(books))["total"] == "200.00"
        TimeEntry.objects.filter(pk=entry.pk).delete()
        assert get(admin, draft)["total"] == "0.00"
        assert first.name == "Design"

    def test_two_drafts_share_a_ceiling(self, books, admin, bakery):
        """Forty hours were agreed. The first draft holds 30, so the second gets 10, and 12 are over."""
        books.budget(CEILING).work(30 * HOUR)
        first = make(admin, bakery, pick(books))
        books.work(22 * HOUR, day=2)
        second = make(admin, bakery, pick(books))
        assert (first["total"], second["total"]) == ("3000.00", "1000.00")
        assert second["budgets"][0]["over_minutes"] == 12 * HOUR
        TimeEntry.objects.filter(date="2026-12-01").update(billable_minutes=35 * HOUR, minutes=35 * HOUR)
        assert (get(admin, first)["total"], get(admin, second)["total"]) == ("3500.00", "500.00")
        admin.ok("delete", f"invoices/{first['id']}/")
        assert get(admin, second)["total"] == "2200.00"

    def test_fifty_drafts_take_as_many_queries_as_one(self, books, admin, bakery):
        def count():
            with CaptureQueriesContext(connection) as queries:
                admin.ok("get", "invoices/?limit=200")
            return len(queries)

        books.budget(HOURS).work(HOUR)
        make(admin, bakery, pick(books))
        one = count()
        for day in range(2, 22):
            if day % 4 == 0:
                books.budget(HOURS)
            books.work(HOUR, day)
            make(admin, bakery, pick(books))
        assert count() == one

    @pytest.mark.django_db(transaction=True)
    def test_two_drafts_never_hold_the_same_hour(self, books, admin, bakery):
        books.budget(HOURS).work(2 * HOUR)
        data = {"client_id": str(bakery.id), "currency": "USD", "budgets": [pick(books)]}
        start, answers = Barrier(2), []

        def press():
            try:
                start.wait()
                answers.append(admin_again().call("post", "invoices/", data))
            finally:
                connection.close()

        def admin_again():
            return Person(admin.user)

        threads = [Thread(target=press) for _ in range(2)]
        [thread.start() for thread in threads]
        [thread.join(timeout=60) for thread in threads]
        by_status = {answer.status_code: answer.data for answer in answers}
        assert set(by_status) == {201, 400}
        assert by_status[201]["total"] == "200.00"
        assert by_status[400]["error"] == "There's nothing to bill here yet."


class TestPastWhatWasAgreed:
    def test_past_the_agreed_price_asks(self, books, admin, bakery):
        books.budget(FIXED).bill_part("5000")
        data = {
            **{"client_id": str(bakery.id), "currency": "USD"},
            "budgets": [pick(books, [{"key": "part", "amount": "1500"}])],
        }
        answer = admin.call("post", "invoices/", data)
        assert answer.status_code == 409
        assert answer.data == {
            "code": "over_agreed",
            "error": "This is $500.00 more than you agreed. Bill it anyway?",
            "over": "500.00",
        }
        assert Invoice.objects.count() == 1
        draft = admin.ok("post", "invoices/", {**data, "is_confirmed": True})
        assert (draft["total"], draft["lines"][0]["is_over"]) == ("1500.00", True)
        path = f"invoices/{draft['id']}/lines/{draft['lines'][0]['id']}/"
        assert change(admin, draft, f"lines/{draft['lines'][0]['id']}/", amount="900")["total"] == "900.00"
        answer = admin.call("patch", path, {"version": 2, "amount": "1200"})
        assert (answer.status_code, answer.data["over"]) == (409, "200.00")
        assert admin.ok("patch", path, {"version": 2, "amount": "1200", "is_confirmed": True})["total"] == "1200.00"

    def test_another_part_leaves_the_rest(self, books, admin, bakery):
        books.budget(FIXED)
        draft = make(admin, bakery, pick(books, [{"key": "part", "percent": "50"}]))
        draft = change(admin, draft, f"lines/{draft['lines'][0]['id']}/", amount="2000")
        assert (draft["lines"][0]["is_custom"], draft["budgets"][0]["left"]) == (False, "4000.00")
        assert make(admin, bakery, pick(books, [{"key": "rest"}]))["total"] == "4000.00"

    def test_billing_the_hours_over(self, books, admin, bakery):
        """Table C, row 3."""
        books.budget(CEILING)
        for day, hours in enumerate((38, 5, 9), start=1):
            books.work(hours * HOUR, day)
        draft = make(admin, bakery, pick(books))
        [budget] = draft["budgets"]
        service_id = str(books.line.id)
        assert (budget["over_minutes"], budget["service_ids_over"]) == (12 * HOUR, [service_id])
        draft = change(admin, draft, "over/", "post", service_id=service_id)
        assert [(line["is_over"], line["minutes"], line["amount"]) for line in draft["lines"]] == [
            *((False, 40 * HOUR, "4000.00"), (True, 12 * HOUR, "1200.00")),
        ]
        assert (draft["budgets"][0]["over_minutes"], draft["budgets"][0]["service_ids_over"]) == (0, [])
        # More hours later make the same line longer
        books.work(3 * HOUR, 9)
        assert get(admin, draft)["budgets"][0]["over_minutes"] == 3 * HOUR
        draft = change(admin, draft, "over/", "post", service_id=service_id)
        assert [line["amount"] for line in draft["lines"]] == ["4000.00", "1500.00"]
        path, data = f"invoices/{draft['id']}/over/", {"version": draft["version"], "service_id": service_id}
        assert admin.refused("post", path, data)[0] == "There are no hours over what was agreed."


class TestChanging:
    @pytest.fixture
    def draft(self, books, admin, bakery):
        books.budget(HOURS).work(2 * HOUR)
        return make(admin, bakery, pick(books))

    def test_its_details(self, admin, draft, person):
        mia = person(money="all", name="Mia")
        new = {
            "reference": "R1",
            "po_number": "PO-1",
            "note": "Thanks!",
            "date": "2026-12-20",
            "due_date": "2027-01-20",
        }
        draft = change(admin, draft, **new, owner_id=str(mia.user.id), shows_hours=True)
        assert {key: draft[key] for key in new} == new
        assert (draft["owner_name"], draft["shows_hours"], draft["version"]) == ("Mia Diaz", True, 2)
        assert (draft["content"]["reference"], draft["content"]["note"]) == ("R1", "Thanks!")

    @pytest.mark.parametrize(
        "data, field",
        [
            ({"date": "2026-12-23"}, "date"),
            ({"date": "2026-12-20", "due_date": "2026-12-19"}, "due_date"),
            ({"owner_id": "00000000-0000-0000-0000-000000000000"}, "owner_id"),
            ({"discount": "101"}, "discount"),
            ({"note": "x" * 2001}, "note"),
        ],
    )
    def test_what_is_refused(self, admin, draft, data, field):
        text, about = admin.refused("patch", f"invoices/{draft['id']}/", {"version": 1, **data})
        assert text and about == field

    def test_a_guest_cannot_look_after_it(self, admin, draft, person):
        for someone in (person(role=5), person(money="none")):
            data = {"version": 1, "owner_id": str(someone.user.id)}
            assert admin.refused("patch", f"invoices/{draft['id']}/", data)[1] == "owner_id"

    def test_stale_version(self, admin, draft):
        change(admin, draft, note="First")
        for method, path, data in (
            ("patch", "", {"note": "Second"}),
            ("post", "lines/", {"text": "x", "quantity": "1", "price": "1"}),
            ("patch", f"lines/{draft['lines'][0]['id']}/", {"text": "x"}),
            ("post", "seen/", {}),
        ):
            answer = admin.call(method, f"invoices/{draft['id']}/{path}", {"version": 1, **data})
            assert (answer.status_code, answer.data["code"]) == (409, "changed")
            assert answer.data["error"] == (
                "Someone changed this draft while you were working. Here's the newest version."
            )
            assert (answer.data["invoice"]["note"], answer.data["invoice"]["version"]) == ("First", 2)
        assert admin.refused("patch", f"invoices/{draft['id']}/", {"note": "x"})[1] == "version"

    def test_a_sent_one_stays(self, admin, draft):
        invoice = Invoice.objects.get()
        invoice.sent_at, invoice.state = timezone.now(), "sent"
        invoice.save()
        line = f"lines/{draft['lines'][0]['id']}/"
        for method, path, data in (
            ("patch", "", {"note": "x"}),
            ("delete", "", {}),
            ("post", "lines/", {"text": "x", "quantity": "1", "price": "1"}),
            ("patch", line, {"text": "x"}),
            ("delete", line, {}),
            ("post", "order/", {"line_ids": [draft["lines"][0]["id"]]}),
            ("post", "group/", {"budget_id": draft["lines"][0]["budget_id"], "by": "week"}),
            ("post", "over/", {"service_id": draft["lines"][0]["service_id"]}),
            ("post", "seen/", {}),
        ):
            answer = admin.call(method, f"invoices/{draft['id']}/{path}", {"version": 1, **data})
            assert (answer.status_code, answer.data["code"]) == (409, "sent"), (method, path)
        assert answer.data["error"] == "This invoice went out, so it stays as it is. Credit it to put something right."

    def test_typed_lines(self, admin, draft):
        draft = change(admin, draft, "lines/", "post", text="Fonts", quantity="2", price="19.99")
        line = draft["lines"][1]
        assert (line["amount"], line["unit"], line["is_hours"], line["budget_id"]) == ("39.98", "piece", False, None)
        path = f"lines/{line['id']}/"
        draft = change(admin, draft, path, price="20", discount="50", text="Two fonts")
        assert amounts(draft)[1] == ("Two fonts", "20.00")
        draft = change(admin, draft, path, amount="15")
        assert (amounts(draft)[1], draft["lines"][1]["discount"]) == (("Two fonts", "15.00"), "0.00")
        draft = change(admin, draft, "order/", "post", line_ids=[line["id"], draft["lines"][0]["id"]])
        assert [row["text"] for row in draft["lines"]] == ["Two fonts", "Design"]
        draft = change(admin, draft, path, "delete")
        assert amounts(draft) == [("Design", "200.00")]
        for data in ({"text": "x"}, {"text": "x", "quantity": "1", "price": "-5"}, {"quantity": "1", "price": "5"}):
            admin.refused("post", f"invoices/{draft['id']}/lines/", {"version": draft["version"], **data})

    def test_hours_say_how_many_there_are(self, admin, draft):
        path = f"invoices/{draft['id']}/lines/{draft['lines'][0]['id']}/"
        for data in ({"quantity": "5"}, {"price": "5"}):
            assert admin.refused("patch", path, {"version": 1, **data})[0] == (
                "The hours say how much this is. Change the amount instead."
            )

    def test_order_has_every_line(self, admin, draft):
        for ids in ([], [draft["lines"][0]["id"]] * 2, ["00000000-0000-0000-0000-000000000000"]):
            data = {"version": 1, "line_ids": ids}
            assert admin.call("post", f"invoices/{draft['id']}/order/", data).status_code == 400

    def test_more_from_a_budget(self, books, admin, draft):
        books.work(HOUR, 2)
        draft = change(admin, draft, "lines/", "post", **pick(books))
        assert amounts(draft) == [("Design", "200.00"), ("Design", "100.00")]

    def test_discount_on_everything(self, admin, draft):
        draft = change(admin, draft, "lines/", "post", text="Hosting", quantity="1", price="1234.56")
        draft = change(admin, draft, discount="7.5")
        assert [line["amount"] for line in draft["lines"]] == ["185.00", "1141.97"]
        assert {line["discount"] for line in draft["lines"]} == {"7.50"}
        assert [line["amount"] for line in change(admin, draft, discount="0")["lines"]] == ["200.00", "1234.56"]

    def test_a_discount_on_a_typed_amount(self, admin, draft):
        draft = change(admin, draft, f"lines/{draft['lines'][0]['id']}/", amount="150")
        draft = change(admin, draft, discount="10")
        assert (draft["total"], draft["lines"][0]["is_custom"]) == ("135.00", True)
        assert change(admin, draft, discount="0")["total"] == "150.00"

    def test_the_budget_follows_a_discount(self, books, admin, draft):
        draft = change(admin, draft, discount="10")
        assert (draft["subtotal"], f"{books.sums.on_drafts:.2f}") == ("180.00", "180.00")
        draft = change(admin, draft, f"lines/{draft['lines'][0]['id']}/", discount="50")
        assert (draft["subtotal"], f"{books.sums.on_drafts:.2f}") == ("100.00", "100.00")
        books.budget(FIXED, name="Shop")
        shop = make(admin, books.line.budget.client, pick(books, [{"key": "part", "amount": "3000"}]))
        assert change(admin, shop, discount="10")["subtotal"] == "2700.00"
        assert books.sums.on_drafts == 2700

    def test_a_due_date_that_passed(self, admin, draft, clock):
        draft = change(admin, draft, due_date="2026-12-23")
        clock("2026-12-26T10:00")
        draft = change(admin, draft, note="Thanks!", discount="10")
        assert (draft["note"], draft["total"]) == ("Thanks!", "180.00")
        for dates in ({"due_date": "2026-12-24"}, {"date": "2026-12-25"}):
            data = {"version": draft["version"], **dates}
            assert admin.refused("patch", f"invoices/{draft['id']}/", data)[1] == "due_date"

    def test_the_message_to_start_with(self, ws, admin, draft, person, web, books):
        assert draft["email_text"] == ""
        BillingSettings.objects.create(workspace=ws, email_text="Here's your invoice.")
        # Also for someone who can't open the settings
        for someone in (admin, person(money="all")):
            assert get(someone, draft)["email_text"] == "Here's your invoice."

    def test_the_history_keeps_amounts_apart(self, admin, draft):
        change(admin, draft, f"lines/{draft['lines'][0]['id']}/", amount="150", text="Nice work")
        rows = RecordActivity.objects.filter(record_type="invoice", verb="updated")
        assert {(row.field, row.is_money) for row in rows} == {("line_text", False), ("line_amount", True)}

    def test_deleting_a_draft_frees_its_hours(self, books, admin, draft, bakery, ws):
        admin.ok("delete", f"invoices/{draft['id']}/")
        assert not Invoice.all_objects.exists() and not InvoiceTime.all_objects.exists()
        assert RecordActivity.objects.filter(record_type="invoice", verb="deleted").count() == 1
        again = make(admin, bakery, pick(books))
        assert again["total"] == "200.00"
        admin.ok("delete", f"invoices/{again['id']}/")
        # Nothing holds on to the client when they're removed for good
        soft_delete_related_objects("db", "clientcompany", bakery.pk)
        ClientCompany.all_objects.filter(pk=bakery.pk).update(deleted_at=timezone.now() - timedelta(days=100))
        Budget.all_objects.update(deleted_at=timezone.now() - timedelta(days=100))
        hard_delete()
        assert not ClientCompany.all_objects.filter(pk=bakery.pk).exists()


class TestTheList:
    def test_filters(self, books, admin, bakery, make_client):
        books.budget(HOURS, name="Big site").work(HOUR)
        first = make(admin, bakery, pick(books))
        lumen = make_client("Lumen")
        second = make(admin, lumen)
        Invoice.objects.filter(pk=second["id"]).update(
            **{"state": "sent", "number": "INV-0007", "sent_at": timezone.now(), "due_date": "2026-12-01"},
            **{"subtotal": 10, "tax": 0, "total": 10, "date": "2026-11-01"},
        )

        def ids(query):
            found = admin.ok("get", f"invoices/{query}")
            assert found["total"] == len(found["results"])
            return [row["id"] for row in found["results"]]

        assert ids("") == [second["id"], first["id"]]
        assert ids("?state=draft") == [first["id"]]
        assert ids("?state=draft,sent") == [second["id"], first["id"]]
        assert ids("?state=overdue") == [second["id"]]
        assert ids(f"?client={bakery.id}") == [first["id"]]
        assert ids(f"?budget={books.line.budget_id}") == [first["id"]]
        assert ids("?search=0007") == [second["id"]] == ids("?search=lum")
        [row] = admin.ok("get", "invoices/?state=overdue")["results"]
        assert (row["is_overdue"], row["still_to_pay"], row["total"]) == (True, "10.00", "10.00")
        assert not {"lines", "budgets", "content", "emails", "questions", "files"} & set(row)
        page = admin.ok("get", "invoices/?limit=1&offset=1")
        assert (page["total"], [row["id"] for row in page["results"]]) == (2, [first["id"]])
        assert admin.call("get", "invoices/?state=x").status_code == 400

    def test_who_gets_which(self, books, admin, bakery, person, web):
        books.budget(HOURS).work(HOUR)
        make(admin, bakery, pick(books))
        assert person(money="all").ok("get", "invoices/")["total"] == 1
        mia = person(money="own")
        assert mia.ok("get", "invoices/")["total"] == 0
        for nobody in (person(projects=[web]), person(money="all", role=5)):
            assert nobody.call("get", "invoices/").status_code == 403
            assert nobody.call("post", "invoices/", {}).status_code == 403


class TestAnOwnMember:
    @pytest.fixture
    def mia(self, person, web):
        return person(money="own", projects=[web], name="Mia")

    def test_makes_one_from_their_budget(self, mia, books, admin, bakery):
        books.budget(HOURS).work(HOUR)
        theirs = pick(books)
        books.budget(HOURS).work(HOUR)
        Budget.objects.filter(pk=books.line.budget_id).update(owner=mia.user)
        draft = make(mia, bakery, pick(books))
        assert (draft["total"], draft["can_edit"], draft["can_send"]) == ("100.00", True, False)
        assert mia.ok("get", "invoices/")["total"] == 1
        data = {"client_id": str(bakery.id), "currency": "USD", "budgets": [theirs]}
        assert mia.call("post", "invoices/", data).status_code == 404
        assert mia.call("post", f"invoices/{draft['id']}/lines/", {"version": 1, **theirs}).status_code == 404
        path = f"invoices/{draft['id']}/lines/{draft['lines'][0]['id']}/"
        assert mia.refused("delete", path, {"version": 1})[0] == "Leave at least one of your budgets on it."
        # Someone puts another budget on it, and it's not hers alone anymore
        change(admin, draft, "lines/", "post", **theirs)
        assert mia.call("get", f"invoices/{draft['id']}/").status_code == 404
        assert mia.call("patch", f"invoices/{draft['id']}/", {"version": 2, "note": "x"}).status_code == 404

    def test_someone_without_money(self, person, books, admin, bakery, web):
        books.budget(HOURS).work(HOUR)
        draft = make(admin, bakery, pick(books))
        omar = person(projects=[web])
        for method in ("get", "patch", "delete"):
            assert omar.call(method, f"invoices/{draft['id']}/", {"version": 1}).status_code == 404
        assert person(role=5).call("get", f"invoices/{draft['id']}/").status_code == 403


def test_a_sent_invoice_keeps_its_look(ws, books, admin, bakery, ready):
    books.budget(HOURS).work(HOUR)
    draft = make(admin, bakery, pick(books))
    DocumentStyle.objects.create(workspace=ws, accent_color="#aa0000", footer="Kade 1")
    look = get(admin, draft)["style"]
    assert (look["accent_color"], look["footer"]) == ("#aa0000", "Kade 1")
    sent(admin, get(admin, draft))
    deliver_invoice(draft["id"])
    DocumentStyle.objects.update(accent_color="#00aa00")
    assert get(admin, draft)["style"] == look
