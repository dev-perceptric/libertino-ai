# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Do you make a profit, and which clients do: what the two answers say, and for whom."""

import json
import re
from datetime import date
from urllib.parse import urlencode

import pytest

from plane.db.models import ApprovalSetting, Budget, Expense, TimeEntry
from plane.tests.contract.app.budget.conftest import Person
from plane.tests.contract.app.reporting.conftest import HOUR
from plane.tests.contract.app.reporting.test_money_charts import DECEMBER, REFUSED, chart
from plane.tests.contract.app.reporting.test_question_records import adds_up, number, records, usd
from plane.utils.modules import turn_off

pytestmark = [pytest.mark.contract, pytest.mark.django_db]

QUESTIONS = "reports/questions/"
MONTH = urlencode(DECEMBER)
SET_COSTS = {"key": "set_costs", "url": "/northside/settings/members/"}


def eur(amount):
    return {"amount": amount, "currency": "EUR"}


def ask(who, key, **asked):
    return who.ok("get", f"{QUESTIONS}{key}/?{urlencode({**DECEMBER, **asked})}")


def says(answer):
    return answer["sentence"]["key"], answer["sentence"]["params"]


def notes_of(answer):
    return {note["key"]: note["params"] for note in answer["notes"]}


@pytest.fixture
def sell(ws, admin, make_client, make_project):
    """A client with one budget. It earned its fixed price in December, and an expense is what it cost."""

    def add(name, earned, spent, currency="USD", cost_currency=None):
        project = make_project(name)
        client = make_client(name, project, currency=currency)
        lines = [{"name": "Work", "billing": "fixed", "quantity": "1", "unit": "piece", "price": str(earned)}]
        days = {"starts_on": "2026-12-01", "ends_on": "2026-12-31"}
        if earned:
            admin.make_budget(lines, project_id=str(project.id), client_id=str(client.id), **days)
        if spent:
            Expense.objects.create(
                **{"workspace": ws, "number": f"EXP-{name}", "client": client, "date": date(2026, 12, 3)},
                **{"payer": "us", "amount": spent, "net_amount": spent, "currency": cost_currency or currency},
            )
        return client

    return add


@pytest.fixture
def paid(costs, admin):
    """The workspace knows what someone costs."""
    costs(admin, 45)


class TestTheSentence:
    @pytest.mark.parametrize(
        "earned, spent, key, params",
        [
            (48200, 31700, "made", {"earned": "48200.00", "spent": "31700.00", "margin": 34}),
            (10700, 6800, "made", {"earned": "10700.00", "spent": "6800.00", "margin": 36}),
            # 34.5 goes up
            (1000, 655, "made", {"earned": "1000.00", "spent": "655.00", "margin": 35}),
            (10000, 12500, "lost", {"earned": "10000.00", "spent": "12500.00", "lost": "2500.00"}),
            (10000, 9990, "small", {"earned": "10000.00", "spent": "9990.00", "profit": "10.00"}),
            (10000, 10000, "small", {"earned": "10000.00", "spent": "10000.00", "profit": "0.00"}),
            (0, 2400, "nothing_earned", {"spent": "2400.00"}),
            (0, 0, "nothing", {}),
        ],
    )
    def test_profit(self, admin, sell, paid, earned, spent, key, params):
        sell("Mill", earned, spent)
        said = {name: value if name == "margin" else [usd(value)] for name, value in params.items()}
        assert says(ask(admin, "profit")) == (f"profit.{key}", said)

    def test_no_costs_yet(self, admin, sell):
        sell("Mill", 1000, 0)
        answer = ask(admin, "profit")
        assert says(answer) == ("profit.no_costs", {"earned": [usd("1000.00")]})
        assert SET_COSTS in answer["actions"]
        assert says(ask(admin, "client_profit")) == ("client_profit.no_costs", {})

    def test_two_currencies(self, admin, sell, paid):
        sell("Fjord", 800, 450, "EUR", "USD")
        answer = ask(admin, "profit")
        assert says(answer) == ("profit.currencies", {"earned": [eur("800.00")], "spent": [usd("450.00")]})
        assert says(ask(admin, "client_profit")) == ("client_profit.currencies", {})

    def test_everything_in_another_currency(self, admin, sell, paid):
        sell("Fjord", 800, 400, "EUR")
        params = {"earned": [eur("800.00")], "spent": [eur("400.00")], "margin": 50}
        assert says(ask(admin, "profit")) == ("profit.made", params)


class TestTheTable:
    def test_everything(self, admin, agency_with_costs):
        answer = ask(admin, "profit")
        clients = (
            (agency_with_costs.lumen, "4400.00", "1980.00", "2420.00", "55.0", "100.00"),
            (agency_with_costs.bakery, "3200.00", "1670.00", "1530.00", "47.8", "100.00"),
            (agency_with_costs.harbor, "3100.00", "2250.00", "850.00", "27.4", "62.00"),
        )
        for_nobody = {"earned": usd("0.00"), "cost": usd("900.00"), "profit": usd("-900.00")}
        assert answer["rows"] == [
            *(
                {
                    **{"key": f"{client.id}:USD", "url": f"/northside/clients/{client.id}/", "flag": None},
                    "cells": {
                        **{"client": client.name, "earned": usd(earned), "cost": usd(cost), "profit": usd(profit)},
                        **{"margin": margin, "price_per_hour": usd(hour)},
                    },
                }
                for client, earned, cost, profit, margin, hour in clients
            ),
            {"key": "none:USD", "url": None, "flag": "loss", "cells": for_nobody},
        ]
        together = {"earned": usd("10700.00"), "cost": usd("6800.00"), "profit": usd("3900.00")}
        assert answer["totals"] == [{**together, "margin": "36.4", "price_per_hour": usd("84.17")}]
        assert [(column["key"], column["kind"], column["has_records"]) for column in answer["columns"]] == [
            *(("client", "text", False), ("earned", "money", True), ("cost", "money", True)),
            *(("profit", "money", True), ("margin", "percent", False), ("price_per_hour", "money", False)),
            ("problem", "code", False),
        ]
        assert answer["scope"] == {"seen": answer["scope"]["all"], "all": answer["scope"]["all"]}
        assert (answer["notes"], answer["actions"]) == ([], [{"key": "see_budgets", "url": "/northside/budgets/"}])

    def test_the_chart(self, admin, agency_with_costs):
        """The last six months up to the end of the period, whatever the period is."""
        for asked in ({}, {"start": "2026-12-05"}, {"start": "2026-11-10"}):
            drawn = ask(admin, "profit", **asked)["chart"]
            assert (drawn["kind"], drawn["unit"], drawn["currency"], drawn["others"]) == ("columns", "money", "USD", [])
            earned, cost = drawn["series"]
            assert (earned["key"], cost["key"]) == ("earned", "cost")
            assert [point["key"] for point in earned["points"]] == [f"2026-{month:02}-01" for month in range(7, 13)]
            assert earned["points"][-2:] == [
                {"key": "2026-11-01", "name": None, "value": "1400.00"},
                {"key": "2026-12-01", "name": None, "value": "10700.00"},
            ]
            assert [point["value"] for point in cost["points"]] == ["0.00"] * 4 + ["630.00", "6800.00"]

    def test_parts_of_months(self, admin, agency_with_costs):
        """The table is about the days that were picked, also when they aren't months."""
        assert ask(admin, "profit", start="2026-11-01")["totals"][0]["profit"] == usd("4670.00")
        half = ask(admin, "profit", start="2026-12-15")["totals"][0]
        on_dashboard = chart(admin, "profit", **{**DECEMBER, "start": "2026-12-15"})["total"]
        assert float(half["profit"]["amount"]) == on_dashboard

    def test_clients(self, admin, agency_with_costs):
        answer = ask(admin, "client_profit")
        params = {"best": "Lumen", "amount": [usd("2420.00")], "worst": "Harbor", "least": [usd("850.00")]}
        assert says(answer) == ("client_profit.some", params)
        assert [row["cells"]["client"] for row in answer["rows"]] == ["Lumen", "Bakery", "Harbor"]
        together = {"earned": usd("10700.00"), "cost": usd("5900.00"), "profit": usd("4800.00")}
        assert answer["totals"] == [{**together, "margin": "44.9", "price_per_hour": usd("84.17")}]
        [series] = answer["chart"]["series"]
        assert (answer["chart"]["kind"], series["key"]) == ("bars", "profit")
        assert [(point["name"], point["value"]) for point in series["points"]] == [
            *(("Lumen", "2420.00"), ("Bakery", "1530.00"), ("Harbor", "850.00")),
        ]

    def test_clients_at_a_loss(self, admin, agency_with_costs, log):
        # 80 hours in all, which cost 3,600 of the 3,100
        log(admin, agency_with_costs.lines["launch"], 30, date(2026, 12, 18))
        answer = ask(admin, "client_profit")
        params = {"best": "Lumen", "amount": [usd("2420.00")], "worst": "Harbor", "loss": [usd("500.00")]}
        assert says(answer) == ("client_profit.loss", params)
        assert [row["flag"] for row in answer["rows"]] == [None, None, "loss"]
        assert answer["chart"]["series"][0]["points"][-1]["value"] == "-500.00"

    @pytest.mark.parametrize(
        "clients, key, params",
        [
            ([("Mill", 900, 400)], "one", {"best": "Mill", "amount": "500.00"}),
            ([("Mill", 400, 900)], "one_loss", {"worst": "Mill", "loss": "500.00"}),
            ([("Mill", 400, 900), ("Dock", 100, 200)], "all_lost", {"worst": "Mill", "loss": "500.00"}),
            ([], "none", {}),
        ],
    )
    def test_the_other_sentences(self, admin, sell, paid, clients, key, params):
        for client in clients:
            sell(*client)
        said = {name: [usd(value)] if name in ("amount", "loss") else value for name, value in params.items()}
        assert says(ask(admin, "client_profit")) == (f"client_profit.{key}", said)

    def test_a_client_with_two_currencies(self, admin, agency_with_costs, sell):
        fjord = sell("Fjord", 800, 450, "EUR", "USD")
        answer = ask(admin, "client_profit")
        rows = {row["key"]: row["cells"] for row in answer["rows"]}
        named = {"client": "Fjord", "problem": "currencies"}
        assert rows[f"{fjord.id}:EUR"] == {**named, "earned": eur("800.00"), "cost": eur("0.00")}
        assert rows[f"{fjord.id}:USD"] == {**named, "earned": usd("0.00"), "cost": usd("450.00")}
        # The others are still compared, and the total says nothing about a profit
        assert says(answer)[1]["best"] == "Lumen"
        assert [set(total) for total in answer["totals"]] == [{"earned", "cost"}, {"earned", "cost"}]
        assert notes_of(answer)["other_currencies"] == {"count": 1}
        assert "Fjord" not in json.dumps(answer["chart"])

    def test_clients_who_pay_in_euros(self, admin, agency_with_costs, sell):
        sell("Fjord", 9000, 10, "EUR")
        answer = ask(admin, "client_profit")
        assert says(answer)[1]["best"] == "Lumen"
        assert notes_of(answer)["other_currencies"] == {"count": 1}
        assert answer["totals"][1]["profit"] == eur("8990.00")
        assert answer["chart"]["others"] == [eur("8990.00")]


class TestNotes:
    @pytest.mark.parametrize("key", ["profit", "client_profit"])
    def test_what_is_missing(self, ws, admin, agency_with_costs, person, log, key):
        TimeEntry.objects.update(approval="approved")
        ApprovalSetting.objects.create(workspace=ws, kind="time", is_on=True)
        noor = person(name="Noor")
        log(admin, agency_with_costs.lines["design"], 8, date(2026, 12, 11))
        log(noor, agency_with_costs.lines["design"], 2, date(2026, 12, 11), approval="approved")
        # For a client and on no budget. The 20 hours for nobody earn nothing anywhere, so they aren't in it
        log(admin, None, 3, date(2026, 12, 9), project=agency_with_costs.web)
        answer = ask(admin, key)
        assert notes_of(answer) == {
            **{"waiting": {"minutes": 8 * HOUR}, "no_cost": {"names": ["Noor Diaz"], "count": 1}},
            "no_budget": {"minutes": 3 * HOUR},
        }
        assert SET_COSTS in answer["actions"]

    def test_never_how_long_someone_worked(self, admin, agency_with_costs, person, log):
        noor = person(name="Noor")
        log(noor, agency_with_costs.lines["design"], 2, date(2026, 12, 11))
        [note] = ask(admin, "profit")["notes"]
        assert note == {"key": "no_cost", "params": {"names": ["Noor Diaz"], "count": 1}, "url": None}


class TestAccess:
    def keys(self, who):
        return [row["key"] for row in who.ok("get", QUESTIONS)]

    def test_the_list(self, ws, admin, person):
        assert self.keys(admin)[:5] == ["profit", "budgets", "ready", "owes", "client_profit"]
        assert [len(self.keys(who)) for who in (admin, person("all"), person("own"), person("none"))] == [12, 12, 10, 8]
        turn_off(ws, "billing")
        assert len(self.keys(admin)) == 10
        turn_off(ws, "budgets")
        assert {"profit", "client_profit"}.isdisjoint(self.keys(admin))
        assert admin.call("get", f"{QUESTIONS}profit/").status_code == 404

    @pytest.mark.parametrize("key", ["profit", "client_profit"])
    def test_who_can_open_them(self, person, agency_with_costs, stranger, key):
        web = agency_with_costs.web
        own = person("own", projects=[web])
        Budget.objects.update(owner=own.user)
        for who in (own, person("none", projects=[web])):
            for answer in (
                *(who.call("get", f"{QUESTIONS}{key}/"), who.call("get", f"{QUESTIONS}{key}/records/?column=cost")),
                who.call("post", f"{QUESTIONS}{key}/csv/", {"today": "2026-12-31"}),
            ):
                assert (answer.status_code, answer.data["error"]) == (403, REFUSED)
                assert not re.search(r"\d", json.dumps(answer.data))
        for who in (person("all", role=5, projects=[web]), Person(stranger.user)):
            assert who.call("get", f"{QUESTIONS}{key}/").status_code == 403

    def test_two_workspaces(self, agency_with_costs, stranger):
        assert says(ask(stranger, "profit")) == ("profit.nothing", {})
        assert says(ask(stranger, "client_profit")) == ("client_profit.none", {})
        for key in ("profit", "client_profit"):
            for row in (f"{agency_with_costs.bakery.id}:USD", "none:USD", "nonsense"):
                path = f"{QUESTIONS}{key}/records/?column=cost&row={row}&{MONTH}"
                assert stranger.call("get", path).status_code == 404


class TestTheLists:
    @pytest.mark.parametrize("key", ["profit", "client_profit"])
    def test_every_cell_is_the_sum_of_its_list(self, admin, agency_with_costs, key):
        answer = ask(admin, key)
        assert answer["rows"]
        for column in ("earned", "cost", "profit"):
            for row in answer["rows"]:
                behind, found = records(admin, key, row["key"], column, MONTH)
                assert behind["value"] == row["cells"][column]
                assert adds_up(behind, found)
            whole, found = records(admin, key, "", column, MONTH)
            assert adds_up(whole, found)
            assert whole["value"] == answer["totals"][0][column]
            assert number(whole["value"]) == sum(number(row["cells"][column]) for row in answer["rows"])

    def test_nobody_is_in_the_list_of_a_cost(self, admin, agency_with_costs):
        for column in ("cost", "profit"):
            told = json.dumps(records(admin, "profit", "", column, MONTH))
            assert "person" not in told and "minutes" not in told

    def test_the_row_for_nobody_is_not_one_of_the_clients(self, admin, agency_with_costs):
        path = f"{QUESTIONS}client_profit/records/?column=cost&row=none:USD&{MONTH}"
        assert admin.call("get", path).status_code == 404

    def test_the_file(self, admin, agency_with_costs):
        file = admin.call("post", f"{QUESTIONS}profit/csv/", {"today": "2026-12-31", **DECEMBER})
        header, *rows = file.content.decode("utf-8-sig").splitlines()
        assert header == "Client,Earned,Cost,Profit,Margin,Price per hour,What's missing,Currency"
        assert rows[0] == "Lumen,4400.00,1980.00,2420.00,55.0%,100.00,,USD"
        assert rows[-2:] == [",0.00,900.00,-900.00,,,,USD", "Total,10700.00,6800.00,3900.00,36.4%,84.17,,USD"]
