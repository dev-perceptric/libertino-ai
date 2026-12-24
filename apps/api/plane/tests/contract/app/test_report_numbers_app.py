# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""The numbers in a report: the same as elsewhere in the app, and the same as the list behind them."""

import re
from dataclasses import replace
from datetime import date, datetime, timedelta, timezone

import pytest
from django.utils import timezone as django_timezone

from plane.db.models import IssueLabel, Label, ProjectUpdate, TimeEntry
from plane.tests.contract.app.report_fixtures import *  # noqa: F403
from plane.tests.contract.app.report_fixtures import (
    TODAY,
    ask_for_review,
    give_to_client,
    log_time,
    make_company,
    make_issue,
    make_member,
    make_project_in,
    make_workspace,
)
from plane.tests.factories import ProjectMemberFactory, UserFactory
from plane.utils.reporting.catalog import SOURCES
from plane.utils.reporting.definition import clean_definition
from plane.utils.reporting.periods import ReportError
from plane.utils.reporting.query import Reader, ReportRun, all_rows, count_rows, report_records, run_report
from plane.utils.reporting.words import WORDS

pytestmark = [pytest.mark.contract, pytest.mark.django_db]


def _define(source, columns, groups=(), filters=(), **kwargs):
    now = source == "work_items" and "date" not in kwargs
    return {
        "source": source,
        "date": "" if now else "date",
        "period": {} if now else {"key": "this_month"},
        "filters": [dict(zip(("field", "op", "value"), row)) for row in filters],
        "groups": list(groups),
        "columns": list(columns),
        "sort": {},
        "chart": {},
        **kwargs,
    }


def _run(definition, user, ws, **kwargs):
    reader = Reader(user, ws, TODAY, kwargs.pop("week_start", 1))
    return run_report(clean_definition(definition, reader), reader, limit=200, **kwargs)


def _by_name(answer, column, level=1):
    return {tuple(row["names"])[-1]: row["values"][column] for row in answer["rows"] if row["level"] == level}


def _numbers(definition, user, ws, **kwargs):
    """One number, by the name of the only group."""
    return _by_name(_run(definition, user, ws, **kwargs), definition["columns"][0])


def _utc(*args):
    return datetime(*args, tzinfo=timezone.utc)


@pytest.fixture
def agency(ws, tess, omar, web, shop, riverside, harbor):
    """A bit of everything: shared and own work, two clients in one project, labels, late work, deleted work."""
    both = make_project_in(ws, "BOTH", tess, project_lead=omar)
    own = make_project_in(ws, "OWN", tess)
    # Nobody is on this one
    far = make_project_in(ws, "FAR")
    for company in (riverside, harbor):
        company.company_projects.create(project=both)
    ProjectUpdate.objects.create(project=web, author=tess, health="on_track", text="Fine")
    ProjectUpdate.objects.create(project=shop, author=tess, health="at_risk", text="Hm")

    design = make_issue(web, "started", due=date(2026, 12, 20), people=[tess, omar], labels=["Design", "Rush"])
    copy = make_issue(web, due=date(2026, 12, 30), people=[omar], labels=["Copy"], priority="high", name="Copy")
    done = make_issue(web, "completed", done=_utc(2026, 12, 3, 9), people=[omar], labels=["Design"], name="Logo")
    earlier = make_issue(web, "completed", done=_utc(2026, 11, 12, 9), people=[tess], name="Fonts")
    cart = make_issue(shop, "started", people=[tess], labels=["Design"], name="Cart", priority="urgent")
    closed = make_issue(shop, "cancelled", due=date(2026, 12, 1), name="Popup")
    shared = make_issue(both, people=[omar], name="Shared")
    given = make_issue(both, due=date(2026, 12, 1), name="Given")
    inside = make_issue(own, "completed", done=_utc(2026, 12, 14, 9), name="Taxes", people=[tess])
    hidden = make_issue(far, due=date(2026, 12, 1), name="Far")
    ask_for_review(design, riverside)
    # In Riverside's project, and still for Harbor
    ask_for_review(copy, harbor)
    give_to_client(given, harbor, is_shared=False)

    log_time(design, tess, 90, note="First sketch")
    log_time(design, omar, 45, day=date(2026, 12, 1), billable=False)
    log_time(design, omar, 30, day=date(2026, 11, 30))
    log_time(copy, omar, 61, day=date(2026, 12, 8))
    log_time(done, omar, 20, day=date(2026, 12, 2))
    log_time(earlier, tess, 15, day=date(2026, 11, 11))
    log_time(cart, tess, 50, day=date(2026, 12, 7))
    log_time(closed, tess, 10, day=date(2026, 12, 7), billable=False)
    log_time(shared, omar, 35, day=date(2026, 12, 9))
    log_time(given, tess, 25, day=date(2026, 12, 10))
    log_time(inside, tess, 5, day=date(2026, 12, 11))
    log_time(hidden, omar, 70, day=date(2026, 12, 15))
    gone = make_issue(web, name="Gone", labels=["Copy"])
    log_time(gone, tess, 12, day=date(2026, 12, 16))
    gone.delete()
    return ws


class TestSameAsElsewhere:
    def test_client_rule_matches_the_time_page(self, agency, admin, member, tess, omar):
        """The rule for whose hours these are lives in two places. This keeps them the same."""
        for client, user in ((admin, tess), (member, omar)):
            query = {"start": "2026-12-01", "end": "2026-12-31"}
            page = client.get("/api/workspaces/northside/time/", query).json()
            expected = {}
            for row in page["rows"]:
                totals = expected.setdefault(row["client_id"], [0, 0])
                totals[0] += row["minutes"]
                totals[1] += row["billable_minutes"]
            answer = _run(_define("hours", ["minutes", "billable_minutes"], ["client"]), user, agency)
            assert {row["keys"][0]: list(row["values"].values()) for row in answer["rows"]} == expected
            assert len(expected) >= 2

    @pytest.mark.parametrize("split", ["", "client", "person", "project"])
    @pytest.mark.parametrize("measure", ["open", "waiting", "late", "done", "hours"])
    def test_same_numbers_as_the_dashboard(self, agency, admin, member, tess, omar, measure, split):
        columns = {"hours": "minutes"}.get(measure, f"{measure}_count")
        if measure == "hours":
            definition = _define("hours", [columns], [split] if split else [])
        elif measure == "done":
            period = {"date": "completed_at", "period": {"key": "this_month"}}
            definition = _define("work_items", [columns], [split] if split else [], **period)
        else:
            definition = _define("work_items", [columns], [split] if split else [])
        for client, user in ((admin, tess), (member, omar)):
            query = {"measure": measure, "split": split, "today": TODAY.isoformat()}
            chart = client.get("/api/workspaces/northside/dashboards/chart/", query).json()
            answer = _run(definition, user, agency)
            assert answer["totals"][columns] == chart["total"]
            if split:
                rows = {row["keys"][0]: row["values"][columns] for row in answer["rows"] if row["values"][columns]}
                assert rows == {row["key"]: row["value"] for row in chart["rows"]}


class TestTotals:
    def test_levels_and_totals(self, agency, tess):
        definition = _define(
            "hours", ["minutes", "entries"], ["client", "month"], period={"key": "last_90_days"}, date="date"
        )
        answer = _run(definition, tess, agency)
        rows = [(row["level"], row["names"][0], row["keys"][1:], row["values"]["minutes"]) for row in answer["rows"]]
        assert rows == [
            (1, "Riverside", [], 212),
            (2, "Riverside", ["2026-11-01"], 45),
            (2, "Riverside", ["2026-12-01"], 167),
            (1, "Harbor", [], 146),
            (2, "Harbor", ["2026-12-01"], 146),
            (1, None, [], 110),
            (2, None, ["2026-12-01"], 110),
        ]
        assert answer["totals"] == {"minutes": 468, "entries": 13}
        assert answer["total"] == 7 and answer["adds_up"]
        assert answer["period"] == {"start": "2026-09-24", "end": "2026-12-22"}

    def test_pages(self, agency, tess):
        reader = Reader(tess, agency, TODAY, 1)
        definition = clean_definition(_define("hours", ["minutes"], ["client", "person"]), reader)
        everything = run_report(definition, reader, limit=200)
        pages = [run_report(definition, reader, limit=2, offset=offset) for offset in range(0, 10, 2)]
        assert [row for page in pages for row in page["rows"]] == everything["rows"]
        assert {page["total"] for page in pages} == {len(everything["rows"])}

    def test_shares_are_totals_divided_by_totals(self, ws, tess, web, shop, riverside, harbor):
        log_time(make_issue(web), tess, 60)
        log_time(make_issue(shop), tess, 180, billable=False)
        answer = _run(_define("hours", ["billable_share"], ["client"]), tess, ws)
        assert _by_name(answer, "billable_share") == {"Riverside": 1, "Harbor": 0}
        assert answer["totals"] == {"billable_share": 0.25}

    def test_a_share_of_nothing_is_empty(self, ws, tess):
        assert _run(_define("hours", ["billable_share", "minutes"]), tess, ws)["totals"] == {
            "billable_share": None,
            "minutes": 0,
        }

    def test_shared_work_counts_once_in_the_total(self, ws, tess, omar, web):
        make_issue(web, people=[tess, omar])
        answer = _run(_define("work_items", ["open_count"], ["person"]), tess, ws)
        assert _by_name(answer, "open_count") == {"Tess Hill": 1, "Omar Reyes": 1}
        assert answer["totals"] == {"open_count": 1} and answer["adds_up"] is False

    def test_labels_with_the_same_name_are_one_row(self, ws, tess, web, shop):
        issue = make_issue(web, labels=["Design"])
        make_issue(shop, labels=["Design"])
        log_time(issue, tess, 60)
        # The workspace has a label with this name too, and it's on the same work item. So is a deleted one
        for label in (
            Label.objects.create(name="Design", workspace=ws),
            Label.objects.create(name="Old", workspace=ws, project=web, deleted_at=django_timezone.now()),
        ):
            IssueLabel.objects.create(issue=issue, label=label, project=web, workspace=ws)
        assert _numbers(_define("work_items", ["work_items"], ["label"]), tess, ws) == {"Design": 2}
        assert _numbers(_define("hours", ["minutes"], ["label"]), tess, ws) == {"Design": 60}
        plain = _run(_define("work_items", ["label"]), tess, ws)
        assert [row["values"]["label"] for row in plain["rows"]] == [["Design"], ["Design"]]

    def test_hours_of_deleted_work_items_stay(self, agency, tess):
        answer = _run(_define("hours", ["minutes"], ["work_item"]), tess, agency)
        [gone] = [row for row in answer["rows"] if (row["names"][0] or "").endswith("Gone")]
        assert gone["values"]["minutes"] == 12 and gone["names"] == gone["keys"]
        reader = Reader(tess, agency, TODAY, 1)
        records = report_records(_define("hours", ["minutes"], ["work_item"]), reader, gone["keys"], "minutes")
        assert records["value"] == 12
        assert records["results"][0]["url"] is None and records["results"][0]["work_item"] == gone["names"][0]

    def test_time_without_a_work_item(self, ws, tess, web):
        for minutes, note in ((30, "Kick-off call"), (15, "")):
            fields = {"project": web, "user": tess, "date": TODAY, "minutes": minutes, "note": note}
            TimeEntry.objects.create(**fields)
        grouped = _define("hours", ["minutes"], ["work_item"])
        answer = _run(grouped, tess, ws)
        [row] = [row for row in answer["rows"] if row["level"] == 1]
        # The page and files have their own word for it
        assert (row["names"], row["values"]["minutes"], WORDS["none.work_item"]) == ([None], 45, "No work item")
        records = report_records(grouped, Reader(tess, ws, TODAY, 1), row["keys"], "minutes")
        assert sorted(record["work_item"] for record in records["results"]) == ["", "Kick-off call"]
        listed = _run(_define("hours", ["work_item", "minutes"]), tess, ws)
        assert {row["values"]["work_item"]: row["values"]["minutes"] for row in listed["rows"]} == {
            "Kick-off call": 30,
            "": 15,
        }


class TestPeriods:
    def test_the_period_limits_every_number_but_those_about_now(self, agency, tess):
        columns = ["project", "minutes", "done_count", "open_count"]
        for period, minutes, done in (("this_month", 228, 1), ("last_month", 45, 1), ("last_year", 0, 0)):
            answer = _run(_define("projects", columns, period={"key": period}), tess, agency)
            [web] = [row for row in answer["rows"] if row["values"]["project"] == "Project WEB"]
            assert web["values"] == {
                "project": "Project WEB",
                "minutes": minutes,
                "done_count": done,
                "open_count": 2,
            }

    def test_weeks_start_on_the_readers_day(self, ws, tess, web):
        issue = make_issue(web)
        # A Saturday, a Sunday and a Monday
        for day in (19, 20, 21):
            log_time(issue, tess, 60, day=date(2026, 12, day))
        definition = _define("hours", ["minutes"], ["week"])
        for week_start, expected in {
            1: {"2026-12-14": 120, "2026-12-21": 60},
            0: {"2026-12-13": 60, "2026-12-20": 120},
            6: {"2026-12-19": 180},
        }.items():
            answer = _run(definition, tess, ws, week_start=week_start)
            assert {row["keys"][0]: row["values"]["minutes"] for row in answer["rows"]} == expected

    @pytest.mark.parametrize(
        "group,key",
        [("day", "2026-12-22"), ("month", "2026-12-01"), ("quarter", "2026-10-01"), ("year", "2026-01-01")],
    )
    def test_time_groups(self, ws, tess, web, group, key):
        log_time(make_issue(web), tess, 60)
        answer = _run(_define("hours", ["minutes"], [group]), tess, ws)
        assert [(row["keys"], row["names"]) for row in answer["rows"]] == [([key], [None])]

    def test_finished_follows_the_readers_timezone(self, ws, tess, web):
        # Still November 30 in New York
        make_issue(web, "completed", done=_utc(2026, 12, 1, 3))
        definition = _define("work_items", ["done_count"], ["day"], date="completed_at", period={"key": "last_90_days"})
        with django_timezone.override("America/New_York"):
            assert [row["keys"] for row in _run(definition, tess, ws)["rows"]] == [["2026-11-30"]]
            this_month = {**definition, "period": {"key": "this_month"}}
            assert _run(this_month, tess, ws)["rows"] == []
        assert [row["keys"] for row in _run(definition, tess, ws)["rows"]] == [["2026-12-01"]]

    def test_work_items_by_the_date_that_was_picked(self, ws, tess, web):
        make_issue(web, due=date(2026, 12, 28), start_date=date(2026, 11, 3), created=_utc(2026, 10, 5, 9))
        for field, month in {"due_date": "12", "start_date": "11", "created_at": "10"}.items():
            definition = _define("work_items", ["work_items"], ["month"], date=field, period={"key": "this_year"})
            assert [row["keys"] for row in _run(definition, tess, ws)["rows"]] == [[f"2026-{month}-01"]]

    def test_compare(self, agency, tess):
        chart = {"kind": "bars", "column": "minutes"}
        answer = _run(_define("hours", ["minutes"], ["client"], chart=chart), tess, agency, compare="previous")
        compare = answer["compare"]
        assert (compare["start"], compare["end"], compare["total"]) == ("2026-11-01", "2026-11-22", 15)
        assert [(row["name"], row["value"]) for row in compare["rows"]] == [("Riverside", 15)]
        assert _run(_define("work_items", ["open_count"]), tess, agency, compare="previous")["compare"] is None

    def test_due_dates_are_compared_with_whole_periods(self, ws, tess, web):
        make_issue(web, due=date(2026, 11, 28))
        chart = {"kind": "number", "column": "work_items"}
        definition = _define("work_items", ["work_items"], date="due_date", period={"key": "this_month"}, chart=chart)
        assert _run(definition, tess, ws, compare="previous")["compare"]["total"] == 1


class TestFilters:
    @pytest.mark.parametrize(
        "row,names",
        [
            (("client", "is", ["Riverside"]), {"Homepage", "Logo"}),
            (("client", "is", ["Riverside", None]), {"Homepage", "Logo", "Taxes", "Shared"}),
            (("client", "is_not", ["Harbor"]), {"Homepage", "Logo", "Taxes", "Shared"}),
            (("client", "is_not", ["Harbor", None]), {"Homepage", "Logo"}),
            (("person", "is", ["Omar Reyes"]), {"Homepage", "Copy", "Logo", "Shared"}),
            (("person", "is", [None]), {"Popup", "Given"}),
            (("person", "is", ["Tess Hill", None]), {"Homepage", "Cart", "Taxes", "Popup", "Given"}),
            (("person", "is_not", ["Omar Reyes"]), {"Cart", "Taxes", "Popup", "Given"}),
            (("person", "is_not", ["Omar Reyes", None]), {"Cart", "Taxes"}),
            (("label", "is", ["Design"]), {"Homepage", "Logo", "Cart"}),
            (("label", "is", ["Design", None]), {"Homepage", "Logo", "Cart", "Taxes", "Popup", "Shared", "Given"}),
            (("label", "is_not", ["Design", None]), {"Copy"}),
            (("work_item", "contains", "OP-1"), {"Cart"}),
            (("work_item", "contains", "%"), set()),
            (("priority", "is", ["high", "urgent"]), {"Copy", "Cart"}),
            (("state_group", "is_not", ["completed", "cancelled"]), {"Homepage", "Copy", "Cart", "Shared", "Given"}),
            (("state", "is", ["cancelled"]), {"Popup"}),
            (("due_date", "more", "2026-12-20"), {"Copy"}),
            (("due_date", "less", "2026-12-20"), {"Popup", "Given"}),
            (("due_date", "empty", None), {"Logo", "Taxes", "Cart", "Shared"}),
            (("due_date", "not_empty", None), {"Homepage", "Copy", "Popup", "Given"}),
            (("is_late", "is", True), {"Homepage", "Given"}),
            (("is_shared", "is", True), {"Homepage", "Copy"}),
            (("is_shared", "is", False), {"Logo", "Taxes", "Cart", "Popup", "Shared", "Given"}),
        ],
    )
    def test_work_items(self, agency, tess, omar, riverside, harbor, row, names):
        ids = {"Riverside": riverside.id, "Harbor": harbor.id, "Omar Reyes": omar.id, "Tess Hill": tess.id}
        field, op, value = row
        if field in ("client", "person"):
            value = [str(ids[name]) if name else None for name in value]
        # Two of them were finished in another month, so look at all of time
        answer = _run(_define("work_items", ["work_item"], filters=[(field, op, value)]), tess, agency)
        found = {item["values"]["work_item"].split(" ", 1)[1] for item in answer["rows"]} - {"Fonts"}
        assert found == names
        assert answer["total"] == len(answer["rows"])

    @pytest.mark.parametrize(
        "row,minutes",
        [
            (("is_billable", "is", True), 90 + 61 + 20 + 50 + 25 + 12),
            (("is_billable", "is", False), 45 + 10 + 35 + 5 + 70),
            (("minutes", "more", 60), 90 + 61 + 70),
            (("minutes", "less", 12), 10 + 5),
            (("note", "contains", "SKETCH"), 90),
            (("date", "more", "2026-12-15"), 90 + 12),
            (("date", "less", "2026-12-02"), 45),
            (("work_item", "contains", "gone"), 12),
            (("label", "is", ["Design"]), 90 + 45 + 20 + 50),
            (("state_group", "is", [None]), 12),
            (("project_lead", "is_not", [None]), 35 + 25),
        ],
    )
    def test_hours(self, agency, tess, row, minutes):
        assert _run(_define("hours", ["minutes"], filters=[row]), tess, agency)["totals"] == {"minutes": minutes}

    def test_projects_and_clients(self, agency, tess, riverside, web):
        def names(source, column, *row):
            return {
                row["values"][column] for row in _run(_define(source, [column], filters=[row]), tess, agency)["rows"]
            }

        assert names("projects", "project", "client", "is", [str(riverside.id)]) == {"Project WEB", "Project BOTH"}
        assert names("projects", "project", "client", "is", [None]) == {"Project OWN", "Project FAR"}
        assert names("projects", "project", "health", "is", ["at_risk"]) == {"Project SHOP"}
        assert names("projects", "project", "health", "is_not", [None]) == {"Project SHOP", "Project WEB"}
        assert names("clients", "client", "project", "is", [str(web.id)]) == {"Riverside"}

    def test_all_filters_must_match(self, agency, tess):
        filters = [("is_billable", "is", True), ("minutes", "more", 60)]
        assert _run(_define("hours", ["minutes"], filters=filters), tess, agency)["totals"] == {"minutes": 151}


class TestRows:
    def test_rows_without_groups(self, agency, tess, web):
        columns = ["date", "person", "client", "project", "work_item", "label", "note", "is_billable", "minutes"]
        answer = _run(_define("hours", columns), tess, agency)
        assert answer["total"] == 11 and answer["adds_up"]
        [first] = [row for row in answer["rows"] if row["values"]["date"] == "2026-12-22"]
        assert first["values"] == {
            "date": "2026-12-22",
            "person": "Tess Hill",
            "client": "Riverside",
            "project": "Project WEB",
            "work_item": "WEB-1 Homepage",
            "label": ["Design", "Rush"],
            "note": "First sketch",
            "is_billable": True,
            "minutes": 90,
        }
        assert first["level"] == 0 and first["keys"] == [first["id"]] and first["url"] == "/northside/browse/WEB-1/"
        # Newest first
        dates = [row["values"]["date"] for row in answer["rows"]]
        assert dates == sorted(dates, reverse=True)

    def test_work_item_rows(self, agency, tess):
        columns = ["work_item", "client", "project", "person", "due_date", "priority", "state_group", "is_late"]
        sort = {"column": "due_date", "descending": False}
        answer = _run(_define("work_items", columns, sort=sort), tess, agency)
        assert [row["values"]["due_date"] for row in answer["rows"]][:5] == [
            "2026-12-01",
            "2026-12-01",
            "2026-12-20",
            "2026-12-30",
            None,
        ]
        assert answer["rows"][2]["values"] == {
            "work_item": "WEB-1 Homepage",
            "client": "Riverside",
            "project": "Project WEB",
            "person": ["Omar Reyes", "Tess Hill"],
            "due_date": "2026-12-20",
            "priority": "none",
            "state_group": "started",
            "is_late": True,
        }

    @pytest.mark.parametrize(
        "source,columns",
        [
            ("hours", [fact.key for fact in SOURCES["hours"].facts if fact.can_sort]),
            ("work_items", [fact.key for fact in SOURCES["work_items"].facts if fact.can_sort]),
            ("projects", [fact.key for fact in SOURCES["projects"].facts if fact.can_sort]),
            ("clients", [fact.key for fact in SOURCES["clients"].facts if fact.can_sort]),
        ],
    )
    def test_every_column_can_be_shown_and_sorted(self, agency, tess, source, columns):
        columns = columns[:9] + [number.key for number in SOURCES[source].numbers][:2]
        for column in columns:
            values = []
            for descending in (False, True):
                sort = {"column": column, "descending": descending}
                answer = _run(_define(source, columns, sort=sort), tess, agency)
                values.append([row["values"][column] for row in answer["rows"]])
            filled = [value for value in values[0] if value is not None]
            # Blanks come last both ways
            assert values[0][len(filled) :] == [None] * (len(values[0]) - len(filled))
            assert [value for value in values[1] if value is not None] == sorted(
                filled, key=lambda value: filled.index(value), reverse=True
            )

    def test_projects(self, agency, tess, omar):
        columns = ["project", "client", "project_lead", "health", "minutes", "billable_share", "open_count"]
        rows = {
            row["values"]["project"]: row["values"] for row in _run(_define("projects", columns), tess, agency)["rows"]
        }
        assert rows["Project WEB"] == {
            "project": "Project WEB",
            "client": ["Riverside"],
            "project_lead": None,
            "health": "on_track",
            "minutes": 228,
            "billable_share": 0.8026,
            "open_count": 2,
        }
        assert rows["Project BOTH"]["client"] == ["Harbor", "Riverside"]
        assert rows["Project BOTH"]["project_lead"] == "Omar Reyes"

    def test_archived_projects_have_no_work_numbers(self, agency, tess, shop):
        shop.archived_at = _utc(2026, 12, 20)
        shop.save()
        columns = ["project", "minutes", "open_count", "is_archived"]
        rows = _run(_define("projects", columns), tess, agency)["rows"]
        [archived] = [row for row in rows if row["values"]["project"] == "Project SHOP"]
        assert archived["values"] == {
            "project": "Project SHOP",
            "minutes": 60,
            "open_count": None,
            "is_archived": True,
        }

    def test_projects_by_lead(self, agency, tess):
        answer = _run(_define("projects", ["projects", "minutes", "open_count"], ["project_lead"]), tess, agency)
        assert {row["names"][0]: list(row["values"].values()) for row in answer["rows"]} == {
            "Omar Reyes": [1, 60, 2],
            None: [4, 363, 3],
        }

    def test_clients(self, agency, tess, riverside):
        columns = ["client", "project", "monthly_hours", "minutes", "open_count", "waiting_count"]
        riverside.monthly_hours = 40
        riverside.save()
        rows = _run(_define("clients", columns), tess, agency)["rows"]
        assert [list(row["values"].values()) for row in rows] == [
            ["Harbor", ["Project BOTH", "Project SHOP"], None, 146, 3, 1],
            ["Riverside", ["Project BOTH", "Project WEB"], 40, 167, 1, 1],
        ]
        assert rows[0]["url"] == f"/northside/clients/{rows[0]['id']}/"

    def test_too_many_rows(self, agency, tess, monkeypatch):
        monkeypatch.setattr("plane.utils.reporting.query.MAX_ROWS", 3)
        with pytest.raises(ReportError, match="more than 3 rows"):
            _run(_define("hours", ["minutes"], ["work_item"]), tess, agency)

    def test_all_rows_are_the_lowest_level(self, agency, tess):
        reader = Reader(tess, agency, TODAY, 1)
        definition = clean_definition(_define("hours", ["minutes"], ["client", "person"]), reader)
        rows = list(all_rows(ReportRun(definition, reader)))
        assert rows == [row for row in run_report(definition, reader, limit=200)["rows"] if row["level"] == 2]
        assert count_rows(definition, reader) == len(rows) == 6
        plain = clean_definition(_define("hours", ["date", "label", "minutes"]), reader)
        assert list(all_rows(ReportRun(plain, reader))) == run_report(plain, reader, limit=200)["rows"]
        assert count_rows(plain, reader) == 11
        projects = clean_definition(_define("projects", ["project", "minutes"]), reader)
        assert count_rows(projects, reader) == len(list(all_rows(ReportRun(projects, reader)))) == 5


class TestCharts:
    def test_bars(self, agency, tess, riverside):
        chart = {"kind": "bars", "column": "minutes"}
        answer = _run(_define("hours", ["minutes"], ["client"], chart=chart), tess, agency)
        assert answer["chart"]["total"] == 423
        assert answer["chart"]["rows"][0] == {
            "key": str(riverside.id),
            "name": "Riverside",
            "value": 167,
            "parts": [],
        }

    def test_stacked(self, agency, tess):
        chart = {"kind": "stacked", "column": "minutes"}
        answer = _run(_define("hours", ["minutes"], ["client", "person"], chart=chart), tess, agency)
        [riverside] = [row for row in answer["chart"]["rows"] if row["name"] == "Riverside"]
        assert {part["name"]: part["value"] for part in riverside["parts"]} == {"Tess Hill": 102, "Omar Reyes": 65}

    def test_a_line_has_no_holes(self, ws, tess, web):
        issue = make_issue(web)
        for day in (date(2026, 9, 28), date(2026, 12, 1)):
            log_time(issue, tess, 60, day=day)
        chart = {"kind": "line", "column": "minutes"}
        definition = _define("hours", ["minutes"], ["month"], chart=chart, period={"key": "this_year"})
        rows = _run(definition, tess, ws)["chart"]["rows"]
        assert [(row["key"], row["value"]) for row in rows][-4:] == [
            ("2026-09-01", 60),
            ("2026-10-01", 0),
            ("2026-11-01", 0),
            ("2026-12-01", 60),
        ]
        assert len(rows) == 12

    def test_a_line_keeps_every_day_of_a_year(self, ws, tess, web):
        issue = make_issue(web)
        for back in range(360):
            log_time(issue, tess, 10, day=TODAY - timedelta(days=back))
        chart = {"kind": "line", "column": "minutes"}
        definition = _define("hours", ["minutes"], ["day"], chart=chart, period={"key": "last_12_months"})
        chart = _run(definition, tess, ws)["chart"]
        assert (len(chart["rows"]), chart["rows"][-1]["key"]) == (365, "2026-12-22")
        assert sum(row["value"] for row in chart["rows"]) == chart["total"] == 3600
        assert chart["is_too_long"] is False

    def test_too_many_dates_say_so(self, ws, tess, web):
        log_time(make_issue(web), tess, 10)
        period = {"key": "custom", "start": "2020-01-01", "end": "2026-12-31"}
        for kind in ("line", "bars"):
            chart = {"kind": kind, "column": "minutes"}
            answer = _run(_define("hours", ["minutes"], ["day"], chart=chart, period=period), tess, ws)
            assert answer["chart"] == {"total": 10, "rows": [], "rest": None, "is_too_long": True}
            # The table has them
            assert answer["total"] == 1

    @pytest.mark.parametrize("kind", ["bars", "donut"])
    def test_what_does_not_fit_is_added_up(self, agency, tess, monkeypatch, kind):
        monkeypatch.setattr("plane.utils.reporting.query.MAX_CHART_ROWS", 2)
        chart = {"kind": kind, "column": "minutes"}
        found = _run(_define("hours", ["minutes"], ["project"], chart=chart), tess, agency)["chart"]
        values = [row["value"] for row in found["rows"]]
        assert len(values) == 2 and found["rest"]["count"] == 3
        assert sum(values) + found["rest"]["value"] == found["total"] == 423

    def test_shares_are_never_added_up(self, agency, tess, monkeypatch):
        monkeypatch.setattr("plane.utils.reporting.query.MAX_CHART_ROWS", 2)
        chart = {"kind": "bars", "column": "billable_share"}
        found = _run(_define("hours", ["billable_share"], ["project"], chart=chart), tess, agency)["chart"]
        assert found["rest"] == {"count": 3, "value": None}

    def test_the_other_period_has_the_same_rows(self, ws, tess, omar, web, monkeypatch):
        """Also the ones that were too small to be in the chart then."""
        monkeypatch.setattr("plane.utils.reporting.query.MAX_CHART_ROWS", 1)
        issue = make_issue(web)
        for person, now, before in ((omar, 60, 5), (tess, 10, 90)):
            log_time(issue, person, now, day=date(2026, 12, 2))
            log_time(issue, person, before, day=date(2026, 11, 2))
        chart = {"kind": "bars", "column": "minutes"}
        answer = _run(_define("hours", ["minutes"], ["person"], chart=chart), tess, ws, compare="previous")
        assert [(row["name"], row["value"]) for row in answer["chart"]["rows"]] == [("Omar Reyes", 60)]
        assert [(row["name"], row["value"]) for row in answer["compare"]["rows"]] == [("Omar Reyes", 5)]
        assert answer["compare"]["total"] == 95

    def test_bars_over_time_have_no_holes_and_keep_their_order(self, ws, tess, web):
        issue = make_issue(web)
        for day, minutes in ((date(2026, 11, 3), 5), (date(2026, 11, 17), 6), (date(2026, 12, 15), 90)):
            log_time(issue, tess, minutes, day=day)
        log_time(issue, tess, 30, day=date(2026, 12, 21))
        sort = {"column": "minutes", "descending": True}
        for kind in ("bars", "line"):
            chart = {"kind": kind, "column": "minutes"}
            definition = _define("hours", ["minutes"], ["week"], chart=chart, sort=sort)
            answer = _run(definition, tess, ws, compare="previous")
            # The table is sorted, and the chart goes from old to new
            assert [row["values"]["minutes"] for row in answer["rows"]] == [90, 30]
            assert [(row["key"], row["value"]) for row in answer["chart"]["rows"]] == [
                ("2026-11-30", 0),
                ("2026-12-07", 0),
                ("2026-12-14", 90),
                ("2026-12-21", 30),
            ]
            assert [row["value"] for row in answer["compare"]["rows"]] == [0, 5, 0, 6]

    def test_bars_start_with_the_highest(self, agency, tess, monkeypatch):
        """Whatever the table is sorted by, unless that's the number in the chart."""

        def values(definition):
            return [row["value"] for row in _run(definition, tess, agency)["chart"]["rows"]]

        chart = {"kind": "bars", "column": "minutes"}
        clients = _define("clients", ["client", "minutes"], chart=chart)
        assert values(clients) == [167, 146] == sorted(values(clients), reverse=True)
        by_name = {"column": "client", "descending": False}
        assert values({**clients, "sort": by_name}) == [167, 146]
        up = {"column": "minutes", "descending": False}
        assert values({**clients, "sort": up}) == [146, 167]
        by_project = _define("hours", ["entries", "minutes"], ["project"], chart=chart)
        assert values(by_project) == sorted(values(by_project), reverse=True)

    def test_a_table_has_no_chart(self, agency, tess):
        assert _run(_define("hours", ["minutes"], ["client"]), tess, agency)["chart"] is None

    def test_projects_as_bars(self, agency, tess):
        chart = {"kind": "bars", "column": "minutes"}
        answer = _run(_define("projects", ["project", "minutes"], chart=chart), tess, agency)
        assert {row["name"]: row["value"] for row in answer["chart"]["rows"]}["Project WEB"] == 228


class TestAccess:
    def test_members_see_their_own_projects_only(self, agency, omar):
        answer = _run(_define("hours", ["minutes"], ["project"]), omar, agency)
        assert _by_name(answer, "minutes") == {"Project WEB": 228}
        assert answer["scope"] == {"seen": 1, "all": 5}
        assert _by_name(_run(_define("work_items", ["work_items"], ["project"]), omar, agency), "work_items") == {
            "Project WEB": 4
        }
        projects = _run(_define("projects", ["project"]), omar, agency)
        assert [row["values"]["project"] for row in projects["rows"]] == ["Project WEB"]
        # Copy is for Harbor, so he works for them too
        clients = _run(_define("clients", ["client", "minutes"]), omar, agency)
        assert [row["values"] for row in clients["rows"]] == [
            {"client": "Harbor", "minutes": 61},
            {"client": "Riverside", "minutes": 167},
        ]

    def test_a_member_never_hears_of_other_clients(self, ws, omar, riverside, harbor):
        assert [row["values"] for row in _run(_define("clients", ["client", "project"]), omar, ws)["rows"]] == [
            {"client": "Riverside", "project": ["Project WEB"]}
        ]

    def test_an_admin_who_is_not_on_a_project(self, agency, tess):
        """Their hours count, as on the Time page. Their work doesn't, as on the dashboards."""
        answer = _run(_define("projects", ["project", "minutes", "open_count", "done_count"]), tess, agency)
        [far] = [row for row in answer["rows"] if row["values"]["project"] == "Project FAR"]
        assert far["values"] == {"project": "Project FAR", "minutes": 70, "open_count": None, "done_count": None}
        assert far["url"] is None
        assert answer["scope"] == {"seen": 4, "all": 5}
        assert _run(_define("hours", ["minutes"]), tess, agency)["scope"] == {"seen": 5, "all": 5}

    def test_monthly_hours_need_every_project(self, ws, omar, web, shop):
        make_company(ws, "Small", web, monthly_hours=10)
        make_company(ws, "Big", web, shop, monthly_hours=40)
        rows = _run(_define("clients", ["client", "monthly_hours"]), omar, ws)["rows"]
        assert [list(row["values"].values()) for row in rows] == [["Big", None], ["Small", 10]]

    def test_records_open_only_what_the_reader_can_open(self, agency, tess):
        reader = Reader(tess, agency, TODAY, 1)
        answer = report_records(_define("hours", ["minutes"]), reader, [], "minutes")
        urls = {row["work_item"].split(" ", 1)[1]: row["url"] for row in answer["results"]}
        assert urls["Far"] is None and urls["Cart"] == "/northside/browse/SHOP-1/"

    def test_two_workspaces(self, agency, tess):
        other = make_workspace("other", UserFactory())
        theirs = make_project_in(other, "THEIRS", other.owner)
        make_company(other, "Theirs", theirs)
        issue = make_issue(theirs, "started", labels=["Secret"])
        log_time(issue, other.owner, 600)
        # She's in both
        make_member(other, "Tess", projects=[theirs])
        ProjectMemberFactory(project=theirs, workspace=other, member=tess, role=20)
        for source, column in {
            "hours": "minutes",
            "work_items": "work_items",
            "projects": "minutes",
            "clients": "minutes",
        }.items():
            text = str(_run(_define(source, [column]), tess, agency))
            assert "THEIRS" not in text and "Theirs" not in text
            # As a word of its own: a random id can have these digits in it
            assert not re.search(r"\b600\b", text)

    def test_a_hidden_number_never_shapes_the_answer(self, agency, tess, monkeypatch):
        """For someone who doesn't see all money."""
        agency.workspace_member.filter(member=tess).update(role=15)
        source = SOURCES["hours"]
        numbers = tuple(
            replace(number, who="money") if number.key == "minutes" else number for number in source.numbers
        )
        plain = _define("hours", ["minutes", "entries"], ["client"], chart={"kind": "bars", "column": "minutes"})
        monkeypatch.setitem(SOURCES, "hours", replace(source, numbers=numbers))
        plain = {**plain, "sort": {"column": "minutes", "descending": False}}
        # An order would tell too. A report that was saved like that still opens
        with pytest.raises(ReportError, match="numbers you don't have access to"):
            _run(plain, tess, agency)
        reader = Reader(tess, agency, TODAY, 1)
        answer = run_report(clean_definition(plain, reader, kept=plain), reader)
        assert [(column["key"], column["is_hidden"]) for column in answer["columns"]] == [
            ("minutes", True),
            ("entries", False),
        ]
        assert answer["chart"] is None
        assert "minutes" not in answer["totals"] and all("minutes" not in row["values"] for row in answer["rows"])
        # The order is the one they'd get without a sort: most entries first
        entries = [row["values"]["entries"] for row in answer["rows"]]
        assert entries == sorted(entries, reverse=True)
        # Shares and other sources would give it away too
        share = _run(_define("hours", ["billable_share"], ["client"]), tess, agency)
        assert share["columns"][0]["is_hidden"] and share["totals"] == {}
        assert _run(_define("projects", ["minutes"]), tess, agency)["columns"][0]["is_hidden"]
        for call in (
            lambda: _run(_define("hours", ["entries"], filters=[("minutes", "more", 60)]), tess, agency),
            lambda: report_records(plain, reader, [], "minutes"),
        ):
            with pytest.raises(ReportError) as error:
                call()
            assert error.value.status == 403


def _with_a_list(source):
    """Not what work costs and what's left of it: those have tests of their own in ``test_profit_matches.py``."""
    return [number.key for number in SOURCES[source].numbers if number.who != "cost"]


def _every_report():
    for source in SOURCES.values():
        for key, definition in source.starts:
            yield pytest.param(definition, id=f"{source.key}-{key}")
    quarter = {"date": "date", "period": {"key": "last_90_days"}}
    many = [
        _define("hours", ["minutes", "billable_minutes", "billable_share", "entries"], groups, **quarter)
        for groups in (
            ["client", "person", "month"],
            ["label", "week", "project"],
            ["project_lead", "is_billable", "work_item"],
            ["state", "state_group", "priority"],
            ["day", "quarter", "year"],
        )
    ]
    work = [number.key for number in SOURCES["work_items"].numbers]
    many += [
        _define("work_items", work, groups)
        for groups in (["label", "person", "client"], ["project", "is_late", "is_shared"], ["made_by", "state"])
    ]
    many += [
        _define("work_items", work, ["month", "person"], date="created_at", period={"key": "last_12_months"}),
        _define("projects", _with_a_list("projects"), ["health"]),
        _define("projects", _with_a_list("projects"), **quarter),
        _define("clients", _with_a_list("clients"), **quarter),
        _define("hours", ["minutes", "billable_minutes", "billable_share", "entries"]),
        _define("work_items", work),
    ]
    for definition in many:
        yield pytest.param(definition, id=f"{definition['source']}-{'-'.join(definition['groups'])}")


class TestWhatIsBehindIt:
    @pytest.mark.parametrize("definition", _every_report())
    def test_each_cell_matches_the_sum_of_its_list(self, agency, tess, definition):
        reader = Reader(tess, agency, TODAY, 1)
        definition = clean_definition({**definition}, reader)
        # Amounts have tests of their own in ``test_money_columns.py``
        source = SOURCES[definition["source"]]
        numbers = {number.key: number for number in source.numbers if number.kind != "money"}
        answer = run_report(definition, reader, limit=200)
        cells = [([], answer["totals"])] + [(row["keys"], row["values"]) for row in answer["rows"][:40]]
        checked = 0
        for keys, values in cells:
            for column in (column for column in definition["columns"] if column in numbers):
                records = report_records(definition, reader, keys, column, limit=200)
                assert records["value"] == values[column], (keys, column)
                amount = sum(row["value"] for row in records["results"])
                assert len(records["results"]) == records["total"]
                if numbers[column].share_of:
                    part, whole = (records["parts"][key] for key in numbers[column].share_of)
                    assert amount == part
                    assert values[column] == (round(part / whole, 4) if whole else None)
                else:
                    assert amount == (values[column] or 0)
                checked += 1
        assert checked or not any(column in numbers for column in definition["columns"])

    def test_pages_and_fields(self, agency, tess, riverside):
        reader = Reader(tess, agency, TODAY, 1)
        definition = _define("hours", ["billable_share"], ["client"])
        answer = report_records(definition, reader, [str(riverside.id)], "billable_share", limit=1)
        assert answer["kind"] == "hours" and answer["column"] == "billable_share"
        assert answer["parts"] == {"billable_minutes": 122, "minutes": 167} and answer["total"] == 4
        [first] = answer["results"]
        assert {key: value for key, value in first.items() if key != "id"} == {
            "date": "2026-12-22",
            "work_item": "WEB-1 Homepage",
            "client": "Riverside",
            "project": "Project WEB",
            "person": "Tess Hill",
            "url": "/northside/browse/WEB-1/",
            "value": 90,
        }
        second = report_records(definition, reader, [str(riverside.id)], "billable_share", limit=1, offset=1)
        assert second["results"][0]["id"] != first["id"]

    @pytest.mark.parametrize(
        "groups,keys",
        [
            (["client"], ["riverside"]),
            (["client"], [5]),
            (["client"], [{"a": 1}]),
            (["month"], ["december"]),
            (["is_billable"], ["yes"]),
            (["client"], [None, None]),
            (["client"], "abc"),
            ([], ["abc"]),
        ],
    )
    def test_keys_that_make_no_sense(self, ws, tess, groups, keys):
        with pytest.raises(ReportError) as error:
            report_records(_define("hours", ["minutes"], groups), Reader(tess, ws, TODAY, 1), keys, "minutes")
        assert error.value.payload["field"] == "keys"

    def test_columns_that_have_nothing_behind_them(self, ws, tess):
        for column in ("note", "worth", None, ["minutes"]):
            with pytest.raises(ReportError):
                report_records(_define("hours", ["date"]), Reader(tess, ws, TODAY, 1), [], column)

    def test_ids_of_another_workspace_find_nothing(self, agency, tess):
        other = make_workspace("other", UserFactory())
        theirs = make_project_in(other, "THEIRS", tess)
        company = make_company(other, "Theirs", theirs)
        log_time(make_issue(theirs), tess, 600)
        reader = Reader(tess, agency, TODAY, 1)
        for group, record in (("client", company), ("project", theirs), ("person", other.owner)):
            answer = report_records(_define("hours", ["minutes"], [group]), reader, [str(record.id)], "minutes")
            assert (answer["total"], answer["value"]) == (0, 0)
        answer = report_records(_define("projects", ["minutes"]), reader, [str(theirs.id)], "minutes")
        assert (answer["total"], answer["value"]) == (0, 0)
