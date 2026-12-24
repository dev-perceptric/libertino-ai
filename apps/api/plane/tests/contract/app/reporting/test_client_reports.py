# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Making a report for a client, and writing in it, before it goes out."""

import json
from datetime import date
from threading import Thread
from uuid import uuid4

import pytest
from django.db import connection
from django.utils import timezone

from plane.bgtasks.budget_task import run_retainers
from plane.db.models import (
    ApprovalSetting,
    Budget,
    ClientCompany,
    ClientReport,
    ClientWorkItem,
    Issue,
    IssueComment,
    Payment,
    ProjectMember,
    ProjectUpdate,
    RecordActivity,
    Service,
    TimeEntry,
    WorkspaceMember,
)
from plane.tests.contract.app.reporting.conftest import DAYS, HOUR
from plane.utils.modules import turn_off

pytestmark = [pytest.mark.contract, pytest.mark.django_db]

REPORTS = "client-reports/"


def part(report, key):
    return next((part for part in report["content"]["parts"] if part["key"] == key), None)


def design(report, budget=0):
    return part(report, "hours")["budgets"][budget]["lines"][0]


def used(line):
    names = ("used_minutes", "used_so_far_minutes", "available_minutes", "left_minutes", "extra_minutes")
    return tuple(line[name] for name in names)


class TestWhatIsInIt:
    def test_table_f(self, december, make_report):
        report = make_report()
        content = report["content"]
        assert {key: content[key] for key in ("agency", "client", "first_day", "last_day", "text")} == {
            **{"agency": "Northside", "client": "Bakery", "text": ""},
            **DAYS,
        }
        assert [part["key"] for part in content["parts"]] == [
            *("done", "coming", "milestones", "reviews", "hours", "invoices")
        ]
        shown = {
            row["key"]: [{key: value for key, value in item.items() if key != "id"} for item in row.get("items", [])]
            for row in content["parts"]
        }
        kept = {"is_hidden": False}
        web = "Project WEB"
        assert shown["done"] == [{"name": "Homepage", "project": web, "date": "2026-12-10", **kept}]
        assert shown["coming"] == [
            {"name": "Shop page", "project": web, "date": "2027-01-15", "status": "in_progress", **kept}
        ]
        assert shown["milestones"] == [{"name": "Launch", "date": "2027-01-20", "is_done": False, **kept}]
        assert shown["reviews"] == [{"name": "Logo", "date": "2026-12-18", **kept}]
        [invoice] = shown["invoices"]
        assert invoice == {
            **{"number": "INV-2026-0042", "date": "2026-12-22", "due_date": "2027-01-21", "currency": "USD"},
            **{"total": "4840.00", "still_to_pay": "4840.00", "state": "to_pay", "kind": "invoice", **kept},
        }
        [budget] = part(report, "hours")["budgets"]
        assert (budget["name"], budget["kind"], budget["first"], budget["last"]) == ("Website", "one_off", None, None)
        first, second = budget["lines"]
        assert used(first) == (360, 600, 2400, 1800, 0)
        assert first["money"] == {"agreed": "4000.00", "used": "1000.00", "left": "3000.00"}
        assert (budget["currency"], second) == (
            "USD",
            {"name": "Building", "billing": "fixed", "money": {"agreed": "6000.00"}},
        )
        assert not any(number in json.dumps(report, default=str) for number in ("1200", "1560", "1800.00"))

    def test_an_invoice_says_what_the_portal_says(self, admin, december, ws, bakery, make_report):
        """A bank payment takes days, and nobody should be asked for that money again."""
        fields = {"invoice": december.invoice, "workspace": ws, "date": date(2026, 12, 23)}
        Payment.objects.create(**fields, kind="payment", how="bank_debit", state="waiting", amount="4840.00")
        [invoice] = part(make_report(admin, bakery), "invoices")["items"]
        assert (invoice["still_to_pay"], invoice["on_its_way"]) == ("4840.00", "4840.00")
        assert "is_on_hold" not in invoice

    def test_the_rest_of_the_answer(self, admin, december, bakery, make_report):
        report = make_report()
        assert set(report) == {
            *("id", "client_id", "client_name", "first_day", "last_day", "version", "state", "edit", "owner"),
            *("is_whole_client", "text", "parts", "hidden", "content", "seen", "waiting_minutes", "replaces"),
            *("replaced_by", "is_by_itself", "readers", "published_at", "published_by", "has_pdf", "created_at"),
        }
        assert (report["version"], report["state"], report["edit"], report["is_whole_client"]) == (1, "draft", 1, True)
        assert report["readers"] == [
            {"name": "Cleo Park", "sees_amounts": True},
            {"name": "Dana Park", "sees_amounts": False},
        ]
        assert len(report["seen"]) == 16
        assert admin.ok("get", f"{REPORTS}{report['id']}/") == report

    def test_only_what_the_client_sees(self, ws, admin, december, web, bakery, make_client, make_report, share, person):
        share(bakery, web, "Hidden work", "completed", "2026-12-11T10:00:00Z", is_shared=False)
        cafe = make_client("Cafe", web)
        share(cafe, web, "Menu of the cafe", "completed", "2026-12-11T10:00:00Z")
        item = december.homepage.issue
        IssueComment.objects.create(issue=item, project=web, workspace=ws, comment_html="<p>Between us</p>")
        ProjectUpdate.objects.create(project=web, workspace=ws, text="Team only")
        admin.make_budget(
            [{"name": "Secret line", "price": "70"}], project_id=str(web.id), client_id=str(bakery.id), name="Secret"
        )
        text = json.dumps(make_report(), default=str)
        for word in ("Hidden work", "cafe", "Cafe", "Between us", "Team only", "Secret", "INV-DRAFT"):
            assert word not in text, word

    def test_not_in_this_period(self, december, web, bakery, share, make_invoice, make_report):
        share(bakery, web, "Earlier", "completed", "2026-11-30T10:00:00Z")
        share(bakery, web, "Much later", "unstarted", target_date=date(2027, 2, 15))
        share(bakery, web, "No date yet", "backlog")
        share(bakery, web, "Stopped", "cancelled")
        share(bakery, web, "Soon", "unstarted", target_date=date(2027, 1, 30))
        make_invoice(bakery, "INV-2026-0040", "2026-11-22")
        report = make_report()
        assert [row["name"] for row in part(report, "done")["items"]] == ["Homepage"]
        assert [(row["name"], row["status"]) for row in part(report, "coming")["items"]] == [
            ("Shop page", "in_progress"),
            ("Soon", "received"),
        ]
        assert [row["number"] for row in part(report, "invoices")["items"]] == ["INV-2026-0042"]

    def test_hours_follow_the_budget(self, december, make_report):
        Budget.objects.update(client_sees="hours")
        report = make_report()
        [budget] = part(report, "hours")["budgets"]
        assert "currency" not in budget and not any("money" in line for line in budget["lines"])
        Budget.objects.update(client_sees="nothing")
        [other] = ClientReport.objects.all()
        assert other.id

    def test_a_budget_the_client_does_not_see(self, admin, december, make_report):
        Budget.objects.update(client_sees="nothing")
        report = make_report()
        assert part(report, "hours") is None
        assert "Design" not in json.dumps(report, default=str)

    def test_given_away_hours_leave_no_trace(self, admin, december, log, make_report):
        """40 hours were sold with a ceiling. The other five stay with the team."""
        Service.objects.filter(pk=december.design.id).update(has_ceiling=True)
        log(admin, december.design, 35, date(2026, 12, 15))
        line = design(make_report())
        # 36 of the 41 hours of December fit
        assert used(line) == (36 * HOUR, 40 * HOUR, 40 * HOUR, 0, 0)
        assert str(41 * HOUR) not in json.dumps(line)

    def test_waiting_hours_are_for_the_lead(self, ws, admin, december, log, make_report):
        TimeEntry.objects.update(approval="approved")
        ApprovalSetting.objects.create(workspace=ws, kind="time", is_on=True)
        log(admin, december.design, 8, date(2026, 12, 16), approval="waiting")
        log(admin, december.design, 3, date(2026, 11, 16), approval="waiting")
        report = make_report()
        assert report["waiting_minutes"] == 480
        assert used(design(report))[:2] == (360, 600)
        assert "waiting" not in json.dumps(report["content"])

    def test_more_than_a_page(self, december, web, bakery, share, make_report):
        for number in range(101):
            share(bakery, web, f"Page {number}", "completed", "2026-12-12T10:00:00Z")
        done = part(make_report(), "done")
        assert (len(done["items"]), done["more"]) == (100, 2)

    def test_the_timezone_of_the_agency(self, ws, december, web, bakery, share, make_report):
        ws.timezone = "America/New_York"
        ws.save()
        share(bakery, web, "In time", "completed", "2027-01-01T04:30:00Z")
        share(bakery, web, "Too late", "completed", "2027-01-01T05:30:00Z")
        names = [(row["name"], row["date"]) for row in part(make_report(), "done")["items"]]
        assert names == [("Homepage", "2026-12-10"), ("In time", "2026-12-31")]


class TestRetainers:
    @pytest.fixture
    def plan(self, admin, web, bakery, clock):
        def make(starts_on, **fields):
            clock(f"{starts_on}T12:00")
            line = {"name": "Design", "quantity": "40", "price": "100", "extra": "billed"}
            made = admin.make_retainer(
                [line], starts_on=starts_on, project_id=str(web.id), client_sees="hours", **fields
            )
            clock("2027-01-04T12:00")
            run_retainers()
            return Service.objects.get(budget=made["id"])

        return make

    def test_a_month_and_a_quarter(self, admin, plan, log, make_report):
        line = plan("2026-10-01")
        for month, hours in ((10, 12), (11, 38), (12, 44)):
            log(admin, line, hours, date(2026, month, 10))
        month = part(make_report(), "hours")["budgets"]
        assert [(row["first"], row["last"]) for row in month] == [("2026-12-01", "2026-12-31")]
        assert used(month[0]["lines"][0]) == (44 * HOUR, 40 * HOUR, 40 * HOUR, 0, 4 * HOUR)
        quarter = part(make_report(first_day="2026-10-01"), "hours")["budgets"]
        assert [(row["first"], used(row["lines"][0])[0]) for row in quarter] == [
            ("2026-10-01", 12 * HOUR),
            ("2026-11-01", 38 * HOUR),
            ("2026-12-01", 44 * HOUR),
        ]

    def test_a_weekly_retainer(self, admin, plan, log, make_report):
        """A week is in the report of the month it ends in, so no hour is in two of them."""
        line = plan("2026-11-02", every="week")
        for day in (date(2026, 11, 30), date(2026, 12, 9), date(2026, 12, 30)):
            log(admin, line, 5, day)
        reports = [make_report(), make_report(first_day="2027-01-01", last_day="2027-01-31")]
        weeks = [
            [(row["first"], used(row["lines"][0])[0]) for row in part(report, "hours")["budgets"]] for report in reports
        ]
        assert weeks[0] == [
            ("2026-11-30", 5 * HOUR),
            ("2026-12-07", 5 * HOUR),
            ("2026-12-14", 0),
            ("2026-12-21", 0),
        ]
        assert weeks[1][0] == ("2026-12-28", 5 * HOUR)

    def test_half_a_month(self, admin, plan, log, make_report):
        """No month ends in it, so it has the one it's in, with the hours of its own days."""
        line = plan("2026-12-01")
        for day in (5, 20):
            log(admin, line, 6, date(2026, 12, day))
        [row] = part(make_report(last_day="2026-12-15"), "hours")["budgets"]
        assert used(row["lines"][0])[:2] == (6 * HOUR, 12 * HOUR)


class TestHiding:
    def save(self, who, report, **data):
        return who.call("patch", f"{REPORTS}{report['id']}/", {"edit": report["edit"], **data})

    def test_a_part_and_one_thing(self, admin, december, make_report):
        report = make_report()
        item = part(report, "done")["items"][0]["id"]
        parts = [{**row, "is_hidden": row["key"] == "invoices"} for row in reversed(report["parts"])]
        answer = self.save(admin, report, text="Hello", parts=parts, hidden=[f"done:{item}"]).data
        assert (answer["edit"], answer["text"], answer["content"]["text"]) == (2, "Hello", "Hello")
        assert (answer["parts"], answer["hidden"]) == (parts, [f"done:{item}"])
        # The one who writes it still sees both, and that they're hidden
        assert [row["key"] for row in answer["content"]["parts"]][0] == "invoices"
        assert (part(answer, "invoices")["is_hidden"], part(answer, "hours")["is_hidden"]) == (True, False)
        assert part(answer, "done")["items"][0]["is_hidden"] is True
        assert answer["seen"] != report["seen"]

    @pytest.mark.parametrize(
        "data",
        [
            {"parts": [{"key": "costs", "is_hidden": True}]},
            {"parts": [{"key": "done", "is_hidden": True}, {"key": "done", "is_hidden": False}]},
            {"parts": "done"},
            {"hidden": ["done:3f0d3b9a-0000-4000-8000-000000000000"]},
            {"hidden": ["costs:1"]},
            {"hidden": ["done"]},
            {"text": "a" * 5001},
        ],
    )
    def test_what_is_not_in_it(self, admin, december, make_report, data):
        report = make_report()
        answer = self.save(admin, report, **data)
        assert (answer.status_code, set(answer.data)) == (400, {"error"})
        assert admin.ok("get", f"{REPORTS}{report['id']}/") == report

    def test_something_hidden_that_is_gone_stays_hidden(self, admin, december, make_report):
        report = make_report()
        hidden = [f"done:{part(report, 'done')['items'][0]['id']}"]
        report = self.save(admin, report, hidden=hidden).data
        ClientWorkItem.objects.filter(pk=december.homepage.pk).update(is_shared=False)
        answer = self.save(admin, report, text="Hi", hidden=hidden)
        assert (answer.status_code, answer.data["hidden"]) == (200, hidden)

    def test_a_stale_edit(self, admin, december, make_report):
        report = make_report()
        assert self.save(admin, report, text="First").status_code == 200
        answer = self.save(admin, report, text="Second")
        assert (answer.status_code, answer.data["code"], answer.data["report"]["text"]) == (409, "changed", "First")
        assert answer.data["error"] == "Someone else changed this report. Check it, and try again."

    def test_the_history(self, admin, december, make_report):
        report = make_report()
        report = self.save(admin, report, text="Our secret text").data
        report = self.save(admin, report, text="Our other text").data
        self.save(admin, report, parts=report["parts"][::-1])
        rows = admin.ok("get", f"activity/client_report/{report['id']}/")
        assert [(row["verb"], row["field"]) for row in rows["results"]] == [
            *(("updated", "parts"), ("updated", "text"), ("created", ""))
        ]
        assert "secret" not in str(list(RecordActivity.objects.values()))

    def test_deleting(self, admin, december, make_report):
        report = make_report()
        assert admin.call("delete", f"{REPORTS}{report['id']}/").status_code == 204
        assert admin.call("get", f"{REPORTS}{report['id']}/").status_code == 404
        assert admin.ok("get", REPORTS)["total"] == 0
        assert make_report()["id"] != report["id"]


class TestWhoMakesOne:
    @pytest.fixture
    def shop(self, admin, bakery, make_project, share, log, make_invoice):
        """A second budget for the bakery, in a project of its own."""
        from plane.db.models import ClientCompanyProject

        project = make_project("SHOP")
        ClientCompanyProject.objects.create(company=bakery, project=project)
        fields = {"project_id": str(project.id), "starts_on": "2026-12-01", "name": "Shop", "client_sees": "money"}
        budget = admin.make_budget([{"name": "Till", "quantity": "7", "price": "77"}], **fields)
        share(bakery, project, "Shop counter", "completed", "2026-12-12T10:00:00Z")
        return Budget.objects.get(pk=budget["id"])

    @pytest.fixture
    def omar(self, person, web, december):
        omar = person(money="own", projects=[web])
        Budget.objects.filter(pk=december.budget["id"]).update(owner=omar.user)
        return omar

    def test_a_member_covers_their_budgets(self, admin, omar, shop, december, make_report):
        report = make_report(omar)
        assert report["is_whole_client"] is False
        text = json.dumps(report, default=str)
        assert "Website" in text and not any(word in text for word in ("Shop counter", "Till", '"Shop"', "539.00"))
        # Nobody said which budget the invoice is for, so they can't open it either
        assert part(report, "invoices") is None
        assert "budget_ids" not in text

    def test_their_invoices(self, omar, shop, december, make_report, make_invoice, bakery):
        from plane.db.models import InvoiceLine

        draft = make_invoice(bakery, "INV-2026-0050", "2026-12-23", sent_at=None)
        both = make_invoice(bakery, "INV-2026-0051", "2026-12-23", sent_at=None)
        for invoice, budgets in ((draft, [december.budget["id"]]), (both, [december.budget["id"], shop.id])):
            for budget_id in budgets:
                InvoiceLine.objects.create(invoice=invoice, budget_id=budget_id, text="Design")
            type(invoice).objects.filter(pk=invoice.pk).update(sent_at=timezone.now())
        assert [row["number"] for row in part(make_report(omar), "invoices")["items"]] == ["INV-2026-0050"]

    def test_two_scopes_of_one_month(self, admin, omar, december, make_report):
        whole, theirs = make_report(), make_report(omar)
        assert whole["id"] != theirs["id"]
        assert [row["id"] for row in omar.ok("get", REPORTS)["results"]] == [theirs["id"]]
        assert {row["id"] for row in admin.ok("get", REPORTS)["results"]} == {whole["id"], theirs["id"]}
        assert omar.call("get", f"{REPORTS}{whole['id']}/").status_code == 404

    def test_who_can_make_one(self, admin, omar, december, bakery, make_client):
        lumen = make_client("Lumen")
        make_client("Lead", stage="lead")
        make_client("Gone", archived_at=timezone.now())
        assert admin.ok("get", REPORTS)["can_make"] == [
            {"client_id": str(client.id), "name": client.name, "is_whole_client": True} for client in (bakery, lumen)
        ]
        assert omar.ok("get", REPORTS)["can_make"] == [
            {"client_id": str(bakery.id), "name": "Bakery", "is_whole_client": False}
        ]

    @pytest.mark.parametrize("access", ["none", "own", "all"])
    def test_without_a_budget_of_their_own(self, person, web, december, bakery, make_report, access):
        report = make_report()
        member = person(money=access, projects=[web])
        answer = member.call("post", REPORTS, {"client_id": str(bakery.id), **DAYS})
        assert answer.status_code == 403
        assert member.call("get", f"{REPORTS}{report['id']}/").status_code == (403 if access == "none" else 404)

    def test_money_none_cannot(self, omar, person, web, make_report, bakery):
        report = make_report(omar)
        path = f"{REPORTS}{report['id']}/"
        WorkspaceMember.objects.filter(member=omar.user).update(money_access="none")
        guest = person(role=5, money="all")
        for who in (omar, guest):
            for method, where, data in [
                ("get", REPORTS, None),
                ("post", REPORTS, {"client_id": str(bakery.id), **DAYS}),
                ("get", path, None),
                ("patch", path, {"edit": 1, "text": "Mine"}),
                ("delete", path, None),
            ]:
                assert who.call(method, where, data).status_code == 403, (method, where)

    def test_a_project_they_are_not_on(self, omar, person, bakery, web, shop, december, make_report):
        """A report has the work of a project in it, and that's for its team only."""
        Budget.objects.filter(pk=shop.id).update(owner=omar.user)
        # Without the budget whose project isn't theirs
        report = make_report(omar)
        text = json.dumps(report, default=str)
        assert "Homepage" in text and "Shop counter" not in text
        ProjectMember.objects.filter(project=web, member=omar.user).update(is_active=False)
        assert omar.call("get", f"{REPORTS}{report['id']}/").status_code == 404
        listed = omar.ok("get", REPORTS)
        assert (listed["results"], listed["can_make"]) == ([], [])
        refused = omar.call("post", REPORTS, {"client_id": str(bakery.id), **DAYS})
        assert refused.status_code in (403, 404)

    def test_a_budget_for_the_whole_client(self, person, admin, bakery, december, make_report):
        """No project, so there's no team to be on."""
        ana = person(money="own", name="Ana")
        budget = admin.make_budget([{"name": "Advice", "quantity": "2"}], client_id=str(bakery.id), name="Advice")
        Budget.objects.filter(pk=budget["id"]).update(owner=ana.user)
        assert part(make_report(ana), "done") is None

    def test_a_budget_given_to_someone_else(self, omar, person, web, december, make_report):
        report = make_report(omar)
        path = f"{REPORTS}{report['id']}/"
        ana = person(money="own", name="Ana", projects=[web])
        Budget.objects.filter(pk=december.budget["id"]).update(owner=ana.user)
        for method, data in (("get", None), ("patch", {"edit": 1, "text": "Mine"}), ("delete", None)):
            assert omar.call(method, path, data).status_code == 404
        assert ana.ok("get", path)["id"] == report["id"]

    def test_the_other_workspace(self, ws, stranger, december, bakery, make_report, other_ws):
        report = make_report()
        path = f"{REPORTS}{report['id']}/"
        for method, data in (("get", None), ("patch", {"edit": 1, "text": "Mine"}), ("delete", None)):
            assert stranger.call(method, path, data).status_code == 404
        # Their own address, with a client from here
        assert stranger.call("post", REPORTS, {"client_id": str(bakery.id), **DAYS}).status_code == 404
        assert stranger.ok("get", REPORTS) == {"results": [], "total": 0, "can_make": []}
        assert stranger.ok("get", f"{REPORTS}?client={bakery.id}")["total"] == 0

    def test_off(self, ws, admin, december, make_report):
        report = make_report()
        turn_off(ws, "reports")
        for path in (REPORTS, f"{REPORTS}{report['id']}/"):
            assert admin.call("get", path).status_code == 404


class TestStarting:
    def test_the_same_period_twice(self, admin, december, bakery, make_report):
        report = make_report()
        answer = admin.call("post", REPORTS, {"client_id": str(bakery.id), **DAYS})
        assert (answer.status_code, answer.data) == (
            409,
            {"code": "exists", "id": report["id"], "error": "There's already a report for this period."},
        )

    @pytest.mark.django_db(transaction=True)
    def test_two_people_start_at_once(self, admin, december, bakery):
        answers = []

        def start():
            try:
                answers.append(admin.call("post", REPORTS, {"client_id": str(bakery.id), **DAYS}).status_code)
            finally:
                connection.close()

        threads = [Thread(target=start) for _ in range(2)]
        for thread in threads:
            thread.start()
        for thread in threads:
            thread.join()
        assert sorted(answers) == [201, 409]
        assert ClientReport.objects.count() == 1

    @pytest.mark.parametrize(
        ("days", "error"),
        [
            ({"first_day": "2027-01-01", "last_day": "2027-01-31"}, "This period hasn't started yet."),
            ({"first_day": "2025-12-30"}, "Pick a year at most."),
            ({"first_day": "2026-12-31", "last_day": "2026-12-01"}, "Pick a last day that's after the first."),
        ],
    )
    def test_the_period(self, admin, december, bakery, days, error):
        answer = admin.call("post", REPORTS, {"client_id": str(bakery.id), **DAYS, **days})
        assert (answer.status_code, answer.data["error"]) == (400, error)

    def test_what_was_sent_is_checked(self, admin, december, bakery):
        for data in ({}, {"client_id": "no", **DAYS}, {"client_id": str(bakery.id)}, [1]):
            assert admin.call("post", REPORTS, data).status_code == 400
        assert admin.call("post", REPORTS, {"client_id": str(uuid4()), **DAYS}).status_code == 404

    @pytest.mark.parametrize(
        ("fields", "error"),
        [
            ({"archived_at": "2026-12-20T10:00:00Z"}, "Bring this client back first."),
            ({"stage": "lead"}, "This client is still a lead."),
        ],
    )
    def test_not_for_everyone(self, admin, december, bakery, fields, error):
        ClientCompany.objects.filter(pk=bakery.pk).update(**fields)
        assert admin.refused("post", REPORTS, {"client_id": str(bakery.id), **DAYS})[0] == error

    def test_the_list(self, admin, december, bakery, make_client, make_report):
        lumen = make_client("Lumen")
        november = make_report(first_day="2026-11-01", last_day="2026-11-30")
        reports = [make_report(), november, make_report(client=lumen, first_day="2026-10-01", last_day="2026-10-31")]
        answer = admin.ok("get", REPORTS)
        assert [row["id"] for row in answer["results"]] == [row["id"] for row in reports]
        assert set(answer["results"][0]) == {
            *("id", "client_id", "client_name", "first_day", "last_day", "version", "state", "is_whole_client"),
            *("is_by_itself", "owner", "replaced_by", "published_at", "published_by", "created_at"),
        }
        assert admin.ok("get", f"{REPORTS}?client={lumen.id}")["total"] == 1
        assert admin.ok("get", f"{REPORTS}?state=published")["results"] == []
        assert admin.call("get", f"{REPORTS}?state=lost").status_code == 400
        page = admin.ok("get", f"{REPORTS}?limit=1&offset=1")
        assert ([row["id"] for row in page["results"]], page["total"]) == ([november["id"]], 3)

    def test_as_many_queries_with_more_work(self, admin, december, web, bakery, share, log, make_report):
        from django.db import connection
        from django.test.utils import CaptureQueriesContext

        report = make_report()

        def count():
            with CaptureQueriesContext(
                connection,
            ) as queries:
                admin.ok("get", f"{REPORTS}{report['id']}/")
            return len(queries)

        before = count()
        for number in range(12):
            share(bakery, web, f"Page {number}", "completed", "2026-12-12T10:00:00Z")
            fields = {"project_id": str(web.id), "starts_on": "2026-12-01", "client_sees": "money"}
            made = admin.make_budget([{"name": "More", "quantity": "7", "price": "77"}], name=f"B{number}", **fields)
            log(admin, Service.objects.get(budget=made["id"]), 2, date(2026, 12, 12))
        assert count() == before


def test_issue_is_only_read(admin, december, make_report):
    """Making a report changes nothing of what it's about."""
    before = list(Issue.objects.order_by("pk").values())
    make_report()
    assert list(Issue.objects.order_by("pk").values()) == before
