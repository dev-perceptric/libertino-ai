# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Which line time lands on, what the client is billed, and what time is worth."""

from decimal import Decimal

import pytest
from django.db import connection
from django.test.utils import CaptureQueriesContext

from plane.db.models import Budget, ClientWorkItem, TimeEntry
from plane.tests.contract.app.budget.conftest import BASE, HOUR

pytestmark = [pytest.mark.contract, pytest.mark.django_db]

DESIGN = {"name": "Design", "quantity": "40", "price": "100"}
WRITING = {"name": "Writing", "quantity": "10", "price": "60"}
MONTH = "start=2026-12-01&end=2026-12-31"


def _ids(budget):
    return [line["id"] for line in budget["lines"]]


def _line_path(item, date=None):
    return f"projects/{item.project_id}/issues/{item.id}/line/" + (f"?date={date}" if date else "")


class TestFindingTheLine:
    def test_the_only_open_line(self, admin, web, item):
        assert admin.logged(item)["service_id"] is None
        budget = admin.make_budget([DESIGN], project_id=str(web.id))
        entry = admin.logged(item)
        assert (entry["service_id"], entry["line_name"], entry["budget_name"]) == (*_ids(budget), "Design", "Website")

    def test_the_line_of_the_work_item_comes_first_and_sub_items_follow(self, admin, web, item, make_item):
        design, writing = _ids(admin.make_budget([DESIGN, WRITING], project_id=str(web.id)))
        child = make_item(web, parent=make_item(web, parent=item))
        assert admin.logged(child)["service_id"] is None

        answer = admin.ok("put", _line_path(item), {"service_id": writing})
        assert (answer["line"]["name"], answer["line"]["is_inherited"]) == ("Writing", False)
        assert admin.ok("get", _line_path(child))["line"]["is_inherited"] is True
        assert [admin.logged(row)["service_id"] for row in (item, child)] == [writing, writing]

        # Its own line wins from the one of its parent
        admin.ok("put", _line_path(child), {"service_id": design})
        assert [admin.logged(row)["service_id"] for row in (item, child)] == [writing, design]
        admin.ok("put", _line_path(child), {"service_id": None})
        assert admin.logged(child)["service_id"] == writing

    def test_the_last_line_this_person_used_here(self, admin, web, item, person):
        design, writing = _ids(admin.make_budget([DESIGN, WRITING], project_id=str(web.id)))
        omar = person(projects=[web])
        assert admin.logged(item)["service_id"] is None
        assert admin.logged(item, service_id=writing)["service_id"] == writing
        assert admin.logged(item)["service_id"] == writing
        assert omar.logged(item)["service_id"] is None

        answer = admin.ok("get", _line_path(item, "2026-12-10"))
        assert answer["picked_id"] == writing
        assert [(line["name"], line["left_minutes"]) for line in answer["lines"]] == [
            ("Design", 40 * HOUR),
            ("Writing", 8 * HOUR),
        ]

    def test_only_active_budgets_and_days_inside_their_dates(self, admin, web, item):
        dates = {"starts_on": "2026-12-05", "ends_on": "2026-12-20"}
        line_id = _ids(admin.make_budget([DESIGN], project_id=str(web.id), **dates))[0]
        landed = {day: admin.logged(item, date=f"2026-12-{day}")["service_id"] for day in ("04", "05")}
        assert landed == {"04": None, "05": line_id}
        # Today is before its last day, wherever these tests run
        assert admin.ok("get", _line_path(item, "2026-12-20"))["picked_id"] == line_id
        assert admin.ok("get", _line_path(item, "2026-12-21"))["picked_id"] is None

    def test_time_follows_its_date(self, admin, web, item):
        dates = {"starts_on": "2026-12-05"}
        first = _ids(admin.make_budget([DESIGN], project_id=str(web.id), ends_on="2026-12-04"))[0]
        second = _ids(admin.make_budget([DESIGN], project_id=str(web.id), **dates))[0]
        entry = admin.logged(item, date="2026-12-04")
        assert entry["service_id"] == first
        admin.ok("patch", f"time/entries/{entry['id']}/", {"date": "2026-12-06"})
        assert str(TimeEntry.objects.get().service_id) == second

    def test_a_choice_by_hand_wins(self, admin, web, item):
        design, writing = _ids(admin.make_budget([DESIGN, WRITING], project_id=str(web.id)))
        admin.ok("put", _line_path(item), {"service_id": writing})
        entry = admin.logged(item, service_id=design)
        assert entry["service_id"] == design
        assert admin.logged(item, service_id=None)["service_id"] is None
        # Another note doesn't move it
        admin.ok("patch", f"time/entries/{entry['id']}/", {"note": "Icons"})
        assert str(TimeEntry.objects.get(pk=entry["id"]).service_id) == design

    def test_the_timer_finds_it_too(self, admin, web, item):
        line_id = _ids(admin.make_budget([DESIGN], project_id=str(web.id)))[0]
        admin.ok("post", "timer/", {"issue_id": str(item.id), "project_id": str(web.id)})
        admin.ok("post", "timer/stop/", {"minutes": 30, "date": "2026-12-10"})
        assert str(TimeEntry.objects.get().service_id) == line_id

    def test_the_lines_to_pick_from_take_as_many_queries_as_one(self, admin, web, item):
        def count():
            with CaptureQueriesContext(connection) as queries:
                assert len(admin.ok("get", _line_path(item, "2026-12-10"))["lines"]) == Budget.objects.count()
            return len(queries)

        admin.make_budget([DESIGN], project_id=str(web.id))
        few = count()
        for _ in range(4):
            admin.make_budget([DESIGN], project_id=str(web.id))
        # With more than one line it also looks for the last one this person used
        assert count() <= few + 1

    def test_a_budget_says_whether_time_finds_it_by_itself(self, admin, web, item, make_client):
        one = admin.make_budget([DESIGN], project_id=str(web.id))
        assert one["gets_time_by_itself"] is True
        assert admin.logged(item)["budget_id"] == one["id"]
        # With a second line or budget, or another client in the project, someone has to pick
        line = admin.ok("post", f"budgets/{one['id']}/lines/", {"lines": [DESIGN]})["lines"][1]
        assert admin.budget(one)["gets_time_by_itself"] is False
        admin.ok("delete", f"budgets/{one['id']}/lines/{line['id']}/")
        assert admin.budget(one)["gets_time_by_itself"] is True
        other = admin.make_budget([DESIGN], project_id=str(web.id))
        assert (other["gets_time_by_itself"], admin.budget(one)["gets_time_by_itself"]) == (False, False)
        admin.ok("patch", f"budgets/{other['id']}/", {"project_id": None})
        # That one can be picked by hand, and time goes to the one in the project
        assert admin.budget(other)["gets_time_by_itself"] is False
        assert admin.budget(one)["gets_time_by_itself"] is True
        make_client("Second", web)
        assert admin.budget(one)["gets_time_by_itself"] is False

    def test_a_long_list_comes_in_parts(self, admin, web, item):
        budget = admin.make_budget([DESIGN], project_id=str(web.id))
        line_id = budget["lines"][0]["id"]
        TimeEntry.objects.bulk_create(
            [
                TimeEntry(
                    **{"workspace": web.workspace, "project": web, "issue": item, "user": admin.user},
                    **{"service_id": service_id, "date": "2026-12-01", "minutes": 1, "billable_minutes": 1},
                    **{"work_item": "WEB-1 Home", "is_billable": True},
                )
                for service_id in (line_id, None)
                for _ in range(201)
            ]
        )
        for page in ("time", "unplaced"):
            url = f"budgets/{budget['id']}/{page}/"
            first = admin.ok("get", f"{url}?limit=200")
            rest = admin.ok("get", f"{url}?limit=200&offset=200")
            assert (first["total"], len(first["entries"]), len(rest["entries"])) == (201, 200, 1)
            assert len({entry["id"] for entry in first["entries"] + rest["entries"]}) == 201

    def test_a_line_says_which_budget_it_is_on(self, admin, web, item):
        for _ in range(2):
            admin.make_budget([DESIGN], project_id=str(web.id))
        lines = admin.ok("get", _line_path(item))["lines"]
        assert [(line["budget_name"], line["budget_number"]) for line in lines] == [
            ("Website", "BUD-0001"),
            ("Website", "BUD-0002"),
        ]


class TestTwoClientsInOneProject:
    @pytest.fixture
    def coffee(self, make_client, web, bakery):
        return make_client("Coffee", web, hourly_rate=50)

    def test_work_never_lands_on_a_line_of_the_other_client(self, admin, web, bakery, coffee, make_item):
        for_bakery, for_coffee = (
            admin.make_budget([DESIGN], project_id=str(web.id), client_id=str(client.id)) for client in (bakery, coffee)
        )
        items = [make_item(web, client) for client in (bakery, coffee, None)]
        # Nobody said who the last one is for
        expected = [*_ids(for_bakery), *_ids(for_coffee), None]
        assert [admin.logged(item)["service_id"] for item in items] == expected

        for path, data in (("time", {"minutes": 5, "date": "2026-12-10"}), ("line", {})):
            method = "post" if path == "time" else "put"
            for item in items[1:]:
                url = f"projects/{web.id}/issues/{item.id}/{path}/"
                answer = admin.call(method, url, {**data, "service_id": _ids(for_bakery)[0]})
                assert (answer.status_code, answer.data["field"]) == (400, "service_id")

    def test_each_budget_only_offers_time_for_its_own_client(self, admin, web, bakery, coffee, make_item):
        for client, minutes in ((bakery, 10), (coffee, 20), (None, 30)):
            admin.logged(make_item(web, client), minutes=minutes)
        budget = admin.make_budget([DESIGN], project_id=str(web.id), client_id=str(coffee.id))
        assert budget["unplaced_minutes"] == 20
        ids = [str(entry.id) for entry in TimeEntry.objects.all()]
        placed = admin.ok(
            "post", f"budgets/{budget['id']}/unplaced/", {"service_id": _ids(budget)[0], "entry_ids": ids}
        )
        # The others stay where they are, whatever was asked
        assert (placed["worked_minutes"], placed["unplaced_minutes"]) == (20, 0)

    def test_time_moves_along_when_the_budget_changes_hands(self, admin, web, bakery, coffee, make_item):
        budget = admin.make_budget([DESIGN], project_id=str(web.id), client_id=str(bakery.id))
        item = make_item(web, bakery)
        admin.logged(item, minutes=60)
        path = f"budgets/{budget['id']}/"
        # It's known to be work for the first client
        assert admin.refused("patch", path, {"client_id": str(coffee.id)})[1] == "client_id"
        # Nobody said who it's for, like work from before the project had a second client
        ClientWorkItem.objects.filter(issue=item).delete()
        admin.ok("patch", path, {"client_id": str(coffee.id)})
        report = admin.ok("get", f"time/?{MONTH}")
        assert [(row["client_id"], row["minutes"]) for row in report["rows"]] == [(str(coffee.id), 60)]


class TestPlacingTime:
    def test_many_at_once_and_only_what_fits(self, admin, web, item):
        for date in ("2026-12-01", "2026-12-08", "2026-12-09"):
            admin.logged(item, date=date)
        budget = admin.make_budget([DESIGN, WRITING], project_id=str(web.id), starts_on="2026-12-05")
        url = f"budgets/{budget['id']}/unplaced/"
        assert budget["unplaced_minutes"] == 120
        waiting = admin.ok("get", url)
        assert (waiting["total"], [entry["date"].day for entry in waiting["entries"]]) == (2, [9, 8])
        everything = [str(entry.id) for entry in TimeEntry.objects.all()]
        budget = admin.ok("post", url, {"service_id": _ids(budget)[1], "entry_ids": everything})
        assert (budget["lines"][1]["used"], budget["unplaced_minutes"]) == ("120.00", 0)
        assert admin.ok("get", f"budgets/{budget['id']}/time/")["total"] == 2


class TestBilledHours:
    def test_other_hours_than_were_worked(self, admin, web, item):
        budget = admin.make_budget([DESIGN], project_id=str(web.id))
        entry = admin.logged(item, minutes=120, billable_minutes=90)
        assert (entry["minutes"], entry["billable_minutes"]) == (120, 90)
        assert (admin.budget(budget)["used"], admin.budget(budget)["worked_minutes"]) == ("150.00", 120)
        url = f"time/entries/{entry['id']}/"
        # They stay what someone chose, and follow the hours when nobody chose
        for change, billed in [
            ({"minutes": 100}, 90),
            ({"is_billable": False}, 0),
            ({"minutes": 80}, 0),
            ({"is_billable": True}, 80),
            ({"minutes": 60}, 60),
        ]:
            admin.ok("patch", url, change)
            saved = TimeEntry.objects.get()
            assert (saved.billable_minutes, saved.is_billable) == (billed, billed > 0)

    def test_only_with_money_or_as_the_projects_admin(self, admin, web, item, person):
        plain, lead, owner = (
            person(projects=[web]),
            person(projects=[web], project_role=20),
            person(money="own", projects=[web]),
        )
        assert plain.log(item, minutes=60, billable_minutes=30).status_code == 403
        assert plain.log(item, minutes=60, is_billable=False).status_code == 201
        assert plain.log(item, minutes=60, billable_minutes=60).status_code == 201
        assert [who.log(item, minutes=60, billable_minutes=30).status_code for who in (lead, owner)] == [201, 201]
        can_bill = [who.ok("get", _line_path(item))["can_bill"] for who in (plain, lead, owner)]
        assert can_bill == [False, True, True]
        entry = plain.logged(item)
        assert entry["can_bill"] is False
        assert lead.logged(item)["can_bill"] is True

        # Changing the hours doesn't undo what the admin chose
        admin.ok("patch", f"time/entries/{entry['id']}/", {"billable_minutes": 20})
        plain.ok("patch", f"time/entries/{entry['id']}/", {"minutes": 50})
        assert TimeEntry.objects.get(pk=entry["id"]).billable_minutes == 20


class TestWorth:
    def test_thirds_of_hours_add_up_everywhere(self, admin, web, item):
        budget = admin.make_budget([DESIGN], project_id=str(web.id))
        for date in ("2026-12-08", "2026-12-09", "2026-12-10"):
            admin.logged(item, minutes=20, date=date)
        assert admin.budget(budget)["used"] == "100.00"
        for path in (f"budgets/{budget['id']}/time/", f"time/entries/?{MONTH}"):
            amounts = [entry["worth"]["amount"] for entry in admin.ok("get", path)["entries"]]
            assert amounts == ["33.34", "33.33", "33.33"]
        assert admin.ok("get", f"time/?{MONTH}")["rows"][0]["worth"] == [{"currency": "USD", "amount": "100.00"}]
        # Part of a line is worth its own part
        assert admin.ok("get", "time/?start=2026-12-09&end=2026-12-09")["rows"][0]["worth"][0]["amount"] == "33.33"

    def test_without_a_line_an_hour_is_worth_the_clients_rate(self, admin, item):
        for _ in range(3):
            admin.logged(item, minutes=20)
        assert admin.ok("get", f"time/?{MONTH}")["rows"][0]["worth"] == [{"currency": "USD", "amount": "90.00"}]

    def test_an_entry_without_a_line_is_rounded_on_its_own(self, admin, item, bakery):
        bakery.hourly_rate = 110
        bakery.save()
        older = admin.logged(item, minutes=200)
        newer = admin.logged(item, minutes=120)
        assert (newer["worth"]["amount"], older["worth"]["amount"]) == ("220.00", "366.67")
        # However it's grouped, it's the sum of the entries
        assert admin.ok("get", f"time/?{MONTH}")["rows"][0]["worth"][0]["amount"] == "586.67"

    def test_every_page_counts_with_the_readers_own_day(self, admin, web, item):
        fixed = {"name": "Building", "billing": "fixed", "unit": "piece", "quantity": "1", "price": "3000"}
        dates = {"starts_on": "2026-12-05", "ends_on": "2027-01-03"}
        budget = admin.make_budget([fixed], project_id=str(web.id), **dates)
        entry = admin.logged(item)
        # Eleven days in
        assert (admin.budget(budget)["earned"], entry["worth"]["amount"]) == ("1100.00", "1100.00")
        assert admin.ok("get", f"time/entries/?{MONTH}")["entries"][0]["worth"]["amount"] == "1100.00"
        assert admin.ok("get", f"time/?{MONTH}")["rows"][0]["worth"][0]["amount"] == "1100.00"
        time = admin.ok("get", f"projects/{web.id}/issues/{item.id}/time/")
        assert time["entries"][0]["worth"]["amount"] == "1100.00"
        assert admin.get(f"{BASE}/time/?{MONTH}&today=soon").status_code == 400

    def test_currencies_stay_apart(self, admin, web, item, make_project, make_client, make_item):
        shop = make_project("SHP")
        make_client("Fleurs", shop, currency="EUR", hourly_rate=80)
        admin.logged(item)
        admin.logged(make_item(shop))
        rows = admin.ok("get", f"time/?{MONTH}")["rows"]
        assert sorted((row["worth"][0]["currency"], row["worth"][0]["amount"]) for row in rows) == [
            ("EUR", "80.00"),
            ("USD", "90.00"),
        ]
        chart = admin.ok("get", "dashboards/chart/?measure=worth&split=client")
        assert (chart["total"], chart["others"]) == (90.0, [{"currency": "EUR", "amount": "80.00"}])

    def test_work_that_is_included_is_worth_nothing(self, admin, web, item):
        budget = admin.make_budget([{"name": "Calls", "billing": "not_billed"}], project_id=str(web.id))
        admin.logged(item)
        row = admin.ok("get", f"time/?{MONTH}")["rows"][0]
        assert (row["minutes"], row["billable_minutes"], row["worth"]) == (60, 0, [])
        assert (admin.budget(budget)["worked_minutes"], admin.budget(budget)["used"]) == (60, "0.00")
        assert Decimal(admin.budget(budget)["total"]) == 0
        # The entries say the same as the total above them, and still know what someone ticked
        entry = admin.ok("get", f"time/entries/?{MONTH}")["entries"][0]
        assert (entry["billed_minutes"], entry["billable_minutes"], entry["is_billable"]) == (0, 60, True)

    def test_only_time_for_a_client_is_billed(self, admin, item, make_project, make_item):
        admin.logged(make_item(make_project("OPS")), minutes=30)
        assert admin.logged(item, minutes=60, billable_minutes=45)["billed_minutes"] == 45
        entries = admin.ok("get", f"time/entries/?{MONTH}")["entries"]
        rows = admin.ok("get", f"time/?{MONTH}")["rows"]
        assert sorted(entry["billed_minutes"] for entry in entries) == [0, 45]
        assert sum(row["billable_minutes"] for row in rows) == 45
