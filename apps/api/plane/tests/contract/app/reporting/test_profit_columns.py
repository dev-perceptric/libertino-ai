# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Cost, profit, margin and price per hour as columns in reports. They stay in the team."""

import csv
import io
import json
from datetime import date

import pytest
from openpyxl import load_workbook

from plane.db.models import Project, ProjectUpdate, Report, ReportSchedule
from plane.tests.contract.app.budget.conftest import Person
from plane.tests.contract.app.reporting.conftest import HOUR
from plane.tests.contract.app.reporting.test_money_charts import DECEMBER, chart
from plane.tests.contract.app.reporting.test_money_columns import (  # noqa: F401
    REFUSED,
    TestByEmail as ByEmail,
    cells,
    eager,
    fjord,
    outbox,
    post,
    run,
    total_of,
    usd,
)
from plane.utils.modules import turn_off
from plane.utils.reporting.catalog import SOURCES
from plane.utils.reporting.query import Reader

pytestmark = [pytest.mark.contract, pytest.mark.django_db]

NEW = ("cost", "profit", "margin", "price_per_hour")
CLIENTS = {"source": "clients", "period": {"key": "this_month"}, "columns": ["client", "earned", *NEW]}
PROJECTS = {**CLIENTS, "source": "projects", "columns": ["project", "earned", *NEW]}
IN_THE_TEAM = (
    "This report has what your work costs or what you make on it, and that stays in your team. "
    "Take those columns out first."
)


def eur(amount):
    return [{"currency": "EUR", "amount": amount}]


def rows_of(answer):
    return {row["names"][-1]: [row["values"][key] for key in ("earned", *NEW)] for row in answer["rows"]}


def row(earned, cost, profit, margin, hour):
    return [usd(earned) if earned else [], usd(cost), usd(profit), margin, usd(hour) if hour else None]


@pytest.fixture
def fjord_with_costs(agency_with_costs, fjord):  # noqa: F811
    """A client who pays in euros, for work of someone paid in dollars."""
    return fjord


class TestTheNumbers:
    def test_clients(self, admin, agency_with_costs):
        answer = run(admin, CLIENTS)
        assert rows_of(answer) == {
            "Bakery": row("3200.00", "1670.00", "1530.00", 0.478, "100.00"),
            "Lumen": row("4400.00", "1980.00", "2420.00", 0.55, "100.00"),
            "Harbor": row("3100.00", "2250.00", "850.00", 0.274, "62.00"),
        }
        totals = [answer["totals"][key] for key in ("earned", *NEW)]
        # Of the sums, and no mean of the margins
        assert totals == row("10700.00", "5900.00", "4800.00", 0.449, "84.17")

    def test_projects(self, admin, agency_with_costs):
        answer = run(admin, {**PROJECTS, "sort": {"column": "profit", "descending": True}})
        assert rows_of(answer) == {
            "Project CARE": row("4400.00", "1980.00", "2420.00", 0.55, "100.00"),
            "Project WEB": row("3200.00", "1670.00", "1530.00", 0.478, "100.00"),
            "Project SEA": row("3100.00", "2250.00", "850.00", 0.274, "62.00"),
            "Project OWN": row(None, "900.00", "-900.00", None, None),
        }
        # A loss is the lowest, and not the same as nothing
        assert [one["names"][0] for one in answer["rows"]][-1] == "Project OWN"
        assert [answer["totals"][key] for key in NEW] == row("", "6800.00", "3900.00", 0.364, "84.17")[1:]

    def test_the_same_as_on_a_dashboard(self, admin, agency_with_costs):
        for definition, split in ((CLIENTS, "client"), (PROJECTS, "project")):
            answer = rows_of(run(admin, definition))
            for place, key in enumerate(NEW, 1):
                for drawn in chart(admin, key, split, **DECEMBER)["rows"]:
                    if drawn["name"] is None:
                        continue
                    value = answer[drawn["name"]][place]
                    value = round(value * 100, 1) if key == "margin" else float(value[0]["amount"])
                    assert value == drawn["value"], (key, drawn["name"])

    def test_a_group_is_total_by_total(self, admin, agency_with_costs):
        for name in ("CARE", "WEB"):
            project = Project.objects.get(name=f"Project {name}")
            ProjectUpdate.objects.create(
                workspace=project.workspace, project=project, health="on_track", created_by=admin.user
            )
        answer = run(admin, {**PROJECTS, "groups": ["health"], "columns": ["earned", *NEW]})
        by_health = {one["keys"][0]: [one["values"][key] for key in ("earned", *NEW)] for one in answer["rows"]}
        # 3,950 of 7,600, for 70 hours of work that earned 7,000 without the photos
        assert by_health["on_track"] == row("7600.00", "3650.00", "3950.00", 0.52, "100.00")

    def test_two_currencies_have_no_profit(self, admin, fjord_with_costs):
        both = {"columns": ["client", *NEW], "sort": {"column": "profit", "descending": False}}
        answer = run(admin, {**CLIENTS, **both})
        assert answer["rows"][-1]["names"] == ["Fjord"]
        assert answer["rows"][-1]["values"] == {
            **{"client": "Fjord", "cost": usd("450.00")},
            **dict.fromkeys(("profit", "margin", "price_per_hour")),
        }
        assert answer["totals"] == {
            **{"cost": usd("6350.00"), **dict.fromkeys(("profit", "margin", "price_per_hour"))},
        }

    def test_a_charts_total(self, admin, agency_with_costs, fjord_with_costs):
        for column, total in (("cost", 6350.0), ("profit", None), ("margin", None)):
            drawn = run(admin, {**CLIENTS, "chart": {"kind": "bars", "column": column}})["chart"]
            assert drawn["total"] == total
        only = [{"field": "client", "op": "is_not", "value": [str(fjord_with_costs.id)]}]
        drawn = run(admin, {**CLIENTS, "filters": only, "chart": {"kind": "bars", "column": "profit"}})["chart"]
        assert (drawn["total"], [bar["value"] for bar in drawn["rows"]]) == (4800.0, [2420.0, 1530.0, 850.0])

    def test_a_dashboards_filters(self, admin, agency_with_costs):
        saved = {**CLIENTS, "chart": {"kind": "bars", "column": "margin"}}
        page = {"project": [str(agency_with_costs.web.id)], "person": [str(admin.user.id)]}
        answer = run(admin, saved, page=page)
        assert (answer["chart"]["total"], answer["ignored"]) == (0.478, ["person"])
        page = {"client": [str(agency_with_costs.lumen.id)], "compare": "previous"}
        answer = run(admin, {**PROJECTS, "chart": {"kind": "bars", "column": "profit"}}, page=page)
        assert (answer["chart"]["total"], answer["compare"]["total"]) == (2420.0, 0)


class TestWhatFits:
    @pytest.mark.parametrize("column", NEW)
    def test_nobody_can_work_out_a_persons_cost(self, admin, agency_with_costs, column):
        """One person can run a project alone. Then what it cost is what they cost."""
        text = "Costs can't be split or filtered by person. Take that out, or take out the costs."
        lead = {"field": "project_lead", "op": "is", "value": [str(admin.user.id)]}
        for change, field in (({"groups": ["project_lead"]}, "groups"), ({"filters": [lead]}, "filters")):
            definition = {"source": "projects", "period": {"key": "this_month"}, "columns": [column], **change}
            refused = post(admin, "run/", definition)
            assert (refused.status_code, refused.data["error"], refused.data["field"]) == (400, text, field)
            assert admin.call("post", "reports/", {"name": "Costs", **definition}).status_code == 400
        for source in ("hours", "work_items"):
            assert SOURCES[source].number(column) is None

    @pytest.mark.parametrize(
        "column, kind, fits",
        [("cost", "donut", True), ("profit", "donut", False), ("margin", "donut", False), ("profit", "bars", True)],
    )
    def test_charts(self, admin, agency_with_costs, column, kind, fits):
        definition = {**PROJECTS, "groups": ["health"], "columns": list(NEW)}
        answer = post(admin, "run/", {**definition, "chart": {"kind": kind, "column": column}})
        assert answer.status_code == (200 if fits else 400)


class TestWhoSeesThem:
    @pytest.fixture(params=["own", "none"])
    def omar(self, person, agency_with_costs, request):
        return person(request.param, projects=[agency_with_costs.web], name="Omar")

    def test_the_list_to_build_with(self, admin, person, omar):
        def keys(who):
            return {
                (one["key"], column["key"], column["kind"], column["is_share"])
                for one in who.ok("get", "reports/sources/")["sources"]
                for column in one["columns"]
                if column["key"] in NEW
            }

        kinds = (("cost", "money", False), ("profit", "money", False), ("margin", "share", True))
        kinds = (*kinds, ("price_per_hour", "money", True))
        assert keys(admin) == {(source, *kind) for source in ("clients", "projects") for kind in kinds}
        assert keys(person("all")) == keys(admin)
        assert keys(omar) == set()

    def test_no_way_around_it(self, omar, agency_with_costs):
        for key in NEW:
            for change in ({"sort": {"column": key, "descending": True}}, {"chart": {"kind": "bars", "column": key}}):
                refused = post(omar, "run/", {**CLIENTS, **change})
                assert (refused.status_code, refused.data["error"]) == (403, REFUSED)
            filters = [{"field": key, "op": "more", "value": 1}]
            assert post(omar, "run/", {**CLIENTS, "filters": filters}).status_code == 400
            refused = post(omar, "records/", CLIENTS, keys=[], column=key)
            assert (refused.status_code, refused.data["error"]) == (403, REFUSED)

    def test_a_shared_report_leaves_them_out(self, ws, admin, omar, agency_with_costs, live):
        definition = {**CLIENTS, "columns": ["client", "minutes", *NEW]}
        saved = Report.objects.create(
            **{"workspace": ws, "owner": admin.user, "name": "Costs", "sharing": "team", "date": "date"},
            **{**definition, "sort": {"column": "profit", "descending": True}},
            chart={"kind": "bars", "column": "profit"},
        )
        answer = run(omar, None, report_id=str(saved.id))
        assert answer["chart"] is None and set(answer["totals"]) == {"minutes"}
        assert all(set(one["values"]) == {"client", "minutes"} for one in answer["rows"])
        for format in ("csv", "xlsx", "pdf"):
            file = post(omar, f"{saved.id}/export/", format=format)
            assert file.status_code == 200
            if format == "csv":
                assert "Profit" not in file.content.decode() and "USD" not in file.content.decode()
        assert "money" not in json.dumps(live.bodies()[-1]["data"]["columns"])
        assert "share" not in json.dumps(live.bodies()[-1]["data"]["columns"])

    def test_two_workspaces_and_modules(self, ws, admin, agency_with_costs, stranger):
        assert run(stranger, CLIENTS)["rows"] == []
        only = [{"field": "client", "op": "is", "value": [str(agency_with_costs.bakery.id)]}]
        assert post(stranger, "run/", {**CLIENTS, "filters": only}).status_code == 400
        behind = post(stranger, "records/", CLIENTS, keys=[str(agency_with_costs.bakery.id)], column="cost")
        assert behind.status_code == 200 and behind.data["results"] == [] and behind.data["value"] == []
        assert post(Person(stranger.user), "run/", CLIENTS).status_code == 403
        turn_off(ws, "budgets")
        hidden = {column["key"] for column in run(admin, CLIENTS)["columns"] if column["is_hidden"]}
        assert hidden == {"earned", *NEW}


class TestRecords:
    def behind(self, who, definition, keys, column, **body):
        answer = post(who, "records/", definition, keys=keys, column=column, **body)
        assert answer.status_code == 200, answer.data
        return answer.data

    @pytest.mark.parametrize("column", ["cost", "profit"])
    def test_a_cell_is_the_sum_of_its_list(self, admin, agency_with_costs, column):
        for definition in (CLIENTS, PROJECTS):
            answer = run(admin, definition)
            for keys, value in [
                ([], answer["totals"][column]),
                *(([one["id"]], one["values"][column]) for one in answer["rows"]),
            ]:
                cell = self.behind(admin, definition, keys, column)
                assert (cell["kind"], cell["value"]) == ("money", value)
                assert total_of(one["value"] for one in cell["results"]) == total_of([value])
                assert "minutes" not in json.dumps(cell) and "person" not in json.dumps(cell)
            pages = [
                self.behind(admin, definition, [], column, limit=2, offset=at)["results"]
                for at in range(0, self.behind(admin, definition, [], column)["total"], 2)
            ]
            assert [one["id"] for page in pages for one in page] == [
                one["id"] for one in self.behind(admin, definition, [], column)["results"]
            ]

    def test_two_currencies(self, admin, fjord_with_costs):
        cell = self.behind(admin, CLIENTS, [str(fjord_with_costs.id)], "profit")
        assert cell["value"] is None
        assert {json.dumps(one["value"][0]) for one in cell["results"]} == {
            json.dumps({"amount": "800.00", "currency": "EUR"}),
            json.dumps({"amount": "-450.00", "currency": "USD"}),
        }

    def test_a_dashboards_filter_is_in_it(self, admin, agency_with_costs):
        page = {"project": [str(agency_with_costs.sea.id)]}
        assert self.behind(admin, CLIENTS, [], "cost", page=page)["value"] == usd("2250.00")

    @pytest.mark.parametrize("column", ["margin", "price_per_hour"])
    def test_what_has_no_list(self, admin, agency_with_costs, column):
        refused = post(admin, "records/", CLIENTS, keys=[], column=column)
        assert (refused.status_code, refused.data["error"]) == (400, "There's no list behind this number.")


class TestFiles:
    def test_csv(self, admin, fjord_with_costs):
        answer = post(admin, "export/", {**CLIENTS, "sort": {"column": "margin", "descending": True}}, format="csv")
        rows = list(csv.reader(io.StringIO(answer.content.decode("utf-8-sig"))))
        assert rows[0] == ["Client", "Earned", "Cost", "Profit", "Margin", "Price per hour"]
        assert rows[1] == ["Lumen", "4400.00 USD", "1980.00 USD", "2420.00 USD", "55.00%", "100.00 USD"]
        assert rows[-1] == ["Fjord", "800.00 EUR", "450.00 USD", "", "", ""]

    def test_excel(self, admin, agency_with_costs):
        file = post(admin, "export/", {**PROJECTS, "sort": {"column": "profit"}}, format="xlsx")
        sheet = load_workbook(io.BytesIO(file.content)).active
        rows = [[cell.value for cell in one] for one in sheet.iter_rows()]
        assert rows[0][3:5] == ["Profit (USD)", "Margin"]
        assert rows[-2] == ["Project OWN", None, 900, -900, None, None]
        assert rows[-1] == ["Total", 10700, 6800, 3900, 0.364, 84.17]
        assert (sheet["D2"].number_format, sheet["E2"].number_format) == ("#,##0.00", "0.00%")

    def test_pdf(self, admin, agency_with_costs, live):
        definition = {**CLIENTS, "chart": {"kind": "bars", "column": "price_per_hour"}}
        assert post(admin, "export/", definition, format="pdf").status_code == 200
        data = live.bodies()[-1]["data"]
        assert [column["kind"] for column in data["columns"]][-3:] == ["money", "share", "money"]
        assert (data["chart"]["unit"], data["chart"]["total"]) == ("money", 84.17)


class TestCostStaysInTheTeam:
    @pytest.fixture
    def report(self, ws, admin, agency_with_costs):
        return Report.objects.create(
            workspace=ws, owner=admin.user, name="Clients", sharing="team", date="date", **CLIENTS
        )

    save, send = ByEmail.save, ByEmail.send

    @pytest.mark.parametrize("column", NEW)
    def test_an_address_outside(self, admin, agency_with_costs, report, contact, column):
        Report.objects.filter(pk=report.pk).update(columns=["client", column])
        for email in ("books@office.test", contact(agency_with_costs.bakery, handles_invoices=True).user.email):
            refused = self.save(admin, report, emails=[email])
            assert (refused.status_code, refused.data) == (400, {"error": IN_THE_TEAM, "field": "emails"})
        assert self.save(admin, report, people=[str(admin.user.id)]).status_code == 200

    def test_adding_one_later_stops_the_sending(self, admin, report, send):
        Report.objects.filter(pk=report.pk).update(columns=["client", "earned"])
        assert self.save(admin, report, emails=["books@office.test"]).status_code == 200
        assert list(send()) == ["books@office.test"]
        Report.objects.filter(pk=report.pk).update(columns=["client", "earned", "margin"])
        schedule = ReportSchedule.objects.get()
        schedule.confirmed["definition"] = Report.objects.get(pk=report.pk).definition()
        schedule.save()
        sent = send()
        assert list(sent) == [admin.user.email]
        assert "that stays in your team" in sent[admin.user.email].alternatives[0][0]

    def test_the_team_gets_it_in_an_email(self, admin, person, report, send, agency_with_costs):
        """Each with what they may see. For Ben that's the hours of his project."""
        ben = person("own", name="Ben", projects=[agency_with_costs.web])
        Report.objects.filter(pk=report.pk).update(columns=["client", "minutes", "earned", *NEW])
        self.save(admin, report, people=[str(admin.user.id), str(ben.user.id)])
        sent = send()
        assert "Margin" in sent[admin.user.email].alternatives[0][0]
        for text in (sent[ben.user.email].alternatives[0][0], sent[ben.user.email].attachments[0][1]):
            assert "Bakery" in text and "USD" not in text
            assert not any(word in text for word in ("Margin", "Cost", "Profit", "Price per hour"))

    def test_a_reader_outside(self, ws, admin, agency_with_costs):
        source = SOURCES["clients"]
        for is_outside in (False, True):
            reader = Reader(admin.user, ws, date(2026, 12, 31), 1, is_outside=is_outside)
            assert [reader.sees(source, source.number(key)) for key in NEW] == [not is_outside] * 4
            assert reader.sees(source, source.number("earned"))


def test_hours_of_a_person_never_have_a_cost(admin, agency_with_costs):
    """The list of hours names people, and it has none of these."""
    hours = {"source": "hours", "period": {"key": "this_month"}, "groups": ["person"]}
    for key in NEW:
        assert post(admin, "run/", {**hours, "columns": ["minutes", key]}).status_code == 400
    assert run(admin, {**hours, "columns": ["minutes"]})["totals"]["minutes"] > HOUR
