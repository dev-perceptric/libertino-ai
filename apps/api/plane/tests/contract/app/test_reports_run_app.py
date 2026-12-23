# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Running reports: who gets an answer, about what, and what happens when it takes long."""

from datetime import date
from unittest import mock
from uuid import uuid4

import pytest
from django.core.cache import cache
from django.db import connection, transaction
from rest_framework.test import APIClient

from plane.app.urls.reports import urlpatterns
from plane.db.models import ClientContact, ProjectMember, Report
from plane.tests.contract.app.report_fixtures import *  # noqa: F403
from plane.tests.contract.app.report_fixtures import (
    REPORTS,
    TODAY,
    client_for,
    log_time,
    make_company,
    make_issue,
    make_member,
    make_project_in,
    make_workspace,
)
from plane.tests.factories import UserFactory
from plane.utils.modules import turn_off
from plane.utils.reporting.catalog import SOURCES
from plane.utils.reporting.limits import TooSlow, limited_time

pytestmark = [pytest.mark.contract, pytest.mark.django_db]

BY_PROJECT = {
    "source": "hours",
    "period": {"key": "this_month"},
    "groups": ["project"],
    "columns": ["minutes"],
    "chart": {"kind": "bars", "column": "minutes"},
}


@pytest.fixture
def hours(tess, web, shop):
    log_time(make_issue(web), tess, 60)
    log_time(make_issue(shop), tess, 30)


def _post(client, path, **body):
    return client.post(f"{REPORTS}{path}", {"today": TODAY.isoformat(), "week_start": 1, **body}, format="json")


def _run(client, **body):
    response = _post(client, "run/", **body)
    assert response.status_code == 200, response.data
    return response.json()


def _minutes(answer):
    return {row["names"][0]: row["values"]["minutes"] for row in answer["rows"]}


class TestPartsThatAreOff:
    def test_hours_are_left_out_without_time(self, ws, admin, hours):
        report = Report.objects.create(workspace=ws, name="Hours", sharing="team", **BY_PROJECT)
        turn_off(ws, "time")
        assert [row["key"] for row in admin.get(f"{REPORTS}sources/").json()["sources"]] == [
            "work_items",
            "projects",
            "clients",
        ]
        answer = _post(admin, "run/", report_id=str(report.id))
        assert "90" not in str(answer.json()) and "60" not in str(answer.json().get("rows"))

    def test_no_reports_without_reports(self, ws, admin):
        turn_off(ws, "reports")
        assert admin.get(REPORTS).status_code == 404


class TestAccess:
    def test_guests_and_strangers_stay_out(self, ws, web):
        report = Report.objects.create(workspace=ws, name="Hours", sharing="team", **BY_PROJECT)
        guest = make_member(ws, "Gina", role=5, projects=[web])
        for user in (guest, UserFactory()):
            client = client_for(user)
            assert client.get(f"{REPORTS}sources/").status_code == 403
            assert client.get(f"{REPORTS}run/", {"job": "abc"}).status_code == 403
            for body in ({"definition": BY_PROJECT}, {"report_id": str(report.id)}):
                assert _post(client, "run/", **body).status_code == 403
                assert _post(client, "records/", keys=[], column="minutes", **body).status_code == 403

    def test_nobody_else_gets_past_any_address(self, ws, web, tess, riverside):
        report = Report.objects.create(workspace=ws, owner=tess, name="Hours", sharing="team", **BY_PROJECT)
        other = make_workspace("harborside", UserFactory())
        client_side = UserFactory()
        ClientContact.objects.create(company=riverside, name="Cleo", email=client_side.email, user=client_side)
        left = make_member(ws, "Lena", projects=[web])
        ws.workspace_member.filter(member=left).update(is_active=False)
        outsiders = {
            "guest": (make_member(ws, "Gina", role=5, projects=[web]), 403),
            "client": (client_side, 403),
            "left": (left, 403),
            "admin elsewhere": (other.owner, 403),
            "signed out": (None, 401),
        }
        tried = 0
        for route in urlpatterns:
            address = "/api/" + route.pattern._route.replace("<str:slug>", "northside")
            for name in ("report_id", "export_id"):
                address = address.replace(f"<uuid:{name}>", str(report.id))
            for method in route.callback.view_class.http_method_names:
                if method in ("options", "head") or not hasattr(route.callback.view_class, method):
                    continue
                for who, (person, refusal) in outsiders.items():
                    client = client_for(person) if person else APIClient()
                    response = getattr(client, method)(address, {}, format="json")
                    assert response.status_code == refusal, (who, method, address, response.status_code)
                    tried += 1
        assert tried >= 15 * len(outsiders)
        report.refresh_from_db()
        assert report.deleted_at is None and report.last_opened_at is None

    def test_the_module_can_be_off(self, admin, monkeypatch):
        monkeypatch.setattr("plane.utils.modules.module_on", lambda slug, key: key != "reports")
        assert admin.get(f"{REPORTS}sources/").status_code == 404
        assert _post(admin, "run/", definition=BY_PROJECT).status_code == 404

    def test_another_workspace_cannot_be_reached(self, admin, hours, tess):
        other = make_workspace("other", UserFactory())
        theirs = make_project_in(other, "THEIRS", other.owner)
        log_time(make_issue(theirs), other.owner, 600)
        report = Report.objects.create(workspace=other, name="Theirs", source="hours", sharing="team")
        # She's in both workspaces, and still can't mix them
        make_member(other, "Mia")
        for path, body in (
            ("run/", {"report_id": str(report.id)}),
            ("records/", {"report_id": str(report.id), "keys": [], "column": "minutes"}),
        ):
            assert _post(admin, path, **body).status_code == 404
        records = _post(admin, "records/", definition=BY_PROJECT, keys=[str(theirs.id)], column="minutes").json()
        assert (records["total"], records["value"]) == (0, 0)
        picked = {**BY_PROJECT, "filters": [{"field": "project", "op": "is", "value": [str(theirs.id)]}]}
        response = _post(admin, "run/", definition=picked)
        assert response.status_code == 400 and response.json()["field"] == "filters"
        on_a_dashboard = _run(admin, definition=BY_PROJECT, page={"project": [str(theirs.id)]})
        assert on_a_dashboard["rows"] == [] and on_a_dashboard["totals"] == {"minutes": 0}

    def test_members_get_their_own_projects(self, admin, member, hours):
        assert _minutes(_run(admin, definition=BY_PROJECT)) == {"Project WEB": 60, "Project SHOP": 30}
        answer = _run(member, definition=BY_PROJECT)
        assert _minutes(answer) == {"Project WEB": 60}
        assert answer["scope"] == {"seen": 1, "all": 2}

    def test_changes_in_access_count_right_away(self, member, omar, hours):
        ProjectMember.objects.filter(member=omar).update(is_active=False)
        assert _run(member, definition=BY_PROJECT)["rows"] == []

    def test_no_amounts_anywhere(self, ws, tess, web, omar, admin, member):
        company = make_company(ws, "Riverside", web, hourly_rate=95)
        log_time(make_issue(web), tess, 60)

        def walk(data):
            if isinstance(data, dict):
                for key, value in data.items():
                    assert key not in {"worth", "hourly_rate", "rate", "amount", "cost", "currency"}
                    walk(value)
            elif isinstance(data, list):
                for value in data:
                    walk(value)
            else:
                assert data not in (95, "95.00", 95.0)

        for client in (admin, member):
            catalog = client.get(f"{REPORTS}sources/").json()
            walk(catalog)
            for source in catalog["sources"]:
                everything = [column["key"] for column in source["columns"]]
                numbers = [column["key"] for column in source["columns"] if column["is_number"]]
                definition = {
                    "source": source["key"],
                    "period": {"key": "this_month"},
                    "date": source["dates"][0],
                    "columns": everything[:12],
                }
                walk(_run(client, definition=definition))
                for number in numbers:
                    one = {**definition, "columns": [number]}
                    walk(_post(client, "records/", definition=one, keys=[], column=number).json())
        assert company.hourly_rate == 95


class TestSources:
    def test_what_there_is_to_pick_from(self, admin, web, shop, riverside, harbor, tess, omar, ws):
        make_issue(web, labels=["Design"])
        make_issue(shop, labels=["design", "Design"])
        catalog = admin.get(f"{REPORTS}sources/").json()
        assert [source["key"] for source in catalog["sources"]] == ["hours", "work_items", "projects", "clients"]
        # A list of projects or clients can be bars without a split: each row has a name
        assert [source["names_rows"] for source in catalog["sources"]] == [False, False, True, True]
        hours = catalog["sources"][0]
        assert hours["dates"] == ["date"] and hours["can_be_now"] is False
        assert {"key": "client", "kind": "client", "ops": ["is", "is_not"]} in hours["filters"]
        assert {
            "key": "billable_share",
            "kind": "share",
            "is_number": True,
            "is_share": True,
            "is_now": False,
            "can_sort": True,
        } in hours["columns"]
        assert [start["key"] for start in hours["starts"]][0] == "by_client"
        values = catalog["values"]
        assert values["client"] == [
            {"id": str(harbor.id), "name": "Harbor"},
            {"id": str(riverside.id), "name": "Riverside"},
        ]
        assert [person["name"] for person in values["person"]] == ["Omar Reyes", "Tess Hill"]
        assert sorted(values["label"]) == ["Design", "design"]
        assert values["state"] == ["cancelled", "completed", "started", "unstarted"]
        assert values["priority"][0] == "urgent" and "triage" not in values["state_group"]

    def test_members_pick_from_what_they_see(self, member, web, shop, riverside, harbor):
        make_issue(shop, labels=["Secret"])
        values = member.get(f"{REPORTS}sources/").json()["values"]
        assert [row["name"] for row in values["client"]] == ["Riverside"]
        assert [row["name"] for row in values["project"]] == ["Project WEB"]
        assert values["label"] == []

    def test_every_starting_point_runs(self, admin, hours):
        for source in admin.get(f"{REPORTS}sources/").json()["sources"]:
            for start in source["starts"]:
                _run(admin, definition=start["definition"])


class TestRun:
    def test_says_what_is_wrong(self, admin):
        response = _post(admin, "run/", definition={**BY_PROJECT, "period": {}})
        assert response.status_code == 400
        assert response.json() == {"error": "Pick a period.", "field": "period"}
        assert _post(admin, "run/").json()["field"] == "source"

    @pytest.mark.parametrize(
        "body",
        [
            {"limit": 201},
            {"limit": 0},
            {"offset": -1},
            {"today": "someday"},
            {"today": "9999-12-31"},
            {"today": "0001-01-01"},
            {"week_start": 7},
            {"report_id": "x"},
            {"page": "x"},
            {"page": {"client": ["x"]}},
            {"page": {"client": [str(uuid4())] * 51}},
            {"page": {"compare": "tomorrow"}},
            {"page": {"period": {"key": "someday"}}},
        ],
    )
    def test_refuses(self, admin, body):
        assert _post(admin, "run/", **{"definition": BY_PROJECT, **body}).status_code == 400

    def test_pages(self, admin, hours):
        answer = _run(admin, definition=BY_PROJECT, limit=1, offset=1)
        assert _minutes(answer) == {"Project SHOP": 30} and answer["total"] == 2

    def test_a_saved_report(self, admin, member, omar, hours, ws):
        report = Report.objects.create(workspace=ws, owner=omar, name="Mine", **BY_PROJECT)
        assert _minutes(_run(admin, report_id=str(report.id))) == {"Project WEB": 60, "Project SHOP": 30}
        assert _minutes(_run(member, report_id=str(report.id))) == {"Project WEB": 60}
        # With changes nobody saved yet
        by_person = {**BY_PROJECT, "groups": ["person"]}
        assert _minutes(_run(member, report_id=str(report.id), definition=by_person)) == {"Tess Hill": 60}
        report.refresh_from_db()
        assert report.groups == ["project"] and report.last_opened_at is None

    def test_a_private_report_of_someone_else(self, member, ws, tess):
        report = Report.objects.create(workspace=ws, owner=tess, name="Hers", **BY_PROJECT)
        for body in ({}, {"definition": BY_PROJECT}):
            assert _post(member, "run/", report_id=str(report.id), **body).status_code == 404

    def test_a_shared_report_with_a_project_out_of_reach(self, admin, member, ws, tess, shop, hours):
        filters = [{"field": "project", "op": "is", "value": [str(shop.id)]}]
        report = Report.objects.create(
            workspace=ws, owner=tess, name="Shop", sharing="team", **{**BY_PROJECT, "filters": filters}
        )
        assert _minutes(_run(admin, report_id=str(report.id))) == {"Project SHOP": 30}
        for definition in (None, {**BY_PROJECT, "filters": filters, "groups": ["client"]}):
            answer = _run(member, report_id=str(report.id), **({"definition": definition} if definition else {}))
            assert answer["rows"] == [] and answer["totals"] == {"minutes": 0}
            assert "SHOP" not in str(answer)

    def test_a_report_placed_in_a_project_keeps_to_it(self, admin, ws, tess, shop, hours):
        report = Report.objects.create(workspace=ws, owner=tess, name="Shop", project=shop, **BY_PROJECT)
        by_person = {**BY_PROJECT, "groups": ["person"]}
        assert _run(admin, report_id=str(report.id))["totals"] == {"minutes": 30}
        # Also with changes that aren't saved, which don't repeat the project
        assert _run(admin, report_id=str(report.id), definition=by_person)["totals"] == {"minutes": 30}
        body = {"report_id": str(report.id), "keys": [str(tess.id)], "column": "minutes"}
        assert _post(admin, "records/", definition=by_person, **body).json()["value"] == 30

    def test_on_a_dashboard(self, admin, tess, web, hours):
        log_time(make_issue(web), tess, 15, day=date(2026, 11, 12))
        page = {"period": {"key": "last_month"}, "project": [str(web.id)], "client": [], "person": []}
        answer = _run(admin, definition=BY_PROJECT, page={**page, "compare": "previous"})
        assert answer["period"] == {"start": "2026-11-01", "end": "2026-11-30"}
        assert _minutes(answer) == {"Project WEB": 15} and answer["ignored"] == []
        assert answer["compare"] == {"start": "2026-10-01", "end": "2026-10-31", "total": 0, "rows": []}
        now = dict(SOURCES["work_items"].starts)["open_by_project"]
        assert _run(admin, definition=now, page={**page, "compare": "previous"})["ignored"] == ["period", "compare"]

    def test_hours_follow_the_reader_not_the_server(self, admin, tess, web):
        log_time(make_issue(web), tess, 60, day=date(2027, 1, 1))
        assert _run(admin, definition=BY_PROJECT)["rows"] == []
        assert _minutes(_run(admin, definition=BY_PROJECT, today="2027-01-01")) == {"Project WEB": 60}


class TestRecords:
    def test_what_is_behind_a_number(self, admin, web, hours):
        answer = _post(admin, "records/", definition=BY_PROJECT, keys=[str(web.id)], column="minutes").json()
        assert answer["kind"] == "hours" and answer["value"] == 60 and answer["total"] == 1
        assert answer["results"][0]["url"] == "/northside/browse/WEB-1/"

    def test_follows_the_page_of_a_dashboard(self, admin, web, hours):
        page = {"period": {"key": "last_month"}}
        answer = _post(admin, "records/", definition=BY_PROJECT, keys=[], column="minutes", page=page).json()
        assert answer["value"] == 0

    @pytest.mark.parametrize(
        "body", [{"keys": ["x"]}, {"keys": "x"}, {"column": "note"}, {"limit": 201}, {"column": 5}]
    )
    def test_refuses(self, admin, body):
        body = {"definition": BY_PROJECT, "keys": [], "column": "minutes", **body}
        assert _post(admin, "records/", **body).status_code == 400


class TestSlowReports:
    @pytest.fixture
    def slow(self, monkeypatch):
        """The first try in a request takes too long. Background jobs get more time."""

        def slow(seconds):
            if seconds <= 2:
                raise TooSlow
            return limited_time(seconds)

        monkeypatch.setattr("plane.utils.reporting.answers.limited_time", slow)

    def test_they_move_to_the_background(self, admin, hours, slow, eager):
        response = _post(admin, "run/", definition=BY_PROJECT)
        assert response.status_code == 202
        answer = admin.get(f"{REPORTS}run/", {"job": response.json()["job"]})
        assert answer.status_code == 200 and _minutes(answer.json()) == {"Project WEB": 60, "Project SHOP": 30}

    def test_asking_again_waits_for_the_same_job(self, admin, hours, slow):
        with mock.patch("plane.bgtasks.report_task.run_slow_report.delay") as start:
            first = _post(admin, "run/", definition=BY_PROJECT).json()["job"]
            assert _post(admin, "run/", definition=BY_PROJECT).json()["job"] == first
            other = _post(admin, "run/", definition={**BY_PROJECT, "groups": ["person"]}).json()["job"]
        assert start.call_count == 2 and other != first
        assert admin.get(f"{REPORTS}run/", {"job": first}).status_code == 202

    def test_a_finished_job_is_not_reused(self, admin, hours, tess, web, slow, eager):
        job = _post(admin, "run/", definition=BY_PROJECT).json()["job"]
        log_time(make_issue(web), tess, 40)
        assert _post(admin, "run/", definition=BY_PROJECT).json()["job"] == job
        assert _minutes(admin.get(f"{REPORTS}run/", {"job": job}).json())["Project WEB"] == 100

    def test_a_job_belongs_to_the_person_who_asked(self, admin, member, tess, hours, slow, eager):
        job = _post(admin, "run/", definition=BY_PROJECT).json()["job"]
        assert member.get(f"{REPORTS}run/", {"job": job}).status_code == 404
        make_workspace("other", tess)
        assert admin.get("/api/workspaces/other/reports/run/", {"job": job}).status_code == 404
        assert admin.get(f"{REPORTS}run/").status_code == 404

    def test_too_slow_in_the_background_as_well(self, admin, monkeypatch, eager):
        monkeypatch.setattr("plane.utils.reporting.answers.limited_time", mock.Mock(side_effect=TooSlow))
        job = _post(admin, "run/", definition=BY_PROJECT).json()["job"]
        response = admin.get(f"{REPORTS}run/", {"job": job})
        assert response.status_code == 400 and "takes too long" in response.json()["error"]

    def test_a_job_that_breaks_says_so(self, admin, monkeypatch, slow, eager):
        monkeypatch.setattr("plane.utils.reporting.answers.run_report", mock.Mock(side_effect=RuntimeError("no")))
        job = _post(admin, "run/", definition=BY_PROJECT).json()["job"]
        response = admin.get(f"{REPORTS}run/", {"job": job})
        assert response.status_code == 400 and "no" not in response.json()["error"].split()

    def test_someone_who_left_gets_nothing(self, admin, tess, ws, hours, slow):
        with mock.patch("plane.bgtasks.report_task.run_slow_report.delay") as start:
            _post(admin, "run/", definition=BY_PROJECT)
        ws.workspace_member.update(is_active=False)
        from plane.bgtasks.report_task import run_slow_report

        with mock.patch("plane.utils.reporting.answers.run_report") as run:
            run_slow_report(*start.call_args.args)
        assert not run.called

    @pytest.fixture(autouse=True)
    def clean(self):
        cache.clear()


class TestTimeLimit:
    def _setting(self):
        with connection.cursor() as cursor:
            cursor.execute("SHOW statement_timeout")
            return cursor.fetchone()[0]

    def test_it_stops_what_takes_too_long(self):
        with pytest.raises(TooSlow), limited_time(0.05):
            with connection.cursor() as cursor:
                cursor.execute("SELECT pg_sleep(5)")

    def test_it_counts_all_queries_together(self):
        with pytest.raises(TooSlow), limited_time(0.2):
            for _ in range(10):
                with connection.cursor() as cursor:
                    cursor.execute("SELECT pg_sleep(0.05)")

    def test_it_ends_with_the_block(self):
        with transaction.atomic():
            before = self._setting()
            with limited_time(5):
                assert self._setting() != before
            assert self._setting() == before
            with pytest.raises(TooSlow), limited_time(0.05):
                with connection.cursor() as cursor:
                    cursor.execute("SELECT pg_sleep(5)")
            assert self._setting() == before

    def test_other_errors_stay_what_they_are(self):
        with pytest.raises(ValueError), limited_time(5):
            raise ValueError
