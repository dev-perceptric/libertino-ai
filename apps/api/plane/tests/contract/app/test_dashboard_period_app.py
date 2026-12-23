# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""One period and filters for a whole dashboard, and reports among its charts."""

from datetime import date, datetime, timezone
from uuid import uuid4

import pytest

from plane.db.models import Dashboard, ProjectMember, Report
from plane.tests.contract.app.report_fixtures import *  # noqa: F403
from plane.tests.contract.app.report_fixtures import (
    REPORTS,
    TODAY,
    ask_for_review,
    client_for,
    give_to_client,
    log_time,
    make_company,
    make_issue,
    make_member,
    make_project_in,
    make_workspace,
)
from plane.tests.factories import UserFactory

pytestmark = [pytest.mark.contract, pytest.mark.django_db]

URL = "/api/workspaces/northside/dashboards/"
CHART = {"id": "a", "name": "", "measure": "hours", "split": "client", "kind": "bars", "width": 2}
BY_CLIENT = {
    "source": "hours",
    "period": {"key": "this_month"},
    "groups": ["client"],
    "columns": ["minutes"],
    "chart": {"kind": "bars", "column": "minutes"},
}


def _get(who, measure="hours", split="", /, **params):
    query = {"measure": measure, "split": split, "today": TODAY.isoformat(), "week_start": 1, **params}
    return who.get(f"{URL}chart/", query)


def _chart(who, measure="hours", split="", /, **params):
    response = _get(who, measure, split, **params)
    assert response.status_code == 200, response.data
    return response.json()


def _total(who, measure="hours", /, **params):
    return _chart(who, measure, **params)["total"]


def _rows(answer):
    return {row["name"] or row["key"]: row["value"] for row in answer["rows"]}


def _at(year, month, day):
    return datetime(year, month, day, 12, tzinfo=timezone.utc)


@pytest.fixture
def work(tess, omar, web, shop, riverside, harbor):
    """The same in both projects, except that the shop has twice the hours."""
    for project, person, company, minutes in ((web, omar, riverside, 30), (shop, tess, harbor, 60)):
        issue = make_issue(project, people=[person], due=date(2026, 12, 1))
        ask_for_review(issue, company)
        make_issue(project, group="completed", people=[person], done=_at(2026, 12, 3))
        make_issue(project, group="completed", people=[person], done=_at(2026, 11, 3))
        for day in (date(2026, 12, 3), date(2026, 11, 3), date(2026, 11, 28), date(2025, 12, 3)):
            log_time(issue, person, minutes, day=day)


class TestCharts:
    def test_without_a_period_nothing_changes(self, admin, work):
        answer = _chart(admin, "hours", "client")
        assert answer == {"total": 90, "rows": answer["rows"]} and _rows(answer) == {"Harbor": 60, "Riverside": 30}
        assert set(_chart(admin, "open")) == {"total", "rows"}

    def test_every_chart_follows_the_period_and_filters(self, admin, work, web, omar, riverside):
        answer = _chart(admin, "hours", "client", period="last_month")
        assert answer["period"] == {"start": "2026-11-01", "end": "2026-11-30"}
        assert answer["total"] == 180 and _rows(answer) == {"Harbor": 120, "Riverside": 60}
        assert _total(admin, "done", period="last_month") == 2
        assert _total(admin, "worth", period="last_month") == 0
        custom = {"period": "custom", "start": "2026-11-03", "end": "2026-12-03"}
        assert _total(admin, "done", **custom) == 4 and _total(admin, "hours", **custom) == 270
        for filters in ({"project": web.id}, {"client": riverside.id}, {"person": omar.id}):
            totals = {name: _total(admin, name, **filters) for name in ("open", "waiting", "late", "done", "hours")}
            assert totals == {"open": 1, "waiting": 1, "late": 1, "done": 1, "hours": 30}, filters
            assert _total(admin, "hours", period="last_month", **filters) == 60

    def test_filters_work_together(self, admin, work, web, shop, omar, harbor):
        both = {"project": [web.id, shop.id]}
        assert _total(admin, "hours", **both) == 90
        assert _total(admin, "hours", **both, person=omar.id) == 30
        assert _total(admin, "open", project=web.id, client=harbor.id) == 0

    def test_work_without_a_client_or_a_person(self, admin, ws, tess, work):
        own = make_project_in(ws, "OWN", tess)
        log_time(make_issue(own), tess, 5)
        assert _total(admin, "hours", client="none") == 5
        assert _total(admin, "open", client="none") == 1 and _total(admin, "open", person="none") == 1
        assert _total(admin, "hours", person="none") == 0

    def test_the_client_of_the_work_item_comes_first(self, admin, tess, web, riverside, ws):
        """The project has two clients, so only the work item says whose it is."""
        other = make_company(ws, "Lakeside", web)
        log_time(give_to_client(make_issue(web), other).issue, tess, 15)
        log_time(make_issue(web), tess, 5)
        assert _total(admin, "hours", client=other.id) == 15
        assert _total(admin, "hours", client=riverside.id) == 0
        assert _total(admin, "hours", client="none") == 5

    def test_charts_about_now_say_they_ignore_the_period(self, admin, work):
        for measure in ("open", "late", "waiting"):
            answer = _chart(admin, measure, period="last_month", compare="previous")
            assert answer["total"] == 2 and answer["ignored"] == ["period", "compare"]
            assert "period" not in answer and "compare" not in answer
        assert "ignored" not in _chart(admin, "done", period="last_month", compare="previous")

    def test_compare_previous_and_last_year(self, admin, work, web):
        answer = _chart(admin, "hours", "client", period="this_month", compare="previous", project=web.id)
        # The month is still running, so it's compared with the same days
        assert answer["compare"] == {
            "start": "2026-11-01",
            "end": "2026-11-22",
            "total": 30,
            "rows": [{"key": answer["rows"][0]["key"], "name": "Riverside", "value": 30}],
        }
        year = _chart(admin, "hours", period="this_month", compare="last_year")["compare"]
        assert year == {"start": "2025-12-01", "end": "2025-12-22", "total": 90, "rows": []}
        # Nothing to compare with
        assert _chart(admin, "hours", compare="previous")["ignored"] == ["compare"]

    def test_weeks_are_cut_to_the_period(self, admin, work):
        answer = _chart(admin, "hours", "week", period="last_month")
        assert [row["key"] for row in answer["rows"]] == [
            "2026-10-26",
            "2026-11-02",
            "2026-11-09",
            "2026-11-16",
            "2026-11-23",
            "2026-11-30",
        ]
        assert _rows(answer)["2026-11-02"] == 90 and _rows(answer)["2026-11-23"] == 90 and answer["total"] == 180
        running = _chart(admin, "done", "week", period="this_month", compare="previous")
        # From the week of the 1st to this one
        assert [row["key"] for row in running["rows"]] == ["2026-11-30", "2026-12-07", "2026-12-14", "2026-12-21"]
        assert [row["value"] for row in running["compare"]["rows"]] == [0, 2, 0, 0]
        long = _get(admin, "hours", "week", period="custom", start="2024-01-01", end="2026-01-01")
        assert long.status_code == 400 and "up to a year" in long.json()["error"]
        assert len(_chart(admin, "hours", "week", period="last_year")["rows"]) == 53

    @pytest.mark.parametrize(
        "params",
        [
            {"period": "someday"},
            {"period": "custom"},
            {"period": "custom", "start": "2026-12-02", "end": "2026-12-01"},
            {"client": "x"},
            {"client": [uuid4() for _ in range(21)]},
            {"compare": "tomorrow", "period": "this_month"},
        ],
    )
    def test_refuses(self, admin, params):
        assert _get(admin, **params).status_code == 400

    def test_filters_never_reach_further(self, member, admin, work, shop, harbor, tess):
        assert _total(member, "hours") == 30
        for filters in ({"project": shop.id}, {"client": harbor.id}, {"person": tess.id}):
            for measure in ("hours", "open"):
                answer = _chart(member, measure, "client", **filters)
                assert answer == {"total": 0, "rows": []}
        other = make_workspace("other", UserFactory())
        theirs = make_project_in(other, "THEIRS", tess)
        log_time(make_issue(theirs), tess, 600)
        assert _total(admin, "hours", project=theirs.id) == 0
        assert _total(admin, "open", project=theirs.id) == 0

    def test_worth_stays_with_admins(self, member, admin, work):
        assert _get(member, "worth", period="last_month").status_code == 403
        assert _get(admin, "worth", period="last_month").status_code == 200

    def test_the_same_as_a_report(self, admin, member, work, riverside):
        for client in (admin, member):
            for filters in ({}, {"client": [str(riverside.id)]}):
                page = {"period": {"key": "last_month"}, "compare": "previous", **filters}
                body = {"definition": BY_CLIENT, "today": TODAY.isoformat(), "week_start": 1, "page": page}
                report = client.post(f"{REPORTS}run/", body, format="json").json()
                chart = _chart(client, "hours", "client", period="last_month", compare="previous", **filters)
                assert report["chart"]["total"] == chart["total"]
                assert _rows(report["chart"]) == _rows(chart)
                assert report["compare"]["total"] == chart["compare"]["total"]


class TestSaving:
    @pytest.fixture
    def dashboard(self, ws, omar):
        return Dashboard.objects.create(workspace=ws, owner=omar, name="His", charts=[CHART])

    def _patch(self, client, dashboard, **changes):
        return client.patch(f"{URL}{dashboard.id}/", changes, format="json")

    def test_only_its_owner_and_admins_save_the_period(self, admin, member, ws, web, riverside, dashboard):
        period = {"key": "last_month", "compare": "previous"}
        filters = {"client": [str(riverside.id), None], "project": [str(web.id)]}
        saved = self._patch(member, dashboard, period=period, filters=filters).json()
        assert saved["period"] == period
        assert saved["filters"] == {"client": [str(riverside.id), None], "project": [str(web.id)], "person": []}
        assert saved["charts"] == [CHART]
        [listed] = admin.get(URL).json()
        assert listed["period"] == period and listed["filters"] == saved["filters"]
        mia = client_for(make_member(ws, "Mia", projects=[web]))
        assert self._patch(mia, dashboard, period={}).status_code == 404
        guest = client_for(make_member(ws, "Gina", role=5, projects=[web]))
        assert self._patch(guest, dashboard, period={}).status_code == 403
        assert _get(guest, period="last_month").status_code == 403
        cleared = self._patch(admin, dashboard, period={}, filters={}).json()
        assert cleared["period"] == {} and cleared["filters"] == {}
        custom = {"key": "custom", "start": "2026-11-01", "end": "2026-11-15"}
        assert self._patch(admin, dashboard, period=custom).json()["period"] == custom

    def test_new_dashboards_can_have_them_too(self, member):
        body = {"name": "Mine", "charts": [CHART], "period": {"key": "this_year"}}
        saved = member.post(URL, body, format="json").json()
        assert saved["period"] == {"key": "this_year"} and saved["filters"] == {}

    @pytest.mark.parametrize(
        "change",
        [
            {"period": {"key": "someday"}},
            {"period": {"compare": "previous"}},
            {"period": {"key": "this_month", "compare": "x"}},
            {"period": "this_month"},
            {"filters": {"client": ["x"]}},
            {"filters": {"client": [str(uuid4())]}},
            {"filters": {"person": "x"}},
        ],
    )
    def test_refuses(self, admin, dashboard, change):
        assert self._patch(admin, dashboard, **change).status_code == 400
        dashboard.refresh_from_db()
        assert dashboard.period == {} and dashboard.filters == {}

    def test_filters_only_take_this_workspaces_ids(self, admin, member, tess, shop, dashboard):
        other = make_workspace("other", UserFactory())
        theirs = {
            "client": make_company(other, "Theirs").id,
            "project": make_project_in(other, "THEIRS", tess).id,
            "person": other.owner.id,
        }
        for field, id in theirs.items():
            assert self._patch(admin, dashboard, filters={field: [str(id)]}).status_code == 400
        # A project he isn't on. An admin can pick it, and then he can keep it
        filters = {"project": [str(shop.id)]}
        assert self._patch(member, dashboard, filters=filters).status_code == 400
        assert self._patch(admin, dashboard, filters=filters).status_code == 200
        assert self._patch(member, dashboard, filters=filters, name="Still his").status_code == 200


class TestReportsOnDashboards:
    @pytest.fixture
    def report(self, ws, tess):
        return Report.objects.create(workspace=ws, owner=tess, name="Hours", **BY_CLIENT)

    def _save(self, client, report_id, **changes):
        chart = {"id": "r", "name": "", "width": 2, "report_id": str(report_id)}
        return client.post(URL, {"name": "Mine", "charts": [CHART, {**chart, **changes}]}, format="json")

    def test_a_report_on_a_dashboard(self, admin, member, work, report):
        response = self._save(admin, report.id)
        assert response.status_code == 201
        saved = response.json()["charts"][1]
        assert saved == {"id": "r", "name": "", "width": 2, "report_id": str(report.id)}

        def run(client):
            page = {"period": {"key": "last_month"}}
            body = {"report_id": saved["report_id"], "page": page, "today": TODAY.isoformat()}
            return client.post(f"{REPORTS}run/", body, format="json")

        assert _rows(run(admin).json()["chart"]) == {"Harbor": 120, "Riverside": 60}
        # It changes with the report
        Report.objects.filter(pk=report.pk).update(groups=["person"])
        assert _rows(run(admin).json()["chart"]) == {"Tess Hill": 120, "Omar Reyes": 60}
        # Everyone opens the dashboard, and a private report on it stays private
        assert run(member).status_code == 404
        Report.objects.filter(pk=report.pk).update(sharing="team")
        assert _rows(run(member).json()["chart"]) == {"Omar Reyes": 60}

    def _ask(self, client, source, columns, groups=(), **page):
        definition = {
            "source": source,
            "date": "date",
            "period": {"key": "this_month"},
            "groups": list(groups),
            "columns": columns,
        }
        body = {"definition": definition, "today": TODAY.isoformat(), "week_start": 1, "page": page}
        response = client.post(f"{REPORTS}run/", body, format="json")
        assert response.status_code == 200, response.data
        return response.json()

    def test_reports_about_clients_and_projects_follow_every_filter(self, admin, ws, tess, web, shop):
        both, other = make_company(ws, "Both", web, shop), make_company(ws, "Other", web)
        log_time(make_issue(shop), tess, 600)
        # Given to someone who isn't a client of the shop itself
        lent = make_issue(shop, name="Lent")
        give_to_client(lent, other)
        log_time(lent, tess, 7)
        ours, theirs = make_issue(web, name="Ours"), make_issue(web, name="Theirs")
        give_to_client(ours, both)
        give_to_client(theirs, other)
        log_time(ours, tess, 60)
        log_time(theirs, tess, 45)

        columns = ["minutes", "open_count"]
        for page, minutes, count in (({"project": [str(web.id)]}, 105, 2), ({"project": [str(shop.id)]}, 607, 2)):
            clients = self._ask(admin, "clients", ["client", *columns], **page)
            assert clients["totals"] == {"minutes": minutes, "open_count": count}
            assert self._ask(admin, "hours", ["minutes"], ["client"], **page)["totals"]["minutes"] == minutes
        for company, minutes, count in ((other, 52, 2), (both, 660, 2)):
            page = {"client": [str(company.id)]}
            projects = self._ask(admin, "projects", ["project", *columns], **page)
            assert projects["totals"] == {"minutes": minutes, "open_count": count} and projects["ignored"] == []
            assert self._ask(admin, "hours", ["minutes"], ["project"], **page)["totals"]["minutes"] == minutes

        # And so does the list behind a number
        page = {"project": [str(web.id)]}
        answer = self._ask(admin, "clients", ["client", "minutes"], **page)
        [row] = [row for row in answer["rows"] if row["names"] == ["Both"]]
        body = {
            "definition": {
                "source": "clients",
                "period": {"key": "this_month"},
                "columns": ["client", "minutes"],
            },
            "page": page,
            "keys": row["keys"],
            "column": "minutes",
            "today": TODAY.isoformat(),
        }
        records = admin.post(f"{REPORTS}records/", body, format="json").json()
        assert records["value"] == row["values"]["minutes"] == 60 and records["total"] == 1

    def test_a_table_says_it_is_not_compared(self, admin, work):
        page = {"period": {"key": "this_month"}, "compare": "previous"}
        answer = self._ask(admin, "hours", ["minutes"], ["client"], **page)
        assert answer["compare"] is None and answer["ignored"] == ["compare"]

    def test_only_reports_you_can_open(self, admin, member, ws, report):
        assert self._save(member, report.id).status_code == 400
        assert self._save(admin, uuid4()).status_code == 400
        assert self._save(admin, "x").status_code == 400
        assert self._save(admin, report.id, width=5).status_code == 400
        other = make_workspace("other", ws.owner)
        theirs = Report.objects.create(workspace=other, owner=ws.owner, name="Theirs", sharing="team", **BY_CLIENT)
        assert self._save(admin, theirs.id).status_code == 400
        assert not Dashboard.objects.exists()

    def test_a_report_that_went_away_does_not_block_the_rest(self, member, omar, ws, report):
        """Its owner can still change a dashboard with a report they can't open anymore."""
        chart = {"id": "r", "name": "", "width": 2, "report_id": str(report.id)}
        dashboard = Dashboard.objects.create(workspace=ws, owner=omar, name="His", charts=[chart])
        response = member.patch(f"{URL}{dashboard.id}/", {"charts": [{**chart, "width": 4}, CHART]}, format="json")
        assert response.status_code == 200

    def test_two_charts_cannot_have_one_id(self, admin, report):
        assert self._save(admin, report.id, id="a").status_code == 400


def test_access_ends_right_away(member, omar, work):
    ProjectMember.objects.filter(member=omar).update(is_active=False)
    assert _total(member, "hours", period="last_month") == 0
