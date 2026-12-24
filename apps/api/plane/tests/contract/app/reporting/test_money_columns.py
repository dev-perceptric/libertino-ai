# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Amounts as columns in reports: the same to the cent as on dashboards, and only for people who see all money."""

import csv
import io
from datetime import date, datetime, timedelta
from datetime import timezone as dt_timezone
from decimal import Decimal
from unittest import mock

import pytest
from openpyxl import load_workbook

from plane.bgtasks.report_task import send_due_reports
from plane.db.models import ApprovalSetting, Budget, Report, ReportSchedule, TimeEntry
from plane.tests.contract.app.budget.conftest import Person
from plane.tests.contract.app.report_fixtures import eager, outbox  # noqa: F401
from plane.tests.contract.app.reporting.conftest import HOUR, set_money
from plane.tests.contract.app.reporting.test_money_charts import DECEMBER, bars, chart
from plane.utils.modules import turn_off

pytestmark = [pytest.mark.contract, pytest.mark.django_db]

HOURS = {"source": "hours", "period": {"key": "this_month"}, "groups": ["client"], "columns": ["minutes", "worth"]}
CLIENTS = {
    "source": "clients",
    "period": {"key": "this_month"},
    "columns": ["client", "earned", "invoiced", "to_invoice", "unpaid"],
}
PROJECTS = {"source": "projects", "period": {"key": "this_month"}, "columns": ["project", "earned", "to_invoice"]}
REFUSED = "This report uses numbers you don't have access to."
# When the worker looks
NOW = datetime(2026, 12, 31, 9, 5, tzinfo=dt_timezone.utc)


def usd(amount):
    return [{"currency": "USD", "amount": amount}]


BOTH = [{"currency": "USD", "amount": "10100.00"}, {"currency": "EUR", "amount": "800.00"}]


def post(who, path, definition=None, **body):
    body = {"today": who.today, "week_start": 1, "definition": definition, **body}
    return who.call("post", f"reports/{path}", body)


def run(who, definition, **body):
    answer = post(who, "run/", definition, **body)
    assert answer.status_code == 200, answer.data
    return answer.data


def cells(answer, column):
    return {row["names"][-1]: row["values"][column] for row in answer["rows"]}


def total_of(values):
    """What these cells come to, by currency."""
    totals = {}
    for value in values:
        for row in value:
            totals[row["currency"]] = totals.get(row["currency"], 0) + Decimal(row["amount"])
    return totals


def ask_for_a_yes(ws, line):
    """The workspace approves time, and only the time on this line still waits."""
    ApprovalSetting.objects.create(workspace=ws, kind="time", is_on=True)
    TimeEntry.objects.update(approval="approved")
    TimeEntry.objects.filter(service=line).update(approval="waiting")


@pytest.fixture
def fjord(admin, agency, make_client, make_project, log):
    """A client who pays in euros."""
    north = make_project("NORTH")
    client = make_client("Fjord", north, currency="EUR")
    budget = admin.make_budget(
        [{"name": "Work", "quantity": "10", "price": "80"}],
        **{"project_id": str(north.id), "client_id": str(client.id), "name": "North"},
    )
    log(admin, Budget.objects.get(pk=budget["id"]).services.get(), 10, date(2026, 12, 10))
    return client


class TestHours:
    @pytest.mark.parametrize("split", ["client", "project", "person"])
    def test_worth_is_the_worth_of_the_dashboards(self, admin, agency, split):
        answer = run(admin, {**HOURS, "groups": [split]})
        dashboard = chart(admin, "worth", split, **DECEMBER)
        amounts = {name: Decimal(value[0]["amount"]) for name, value in cells(answer, "worth").items() if value}
        assert amounts == {name: Decimal(str(value)) for name, value in bars(dashboard) if value}
        assert answer["totals"]["worth"] == usd("10100.00") and dashboard["total"] == 10100.0

    def test_by_client_and_month(self, admin, agency):
        split = {"groups": ["client", "month"], "sort": {"column": "worth", "descending": True}}
        definition = {**HOURS, **split, "period": {"key": "this_year"}}
        rows = run(admin, definition)["rows"]
        assert [(row["level"], row["names"][0], row["keys"][1:], row["values"]["worth"]) for row in rows] == [
            (1, "Lumen", [], usd("4400.00")),
            (2, "Lumen", ["2026-12-01"], usd("4400.00")),
            (1, "Bakery", [], usd("4000.00")),
            (2, "Bakery", ["2026-11-01"], usd("1400.00")),
            (2, "Bakery", ["2026-12-01"], usd("2600.00")),
            (1, "Harbor", [], usd("3100.00")),
            (2, "Harbor", ["2026-12-01"], usd("3100.00")),
            (1, None, [], []),
            (2, None, ["2026-12-01"], []),
        ]

    def test_two_labels_count_once_in_the_total(self, ws, admin, agency, make_item):
        from plane.db.models import IssueLabel, Label

        issue = make_item(agency.web)
        for name in ("Design", "Copy"):
            label = Label.objects.create(workspace=ws, project=agency.web, name=name)
            IssueLabel.objects.create(workspace=ws, project=agency.web, issue=issue, label=label)
        TimeEntry.objects.filter(service=agency.lines["design"], date=date(2026, 12, 10)).update(issue=issue)
        answer = run(admin, {**HOURS, "groups": ["project", "label"]})
        web = [row for row in answer["rows"] if row["names"][0] == "Project WEB"]
        assert [(row["level"], row["values"]["worth"]) for row in web if row["level"] == 1] == [(1, usd("2600.00"))]
        by_label = {row["names"][1]: row["values"]["worth"] for row in web if row["level"] == 2}
        assert by_label == {"Copy": usd("600.00"), "Design": usd("600.00"), None: usd("2000.00")}
        assert answer["totals"]["worth"] == usd("10100.00")

    def test_two_currencies_in_one_cell(self, admin, fjord):
        answer = run(admin, {**HOURS, "groups": ["month", "client"], "chart": {"kind": "stacked", "column": "worth"}})
        assert answer["rows"][0]["values"]["worth"] == answer["totals"]["worth"] == BOTH
        assert cells(answer, "worth")["Fjord"] == [{"currency": "EUR", "amount": "800.00"}]
        # A chart has one currency, and names the others beside it
        drawn = answer["chart"]
        assert (drawn["total"], drawn["rows"][0]["value"]) == (10100.0, 10100.0)
        assert drawn["others"] == [{"currency": "EUR", "amount": "800.00"}]
        assert {part["name"]: part["value"] for part in drawn["rows"][0]["parts"]}["Fjord"] == 0

    def test_a_bar_has_an_amount_in_that_currency(self, admin, fjord, monkeypatch):
        """Fjord pays in euros only. It isn't a bar of nothing, and not one of the "2 more" either."""
        definition = {**HOURS, "groups": ["client"], "chart": {"kind": "bars", "column": "worth"}}
        drawn = run(admin, definition)["chart"]
        assert [row["name"] for row in drawn["rows"]] == ["Lumen", "Harbor", "Bakery", None]
        monkeypatch.setattr("plane.utils.reporting.query.MAX_CHART_ROWS", 2)
        assert run(admin, definition)["chart"]["rest"] == {"count": 2, "value": 2600.0}

    def test_a_row_for_each_entry(self, admin, agency):
        definition = {**HOURS, "groups": [], "columns": ["client", "worth", "minutes"]}
        by_date = run(admin, definition)
        assert sorted(row["values"]["client"] or "" for row in by_date["rows"] if not row["values"]["worth"]) == [""]
        highest = run(admin, {**definition, "sort": {"column": "worth", "descending": True}})
        assert [row["values"]["worth"] for row in highest["rows"]] == [
            *(usd("4400.00"), usd("3100.00"), usd("2000.00"), usd("600.00"), [])
        ]
        lowest = {**definition, "sort": {"column": "worth", "descending": False}}
        page = run(admin, lowest, limit=2, offset=1)
        assert [row["values"]["worth"] for row in page["rows"]] == [usd("2000.00"), usd("3100.00")]
        assert page["total"] == 5 and page["totals"]["worth"] == usd("10100.00")

    def test_only_what_the_filters_leave(self, admin, agency):
        only = {**HOURS, "filters": [{"field": "client", "op": "is", "value": [str(agency.lumen.id)]}]}
        assert run(admin, only)["totals"]["worth"] == usd("4400.00")
        nothing = {**HOURS, "filters": [{"field": "minutes", "op": "more", "value": 6000}]}
        assert run(admin, nothing)["totals"]["worth"] == []

    def test_hours_that_wait_have_no_worth_yet(self, ws, admin, agency):
        ask_for_a_yes(ws, agency.lines["launch"])
        answer = run(admin, HOURS)
        assert cells(answer, "minutes")["Harbor"] == 50 * HOUR and cells(answer, "worth")["Harbor"] == []


class TestClientsAndProjects:
    def test_the_same_as_the_questions(self, admin, agency, make_invoice):
        make_invoice(agency.bakery, "INV-0001", "2026-12-05", due_date=date(2026, 12, 19))
        make_invoice(agency.lumen, "INV-0002", "2026-11-05", due_date=date(2026, 11, 19))
        answer = run(admin, {**CLIENTS, "sort": {"column": "earned", "descending": True}})
        rows = {row["names"][0]: row["values"] for row in answer["rows"]}
        assert list(rows) == ["Lumen", "Harbor", "Bakery"]
        assert rows["Bakery"]["earned"] == usd("2600.00")
        assert (rows["Bakery"]["invoiced"], rows["Bakery"]["unpaid"]) == (usd("4000.00"), usd("4840.00"))
        # Sent in November, and still open now
        assert (rows["Lumen"]["invoiced"], rows["Lumen"]["unpaid"]) == ([], usd("4840.00"))
        assert (answer["totals"]["earned"], answer["totals"]["unpaid"]) == (usd("10100.00"), usd("9680.00"))
        ready = admin.ok("get", "reports/questions/ready/")
        found = total_of(row["to_invoice"] for row in rows.values())
        assert found == total_of([[row["cells"]["amount"]] for row in ready["rows"]]) and found["USD"] > 0
        assert {column["key"]: column["kind"] for column in answer["columns"]}["earned"] == "money"

    def test_projects(self, admin, agency):
        # A budget of the client only is in no project
        admin.make_budget([{"name": "Work", "quantity": "1", "price": "80"}], client_id=str(agency.bakery.id))
        answer = run(admin, PROJECTS)
        amounts = cells(answer, "earned")
        assert amounts == {
            **{"Project CARE": usd("4400.00"), "Project SEA": usd("3100.00"), "Project WEB": usd("2600.00")},
            "Project OWN": [],
        }
        by_client = run(admin, {**CLIENTS, "columns": ["client", "to_invoice"]})["totals"]["to_invoice"]
        assert answer["totals"]["to_invoice"] == by_client

    def test_two_currencies(self, admin, fjord):
        answer = run(admin, {**CLIENTS, "chart": {"kind": "bars", "column": "earned"}})
        assert answer["totals"]["earned"] == BOTH
        assert answer["chart"]["others"] == [{"currency": "EUR", "amount": "800.00"}]
        by_name = {row["name"]: row["value"] for row in answer["chart"]["rows"]}
        # Fjord pays in euros only, so it's in the others and not a bar of nothing
        assert by_name == {"Lumen": 4400.0, "Harbor": 3100.0, "Bakery": 2600.0}

    def test_a_group_of_projects(self, admin, agency):
        by_lead = {**PROJECTS, "groups": ["project_lead"], "columns": ["projects", "earned"]}
        answer = run(admin, by_lead)
        assert total_of(row["values"]["earned"] for row in answer["rows"]) == {"USD": Decimal("10100.00")}

    def test_a_dashboards_filters(self, admin, agency):
        saved = {**CLIENTS, "chart": {"kind": "bars", "column": "earned"}}
        page = {"project": [str(agency.web.id)]}
        answer = run(admin, saved, page=page)
        assert answer["chart"]["total"] == 2600.0 and answer["ignored"] == []
        # An invoice can be for more than one project, and a person has no part in a fee
        unpaid = {**CLIENTS, "chart": {"kind": "bars", "column": "unpaid"}}
        page = {**page, "period": {"key": "last_month"}, "person": [str(admin.user.id)]}
        assert run(admin, unpaid, page=page)["ignored"] == ["period", "project", "person"]
        only = run(
            admin, {**PROJECTS, "chart": {"kind": "bars", "column": "earned"}}, page={"client": [str(agency.sea.id)]}
        )
        assert only["chart"]["total"] == 0


class TestWhoSeesThem:
    @pytest.fixture
    def saved(self, ws, admin, agency):
        return Report.objects.create(
            **{"workspace": ws, "owner": admin.user, "name": "Worth", "sharing": "team", "date": "date"},
            **{**HOURS, "sort": {"column": "worth", "descending": True}, "chart": {"kind": "bars", "column": "worth"}},
        )

    @pytest.fixture(params=["own", "none"])
    def omar(self, person, agency, request):
        return person(request.param, projects=[agency.web, agency.care], name="Omar")

    def test_not_in_the_list_to_build_with(self, admin, omar):
        def money_keys(who):
            found = who.ok("get", "reports/sources/")["sources"]
            return {
                (one["key"], c["key"], c["is_now"]) for one in found for c in one["columns"] if c["kind"] == "money"
            }

        assert money_keys(omar) == set()
        assert money_keys(admin) == {
            *(("hours", "worth", False), ("clients", "earned", False), ("clients", "invoiced", False)),
            *(("clients", "to_invoice", True), ("clients", "unpaid", True)),
            *(("projects", "earned", False), ("projects", "to_invoice", True)),
            *((source, key, False) for source in ("clients", "projects") for key in ("cost", "profit")),
            *(("clients", "price_per_hour", False), ("projects", "price_per_hour", False)),
        }

    def test_no_way_around_it(self, omar, agency):
        answer = run(omar, HOURS)
        assert [column["is_hidden"] for column in answer["columns"]] == [False, True]
        assert "worth" not in answer["totals"] and all(list(row["values"]) == ["minutes"] for row in answer["rows"])
        for change in (
            {"sort": {"column": "worth", "descending": True}},
            {"chart": {"kind": "bars", "column": "worth"}},
        ):
            refused = post(omar, "run/", {**HOURS, **change})
            assert (refused.status_code, refused.data["error"]) == (403, REFUSED)
        for change in ({"groups": ["worth"]}, {"filters": [{"field": "worth", "op": "more", "value": 1}]}):
            assert post(omar, "run/", {**HOURS, **change}).status_code == 400
        refused = post(omar, "records/", HOURS, keys=[str(agency.bakery.id)], column="worth")
        assert (refused.status_code, refused.data["error"]) == (403, REFUSED)

    def test_a_shared_report_leaves_them_out(self, omar, saved, live):
        answer = run(omar, None, report_id=str(saved.id))
        assert answer["chart"] is None and "worth" not in answer["totals"]
        assert [row["values"] for row in answer["rows"]] == [{"minutes": 44 * HOUR}, {"minutes": 26 * HOUR}]
        for format in ("csv", "xlsx", "pdf"):
            file = post(omar, f"{saved.id}/export/", format=format)
            assert file.status_code == 200, file.data
        assert "Worth" not in str(live.bodies()[-1]["data"]["columns"]) and live.bodies()[-1]["data"]["chart"] is None
        csv_file = post(omar, f"{saved.id}/export/", format="csv").content.decode()
        assert "Worth" not in csv_file and "USD" not in csv_file and "4400" not in csv_file

    def test_a_guest_and_a_stranger(self, person, saved, stranger):
        assert post(person(role=5), "run/", HOURS).status_code == 403
        assert post(Person(stranger.user), "run/", HOURS).status_code == 403
        ours = post(stranger, "run/", None, report_id=str(saved.id))
        assert ours.status_code == 404

    def test_a_member_with_everything(self, person, agency):
        mia = person("all", projects=[agency.web], name="Mia")
        # The time of projects she's on, and the whole client
        assert run(mia, HOURS)["totals"]["worth"] == usd("2600.00")
        assert cells(run(mia, CLIENTS), "earned") == {"Bakery": usd("2600.00")}

    def test_another_workspace(self, stranger, agency):
        assert run(stranger, HOURS)["totals"]["worth"] == []
        assert run(stranger, CLIENTS)["rows"] == []

    def test_modules_off(self, ws, admin, agency):
        turn_off(ws, "billing")
        answer = run(admin, CLIENTS)
        hidden = {column["key"] for column in answer["columns"] if column["is_hidden"]}
        assert hidden == {"invoiced", "to_invoice", "unpaid"}
        turn_off(ws, "budgets")
        assert all(c["is_hidden"] for c in run(admin, CLIENTS)["columns"] if c["kind"] == "money")
        assert "worth" not in run(admin, HOURS)["totals"]


class TestRecords:
    def behind(self, who, definition, keys, column, **body):
        answer = post(who, "records/", definition, keys=keys, column=column, **body)
        assert answer.status_code == 200, answer.data
        return answer.data

    def test_worth(self, admin, fjord, agency):
        cell = self.behind(admin, {**HOURS, "groups": ["month"]}, ["2026-12-01"], "worth")
        assert (cell["kind"], cell["value"], cell["total"]) == ("hours", BOTH, 5)
        assert {key: str(value) for key, value in total_of(row["value"] for row in cell["results"]).items()} == {
            **{"USD": "10100.00", "EUR": "800.00"}
        }
        page = self.behind(admin, {**HOURS, "groups": ["month"]}, ["2026-12-01"], "worth", limit=2, offset=4)
        assert len(page["results"]) == 1 and page["total"] == 5
        bakery = self.behind(admin, HOURS, [str(agency.bakery.id)], "worth")
        assert bakery["value"] == usd("2600.00") and len(bakery["results"]) == 2

    def test_clients(self, admin, fjord, agency, make_invoice):
        make_invoice(agency.bakery, "INV-0001", "2026-12-05", due_date=date(2026, 12, 19))
        for column, kind in (
            ("earned", "money"),
            ("invoiced", "invoices"),
            ("unpaid", "invoices"),
            ("to_invoice", "budgets"),
        ):
            total = self.behind(admin, CLIENTS, [], column)
            assert total["kind"] == kind and total["value"] == run(admin, CLIENTS)["totals"][column]
            found = total_of(row["value"] for row in total["results"])
            assert found == total_of([total["value"]]) and found, column
            one = self.behind(admin, CLIENTS, [str(agency.bakery.id)], column)
            assert one["value"] == cells(run(admin, CLIENTS), column)["Bakery"]
            assert {row["client"] for row in one["results"]} == {"Bakery"}
        first = self.behind(admin, CLIENTS, [], "earned")
        pages = [self.behind(admin, CLIENTS, [], "earned", limit=2, offset=at) for at in range(0, first["total"], 2)]
        assert [row["id"] for page in pages for row in page["results"]] == [row["id"] for row in first["results"]]

    def test_projects_and_work_they_cannot_open(self, person, agency, log, admin):
        log(admin, agency.lines["design"], 2, date(2026, 12, 11), project=agency.sea)
        mia = person("all", projects=[agency.web], name="Mia")
        cell = self.behind(mia, PROJECTS, [str(agency.web.id)], "earned")
        assert cell["value"] == usd("2800.00")
        assert cell["hidden"] == {"count": 1, "minutes": 2 * HOUR, "amount": usd("200.00")}
        assert total_of(row["value"] for row in cell["results"]) == {"USD": Decimal("2600.00")}


class TestFiles:
    def test_csv(self, admin, fjord):
        answer = post(admin, "export/", {**HOURS, "groups": ["month"]}, format="csv")
        rows = list(csv.reader(io.StringIO(answer.content.decode("utf-8-sig"))))
        assert rows == [["Month", "Hours", "Worth"], ["2026-12-01", "150.00", "10100.00 USD, 800.00 EUR"]]

    def test_excel_has_a_column_for_each_currency(self, admin, fjord):
        definition = {**HOURS, "columns": ["worth", "minutes"], "sort": {"column": "worth", "descending": True}}
        file = post(admin, "export/", definition, format="xlsx")
        sheet = load_workbook(io.BytesIO(file.content)).active
        rows = [[cell.value for cell in row] for row in sheet.iter_rows()]
        assert rows[0] == ["Client", "Worth (USD)", "Worth (EUR)", "Hours"]
        assert ["Fjord", None, 800, 10] in rows and rows[1] == ["Lumen", 4400, None, 44]
        assert rows[-1] == ["Total", 10100, 800, 150] and sheet["B2"].number_format == "#,##0.00"

    def test_a_row_for_each_entry(self, admin, agency):
        definition = {**HOURS, "groups": [], "columns": ["client", "worth"], "sort": {"column": "worth"}}
        rows = post(admin, "export/", definition, format="csv").content.decode("utf-8-sig").split("\r\n")
        assert rows[1:4] == ["Lumen,4400.00 USD", "Harbor,3100.00 USD", "Bakery,2000.00 USD"]

    def test_pdf(self, admin, fjord, live):
        definition = {**HOURS, "groups": ["month"], "chart": {"kind": "bars", "column": "worth"}}
        assert post(admin, "export/", definition, format="pdf", labels={"worth": "Waarde"}).status_code == 200
        data = live.bodies()[-1]["data"]
        assert data["columns"][-1] == {"label": "Waarde", "kind": "money"}
        assert data["rows"] == [["2026-12-01", 150 * HOUR, BOTH]] and data["totals"][-1] == BOTH
        assert (data["chart"]["unit"], data["chart"]["currency"], data["chart"]["total"]) == ("money", "USD", 10100.0)
        # The bars are in one currency, so the chart says what they leave out
        assert data["chart"]["others"] == [{"currency": "EUR", "amount": "800.00"}]


class TestCompare:
    def test_each_currency_on_its_own(self, admin, fjord):
        definition = {**HOURS, "chart": {"kind": "bars", "column": "worth"}}
        answer = run(admin, definition, page={"compare": "previous"})
        assert (answer["chart"]["total"], answer["compare"]["total"]) == (10100.0, 1400.0)
        # No euros in November, so there's nothing to compare them with
        assert answer["chart"]["others"] == [{"currency": "EUR", "amount": "800.00"}]
        assert answer["compare"]["others"] == []


class TestByEmail:
    @pytest.fixture
    def report(self, ws, admin, agency):
        return Report.objects.create(workspace=ws, owner=admin.user, name="Worth", sharing="team", date="date", **HOURS)

    def save(self, who, report, **changes):
        body = {"every": "day", "time": "09:00", "format": "csv", "state": "on", **changes}
        if changes.get("emails"):
            body = {**body, "confirms_outside": True, "version": Report.objects.get(pk=report.pk).version()}
        return who.call("put", f"reports/{report.id}/schedule/", body)

    @pytest.fixture
    def send(self, eager, outbox, django_capture_on_commit_callbacks):  # noqa: F811
        def send():
            outbox.clear()
            ReportSchedule.objects.update(next_at=NOW - timedelta(minutes=5))
            with (
                mock.patch("django.utils.timezone.now", return_value=NOW),
                django_capture_on_commit_callbacks(execute=True),
            ):
                send_due_reports()
            return {message.to[0]: message for message in outbox}

        return send

    def test_each_person_gets_what_they_may_see(self, admin, person, report, send, agency):
        ben = person("own", projects=[agency.web], name="Ben")
        saved = self.save(admin, report, people=[str(admin.user.id), str(ben.user.id)])
        assert saved.status_code == 200, saved.data
        sent = send()
        ours, his = sent[admin.user.email], sent[ben.user.email]
        html = ours.alternatives[0][0]
        assert "Worth" in html and "4,400.00 USD" in html and "10,100.00 USD" in html
        assert "4400.00 USD" in ours.attachments[0][1]
        for text in (his.alternatives[0][0], his.body, his.attachments[0][1]):
            assert "USD" not in text and "2600" not in text and "2,600" not in text
        assert "Worth" not in his.attachments[0][1]

    def test_a_contact_never_gets_amounts(self, admin, agency, report, contact, send):
        cleo = contact(agency.bakery, handles_invoices=True)
        email = cleo.user.email
        only = [{"field": "client", "op": "is", "value": [str(agency.bakery.id)]}]
        Report.objects.filter(pk=report.pk).update(filters=only)
        refused = self.save(admin, report, emails=[email])
        text = (
            f"This report has amounts, and {email} is a contact at Bakery. "
            "Take the amounts out, or make a client report."
        )
        assert (refused.status_code, refused.data) == (400, {"error": text, "field": "emails"})
        # It had none when it was saved
        Report.objects.filter(pk=report.pk).update(columns=["minutes"])
        assert self.save(admin, report, emails=[email]).status_code == 200
        assert list(send()) == [email]
        Report.objects.filter(pk=report.pk).update(columns=["minutes", "worth"])
        schedule = ReportSchedule.objects.get()
        schedule.confirmed["definition"] = Report.objects.get(pk=report.pk).definition()
        schedule.save()
        sent = send()
        assert (
            list(sent) == [admin.user.email] and "This report has amounts" in sent[admin.user.email].alternatives[0][0]
        )

    def test_someone_outside_the_team(self, ws, admin, person, agency, send):
        own = {**{"workspace": ws, "sharing": "private", "date": "date", "name": "Worth"}, **HOURS}
        mia, ben = person("all", projects=[agency.web], name="Mia"), person("own", projects=[agency.web], name="Ben")
        his = Report.objects.create(owner=ben.user, **own)
        refused = self.save(ben, his, emails=["books@office.test"])
        text = (
            "Only people who see all money can send reports to people outside the team. Ask an admin to save this one."
        )
        assert (refused.status_code, refused.data["error"]) == (403, text)
        hers = Report.objects.create(owner=mia.user, **own)
        assert self.save(mia, hers, emails=["books@office.test"]).status_code == 200
        # Hours that wait for a yes can still change, so nobody outside gets them
        ask_for_a_yes(ws, agency.lines["building"])
        sent = send()
        assert list(sent) == ["books@office.test"]
        assert "600.00 USD" in sent["books@office.test"].attachments[0][1]
        set_money(mia, "own")
        sent = send()
        assert list(sent) == [mia.user.email]
        assert "Only people who see all money" in sent[mia.user.email].alternatives[0][0]
