# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""What's behind a number: the list adds up to it, and never names work someone can't open."""

import csv
import io
import json
from datetime import date, datetime, timezone
from decimal import Decimal

import pytest

from plane.db.models import Budget, ClientCompany, TimeEntry, WorkingHours, WorkspaceMember
from plane.tests.contract.app.budget.conftest import Person
from plane.tests.contract.app.reporting.conftest import HOUR
from plane.utils.modules import turn_off

pytestmark = [pytest.mark.contract, pytest.mark.django_db]

QUESTIONS = "reports/questions/"
DECEMBER = {"period": "custom", "start": "2026-12-01", "end": "2026-12-31"}
MONTH = "period=custom&start=2026-12-01&end=2026-12-31"


def usd(amount):
    return {"amount": amount, "currency": "USD"}


def number(value):
    return Decimal(value["amount"]) if isinstance(value, dict) else value


def whole_list(get):
    """Everything behind a number, two at a time, and the first answer."""
    first = get(0)
    found = list(first["results"])
    while len(found) < first["total"]:
        page = get(len(found))["results"]
        assert page
        found += page
    assert len(found) == first["total"]
    return first, found


def adds_up(answer, found):
    hidden = answer["hidden"] or {}
    unseen = number(hidden.get("amount", hidden.get("minutes", 0)))
    return number(answer["value"]) == sum(number(row["value"]) for row in found) + unseen


def records(who, key, row, column, query):
    return whole_list(
        lambda offset: who.ok(
            "get", f"{QUESTIONS}{key}/records/?row={row}&column={column}&{query}&limit=2&offset={offset}"
        )
    )


def bar(who, measure, split="", **more):
    data = {"measure": measure, "split": split, "today": str(who.today), "limit": 2, **more}
    return whole_list(lambda offset: who.ok("post", "dashboards/chart/records/", {**data, "offset": offset}))


@pytest.fixture
def busy_agency(ws, admin, agency, share):
    """Table A, with work that's finished, and working hours for the owner."""
    item = share(agency.bakery, agency.web, "Homepage", "completed", "2026-12-11T12:00:00Z")
    TimeEntry.objects.filter(service=agency.lines["design"]).update(issue=item.issue)
    WorkspaceMember.objects.update(created_at=datetime(2026, 1, 1, tzinfo=timezone.utc))
    WorkingHours.objects.create(workspace=ws, user=admin.user, minutes=[480] * 5 + [0, 0], starts_on=date(2020, 1, 1))
    return agency


@pytest.mark.parametrize("key", ["ready", "longer", "client_hours", "client_work", "billed", "own_time"])
def test_every_cell_is_the_sum_of_its_list(admin, busy_agency, key):
    query = f"{MONTH}&client={busy_agency.bakery.id}"
    answer = admin.ok("get", f"{QUESTIONS}{key}/?{query}")
    columns = [column["key"] for column in answer["columns"] if column["has_records"]]
    assert columns and answer["rows"]
    for column in columns:
        for row in answer["rows"]:
            behind, found = records(admin, key, row["key"], column, query)
            assert behind["value"] == row["cells"][column]
            assert adds_up(behind, found)
        whole, found = records(admin, key, "", column, query)
        assert adds_up(whole, found)
        assert number(whole["value"]) == sum(number(row["cells"][column]) for row in answer["rows"])


def test_a_fee_is_one_row_with_its_days(admin, agency):
    behind, [row] = bar(admin, "earned", "client", key=str(agency.harbor.id), **DECEMBER)
    assert (behind["kind"], behind["column"], behind["value"]) == ("money", "amount", usd("3100.00"))
    assert row == {
        **{"id": row["id"], "source": "fee", "date": "2026-12-01", "last": "2026-12-31", "name": "Launch"},
        **{"line": "Launch", "budget": "Launch", "client": "Harbor", "project": "Project SEA", "minutes": 0},
        **{"url": f"/northside/budgets/{agency.launch['id']}/", "value": usd("3100.00")},
    }


def test_private_projects_are_one_line(person, busy_agency):
    """Someone who sees all money, and isn't on the website's project."""
    mona = person("all", projects=[busy_agency.care])
    behind, found = bar(mona, "earned", "client", key=str(busy_agency.bakery.id), **DECEMBER)
    assert behind["value"] == usd("2600.00")
    assert behind["hidden"] == {"count": 2, "minutes": 26 * HOUR, "amount": usd("2600.00")}
    assert found == []
    assert "Homepage" not in json.dumps(behind)
    # On their own project they see the entries
    behind, found = bar(mona, "earned", "client", key=str(busy_agency.lumen.id), **DECEMBER)
    assert behind["hidden"] is None and {row["source"] for row in found} == {"fee", "time"}
    # Planned hours of a budget they can open, worked in a project they can't
    behind, found = records(mona, "longer", str(busy_agency.web.id), "worked", "")
    assert (behind["value"], behind["hidden"]) == (40 * HOUR, {"count": 4, "minutes": 40 * HOUR})
    assert found == []


@pytest.mark.parametrize(
    "measure, split",
    [
        *(("earned", split) for split in ("client", "project", "budget", "month")),
        *(("to_invoice", "client"), ("hours_left", "budget"), ("hours_left", "client"), ("hours_left", "project")),
    ],
)
def test_the_list_matches_the_bar(admin, agency, measure, split):
    answer = admin.ok("get", f"dashboards/chart/?measure={measure}&split={split}")
    assert answer["rows"]
    for row in answer["rows"]:
        behind, found = bar(admin, measure, split, key=row["key"])
        assert float(number(behind["value"])) == row["value"]
        assert adds_up(behind, found)
    behind, found = bar(admin, measure, split)
    assert float(number(behind["value"])) == sum(row["value"] for row in answer["rows"])


@pytest.mark.parametrize("split", ["client", "project", "budget", "month"])
def test_expenses_are_in_the_list_too(admin, agency_with_costs, split):
    test_the_list_matches_the_bar(admin, agency_with_costs, "earned", split)


def test_invoices_behind_a_bar(admin, bakery, make_client, make_invoice):
    mill = make_client("Mill")
    late = make_invoice(bakery, "INV-1", "2026-12-01", total="1000.00", subtotal="800.00", due_date=date(2026, 12, 16))
    make_invoice(mill, "INV-2", "2026-12-02", total="500.00", subtotal="400.00", due_date=date(2027, 1, 16))
    _, [row] = bar(admin, "invoiced", "client", key=str(bakery.id), **DECEMBER)
    invoice = {"id": str(late.id), "name": "INV-1", "client": "Bakery", "date": "2026-12-01"}
    url = f"/northside/invoices/{late.id}/"
    assert row == {**invoice, "url": url, "value": usd("800.00")}
    _, [row] = bar(admin, "overdue")
    assert row == {**invoice, "url": url, "due": "2026-12-16", "days_late": 15, "value": usd("1000.00")}
    behind, found = bar(admin, "unpaid")
    assert (behind["value"], len(found)) == (usd("1500.00"), 2)


def test_busy_and_deals(admin, busy_agency, bakery):
    behind, found = bar(admin, "busy", "person", key=str(admin.user.id), **DECEMBER)
    chart = admin.ok("get", f"dashboards/chart/?measure=busy&{MONTH}")
    assert behind["column"] == "billable_minutes" and adds_up(behind, found)
    # 23 working days
    assert chart["total"] == round(behind["value"] * 100 / (23 * 8 * HOUR), 1)
    weeks = admin.ok("get", f"dashboards/chart/?measure=busy&split=week&{MONTH}")["rows"]
    parts = [bar(admin, "busy", "week", key=row["key"], **DECEMBER)[0]["value"] for row in weeks]
    assert sum(parts) == behind["value"]
    deal = admin.ok("post", "deals/", {"name": "New website", "client_id": str(bakery.id)})
    _, [row] = bar(admin, "open_deals", "client", key=str(bakery.id))
    assert (row["name"], row["url"], row["value"]) == ("New website", f"/northside/deals/{deal['id']}/", 1)


def test_what_has_no_list(admin, agency):
    today = {"today": "2026-12-31"}
    for measure, split in (("attention", "budget"), ("worth", "client"), ("open", "")):
        refused = admin.call("post", "dashboards/chart/records/", {"measure": measure, "split": split, **today})
        assert (refused.status_code, refused.data["error"]) == (400, "There's no list behind this number.")
    for key, column in (("ready", "minutes"), ("workload", "booked"), ("budgets", "used"), ("ready", "nope")):
        assert admin.call("get", f"{QUESTIONS}{key}/records/?column={column}").status_code == 400


def test_who_can_look(ws, admin, person, agency, stranger):
    nothing, guest = person("none", projects=[agency.web]), person("all", role=5)
    data = {"measure": "earned", "split": "", "today": "2026-12-31"}
    for who, status in ((nothing, (403,)), (guest, (403,)), (Person(stranger.user), (403, 404))):
        assert who.call("post", "dashboards/chart/records/", data).status_code in status
        assert who.call("get", f"{QUESTIONS}ready/records/?column=amount").status_code in status
        assert file_of(who, "ready").status_code in status
    omar = person("own", projects=[agency.web])
    Budget.objects.filter(pk=agency.website["id"]).update(owner=omar.user)
    behind, found = bar(omar, "earned", **DECEMBER)
    assert (behind["value"], len(found)) == (usd("2600.00"), 2)
    for budget in (agency.care_plan, agency.launch):
        hidden = {**data, "split": "budget", "key": budget["id"]}
        assert omar.call("post", "dashboards/chart/records/", hidden).status_code == 404
    turn_off(ws, "budgets")
    assert admin.call("post", "dashboards/chart/records/", data).status_code == 404


def test_someone_elses_hours(person, admin, busy_agency):
    """A member looks behind their own row only."""
    ben = person("none", projects=[busy_agency.web])
    path = f"{QUESTIONS}billed/records/?column=minutes&{MONTH}&row="
    assert ben.call("get", path + str(admin.user.id)).status_code == 404
    assert ben.ok("get", path)["results"] == []


def test_a_row_of_another_workspace(agency, stranger):
    line = agency.lines["design"]
    for path in (
        f"ready/records/?column=amount&row={agency.bakery.id}:USD",
        *(f"{key}/records/?column=cost&{MONTH}&row={agency.bakery.id}:USD" for key in ("profit", "client_profit")),
        f"longer/records/?column=worked&row={agency.web.id}",
        f"own_time/records/?column=minutes&{MONTH}&row={agency.own.id}:item:",
        f"own_time/records/?column=minutes&{MONTH}&row=nonsense",
        f"client_hours/records/?column=minutes&{MONTH}&client={agency.bakery.id}&row={agency.web.id}:line:{line.id}",
    ):
        assert stranger.call("get", f"{QUESTIONS}{path}").status_code == 404
    for split, key in (("client", agency.bakery.id), ("budget", agency.launch["id"]), ("month", "2026-02-01")):
        for measure in ("earned", "cost", "profit"):
            data = {"measure": measure, "split": split, "key": str(key), "today": "2026-12-31"}
            assert stranger.call("post", "dashboards/chart/records/", data).status_code == 404


def file_of(who, key, **data):
    return who.call("post", f"{QUESTIONS}{key}/csv/", {"today": "2026-12-31", **data})


def rows_of(response):
    assert response.status_code == 200, response.data
    return list(csv.reader(io.StringIO(response.content.decode("utf-8-sig"))))


class TestTheFile:
    def test_amounts_and_their_currency(self, admin, agency):
        ClientCompany.objects.filter(pk=agency.bakery.id).update(name="=1+1")
        answer = admin.ok("get", f"{QUESTIONS}ready/")
        file = file_of(admin, "ready", name="Ready to invoice", labels={"client": "Klant"})
        assert file["Content-Disposition"].endswith("Ready%20to%20invoice.csv")
        header, *rows, total = rows_of(file)
        assert header == ["Klant", "Hours", "Amount", "What's missing", "Currency"]
        assert [row[0] for row in rows] == ["'=1+1", "Lumen"]
        assert [row[2] for row in rows] == [row["cells"]["amount"]["amount"] for row in answer["rows"]]
        assert total == ["Total", total[1], answer["totals"][0]["amount"]["amount"], "", "USD"]
        assert "No billing address" in rows[0]

    @pytest.mark.parametrize(
        "key",
        ["budgets", "owes", "longer", "client_hours", "client_work", "workload", "billed", "missing", "own_time"],
    )
    def test_every_question_has_one(self, admin, busy_agency, make_invoice, key):
        make_invoice(busy_agency.bakery, "INV-1", "2026-12-01")
        header, *rows = rows_of(file_of(admin, key, client=str(busy_agency.bakery.id), **DECEMBER))
        answer = admin.ok("get", f"{QUESTIONS}{key}/?{MONTH}&client={busy_agency.bakery.id}")
        assert len(rows) == len(answer["rows"]) + len(answer["totals"])
        assert all(len(row) == len(header) for row in rows)

    def test_without_money_there_is_none_in_it(self, person, agency):
        """And below zero isn't text."""
        nothing = person("none", projects=[agency.care])
        [header, row] = rows_of(file_of(nothing, "budgets"))
        assert header == ["Budget", "Client", "Used hours", "Planned hours", "Hours left", "Why"]
        assert row == ["Care plan", "Lumen", "44.00", "40.00", "-4.00", "Over"]

    def test_it_needs_a_client(self, admin, agency):
        refused = file_of(admin, "client_hours")
        assert (refused.status_code, refused.data["error"]) == (400, "Pick a client first.")
