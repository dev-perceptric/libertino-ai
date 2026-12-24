# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""What a client reads of their budgets. Every answer is checked key by key, so nothing new slips through."""

import json
import re
from decimal import Decimal

import pytest
from django.db import connection, models
from django.test.utils import CaptureQueriesContext
from django.utils import timezone

from plane.bgtasks.budget_task import run_retainers
from plane.db.models import (
    Budget,
    BudgetPeriod,
    ClientContact,
    ClientWorkItem,
    Service,
    ServicePeriod,
    TimeEntry,
)
from plane.tests.contract.app.budget.conftest import HOUR, Person
from plane.tests.factories import UserFactory
from plane.utils.modules import turn_off
from plane.utils.portal_budget import shown_minutes

pytestmark = [pytest.mark.contract, pytest.mark.django_db]

ID = re.compile(r"[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}")

DESIGN = {"name": "Design", "quantity": "40", "price": "100", "unused": "roll_over", "extra": "from_next"}
HOSTING = {"name": "Hosting", "billing": "fixed", "price": "200"}

BUDGET = {
    *("id", "name", "company_name", "kind", "every", "starts_on", "ends_on", "is_finished", "updated_at"),
    *("period", "hours", "lines", "is_paused", "paused_until"),
}
PERIOD = {"id", "starts_on", "ends_on", "previous_id", "next_id"}
HOURS = {
    *("agreed_minutes", "rolled_minutes", "available_minutes", "used_minutes", "left_minutes"),
    *("used_open_minutes", "extra_minutes", "extra"),
}
LINE = {"name", "billing"}
LINE_HOURS = {"available_minutes", "used_minutes", "left_minutes", "extra_minutes"}
ROW = {"id", "date", "line_name", "minutes", "work_item", "item_id"}


class Client(Person):
    """Someone at a client, on the portal pages."""

    def __init__(self, user):
        super().__init__(user, base="/api/portal/northside")


@pytest.fixture
def contact():
    """Someone who joined the portal of these clients."""

    def join(*companies, name="Cleo", **fields):
        user = UserFactory(first_name=name, last_name="Park")
        for company in companies:
            now = timezone.now()
            ClientContact.objects.create(
                **{"company": company, "email": user.email, "user": user, "invited_at": now, "joined_at": now},
                **fields,
            )
        return Client(user)

    return join


@pytest.fixture
def july(admin, web, bakery, item, clock):
    """A care plan with 50 hours in July, and 30, 15 and 10 hours in it."""

    def make(extra="from_next", **fields):
        clock("2026-06-10")
        fields = {"client_sees": "hours", "closes_after_days": 60, **fields}
        plan = admin.make_retainer([{**DESIGN, "extra": extra}, HOSTING], project_id=str(web.id), **fields)
        line_id = plan["lines"][0]["id"]
        _log(admin, item, line_id, ("2026-06-04", 24), ("2026-06-05", 6))
        clock("2026-07-31")
        run_retainers()
        _log(admin, item, line_id, ("2026-07-01", 30), ("2026-07-02", 15), ("2026-07-03", 10))
        return admin.budget(plan)

    return make


def _log(person, item, line_id, *days):
    """Straight into the database, because a day has at most 24 hours."""
    for day, hours in days:
        TimeEntry.objects.create(
            **{"workspace": item.workspace, "project": item.project, "issue": item, "work_item": "WEB-1 Homepage"},
            **{"user": person.user, "date": day, "service_id": line_id},
            **{"minutes": hours * HOUR, "billable_minutes": hours * HOUR},
        )


def _pages(client, budget, query=""):
    """The list, the page and the hours of a budget."""
    base = f"budgets/{budget['id']}/"
    return [client.ok("get", f"{path}{query}") for path in ("budgets/", base, f"{base}time/")]


class TestTheNumbers:
    @pytest.mark.parametrize(
        ("minutes", "limit", "shown"),
        [
            ([1800, 900, 600], 3000, [1800, 900, 300]),
            ([1800, 900, 600], None, [1800, 900, 600]),
            ([1800, 1300, 600], 3000, [1800, 1200, 0]),
            ([60], 0, [0]),
            ([], 60, []),
        ],
    )
    def test_the_entry_at_the_limit_is_cut(self, minutes, limit, shown):
        assert shown_minutes(minutes, limit) == shown

    @pytest.mark.parametrize(
        ("extra", "used", "says", "rows"),
        [
            ("given_away", 50, (0, None), [5, 15, 30]),
            ("billed", 55, (300, "billed"), [10, 15, 30]),
            ("from_next", 55, (300, "from_next"), [10, 15, 30]),
        ],
    )
    def test_the_list_adds_up_to_the_bar(self, july, bakery, contact, extra, used, says, rows):
        plan = july(extra)
        [listed], page, time = (
            answer["results"] if "results" in answer and "total_minutes" not in answer else answer
            for answer in _pages(contact(bakery), plan)
        )
        assert listed == {key: value for key, value in page.items() if key != "periods"}
        hours = page["hours"]
        assert (hours["agreed_minutes"], hours["rolled_minutes"], hours["available_minutes"]) == (2400, 600, 3000)
        # Hours on top are apart, so what's used and left makes what's available
        assert (hours["used_minutes"], hours["left_minutes"]) == (50 * HOUR, 0)
        assert (hours["extra_minutes"], hours["extra"]) == says
        assert [row["minutes"] // HOUR for row in time["results"]] == rows
        assert (time["total"], time["total_minutes"]) == (3, used * HOUR)
        line = page["lines"][0]
        assert (line["used_minutes"], line["extra_minutes"]) == (50 * HOUR, says[0])
        assert page["periods"][-1]["used_minutes"] == used * HOUR

    def test_a_line_that_starts_below_zero_has_nothing_to_use(self, admin, web, bakery, item, contact, clock):
        clock("2026-06-10")
        plan = admin.make_retainer([DESIGN, {**DESIGN, "name": "Build"}], project_id=str(web.id), client_sees="hours")
        design, build = (line["id"] for line in plan["lines"])
        path = f"budgets/{plan['id']}/periods/{plan['period']['id']}/lines/{design}/correction/"
        admin.ok("put", path, {"minutes": -50 * HOUR, "note": "Agreed"})
        _log(admin, item, design, ("2026-06-02", 5))
        _log(admin, item, build, ("2026-06-03", 10))
        hours = contact(bakery).ok("get", f"budgets/{plan['id']}/")["hours"]
        names = ("available_minutes", "used_minutes", "left_minutes", "extra_minutes")
        assert [hours[name] // HOUR for name in names] == [40, 10, 30, 5]

    def test_a_ceiling(self, admin, web, bakery, item, contact):
        line = {"name": "Design", "quantity": "40", "price": "100", "has_ceiling": True}
        budget = admin.make_budget([line], project_id=str(web.id), client_sees="money")
        _log(admin, item, budget["lines"][0]["id"], ("2026-12-01", 30), ("2026-12-02", 20))
        _, page, time = _pages(contact(bakery, handles_invoices=True), budget)
        hours = page["hours"]
        assert (hours["used_minutes"], hours["left_minutes"], hours["extra"]) == (40 * HOUR, 0, None)
        assert [row["minutes"] // HOUR for row in time["results"]] == [10, 30]
        assert page["lines"][0]["money"] == {"agreed": "4000.00", "used": "4000.00", "left": "0.00"}
        assert page["money"] == {"agreed": "4000.00", "extra": "0.00", "expenses": "0.00", "total": "4000.00"}
        assert (page["period"], page["periods"], page["every"]) == (None, [], "")

    def test_a_line_without_an_end(self, admin, web, bakery, item, contact):
        lines = [{"name": "Design", "quantity": "40", "price": "100"}, {"name": "Support", "price": "90"}]
        budget = admin.make_budget(lines, project_id=str(web.id), client_sees="hours")
        _log(admin, item, budget["lines"][0]["id"], ("2026-12-01", 10))
        _log(admin, item, budget["lines"][1]["id"], ("2026-12-02", 35))
        _, page, time = _pages(contact(bakery), budget)
        hours = page["hours"]
        assert (hours["available_minutes"], hours["used_minutes"], hours["left_minutes"]) == (
            *(40 * HOUR, 10 * HOUR, 30 * HOUR),
        )
        assert (hours["used_open_minutes"], hours["extra_minutes"]) == (35 * HOUR, 0)
        assert time["total_minutes"] == 45 * HOUR

    def test_the_total_counts_every_amount_on_the_page(self, admin, web, bakery, item, contact):
        lines = [
            {"name": "Design", "quantity": "40", "price": "100"},
            {"name": "Support", "price": "90"},
            {"name": "Checks", "billing": "not_billed", "quantity": "3"},
        ]
        budget = admin.make_budget(lines, project_id=str(web.id), client_sees="money")
        cleo = contact(bakery, handles_invoices=True)
        money = {"agreed": "4000.00", "extra": "0.00", "expenses": "0.00", "total": "4000.00"}
        assert _pages(cleo, budget)[1]["money"] == money
        design, support, checks = (line["id"] for line in budget["lines"])
        _log(admin, item, design, ("2026-12-01", 45))
        _log(admin, item, support, ("2026-12-02", 35))
        _log(admin, item, checks, ("2026-12-03", 1))
        listed, page, _ = _pages(cleo, budget)
        # Support has no number of hours, so what it comes to so far is what's on its row
        assert [line["money"]["agreed"] or line["money"]["used"] for line in page["lines"]] == ["4000.00", "3150.00"]
        assert page["money"] == {"agreed": "4000.00", "extra": "500.00", "expenses": "0.00", "total": "7650.00"}
        assert listed["results"][0]["money"] == page["money"]

    def test_the_team_and_the_client_read_the_same(self, admin, web, bakery, item, contact, clock):
        clock("2026-06-10")
        lines = [
            {"name": "Design", "quantity": "40", "price": "100"},
            {"name": "Consulting", "quantity": "4", "price": "120", "extra": "billed"},
            {"name": "Calls", "quantity": "3", "billing": "not_billed"},
        ]
        plan = admin.make_retainer(lines, project_id=str(web.id), client_sees="hours")
        _log(admin, item, plan["lines"][0]["id"], ("2026-06-01", 10))
        _log(admin, item, plan["lines"][1]["id"], ("2026-06-02", 5))
        _log(admin, item, plan["lines"][2]["id"], ("2026-06-03", 1))
        _, page, _ = _pages(contact(bakery), plan)
        hours, team = page["hours"], admin.budget(plan)
        expected = (44 * HOUR, 14 * HOUR, 30 * HOUR, 1 * HOUR)
        assert tuple(hours[f"{name}_minutes"] for name in ("available", "used", "left", "extra")) == expected
        names = ("planned_minutes", "used_of_planned_minutes", "left_minutes")
        assert tuple(team[name] for name in names) == expected[:3]
        assert (team["over_minutes"], team["included_minutes"], team["included_left_minutes"]) == (
            *(1 * HOUR, 3 * HOUR, 2 * HOUR),
        )
        assert team["used_minutes"] == 16 * HOUR

    def test_a_pause(self, admin, web, bakery, contact, clock):
        clock("2026-10-10")
        plan = admin.make_retainer(project_id=str(web.id), starts_on="2026-10-01", client_sees="hours")
        cleo, path = contact(bakery), f"budgets/{plan['id']}/"

        def pause():
            page = cleo.ok("get", path)
            return page["is_paused"], page["paused_until"] and str(page["paused_until"])

        admin.ok("patch", path, {"paused_from": "2026-11-01"})
        # Only once it's there
        assert pause() == (False, None)
        clock("2026-12-23")
        assert pause() == (True, None)
        admin.ok("patch", path, {"paused_until": "2027-01-31"})
        assert pause() == (True, "2027-01-31")

    def test_last_updated_moves_with_the_numbers(
        self, admin, web, bakery, item, contact, clock, django_capture_on_commit_callbacks
    ):
        clock("2026-06-10")
        plan = admin.make_retainer([DESIGN], project_id=str(web.id), client_sees="hours")
        first, second = (admin.logged(item, minutes=60, date="2026-06-10") for _ in range(2))
        cleo, path = contact(bakery), f"budgets/{plan['id']}/"
        correction = f"{path}periods/{plan['period']['id']}/lines/{plan['lines'][0]['id']}/correction/"

        def updated():
            [listed], page = cleo.ok("get", "budgets/")["results"], cleo.ok("get", path)
            assert listed["updated_at"] == page["updated_at"]
            return str(page["updated_at"])[:10]

        assert updated() == "2026-06-10"
        clock("2026-06-12")
        with django_capture_on_commit_callbacks(execute=True):
            admin.ok("delete", f"time/entries/{first['id']}/")
        assert updated() == "2026-06-12"
        clock("2026-06-14")
        admin.ok("put", correction, {"minutes": 240, "note": "Agreed"})
        assert updated() == "2026-06-14"
        clock("2026-06-16")
        with django_capture_on_commit_callbacks(execute=True):
            admin.ok("patch", f"time/entries/{second['id']}/", {"service_id": None})
        assert updated() == "2026-06-16"

    @pytest.mark.parametrize(
        "change", [{"changes": {"service_id": None}}, {"changes": {"is_billable": False}}, {"delete": True}]
    )
    def test_many_hours_at_once_move_last_updated_too(
        self, admin, web, bakery, item, contact, clock, django_capture_on_commit_callbacks, change
    ):
        clock("2026-06-10")
        plan = admin.make_retainer([DESIGN], project_id=str(web.id), client_sees="hours")
        entries = [admin.logged(item, minutes=60, date="2026-06-10")["id"] for _ in range(3)]
        cleo, path = contact(bakery), f"budgets/{plan['id']}/"
        clock("2026-06-12")
        with django_capture_on_commit_callbacks(execute=True):
            answer = admin.ok("post", "time/entries/change/", {"entry_ids": entries[:2], **change})
        assert answer["changed"] == 2
        assert str(cleo.ok("get", path)["updated_at"])[:10] == "2026-06-12"

    def test_hours_nobody_pays_for_go_without_a_trace(
        self, admin, web, bakery, item, contact, clock, django_capture_on_commit_callbacks
    ):
        clock("2026-06-10")
        line = {**DESIGN, "extra": "given_away"}
        plan = admin.make_retainer([line], project_id=str(web.id), client_sees="hours")
        entries = [admin.logged(item, minutes=20 * HOUR, date=f"2026-06-0{day}") for day in (1, 2, 3)]
        cleo, path = contact(bakery), f"budgets/{plan['id']}/"
        assert cleo.ok("get", path)["hours"]["left_minutes"] == 0
        clock("2026-06-12")
        with django_capture_on_commit_callbacks(execute=True):
            admin.ok("delete", f"time/entries/{entries[2]['id']}/")
        assert str(cleo.ok("get", path)["updated_at"])[:10] == "2026-06-10"
        clock("2026-06-14")
        with django_capture_on_commit_callbacks(execute=True):
            admin.ok("delete", f"time/entries/{entries[1]['id']}/")
        assert str(cleo.ok("get", path)["updated_at"])[:10] == "2026-06-14"

    def test_given_away_hours_leave_no_trace(self, july, bakery, item, admin, contact):
        plan = july("given_away")
        _log(admin, item, plan["lines"][0]["id"], ("2026-07-20", 77))
        text = json.dumps(_pages(contact(bakery), plan), default=str)
        for trace in ("2026-07-20", str(77 * HOUR), str(55 * HOUR), str(5 * HOUR + 77 * HOUR)):
            assert trace not in text

    def test_earlier_months(self, july, bakery, contact):
        plan = july()
        cleo = contact(bakery)
        page = cleo.ok("get", f"budgets/{plan['id']}/")
        june = page["period"]["previous_id"]
        assert [str(row["starts_on"]) for row in page["periods"]] == ["2026-06-01", "2026-07-01"]
        seen = cleo.ok("get", f"budgets/{plan['id']}/?period={june}")
        assert (str(seen["period"]["starts_on"]), seen["hours"]["used_minutes"]) == ("2026-06-01", 30 * HOUR)
        assert (seen["period"]["next_id"], seen["period"]["previous_id"]) == (page["period"]["id"], None)
        assert cleo.ok("get", f"budgets/{plan['id']}/time/?period={june}")["total_minutes"] == 30 * HOUR

    def test_a_month_that_was_opened_early_stays_with_the_team(self, admin, july, bakery, contact):
        plan = july()
        admin.ok("post", f"budgets/{plan['id']}/periods/")
        august = BudgetPeriod.objects.get(starts_on="2026-08-01")
        cleo = contact(bakery)
        page = cleo.ok("get", f"budgets/{plan['id']}/")
        assert (page["period"]["next_id"], len(page["periods"])) == (None, 2)
        for path in ("", "time/"):
            assert cleo.call("get", f"budgets/{plan['id']}/{path}?period={august.id}").status_code == 404

    def test_the_list_comes_in_pages(self, july, bakery, contact):
        plan = july()
        page = contact(bakery).ok("get", f"budgets/{plan['id']}/time/?limit=1&offset=1")
        assert ([row["minutes"] for row in page["results"]], page["total"]) == ([15 * HOUR], 3)
        assert page["total_minutes"] == 55 * HOUR


class TestWhoSeesWhat:
    def test_two_clients(self, admin, web, bakery, make_client, item, contact, july):
        """Also when they share a project."""
        plan = july()
        books = make_client("Books", web)
        theirs = admin.make_budget(
            [{**DESIGN, "name": "Secret work"}], client_id=str(books.id), project_id=str(web.id), client_sees="money"
        )
        cleo = contact(bakery)
        assert [row["id"] for row in cleo.ok("get", "budgets/")["results"]] == [plan["id"]]
        for path in ("", "time/"):
            assert cleo.call("get", f"budgets/{theirs['id']}/{path}").status_code == 404
            assert cleo.call("get", f"budgets/{theirs['id']}/{path}?period={plan['period']['id']}").status_code == 404
        other = admin.make_retainer([DESIGN], client_id=str(books.id), client_sees="money")
        for path in ("", "time/"):
            answer = cleo.call("get", f"budgets/{plan['id']}/{path}?period={other['period']['id']}")
            assert answer.status_code == 404

    def test_two_workspaces(self, july, bakery, contact):
        from plane.db.models import ClientCompany
        from plane.tests.factories import WorkspaceFactory
        from plane.utils.modules import turn_on

        plan = july()
        other = WorkspaceFactory(name="Southside", slug="southside", owner=UserFactory())
        turn_on(other, "budgets")
        visitor = contact(ClientCompany.objects.create(workspace=other, name="Cafe"))
        assert visitor.call("get", "budgets/").status_code == 404
        visitor.base = "/api/portal/southside"
        assert visitor.ok("get", "budgets/") == {"results": [], "total": 0}
        assert visitor.call("get", f"budgets/{plan['id']}/").status_code == 404

    def test_contact_at_two_clients(self, admin, web, bakery, make_client, contact):
        books = make_client("Books", web)
        for client in (bakery, books):
            admin.make_budget([DESIGN], client_id=str(client.id), client_sees="money")
        cleo = contact(books)
        ClientContact.objects.create(
            **{"company": bakery, "email": "other@example.com", "user": cleo.user, "handles_invoices": True},
            invited_at=timezone.now(),
        )
        seen = {row["company_name"]: "money" in row for row in cleo.ok("get", "budgets/")["results"]}
        assert seen == {"Bakery": True, "Books": False}

    @pytest.mark.parametrize(
        ("client_sees", "handles_invoices", "status", "amount"),
        [
            ("nothing", True, 404, None),
            ("hours", True, 200, None),
            ("money", False, 200, None),
            ("money", True, 200, "4200.00"),
        ],
    )
    def test_who_sees_amounts(self, july, bakery, contact, client_sees, handles_invoices, status, amount):
        plan = july(client_sees=client_sees)
        cleo = contact(bakery, handles_invoices=handles_invoices)
        assert cleo.ok("get", "budgets/")["total"] == (0 if status == 404 else 1)
        answer = cleo.call("get", f"budgets/{plan['id']}/")
        assert (answer.status_code, answer.data.get("money", {}).get("agreed")) == (status, amount)
        assert cleo.call("get", f"budgets/{plan['id']}/time/").status_code == status
        if status == 200 and not amount:
            text = answer.content.decode()
            assert "money" not in text and "currency" not in text and "4000" not in text
        if amount:
            assert [line["money"] for line in answer.data["lines"]] == [{"agreed": "4000.00"}, {"agreed": "200.00"}]

    def test_work_that_is_not_shared(self, admin, july, bakery, web, item, make_item, contact):
        plan = july()
        shown = ClientWorkItem.objects.create(issue=item, project=web, company=bakery, is_shared=True)
        hidden = make_item(web)
        hidden.name = "Rescue the launch"
        hidden.save()
        entry = admin.logged(hidden, date="2026-07-20", service_id=plan["lines"][0]["id"])
        cleo = contact(bakery)
        rows = cleo.ok("get", f"budgets/{plan['id']}/time/")["results"]
        assert (rows[0]["id"], rows[0]["work_item"], rows[0]["item_id"]) == (entry["id"], None, None)
        assert (rows[1]["work_item"], rows[1]["item_id"]) == ("Homepage", str(shown.id))
        assert "Rescue" not in json.dumps(_pages(cleo, plan), default=str)
        item.delete()
        assert {row["work_item"] for row in cleo.ok("get", f"budgets/{plan['id']}/time/")["results"]} == {None}

    def test_an_item_that_is_shared_with_the_other_client(self, july, bakery, web, item, make_client, contact):
        plan = july()
        ClientWorkItem.objects.create(issue=item, project=web, company=make_client("Books", web), is_shared=True)
        rows = contact(bakery).ok("get", f"budgets/{plan['id']}/time/")["results"]
        assert {row["work_item"] for row in rows} == {None}

    def test_names_and_notes(self, admin, july, bakery, item, clock, contact):
        plan = july()
        cleo = contact(bakery)
        path, time = f"budgets/{plan['id']}/", f"budgets/{plan['id']}/time/"
        admin.logged(item, date="2026-07-20", note="They're late again")
        assert set(cleo.ok("get", time)["results"][0]) == ROW
        clock("2026-07-31T10:00:00Z")
        admin.ok("patch", path, {"client_sees_names": True, "client_sees_notes": True})
        clock("2026-07-31T11:00:00Z")
        admin.logged(item, date="2026-07-21", note="First sketches")
        rows = cleo.ok("get", time)["results"]
        assert set(rows[0]) == ROW | {"person", "note"}
        assert [(row["person"], row["note"]) for row in rows[:2]] == [
            ("Tess Hill", "First sketches"),
            ("Tess Hill", ""),
        ]

    def test_a_fixed_price_never_says_how_much_is_used(self, admin, web, bakery, item, make_item, contact):
        lines = [
            {**HOSTING, "name": "Website", "price": "6000", "unit": "piece", "planned_minutes": 3333},
            {"name": "Meetings", "billing": "not_billed", "quantity": "9"},
        ]
        budget = admin.make_budget(lines, project_id=str(web.id), client_sees="money")
        for line in budget["lines"]:
            admin.logged(make_item(web), minutes=1111, service_id=line["id"])
        pages = _pages(contact(bakery, handles_invoices=True), budget)
        page = pages[1]
        assert page["hours"] is None
        assert page["lines"] == [{"name": "Website", "billing": "fixed", "money": {"agreed": "6000.00"}}]
        assert pages[2] == {"results": [], "total": 0, "total_minutes": 0}
        text = json.dumps(pages, default=str)
        assert not [secret for secret in ("3333", "1111", "Meetings") if secret in text]

    def test_a_finished_one_stays_and_comes_last(self, admin, web, bakery, contact):
        done = admin.make_budget([DESIGN], name="Done", project_id=str(web.id), client_sees="hours")
        admin.make_budget([DESIGN], name="Going", project_id=str(web.id), client_sees="hours")
        admin.ok("patch", f"budgets/{done['id']}/", {"state": "finished"})
        rows = contact(bakery).ok("get", "budgets/")["results"]
        assert [(row["name"], row["is_finished"]) for row in rows] == [("Going", False), ("Done", True)]

    def test_preview_reads_and_never_writes(self, admin, july, bakery, person, web, make_client, contact):
        plan = july(client_sees="money")
        look = Client(admin.user)
        query = f"?preview={bakery.id}"
        assert look.ok("get", f"budgets/{plan['id']}/{query}")["money"]["agreed"] == "4200.00"
        assert look.call("get", f"budgets/{plan['id']}/?preview={make_client('Books').id}").status_code == 404
        member = Client(person(money="all", projects=[web]).user)
        assert member.call("get", f"budgets/{query}").status_code == 404
        cleo = contact(bakery)
        for method in ("post", "patch", "put", "delete"):
            for path in ("budgets/", f"budgets/{plan['id']}/", f"budgets/{plan['id']}/time/"):
                assert look.call(method, f"{path}{query}", {"name": "x"}).status_code in (403, 405)
                assert cleo.call(method, path, {"name": "x"}).status_code == 405

    def test_sections(self, ws, admin, july, bakery, contact):
        cleo = contact(bakery)
        assert "budget" not in cleo.ok("get", "")["sections"]
        plan = july()
        assert "budget" in cleo.ok("get", "")["sections"]
        turn_off(ws, "budgets")
        assert "budget" not in cleo.ok("get", "")["sections"]
        assert cleo.call("get", "budgets/").status_code == cleo.call("get", f"budgets/{plan['id']}/").status_code == 404

    def test_the_team_pages_stay_closed(self, july, bakery, contact):
        plan = july(client_sees="money")
        cleo = contact(bakery, handles_invoices=True)
        cleo.base = "/api/workspaces/northside"
        for path in ("budgets/", f"budgets/{plan['id']}/", f"budgets/{plan['id']}/time/", "rate-cards/"):
            assert cleo.call("get", path).status_code == 403


class TestOnlyNamedFieldsLeave:
    """Every field gets its own value, found through the models, so a new field is in here by itself."""

    ALLOWED = {
        Budget: {"id", "name", "kind", "every", "starts_on", "ends_on", "updated_at", "currency"},
        Service: {"name", "billing"},
        BudgetPeriod: {"id", "starts_on", "ends_on"},
        ServicePeriod: set(),
        TimeEntry: {"id", "date"},
    }

    def _fill(self, record, skip):
        """Texts and numbers nobody would use. Answers the ones that may not be read."""
        secrets, changed = {}, {}
        numbers = iter(range(7101, 7999, 7))
        for field in record._meta.concrete_fields:
            if field.primary_key or field.is_relation or field.choices or field.name in skip:
                continue
            number = next(numbers)
            if isinstance(field, (models.CharField, models.TextField)):
                value = f"{record._meta.model_name}-{field.name}"[: field.max_length]
            elif isinstance(field, models.DecimalField):
                value = Decimal(number) / 100 if field.max_digits <= 5 else Decimal(number)
            elif isinstance(field, models.IntegerField):
                value = number
            else:
                continue
            changed[field.name] = value
            if field.name not in self.ALLOWED[type(record)]:
                secrets[f"{record._meta.model_name}.{field.name}"] = str(value)
        type(record).objects.filter(pk=record.pk).update(**changed)
        for field in record._meta.concrete_fields:
            # The ids of the budget and the month are in the address of the page
            if field.is_relation and getattr(record, field.attname) and field.name not in ("budget", "period"):
                secrets[f"{record._meta.model_name}.{field.name}"] = str(getattr(record, field.attname))
        if type(record) not in (Budget, BudgetPeriod, TimeEntry):
            secrets[f"{record._meta.model_name}.id"] = str(record.pk)
        return secrets

    @pytest.mark.parametrize("client_sees", ["hours", "money"])
    def test_only_named_fields_leave_the_server(self, july, bakery, contact, client_sees):
        plan = july(client_sees=client_sees)
        line_id = plan["lines"][0]["id"]
        # These say how much is available, so they're read as other numbers
        secrets = self._fill(Budget.objects.get(), skip={"hours_per_day", "notes_shared_since", "currency"})
        secrets |= self._fill(Service.objects.get(pk=line_id), skip={"unused_lasts"})
        secrets |= self._fill(BudgetPeriod.objects.get(pk=plan["period"]["id"]), skip=set())
        row = ServicePeriod.objects.get(service_id=line_id, period_id=plan["period"]["id"])
        secrets |= self._fill(row, skip={"unused_lasts", "corrected_minutes", "quantity"})
        entry = TimeEntry.objects.get(date="2026-07-01")
        # What's billed is what the client reads
        secrets |= self._fill(entry, skip={"billable_minutes"})
        assert len(secrets) > 25

        with_money = client_sees == "money"
        extra = {"money"} if with_money else set()
        listed, page, time = _pages(contact(bakery, handles_invoices=True), plan)
        assert set(listed) == {"results", "total"}
        own = {"periods", "receipts"} if with_money else {"periods"}
        for budget in (listed["results"][0], page):
            top = BUDGET | ({"currency", "money"} if with_money else set())
            assert set(budget) == top | (own if budget is page else set())
            assert (set(budget["period"]), set(budget["hours"])) == (PERIOD, HOURS)
            # Its order changed too, so the fee is first now
            assert [set(line) for line in budget["lines"]] == [LINE | extra, LINE | LINE_HOURS | extra]
            if with_money:
                assert set(budget["money"]) == {"agreed", "extra", "expenses", "total"}
                assert [set(line["money"]) for line in budget["lines"]] == [{"agreed"}, {"agreed"}]
        assert {frozenset(row) for row in page["periods"]} == {
            frozenset({"id", "starts_on", "ends_on", "available_minutes", "used_minutes"})
        }
        assert set(time) == {"results", "total", "total_minutes"}
        assert {frozenset(row) for row in time["results"]} == {frozenset(ROW)}
        text = json.dumps([listed, page, time], default=str)
        # A short number can sit inside a random id or the end of a time by chance
        without_ids = re.sub(r"\.\d{6}", "", ID.sub("", text))
        assert not {
            name: value for name, value in secrets.items() if value in (text if ID.match(value) else without_ids)
        }


@pytest.mark.parametrize(("billed", "over"), [(600, "0.00"), (900, "100.00")])
def test_what_was_bought_reads_as_what_it_costs_the_client(admin, web, bakery, contact, spent, billed, over):
    photos = {"name": "Photos", "billing": "cost", "price": "800"}
    budget = admin.make_budget([photos], project_id=str(web.id), client_sees="money")
    spent(budget, "511.37", budget["lines"][0]["id"], billed=billed, vendor="Pixel Shop", markup="17.33")
    client = contact(bakery, handles_invoices=True)
    page = client.ok("get", f"budgets/{budget['id']}/")
    assert page["lines"][0]["money"] == {"agreed": "800.00", "used": f"{billed}.00"}
    # Extra hours are something else
    total = f"{max(800, billed)}.00"
    assert page["money"] == {"agreed": "800.00", "extra": "0.00", "expenses": over, "total": total}
    # On none of the lines
    spent(budget, "41.77", billed=50)
    page = client.ok("get", f"budgets/{budget['id']}/")
    assert float(page["money"]["total"]) == max(800, billed) + 50
    assert (page["money"]["extra"], float(page["money"]["expenses"])) == ("0.00", float(over) + 50)
    for secret in ("511.37", "41.77", "Pixel Shop", "17.33"):
        assert secret not in json.dumps(_pages(client, budget), default=str)
    assert "money" not in contact(bakery, name="Sam").ok("get", f"budgets/{budget['id']}/")


def test_ten_budgets_take_as_many_queries_as_one(admin, web, bakery, item, contact, july):
    july(client_sees="money")
    cleo = contact(bakery, handles_invoices=True)

    def count(path):
        with CaptureQueriesContext(connection) as queries:
            cleo.ok("get", path)
        return len(queries)

    one = count("budgets/")
    for _ in range(4):
        budget = admin.make_retainer([DESIGN, HOSTING], project_id=str(web.id), client_sees="money")
        _log(admin, item, budget["lines"][0]["id"], ("2026-07-05", 3))
    assert count("budgets/") == one


class TestNotes:
    """A note reaches the client when it was written on a line that shares them, and never otherwise."""

    @pytest.fixture
    def shared(self, admin, web, bakery, clock):
        clock("2026-12-10T08:00:00Z")
        fields = {"client_sees": "hours", "client_sees_notes": True}
        lines = [{**DESIGN, "unused": "end", "extra": "given_away"}, HOSTING]
        budget = admin.make_budget(lines, project_id=str(web.id), **fields)
        clock("2026-12-10T09:00:00Z")
        return budget

    def _notes(self, client, budget):
        rows = client.ok("get", f"budgets/{budget['id']}/time/")["results"]
        return {row["note"] for row in rows}

    def _line(self, budget, index=0):
        return budget["lines"][index]["id"]

    def test_written_while_the_budget_was_hidden(self, admin, item, shared, bakery, contact):
        cleo, path = contact(bakery), f"budgets/{shared['id']}/"
        admin.logged(item, note="First sketches", service_id=self._line(shared))
        admin.ok("patch", path, {"client_sees": "nothing"})
        admin.logged(item, note="Impossible to work with", service_id=self._line(shared))
        admin.ok("patch", path, {"client_sees": "hours"})
        assert self._notes(cleo, shared) == {"First sketches", ""}

    def test_placed_later(self, admin, item, shared, bakery, contact):
        entry = admin.logged(item, note="Fixing Marco's mistake", service_id=None)
        data = {"service_id": self._line(shared), "entry_ids": [entry["id"]]}
        admin.ok("post", f"budgets/{shared['id']}/unplaced/", data)
        cleo = contact(bakery)
        assert self._notes(cleo, shared) == {""}
        # Whoever saves the note again reads that the client can see it
        admin.ok("patch", f"time/entries/{entry['id']}/", {"note": "Fixing a mistake"})
        assert self._notes(cleo, shared) == {"Fixing a mistake"}

    def test_the_second_part_of_a_split(self, admin, item, shared, bakery, contact, clock):
        cleo, line = contact(bakery), shared["lines"][0]
        path = f"budgets/{shared['id']}/"
        shared = admin.ok("patch", f"{path}lines/{line['id']}/", {"version": 1, "when_used_up": "stop"})
        admin.ok("patch", path, {"client_sees_notes": False})
        entries = [
            admin.logged(item, minutes=20 * HOUR, date=day, note="Old private", service_id=line["id"])
            for day in ("2026-12-08", "2026-12-09")
        ]
        clock("2026-12-10T10:00:00Z")
        admin.ok("patch", path, {"client_sees_notes": True})
        clock("2026-12-10T11:00:00Z")
        admin.ok("patch", f"time/entries/{entries[0]['id']}/", {"minutes": 21 * HOUR, "split": True})
        rest = TimeEntry.objects.get(service=None)
        version = shared["lines"][0]["version"]
        admin.ok("patch", f"{path}lines/{line['id']}/", {"version": version, "quantity": "80"})
        admin.ok("post", f"{path}unplaced/", {"service_id": line["id"], "entry_ids": [str(rest.id)]})
        assert self._notes(cleo, shared) == {""}
        # One that was written for the client stays that way in both parts
        admin.ok("patch", f"{path}lines/{line['id']}/", {"version": version + 1, "quantity": "45"})
        admin.logged(item, minutes=6 * HOUR, note="Last sketches", service_id=line["id"], split=True)
        admin.ok("patch", f"{path}lines/{line['id']}/", {"version": version + 2, "quantity": "80"})
        rest = TimeEntry.objects.get(service=None)
        admin.ok("post", f"{path}unplaced/", {"service_id": line["id"], "entry_ids": [str(rest.id)]})
        rows = cleo.ok("get", f"{path}time/")["results"]
        assert [row["note"] for row in rows].count("Last sketches") == 2

    def test_on_a_line_that_bills_hours_later(self, admin, item, shared, bakery, contact):
        hosting = shared["lines"][1]
        admin.logged(item, note="They never read this", service_id=hosting["id"])
        change = {"version": 1, "billing": "hours", "unit": "hour", "quantity": "10", "is_confirmed": True}
        admin.ok("patch", f"budgets/{shared['id']}/lines/{hosting['id']}/", change)
        assert self._notes(contact(bakery), shared) == {""}


class TestAnotherClient:
    """A budget can go to another client. What was for the first one doesn't go along."""

    SHARED = {"client_sees": "hours", "client_sees_names": True, "client_sees_notes": True, "tells_client": True}

    @pytest.fixture
    def lumen(self, make_client, web):
        return make_client("Lumen", web, hourly_rate=90)

    def test_work_of_the_first_client_never_goes_along(self, admin, web, bakery, lumen, make_item, contact):
        budget = admin.make_budget([DESIGN], project_id=str(web.id), client_id=str(bakery.id), **self.SHARED)
        entry = admin.logged(make_item(web, bakery), minutes=90, note="Bakery's secret launch in May")
        assert entry["budget_id"] == budget["id"]
        path = f"budgets/{budget['id']}/"
        error, field = admin.refused("patch", path, {"client_id": str(lumen.id)})
        assert (error, field) == (
            "This budget has 1h 30m of work for Bakery. Make a new budget for Lumen, or take that time off first.",
            "client_id",
        )
        assert contact(lumen).ok("get", "budgets/")["total"] == 0
        admin.ok("patch", f"time/entries/{entry['id']}/", {"service_id": None})
        assert admin.ok("patch", path, {"client_id": str(lumen.id)})["client_name"] == "Lumen"

    def test_the_new_client_sees_nothing_until_someone_shares_it(self, admin, web, bakery, lumen, item, contact):
        budget = admin.make_budget([DESIGN], project_id=str(web.id), client_id=str(bakery.id), **self.SHARED)
        # In a project with two clients nobody said who this work is for
        entry = admin.logged(item, note="Bakery's secret launch in May", service_id=None)
        TimeEntry.objects.filter(pk=entry["id"]).update(service=budget["lines"][0]["id"], note_shared_with=bakery)
        dana, path = contact(lumen), f"budgets/{budget['id']}/"
        assert contact(bakery).ok("get", f"{path}time/")["results"][0]["note"] == "Bakery's secret launch in May"
        moved = admin.ok("patch", path, {"client_id": str(lumen.id)})
        assert {name: moved[name] for name in self.SHARED} == {
            **{"client_sees": "nothing", "client_sees_names": False, "client_sees_notes": False},
            "tells_client": False,
        }
        assert dana.call("get", f"{path}time/").status_code == 404
        # Saying it again in the same change counts, and the note was still for the other one
        moved = admin.ok("patch", path, {"client_id": str(bakery.id), **self.SHARED})
        assert moved["client_sees"] == "hours"
        admin.ok("patch", path, {"client_id": str(lumen.id), **self.SHARED})
        assert "secret" not in json.dumps(_pages(dana, budget), default=str)
