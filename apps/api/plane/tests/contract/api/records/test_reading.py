# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Lists and single records with a key: pages, filters, and what someone without access doesn't get."""

from datetime import timedelta

import pytest
from django.db import connection
from django.test.utils import CaptureQueriesContext

from plane.bgtasks.logger_task import process_logs
from plane.db.models import Booking, Budget, ClientCompany, ClientStage, Expense, Invoice, PlanSettings, WorkspaceMember

pytestmark = [pytest.mark.contract, pytest.mark.django_db]


def ids(rows):
    return {row["id"] for row in rows}


@pytest.fixture
def key(ws, key_for, everything):
    return key_for(ws.owner)


def test_pages(key, make_client):
    for number in range(4):
        make_client(f"Client {number}")
    answer = key.ok("get", "clients/?limit=2&offset=2")
    assert ([row["name"] for row in answer["results"]], answer["total"]) == (["Client 1", "Client 2"], 5)
    assert len(key.rows("clients/?limit=5000")) == 5
    assert key.call("get", "clients/?limit=0").status_code == 400
    assert set(key.call("get", "budgets/?limit=x").data) == {"limit"}


def test_as_many_queries_for_many_clients(key, make_client, everything):
    with CaptureQueriesContext(connection) as few:
        key.ok("get", "clients/")
    for number in range(6):
        make_client(f"Client {number}", everything.shop)
    with CaptureQueriesContext(connection) as many:
        key.ok("get", "clients/")
    assert len(many) == len(few)


def test_a_client(key, everything):
    client = everything.client
    assert key.ok("get", f"clients/{client.id}/") == {
        **{"id": str(client.id), "name": "Bakery", "stage": "client", "website": "https://bakery.test"},
        **{"phone": "030 1234", "owner_id": str(everything.person.id), "archived_at": None},
        **{"project_ids": sorted([str(everything.shop.id), str(everything.hidden.id)])},
        "created_at": client.created_at,
    }


def test_filters(key, everything, make_client):
    make_client("Aroma", stage=ClientStage.LEAD)
    names = {
        "clients/?search=ake": ["Bakery"],
        "clients/?stage=lead": ["Aroma"],
        "contacts/?search=ann": ["Ann Bakery"],
        "contacts/?stage=lead": [],
        "deals/?search=website": ["Bakery website"],
        "deals/?state=won": [],
        f"deals/?client={everything.client.id}": ["Bakery website"],
        "budgets/?state=finished": [],
        f"budgets/?project={everything.hidden.id}": ["Bakery care"],
    }
    for path, expected in names.items():
        assert [row["name"] for row in key.rows(path)] == expected, path
    numbers = {
        "expenses/?state=to_bill": ["EXP-0001"],
        "expenses/?state=unplaced": [],
        "expenses/?since=2026-12-11": [],
        "invoices/?state=sent": ["INV-0001"],
        "invoices/?state=draft": [],
        "invoices/?search=INV-0001": ["INV-0001"],
        "proposals/?state=sent": ["PRO-0001"],
        "proposals/?state=accepted": [],
        f"proposals/?deal={everything.deal.id}": ["PRO-0001"],
        f"proposals/?deal={everything.budget.id}": [],
    }
    for path, expected in numbers.items():
        assert [row["number"] for row in key.rows(path)] == expected, path
    for path in ("clients/?stage=maybe", "proposals/?state=x", "proposals/?deal=x", "invoices/?state=x"):
        assert key.call("get", path).status_code == 400, path


def test_project_ids_of_a_client_leave_out_private_projects(mia, key_for, everything):
    [row] = key_for(mia).rows("clients/")
    assert row["project_ids"] == [str(everything.shop.id)]


def test_amounts_go_the_moment_access_goes(ws, key_for, everything):
    person = everything.person
    key, budget = key_for(person), f"budgets/{everything.budget.id}/"
    # Someone on the project of the budget opens it without its amounts
    everything.budget.project = everything.shop
    everything.budget.save()
    before = key.ok("get", budget)
    assert (before["total"], before["po_number"], before["planned_minutes"]) == ("4000.00", "PO-77", 2400)
    WorkspaceMember.objects.filter(workspace=ws, member=person).update(money_access="none")
    after = key.ok("get", budget)
    assert set(before) - set(after) == {
        *("total", "used", "earned", "left", "invoiced", "to_invoice", "on_drafts", "po_number")
    }
    assert after["planned_minutes"] == 2400
    assert key.rows("deals/") == []
    assert key.call("get", "invoices/").status_code == 403


def test_what_the_client_pays_stays_with_who_sees_the_budget(no_money, key_for, everything):
    Expense.objects.filter(pk=everything.expense.id).update(person=no_money.user)
    [row] = key_for(no_money).rows("expenses/")
    assert row["amount"] == "250.00"
    assert {"markup", "billable_amount"} & set(row) == set()


def test_versions_of_a_proposal(key, key_for, no_money, mia, everything, version_of):
    version_of(everything.deal, 2)
    assert [(row["version"], row["state"]) for row in key.rows("proposals/")] == [(2, "draft"), (1, "sent")]
    assert len(key_for(mia).rows("proposals/")) == 2
    assert key_for(no_money).rows("proposals/") == []
    sent = key.ok("get", f"proposals/{everything.proposal.id}/")
    assert (sent["total"], sent["currency"], sent["deal_id"]) == ("10000.00", "USD", str(everything.deal.id))


def test_lines_of_an_invoice(key, everything):
    invoice = key.ok("get", f"invoices/{everything.invoice.id}/")
    assert [(line["text"], line["amount"]) for line in invoice["lines"]] == [("Design in December", "4000.00")]
    assert (invoice["total"], invoice["still_to_pay"], invoice["reference"]) == ("4000.00", "4000.00", "Bakery winter")


def test_an_invoice_that_is_partly_of_someone_else(ws, key_for, mia, everything):
    other = Budget.objects.create(workspace=ws, client=everything.client, owner=ws.owner, name="Ads", number="BUD-0901")
    line = {"invoice": everything.invoice, "budget": other, "amount": 1}
    lines = Invoice._meta.get_field("lines").related_model
    lines.all_objects.bulk_create([lines(**line)])
    assert key_for(mia).rows("invoices/") == []
    assert key_for(mia).call("get", f"invoices/{everything.invoice.id}/").status_code == 404


def test_bookings(ws, key, key_for, no_money, mia, everything):
    booking = everything.booking
    assert ids(key.rows("bookings/")) == {str(booking.id), str(everything.secret_booking.id)}
    reader = key_for(no_money)
    [row] = reader.rows("bookings/")
    assert row == {
        **{"id": str(booking.id), "version": str(booking.stamp), "project_id": str(everything.shop.id)},
        **{"user_id": str(mia.user.id), "placeholder_id": None, "divide": "full", "minutes": None, "is_firm": True},
        **{"first_day": booking.first_day, "last_day": booking.last_day},
    }
    assert reader.call("get", f"bookings/{everything.secret_booking.id}/").status_code == 404
    after = booking.last_day + timedelta(days=1)
    for query, count in {
        f"from={after}": 0,
        f"to={booking.first_day}": 1,
        f"from={booking.last_day}&to={after}": 1,
        f"person={mia.user.id}": 1,
        f"person={ws.owner.id}": 0,
        f"project={everything.shop.id}": 1,
        # Whoever asks for a project they can't know about reads the same as for one without bookings
        f"project={everything.hidden.id}": 0,
    }.items():
        assert len(reader.rows(f"bookings/?{query}")) == count, query
    assert reader.call("get", "bookings/?from=soon").status_code == 400
    Booking.objects.update(is_firm=False)
    PlanSettings.objects.create(workspace=ws, shows_maybe=False)
    assert reader.rows("bookings/") == []


def test_time_off(ws, key, key_for, no_money, mia, everything):
    [row] = key_for(mia).rows("time-off/")
    assert (row["person"], row["state"]) == ({"id": str(mia.user.id), "name": "Mia Diaz"}, "approved")
    assert (key.rows("time-off/"), len(key.rows("time-off/?scope=team"))) == ([], 1)
    other = key_for(no_money)
    assert (other.rows("time-off/"), other.rows("time-off/?scope=team")) == ([], [])
    assert other.call("get", f"time-off/{everything.time_off.id}/").status_code == 404


def test_the_log_knows_the_address_and_nothing_else(monkeypatch, key, everything):
    logs = []
    monkeypatch.setattr(process_logs, "delay", lambda log_data: logs.append(log_data))
    key.ok("get", "contacts/?search=ann@bakery.test")
    key.call("post", "contacts/", {"name": "Pays late"})
    assert [(log["path"], log["query_params"], log["body"], log["response_body"]) for log in logs] == [
        ("/api/v1/workspaces/northside/contacts/", "", None, None)
    ] * 2


def test_every_answer_says_how_many_requests_are_left(key):
    first, second = key.call("get", "deals/"), key.call("get", "deals/")
    assert int(first["X-RateLimit-Remaining"]) == int(second["X-RateLimit-Remaining"]) + 1
    assert ClientCompany.objects.exists()
