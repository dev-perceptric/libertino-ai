# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""What's ready to invoice, for all clients at once, and making a draft for each."""

import time

import pytest
from django.db import connection
from django.test.utils import CaptureQueriesContext

from plane.app.views.billing import ready
from plane.db.models import ClientContact, Invoice, Service, TimeEntry
from plane.tests.contract.app.billing.conftest import HOUR
from plane.tests.contract.app.billing.test_budget_invoiced import FIXED, HOURS
from plane.tests.contract.app.project_template_fixtures import other_ws  # noqa: F401

pytestmark = [pytest.mark.contract, pytest.mark.django_db]

ADDRESS = {"line1": "Oven 1", "city": "Utrecht", "country": "NL"}


@pytest.fixture
def work(admin, make_client, make_item, make_project):
    """A client with a project of its own, and hours on a budget for each number that's given."""

    def add(name, *hours, project=None, **fields):
        project = project or make_project(name[:8].upper().replace(" ", ""))
        client = make_client(name, project, **fields)
        item = make_item(project)
        budgets = [admin.make_budget([HOURS], project_id=str(project.id), name=f"Budget {part}h") for part in hours]
        for budget, part in zip(budgets, hours):
            line = Service.objects.get(budget=budget["id"])
            log(item, line, part * HOUR, admin.user)
        client.item, client.made = item, budgets
        return client

    return add


def log(item, line, minutes, user, date="2026-12-10"):
    fields = {"issue": item, "project": item.project, "work_item": "X-1 Homepage"}
    return TimeEntry.objects.create(user=user, date=date, minutes=minutes, service=line, **fields)


def ready_for(person, until="2026-12-22"):
    return person.ok("get", f"invoices/ready/?until={until}")


def press(person, found, until="2026-12-22"):
    clients = [
        {
            **{"client_id": row["client_id"], "currency": row["currency"]},
            "budget_ids": [budget["id"] for budget in row["budgets"]],
        }
        for row in found["clients"]
    ]
    return person.ok("post", "invoices/drafts/", {"until": until, "clients": clients})["results"]


class TestReady:
    def test_what_is_ready(self, work, admin):
        lumen = work("Lumen", 2, 3)
        work("Nothing yet", 0)
        found = ready_for(admin)
        assert found["until"] == "2026-12-22" and found["can_place"] is True and found["unplaced"] == []
        [row] = found["clients"]
        assert row == {
            **{"client_id": str(lumen.id), "client_name": "Lumen", "currency": "USD", "amount": "500.00"},
            **{"minutes": 300, "waiting_minutes": 0, "problem": "address"},
            "budgets": [
                {
                    **{"id": budget["id"], "name": budget["name"], "amount": f"{hours}00.00"},
                    "choices": [{"key": "hours", "amount": f"{hours}00.00", "minutes": hours * HOUR}],
                }
                for budget, hours in zip(lumen.made, (2, 3))
            ],
        }
        assert ready_for(admin, "2026-12-09")["clients"] == []

    def test_a_problem(self, work, admin):
        lumen = work("Lumen", 2, billing_address=ADDRESS)
        assert ready_for(admin)["clients"][0]["problem"] == "recipient"
        ClientContact.objects.create(company=lumen, name="Cleo", email="cleo@lumen.test", handles_invoices=True)
        assert ready_for(admin)["clients"][0]["problem"] is None

    def test_a_retainer_and_a_finished_budget(self, admin, bakery, web):
        admin.make_retainer([{"name": "Care", "quantity": "40", "price": "100"}], starts_on="2026-11-01")
        done = admin.make_budget([FIXED], name="Site")
        # A fixed price is for when it's finished
        [row] = ready_for(admin)["clients"]
        assert (row["amount"], [choice["key"] for choice in row["budgets"][0]["choices"]]) == ("8000.00", ["month"] * 2)
        assert [choice["month"] for choice in row["budgets"][0]["choices"]] == ["2026-11-01", "2026-12-01"]
        admin.ok("patch", f"budgets/{done['id']}/", {"state": "finished"})
        [row] = ready_for(admin)["clients"]
        assert [choice["key"] for choice in row["budgets"][1]["choices"]] == ["rest"]
        [result] = press(admin, ready_for(admin))
        assert Invoice.objects.get(pk=result["invoice_ids"][0]).lines.count() == 3
        assert ready_for(admin)["clients"] == []

    def test_unplaced_hours(self, work, admin):
        lumen = work("Lumen", 1, hourly_rate=100)
        log(lumen.item, None, 13 * HOUR, admin.user)
        log(lumen.item, None, HOUR, admin.user, "2026-12-11")
        log(lumen.item, None, HOUR, admin.user, "2026-12-23")
        [row] = ready_for(admin)["unplaced"]
        assert row == {
            **{"client_id": str(lumen.id), "client_name": "Lumen", "minutes": 840, "currency": "USD"},
            **{"amount": "1400.00", "budget_ids": [lumen.made[0]["id"]]},
        }

    def test_unplaced_hours_without_a_budget(self, work, admin, make_item, make_project):
        lumen = work("Lumen", hourly_rate=100)
        log(lumen.item, None, 100, admin.user)
        # Nobody's client
        log(make_item(make_project("OWN")), None, 100, admin.user)
        [row] = ready_for(admin)["unplaced"]
        assert (row["client_name"], row["amount"], row["budget_ids"]) == ("Lumen", "166.67", [])

    def test_own_sees_their_own(self, work, admin, person):
        lumen = work("Lumen", 2, 3)
        log(lumen.item, None, HOUR, admin.user)
        mia = person(money="own", projects=[lumen.item.project])
        admin.ok("patch", f"budgets/{lumen.made[0]['id']}/", {"owner_id": str(mia.user.id)})
        found = ready_for(mia)
        assert (found["unplaced"], found["can_place"], found["clients"][0]["amount"]) == ([], False, "200.00")
        other = {"client_id": str(lumen.id), "currency": "USD", "budget_ids": [lumen.made[1]["id"]]}
        data = {"until": "2026-12-22", "clients": [other]}
        assert mia.call("post", "invoices/drafts/", data).status_code == 404
        assert not Invoice.objects.exists()
        [result] = press(mia, found)
        assert len(result["invoice_ids"]) == 1

    def test_an_archived_client(self, work, admin):
        lumen = work("Lumen", 2, hourly_rate=100)
        log(lumen.item, None, HOUR, admin.user)
        found = ready_for(admin)
        type(lumen).objects.filter(pk=lumen.pk).update(archived_at="2026-12-20T10:00Z")
        assert ready_for(admin) == {**found, "clients": [], "unplaced": []}
        [result] = press(admin, found)
        assert (result["invoice_ids"], result["error"]) == ([], "Lumen is archived. Restore the client first.")

    def test_no_access(self, work, person):
        work("Lumen", 2)
        for nobody in (person(), person(role=5)):
            assert nobody.call("get", "invoices/ready/").status_code == 403
            data = {"clients": [{"client_id": "0" * 32, "currency": "USD", "budget_ids": ["0" * 32]}]}
            assert nobody.call("post", "invoices/drafts/", data).status_code == 403

    def test_as_many_queries_for_ten(self, work, admin):
        work("Client 0", 1)
        counts = []
        for last in (1, 10):
            for number in range(len(counts) and 1, last):
                work(f"Client {number}", 1)
            with CaptureQueriesContext(connection) as queries:
                ready_for(admin)
            counts.append(len(queries))
        assert counts[0] == counts[1]


class TestDrafts:
    def test_thirty_clients_thirty_drafts(self, work, admin):
        for number in range(30):
            work(f"Client {number}", 1, 2)
        found = ready_for(admin)
        started = time.monotonic()
        results = press(admin, found)
        assert time.monotonic() - started < 10
        assert [len(row["invoice_ids"]) for row in results] == [1] * 30
        assert {str(draft.total) for draft in Invoice.objects.all()} == {"0.00"}
        assert admin.ok("get", "invoices/")["results"][0]["total"] == "300.00"

    def test_one_that_fails_stops_nobody(self, work, admin, monkeypatch):
        clients = [work(f"Client {number}", 1, bills_per_budget=number == 1) for number in range(3)]
        clients.append(work("Client 7", 1, 2, bills_per_budget=True))
        made, calls = ready.make_draft, []

        def make(client, *args, **fields):
            draft = made(client, *args, **fields)
            if client.name == "Client 7":
                calls.append(draft)
                if len(calls) == 2:
                    raise RuntimeError("Something broke")
            return draft

        monkeypatch.setattr(ready, "make_draft", make)
        results = {row["client_id"]: row for row in press(admin, ready_for(admin))}
        assert results.pop(str(clients[3].id)) == {
            **{"client_id": str(clients[3].id), "currency": "USD", "invoice_ids": []},
            "error": "We couldn't make this one. Open the client and try it from there.",
        }
        assert all(row["error"] is None and len(row["invoice_ids"]) == 1 for row in results.values())
        # Not half of it either
        assert Invoice.objects.count() == 3
        assert not Invoice.objects.filter(client=clients[3]).exists()

    def test_one_per_budget(self, work, admin):
        work("Lumen", 2, 3, bills_per_budget=True)
        [result] = press(admin, ready_for(admin))
        totals = {admin.ok("get", f"invoices/{invoice_id}/")["total"] for invoice_id in result["invoice_ids"]}
        assert totals == {"200.00", "300.00"}

    def test_pressing_twice_makes_no_second_set(self, work, admin):
        work("Lumen", 2)
        found = ready_for(admin)
        press(admin, found)
        [result] = press(admin, found)
        assert (result["invoice_ids"], result["error"]) == ([], "There's nothing to bill here yet.")
        assert Invoice.objects.count() == 1
        assert ready_for(admin)["clients"] == []

    def test_wrong_ids(self, work, admin, other_ws):  # noqa: F811
        lumen, acme = work("Lumen", 2), work("Acme", 2)

        def ask(client, *budgets, **fields):
            row = {"client_id": str(client.id), "currency": "USD", "budget_ids": [row["id"] for row in budgets]}
            return admin.call("post", "invoices/drafts/", {"until": "2026-12-22", "clients": [{**row, **fields}]})

        assert ask(lumen, lumen.made[0], acme.made[0]).status_code == 400
        assert ask(lumen, lumen.made[0], currency="EUR").status_code == 400
        assert ask(lumen).status_code == 400
        assert ask(lumen, {"id": "0" * 32}).status_code == 404
        type(lumen).objects.filter(pk=acme.pk).update(workspace=other_ws)
        assert ask(acme, acme.made[0]).status_code == 404
        rows = [{"client_id": str(lumen.id), "currency": "USD", "budget_ids": [lumen.made[0]["id"]]}]
        assert admin.call("post", "invoices/drafts/", {"clients": rows * 2}).status_code == 400
        assert admin.call("post", "invoices/drafts/", {"clients": rows * 201}).status_code == 400
        assert not Invoice.objects.exists()
