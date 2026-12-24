# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Cost, profit and margin on a dashboard, and the lists behind them. The values are "The numbers" of the plan."""

import json
import re
from datetime import date

import pytest

from plane.db.models import ApprovalSetting, Budget, Dashboard, Expense, PersonCost, Service, TimeEntry
from plane.tests.contract.app.budget.conftest import Person
from plane.tests.contract.app.reporting.conftest import HOUR
from plane.tests.contract.app.reporting.test_money_charts import DECEMBER, REFUSED, ask, bars, chart
from plane.tests.contract.app.reporting.test_question_records import adds_up, bar, number, usd
from plane.utils.modules import turn_off

pytestmark = [pytest.mark.contract, pytest.mark.django_db]

RESULTS = ("cost", "profit", "margin", "price_per_hour")
NEW = (*RESULTS, "earned_and_cost")
SPLITS = ("client", "project", "budget", "month")


def split_for(measure):
    return "month" if measure == "earned_and_cost" else ""


class TestTheNumbers:
    def test_together(self, admin, agency_with_costs):
        totals = {measure: chart(admin, measure, **DECEMBER)["total"] for measure in ("earned", *RESULTS)}
        assert totals == {"earned": 10700.0, "cost": 6800.0, "profit": 3900.0, "margin": 36.4, "price_per_hour": 84.17}

    def test_the_whole_answer(self, admin, agency_with_costs):
        period = {"start": "2026-12-01", "end": "2026-12-31"}
        rest = {"rows": [], "others": [], "people_without": [], "is_now": False, "period": period}
        assert chart(admin, "cost", **DECEMBER) == {"total": 6800.0, **rest}
        assert chart(admin, "profit", **DECEMBER) == {"total": 3900.0, "waiting_minutes": 0, **rest}

    def test_by_client(self, admin, agency_with_costs):
        assert bars(chart(admin, "profit", "client", **DECEMBER)) == [
            *(("Lumen", 2420.0), ("Bakery", 1530.0), ("Harbor", 850.0), (None, -900.0)),
        ]
        assert bars(chart(admin, "cost", "client", **DECEMBER)) == [
            *(("Harbor", 2250.0), ("Lumen", 1980.0), ("Bakery", 1670.0), (None, 900.0)),
        ]
        # Work for no client earned nothing to compare with
        assert bars(chart(admin, "margin", "client", **DECEMBER)) == [
            *(("Lumen", 55.0), ("Bakery", 47.8), ("Harbor", 27.4)),
        ]
        assert bars(chart(admin, "price_per_hour", "client", **DECEMBER)) == [
            *(("Bakery", 100.0), ("Lumen", 100.0), ("Harbor", 62.0)),
        ]

    def test_by_project_and_budget(self, admin, agency_with_costs):
        assert bars(chart(admin, "profit", "project", **DECEMBER)) == [
            *(("Project CARE", 2420.0), ("Project WEB", 1530.0), ("Project SEA", 850.0), ("Project OWN", -900.0)),
        ]
        assert bars(chart(admin, "profit", "budget", **DECEMBER)) == [
            *(("Care plan", 2420.0), ("Website", 1530.0), ("Launch", 850.0), (None, -900.0)),
        ]

    def test_by_month(self, admin, agency_with_costs):
        def values(measure):
            return [row["value"] for row in chart(admin, measure, "month")["rows"]]

        assert values("profit") == [0, 0, 0, 0, 770.0, 3900.0]
        # A month without work has no margin, and zero would say it has
        assert values("margin") == [None, None, None, None, 55.0, 36.4]
        assert values("price_per_hour") == [None, None, None, None, 100.0, 84.17]

    def test_earned_and_cost(self, admin, agency_with_costs):
        answer = chart(admin, "earned_and_cost", "month")
        assert answer["rows"][-2:] == [
            {
                **{"key": key, "name": None, "value": earned},
                "parts": [
                    {"key": "earned", "name": None, "value": earned},
                    {"key": "cost", "name": None, "value": cost},
                ],
            }
            for key, earned, cost in (("2026-11-01", 1400.0, 630.0), ("2026-12-01", 10700.0, 6800.0))
        ]
        assert len(answer["rows"]) == 6
        assert (answer["total"], answer["cost_total"]) == (12100.0, 7430.0)
        assert (answer["others"], answer["other_costs"], answer["people_without"]) == ([], [], [])

    def test_filters(self, admin, agency_with_costs):
        lumen, web, own = agency_with_costs.lumen.id, agency_with_costs.web.id, agency_with_costs.own.id
        assert chart(admin, "profit", client=lumen, **DECEMBER)["total"] == 2420.0
        assert chart(admin, "profit", project=web, **DECEMBER)["total"] == 1530.0
        assert chart(admin, "profit", project=own, **DECEMBER)["total"] == -900.0
        assert chart(admin, "cost", client="none", **DECEMBER)["total"] == 900.0
        everyone = chart(admin, "profit", person=admin.user.id, **DECEMBER)
        assert (everyone["total"], everyone["ignored"]) == (3900.0, ["person"])

    def test_compared_with_the_month_before(self, admin, agency_with_costs):
        compared = {**DECEMBER, "compare": "previous"}
        assert chart(admin, "profit", **compared)["compare"]["total"] == 770.0
        assert chart(admin, "margin", **compared)["compare"]["total"] == 55.0

    def test_waiting_hours_are_named(self, ws, admin, agency_with_costs, log):
        TimeEntry.objects.update(approval="approved")
        ApprovalSetting.objects.create(workspace=ws, kind="time", is_on=True)
        log(admin, agency_with_costs.lines["design"], 8, date(2026, 12, 11))
        answer = chart(admin, "profit", **DECEMBER)
        assert (answer["total"], answer["waiting_minutes"]) == (3540.0, 8 * HOUR)

    def test_who_has_no_cost(self, admin, agency_with_costs, person, log):
        noor = person(name="Noor")
        log(noor, agency_with_costs.lines["design"], 2, date(2026, 12, 11))
        named = [{"user_id": str(noor.user.id), "name": "Noor Diaz", "minutes": 2 * HOUR}]
        for measure in NEW:
            assert chart(admin, measure, split_for(measure), **DECEMBER)["people_without"] == named


@pytest.fixture
def fjord(admin, agency_with_costs, make_client, make_project, log):
    """A client who pays in euros, for work of someone paid in dollars."""
    north = make_project("NORTH")
    client = make_client("Fjord", north, currency="EUR")
    lines = [{"name": "Work", "quantity": "10", "price": "80"}]
    budget = admin.make_budget(lines, project_id=str(north.id), client_id=str(client.id))
    log(admin, Service.objects.select_related("budget__project").get(budget=budget["id"]), 10, date(2026, 12, 10))
    client.budget = budget
    return client


class TestCurrencies:
    def test_one_client_with_two(self, admin, agency_with_costs, fjord):
        answer = chart(admin, "profit", "client", **DECEMBER)
        assert (answer["total"], answer["problem"]) == (None, "currencies")
        assert answer["left_out"] == [{"key": str(fjord.id), "name": "Fjord"}]
        assert dict(bars(answer)) == {"Lumen": 2420.0, "Bakery": 1530.0, "Harbor": 850.0, None: -900.0}
        assert answer["others"] == []
        only = chart(admin, "margin", client=fjord.id, **DECEMBER)
        assert (only["total"], only["problem"]) == (None, "currencies")

    def test_a_month_with_two(self, admin, agency_with_costs, fjord):
        answer = chart(admin, "margin", "month")
        assert [row["value"] for row in answer["rows"]][-2:] == [55.0, None]
        assert answer["left_out"] == [{"key": "2026-12-01", "name": None}]

    def test_cost_never_adds_them_up(self, admin, ws, agency_with_costs, fjord):
        Expense.objects.create(
            **{"workspace": ws, "number": "EXP-9", "client": fjord, "date": date(2026, 12, 3), "text": "Fonts"},
            **{"payer": "us", "amount": 50, "net_amount": 50, "currency": "EUR"},
        )
        answer = chart(admin, "cost", **DECEMBER)
        assert (answer["total"], answer["others"]) == (7250.0, [{"currency": "EUR", "amount": "50.00"}])
        both = chart(admin, "earned_and_cost", "month", **DECEMBER)
        assert both["others"] == [{"currency": "EUR", "amount": "800.00"}]
        assert both["other_costs"] == [{"currency": "EUR", "amount": "50.00"}]

    def test_everything_in_another_currency(self, admin, agency_with_costs, fjord):
        """It has a margin, and its amount never passes for the workspace's currency."""
        PersonCost.objects.update(currency="EUR")
        only = chart(admin, "profit", client=fjord.id, **DECEMBER)
        assert (only["total"], only["others"]) == (None, [{"currency": "EUR", "amount": "350.00"}])
        assert "problem" not in only
        assert chart(admin, "margin", client=fjord.id, **DECEMBER)["total"] == 43.8


class TestWhatFits:
    @pytest.mark.parametrize("measure", RESULTS)
    @pytest.mark.parametrize("split", ["person", "week", "status"])
    def test_a_split_that_does_not(self, admin, agency_with_costs, measure, split):
        assert ask(admin, measure, split).status_code == 400

    @pytest.mark.parametrize("split", ["client", "", "person", "week"])
    def test_earned_and_cost_goes_by_month(self, admin, split):
        assert ask(admin, "earned_and_cost", split).status_code == 400

    @pytest.mark.parametrize(
        "measure, split, kind, fits",
        [
            *(("profit", "client", "donut", False), ("margin", "client", "donut", False)),
            *(("price_per_hour", "client", "donut", False), ("cost", "client", "donut", True)),
            *(("earned", "month", "columns", False), ("earned_and_cost", "month", "bars", False)),
            *(("earned_and_cost", "month", "columns", True), ("profit", "client", "bars", True)),
            *(("profit", "month", "line", True), ("profit", "", "number", True), ("open", "client", "columns", False)),
        ],
    )
    def test_how_it_is_shown(self, admin, measure, split, kind, fits):
        charts = [{"id": "a", "measure": measure, "split": split, "kind": kind, "width": 2}]
        answer = admin.call("post", "dashboards/", {"name": "Mine", "charts": charts})
        assert answer.status_code == (201 if fits else 400)


class TestAccess:
    @pytest.mark.parametrize("measure", NEW)
    def test_who_sees_profit(self, ws, admin, person, agency_with_costs, stranger, measure):
        split = split_for(measure)
        web = agency_with_costs.web
        body = {"measure": measure, "split": split, "today": "2026-12-31"}
        chart(person("all"), measure, split)
        own = person("own", projects=[web])
        # Also not of a budget that's theirs
        Budget.objects.update(owner=own.user)
        for who in (own, person("none", projects=[web])):
            for answer in (ask(who, measure, split), who.call("post", "dashboards/chart/records/", body)):
                assert (answer.status_code, answer.data["error"]) == (403, REFUSED)
                assert not re.search(r"\d", json.dumps(answer.data))
        for who in (person("all", role=5, projects=[web]), Person(stranger.user)):
            assert ask(who, measure, split).status_code == 403
            assert who.call("post", "dashboards/chart/records/", body).status_code == 403
        turn_off(ws, "budgets")
        assert ask(admin, measure, split).status_code == 404

    def test_another_workspace_counts_its_own(self, agency_with_costs, stranger):
        for measure in RESULTS:
            assert not chart(stranger, measure, client=agency_with_costs.lumen.id, **DECEMBER)["total"]
        assert not any(row["value"] for row in chart(stranger, "earned_and_cost", "month")["rows"])
        for split, key in (("client", agency_with_costs.bakery.id), ("budget", agency_with_costs.launch["id"])):
            for measure in ("cost", "profit"):
                data = {"measure": measure, "split": split, "key": str(key), "today": "2026-12-31"}
                assert stranger.call("post", "dashboards/chart/records/", data).status_code == 404

    def test_a_private_project_keeps_its_name(self, person, agency_with_costs):
        """Someone with all money who isn't on the project. A budget would name it, and this work has none."""
        mona = person("all", projects=[agency_with_costs.care])
        answer = chart(mona, "cost", "project", **DECEMBER)
        assert (None, 900.0) in bars(answer)
        assert "OWN" not in json.dumps(answer)
        for more in ({}, {"split": "project", "key": None}):
            behind, found = bar(mona, "cost", **{**DECEMBER, **more})
            assert behind["hidden"] == {"count": 1, "amount": usd("900.00")}
            assert adds_up(behind, found) and "OWN" not in json.dumps([behind, found])


class TestTheLists:
    @pytest.mark.parametrize("split", SPLITS)
    @pytest.mark.parametrize("measure", ["cost", "profit"])
    def test_it_matches_the_bar(self, admin, agency_with_costs, measure, split):
        answer = admin.ok("get", f"dashboards/chart/?measure={measure}&split={split}")
        for row in answer["rows"]:
            behind, found = bar(admin, measure, split, key=row["key"])
            assert float(number(behind["value"])) == row["value"]
            assert adds_up(behind, found)
        behind, found = bar(admin, measure, split)
        assert float(number(behind["value"])) == sum(row["value"] for row in answer["rows"])
        assert adds_up(behind, found)

    def test_earned_and_cost_open_their_own(self, admin, agency_with_costs):
        for part, value in (("earned", "10700.00"), ("cost", "6800.00")):
            behind, found = bar(admin, "earned_and_cost", "month", key="2026-12-01", part=part)
            assert behind["value"] == usd(value) and adds_up(behind, found)
        wrong = {"measure": "earned_and_cost", "split": "month", "part": "profit", "today": "2026-12-31"}
        assert admin.call("post", "dashboards/chart/records/", wrong).status_code == 400

    def test_what_a_row_says(self, admin, agency_with_costs):
        behind, rows = bar(admin, "cost", "client", key=str(agency_with_costs.bakery.id), **DECEMBER)
        assert (behind["kind"], behind["column"], behind["hidden"]) == ("money", "amount", None)
        url = f"/northside/budgets/{agency_with_costs.website['id']}/"
        about = {"budget": "Website", "client": "Bakery", "project": "Project WEB"}
        photos = agency_with_costs.photos
        assert rows == [
            {
                **{"id": rows[0]["id"], "source": "people", "name": "Building", "line": "Building", **about},
                **{"url": url, "value": usd("900.00")},
            },
            {
                **{"id": f"spent:{photos.id}", "source": "spent", "name": "Photos", "line": "Photos", **about},
                **{"date": "2026-12-10", "value": usd("500.00")},
                "url": f"/northside/expenses/?budget={agency_with_costs.website['id']}",
            },
            {
                **{"id": rows[2]["id"], "source": "people", "name": "Design", "line": "Design", **about},
                **{"url": url, "value": usd("270.00")},
            },
        ]
        _, [own] = bar(admin, "cost", "client", key=None, **DECEMBER)
        assert own == {
            **{"id": own["id"], "source": "people", "name": "Project OWN", "project": "Project OWN"},
            **{"url": f"/northside/projects/{agency_with_costs.own.id}/overview/", "value": usd("900.00")},
        }

    def test_a_line_is_one_row_for_all_months(self, admin, agency_with_costs):
        _, rows = bar(admin, "cost", "month")
        assert sorted(row["name"] for row in rows if row["source"] == "people") == [
            *("Building", "Design", "Design", "Launch", "Project OWN"),
        ]
        assert len({row["id"] for row in rows}) == len(rows)

    def test_cost_is_below_zero_in_a_profit(self, admin, agency_with_costs):
        behind, rows = bar(admin, "profit", "client", key=str(agency_with_costs.harbor.id), **DECEMBER)
        assert behind["value"] == usd("850.00")
        assert [(row["source"], row["value"]["amount"]) for row in rows] == [("fee", "3100.00"), ("people", "-2250.00")]

    def test_no_list_adds_up_two_currencies(self, admin, fjord):
        behind, _ = bar(admin, "profit", "client", key=str(fjord.id), currency="EUR", **DECEMBER)
        assert behind["value"] is None

    @pytest.mark.parametrize("measure", ["cost", "profit"])
    def test_it_never_says_who_or_how_long(self, admin, person, agency_with_costs, costs, log, measure):
        ana = person(name="Ana", projects=[agency_with_costs.web])
        costs(ana, 61)
        log(ana, agency_with_costs.lines["design"], 1, date(2026, 12, 12))
        for split in SPLITS:
            for who in (admin, person("all")):
                behind, found = bar(who, measure, split)
                told = json.dumps([behind, found], default=str)
                assert "minutes" not in told and "person" not in told and "Ana" not in told

    def test_what_has_no_list(self, admin, agency_with_costs):
        for measure in ("margin", "price_per_hour"):
            data = {"measure": measure, "split": "", "today": "2026-12-31"}
            refused = admin.call("post", "dashboards/chart/records/", data)
            assert (refused.status_code, refused.data["error"]) == (400, "There's no list behind this number.")


class TestTheMoneyDashboard:
    def test_a_new_one(self, admin):
        [_, money] = admin.ok("get", "dashboards/")
        assert [(row["measure"], row["split"], row["kind"], row["width"]) for row in money["charts"]] == [
            *(("earned_and_cost", "month", "columns", 4), ("attention", "budget", "list", 2)),
            *(("profit", "client", "bars", 2), ("to_invoice", "client", "bars", 2)),
            ("overdue", "client", "bars", 2),
        ]
        admin.ok("patch", f"dashboards/{money['id']}/", {"charts": money["charts"]})

    def test_one_that_is_there_stays_as_it_is(self, admin):
        [_, money] = admin.ok("get", "dashboards/")
        before = [{"id": "1", "name": "", "measure": "earned", "split": "month", "kind": "bars", "width": 4}]
        Dashboard.objects.filter(pk=money["id"]).update(charts=before)
        assert admin.ok("get", "dashboards/")[1]["charts"] == before
