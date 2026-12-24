# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Charts about money and the team on a dashboard: what they count, for whom, and the dashboard that makes itself."""

import json
import re
from datetime import date, datetime, timezone
from urllib.parse import urlencode

import pytest

from plane.db.models import (
    ApprovalSetting,
    Budget,
    Dashboard,
    Deal,
    DealStage,
    ReportingSettings,
    TimeEntry,
    WorkingHours,
    WorkspaceMember,
)
from plane.tests.contract.app.budget.conftest import Person
from plane.tests.contract.app.reporting.conftest import HOUR, set_money, together
from plane.utils.modules import turn_off

pytestmark = [pytest.mark.contract, pytest.mark.django_db]

DECEMBER = {"period": "custom", "start": "2026-12-01", "end": "2026-12-31"}
REFUSED = "You don't have access to this number."


def ask(who, measure, split="", **query):
    return who.call("get", f"dashboards/chart/?{urlencode({'measure': measure, 'split': split, **query}, doseq=True)}")


def chart(who, measure, split="", **query):
    answer = ask(who, measure, split, **query)
    assert answer.status_code == 200, answer.data
    return answer.data


def bars(answer):
    return [(row["name"], row["value"]) for row in answer["rows"]]


class TestEarned:
    def test_table_a(self, admin, agency):
        assert chart(admin, "earned", **DECEMBER) == {
            **{"total": 10100.0, "rows": [], "others": [], "waiting_minutes": 0, "is_now": False},
            "period": {"start": "2026-12-01", "end": "2026-12-31"},
        }
        by_client = [("Lumen", 4400.0), ("Harbor", 3100.0), ("Bakery", 2600.0)]
        assert bars(chart(admin, "earned", "client", **DECEMBER)) == by_client
        by_project = [("Project CARE", 4400.0), ("Project SEA", 3100.0), ("Project WEB", 2600.0)]
        assert bars(chart(admin, "earned", "project", **DECEMBER)) == by_project
        by_budget = chart(admin, "earned", "budget", **DECEMBER)
        assert bars(by_budget) == [("Care plan", 4400.0), ("Launch", 3100.0), ("Website", 2600.0)]
        assert by_budget["rows"][2]["key"] == agency.website["id"]
        # Without a period it's this month
        assert chart(admin, "earned")["total"] == 10100.0

    def test_by_month(self, admin, agency):
        rows = chart(admin, "earned", "month")["rows"]
        assert [row["key"] for row in rows] == [f"2026-{month:02}-01" for month in range(7, 13)]
        assert [row["value"] for row in rows] == [0, 0, 0, 0, 1400.0, 10100.0]
        half = {"period": "custom", "start": "2026-11-15", "end": "2026-12-15"}
        # Half of December's fee and of Launch, and 15 of the 31 days
        cut = chart(admin, "earned", "month", **half)
        assert [row["key"] for row in cut["rows"]] == ["2026-11-01", "2026-12-01"]
        assert [row["value"] for row in cut["rows"]] == [0, round(2600 + 1935.48 + 400 + 1500, 2)]

    def test_filters_and_what_they_leave(self, admin, agency):
        only = chart(admin, "earned", client=agency.lumen.id, **DECEMBER)
        assert (only["total"], only.get("ignored")) == (4400.0, None)
        assert chart(admin, "earned", project=agency.sea.id, **DECEMBER)["total"] == 3100.0
        everyone = chart(admin, "earned", person=admin.user.id, **DECEMBER)
        assert (everyone["total"], everyone["ignored"]) == (10100.0, ["person"])

    def test_compared(self, admin, agency):
        december = {**DECEMBER, "compare": "previous"}
        assert chart(admin, "earned", **december)["compare"]["total"] == 1400.0

    def test_waiting(self, ws, admin, agency, log):
        TimeEntry.objects.update(approval="approved")
        ApprovalSetting.objects.create(workspace=ws, kind="time", is_on=True)
        log(admin, agency.lines["design"], 8, date(2026, 12, 11))
        answer = chart(admin, "earned", **DECEMBER)
        assert (answer["total"], answer["waiting_minutes"]) == (10100.0, 8 * HOUR)

    def test_two_currencies(self, admin, agency, make_client, make_project, log):
        north = make_project("NORTH")
        fjord = make_client("Fjord", north, currency="EUR")
        budget = admin.make_budget(
            [{"name": "Work", "quantity": "10", "price": "80"}], project_id=str(north.id), client_id=str(fjord.id)
        )
        line = Budget.objects.get(pk=budget["id"]).services.get()
        log(admin, line, 10, date(2026, 12, 10))
        answer = chart(admin, "earned", "client", **DECEMBER)
        assert (answer["total"], answer["others"]) == (10100.0, [{"currency": "EUR", "amount": "800.00"}])
        assert "Fjord" not in dict(bars(answer))


class TestTeam:
    @pytest.fixture
    def table_c(self, ws, admin, person, web, bakery, log, agency):
        """Ana billed 120 of 160 hours, and Ben 40 of 80."""
        ana, ben = person(name="Ana", projects=[web]), person(name="Ben", projects=[web])
        WorkspaceMember.objects.update(created_at=datetime(2026, 1, 1, tzinfo=timezone.utc))
        WorkspaceMember.objects.filter(member=admin.user).update(created_at=datetime(2026, 12, 30, tzinfo=timezone.utc))
        WorkingHours.objects.create(workspace=ws, user=ana.user, minutes=[480] * 5 + [0, 0], starts_on=date(2020, 1, 1))
        WorkingHours.objects.create(workspace=ws, user=ben.user, minutes=[240] * 5 + [0, 0], starts_on=date(2020, 1, 1))
        TimeEntry.objects.all().delete()
        line = agency.lines["design"]
        for hours, day in ((60, 9), (60, 23)):
            log(ana, line, hours, date(2026, 11, day))
        log(ben, line, 40, date(2026, 11, 9))
        return ana, ben

    MONTH = {"period": "custom", "start": "2026-11-09", "end": "2026-12-04"}

    def test_busy(self, admin, table_c):
        ana, _ = table_c
        assert chart(admin, "busy", **self.MONTH)["total"] == 66.7
        assert bars(chart(admin, "busy", "person", **self.MONTH)) == [("Ana Diaz", 75.0), ("Ben Diaz", 50.0)]
        weeks = [("2026-11-09", 166.7), ("2026-11-16", 0), ("2026-11-23", 100.0), ("2026-11-30", 0)]
        assert [(row["key"], row["value"]) for row in chart(admin, "busy", "week", **self.MONTH)["rows"]] == weeks
        only = chart(admin, "busy", person=ana.user.id, **self.MONTH)
        assert only["total"] == 75.0

    def test_a_member_sees_their_own(self, table_c):
        _, ben = table_c
        answer = chart(ben, "busy", "person", **self.MONTH)
        assert (answer["total"], bars(answer)) == (50.0, [("Ben Diaz", 50.0)])

    def test_open_deals(self, ws, admin, person, make_client):
        omar = person("own")
        dock, mill = make_client("Dock"), make_client("Mill")
        for client, owner, is_won in (
            (dock, admin, False),
            (dock, omar, False),
            (mill, omar, False),
            (mill, omar, True),
        ):
            deal = admin.ok("post", "deals/", {"name": "New website", "client_id": str(client.id)})
            Deal.objects.filter(pk=deal["id"]).update(owner=owner.user)
            if is_won:
                won = DealStage.objects.get(workspace=ws, kind="won")
                Deal.objects.filter(pk=deal["id"]).update(stage=won)
        assert chart(admin, "open_deals")["total"] == 3
        assert bars(chart(admin, "open_deals", "client")) == [("Dock", 2), ("Mill", 1)]
        assert bars(chart(admin, "open_deals", "person")) == [("Omar Diaz", 2), ("Tess Hill", 1)]
        assert chart(omar, "open_deals")["total"] == 2


class TestInvoices:
    @pytest.fixture
    def table_d(self, bakery, make_client, make_invoice, clock):
        mill = make_client("Mill")
        for number, (client, total, due) in enumerate(
            (
                *((bakery, "1000.00", date(2026, 12, 16)), (bakery, "2000.00", date(2027, 1, 16))),
                *((mill, "1250.00", date(2027, 2, 14)), (mill, "600.00", date(2027, 2, 20))),
            )
        ):
            make_invoice(client, f"INV-{number}", "2026-12-01", total=total, subtotal=total, tax="0", due_date=due)
        clock("2027-02-15T12:00")

    def test_unpaid_and_overdue(self, admin, table_d):
        unpaid = chart(admin, "unpaid", "client", **DECEMBER)
        assert (unpaid["total"], unpaid["is_now"], unpaid["ignored"]) == (4850.0, True, ["period"])
        assert bars(unpaid) == [("Bakery", 3000.0), ("Mill", 1850.0)]
        assert bars(chart(admin, "overdue", "client")) == [("Bakery", 3000.0), ("Mill", 1250.0)]

    def test_invoiced(self, admin, table_d, bakery, make_invoice):
        make_invoice(bakery, "CN-1", "2027-01-05", kind="credit_note", subtotal="-200.00", total="-242.00")
        rows = chart(admin, "invoiced", "month")["rows"]
        assert [row["value"] for row in rows] == [0, 0, 0, 4850.0, -200.0, 0]
        assert bars(chart(admin, "invoiced", "client", **DECEMBER)) == [("Bakery", 3000.0), ("Mill", 1850.0)]

    def test_to_invoice_is_what_billing_says(self, admin, agency):
        ready = admin.ok("get", "invoices/ready/")["clients"]
        answer = chart(admin, "to_invoice", "client")
        assert {row["key"]: row["value"] for row in answer["rows"]} == {
            row["client_id"]: float(row["amount"]) for row in ready
        }
        assert answer["total"] == sum(float(row["amount"]) for row in ready) > 0


class TestBudgets:
    def test_hours_left(self, admin, agency):
        # Design 30 of 40, Building 30 of 60, and the care plan is over
        assert chart(admin, "hours_left", "budget") == {
            "total": 60 * HOUR,
            "rows": [{"key": agency.website["id"], "name": "Website", "value": 60 * HOUR}],
            "is_now": True,
        }
        assert bars(chart(admin, "hours_left", "client")) == [("Bakery", 60 * HOUR)]

    def test_attention(self, admin, agency):
        answer = chart(admin, "attention", "budget", period="this_month")
        assert answer["rows"] == [
            {
                **{"key": agency.care_plan["id"], "name": "Care plan", "value": 110, "reason": "over"},
                "url": f"/northside/budgets/{agency.care_plan['id']}/",
            }
        ]
        assert (answer["total"], answer["ignored"]) == (1, ["period"])


MONEY = ("earned", "invoiced", "to_invoice", "unpaid", "overdue", "open_deals")
FOR_ALL = ("busy", "hours_left", "attention")


class TestAccess:
    @pytest.mark.parametrize("measure", (*MONEY, *FOR_ALL))
    def test_who_sees_which(self, admin, person, agency, stranger, measure):
        everything, own, nothing = (person(access, projects=[agency.web]) for access in ("all", "own", "none"))
        guest = person("all", role=5, projects=[agency.web])
        for who in (admin, everything, own):
            chart(who, measure)
        for who, refused in ((nothing, measure in MONEY), (guest, True)):
            answer = ask(who, measure, "client" if measure in MONEY else "")
            assert answer.status_code == (403 if refused else 200)
            if refused:
                assert not re.search(r"\d", json.dumps(answer.data))
        if measure in MONEY:
            assert ask(nothing, measure).data["error"] == REFUSED
        assert ask(Person(stranger.user), measure).status_code == 403

    def test_their_budgets_only_counts_theirs(self, person, agency):
        omar = person("own", projects=[agency.web, agency.care])
        Budget.objects.filter(pk=agency.website["id"]).update(owner=omar.user)
        assert bars(chart(omar, "earned", "client", **DECEMBER)) == [("Bakery", 2600.0)]
        # They can open the care plan of their project, with its hours only
        assert bars(chart(omar, "attention", "budget")) == [("Care plan", 110)]

    def test_no_budgets_is_not_good_news(self, admin, agency, stranger):
        assert chart(admin, "attention", "budget")["has_budgets"] is True
        assert chart(stranger, "attention", "budget")["has_budgets"] is False

    def test_another_workspace_counts_its_own(self, admin, agency, stranger):
        for measure in MONEY + ("hours_left", "attention"):
            assert chart(stranger, measure)["total"] == 0
        assert chart(stranger, "earned", client=agency.lumen.id, **DECEMBER)["total"] == 0

    @pytest.mark.parametrize(
        "module, measures",
        [
            ("budgets", ("earned", "hours_left", "attention", "to_invoice")),
            ("billing", ("invoiced", "unpaid", "overdue", "to_invoice")),
            ("sales", ("open_deals",)),
        ],
    )
    def test_module_off(self, ws, admin, agency, module, measures):
        turn_off(ws, module)
        for measure in measures:
            assert ask(admin, measure).status_code == 404

    @pytest.mark.parametrize(
        "measure, split",
        [
            *(("busy", "client"), ("earned", "person"), ("unpaid", "month"), ("attention", "client")),
            *(("cost", "person"), ("profit", "person"), ("open", "month"), ("hours", "budget")),
        ],
    )
    def test_what_does_not_fit(self, admin, agency, measure, split):
        assert ask(admin, measure, split).status_code == 400


class TestTheMoneyDashboard:
    def names(self, who):
        return [row["ready_made"] for row in who.ok("get", "dashboards/")]

    def test_it_makes_itself_once(self, admin, ws):
        assert self.names(admin) == ["agency", "money"]
        [_, money] = admin.ok("get", "dashboards/")
        assert [(row["measure"], row["split"], row["kind"], row["width"]) for row in money["charts"]] == [
            *(("earned_and_cost", "month", "columns", 4), ("attention", "budget", "list", 2)),
            *(("profit", "client", "bars", 2), ("to_invoice", "client", "bars", 2), ("overdue", "client", "bars", 2)),
        ]
        # What comes with the workspace can be saved the way it is
        admin.ok("patch", f"dashboards/{money['id']}/", {"charts": money["charts"]})
        assert admin.call("delete", f"dashboards/{money['id']}/").status_code == 204
        assert self.names(admin) == ["agency"]

    def test_with_billing_off(self, ws, admin):
        """The page leaves out what's off. When it goes on later, the charts about invoices are there."""
        turn_off(ws, "billing")
        [_, money] = admin.ok("get", "dashboards/")
        measures = [row["measure"] for row in money["charts"]]
        assert measures == ["earned_and_cost", "attention", "profit", "to_invoice", "overdue"]

    def test_with_budgets_off(self, ws, admin):
        turn_off(ws, "budgets")
        assert self.names(admin) == ["agency"]

    def test_who_does_not_see_it(self, admin, person):
        nothing, own = person("none"), person("own")
        assert self.names(nothing) == ["agency"]
        assert self.names(own) == ["agency", "money"]

    def test_the_overview_comes_back_for_an_empty_list(self, admin, person):
        for row in admin.ok("get", "dashboards/"):
            if row["ready_made"] == "agency":
                admin.call("delete", f"dashboards/{row['id']}/")
        assert self.names(admin) == ["money"]
        assert self.names(person("none")) == ["agency"]
        assert sorted(self.names(admin)) == ["agency", "money"]

    def test_a_chart_that_is_a_list(self, admin):
        chart = {"id": "a", "measure": "attention", "split": "budget", "kind": "list", "width": 2}
        admin.ok("post", "dashboards/", {"name": "Mine", "charts": [chart]})
        for wrong in ({"kind": "bars"}, {"measure": "earned"}, {"split": ""}):
            data = {"name": "Mine", "charts": [{**chart, **wrong}]}
            assert admin.call("post", "dashboards/", data).status_code == 400

    @pytest.mark.django_db(transaction=True)
    def test_two_at_once(self, ws, admin):
        answers = together(lambda: admin.call("get", "dashboards/"), lambda: admin.call("get", "dashboards/"))
        assert [answer.status_code for answer in answers] == [200, 200]
        assert Dashboard.objects.count() == 2
        assert ReportingSettings.objects.count() == 1


def test_the_other_rules_of_access(admin, person, agency):
    """Changed access counts right away."""
    omar = person("own", projects=[agency.web])
    chart(omar, "earned")
    set_money(omar, "none")
    assert ask(omar, "earned").status_code == 403
