# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Saving and sharing reports: who opens, changes and copies them, and which ones nobody needs anymore."""

from datetime import timedelta
from unittest import mock
from uuid import uuid4

import pytest
from django.utils import timezone

from plane.db.models import Dashboard, Report, ReportSchedule, TimeEntry
from plane.tests.contract.app.report_fixtures import *  # noqa: F403
from plane.tests.contract.app.report_fixtures import (
    REPORTS,
    TODAY,
    client_for,
    log_time,
    make_issue,
    make_member,
    make_project_in,
    make_workspace,
)
from plane.tests.factories import UserFactory

pytestmark = [pytest.mark.contract, pytest.mark.django_db]

DEFINITION = {
    "source": "hours",
    "date": "date",
    "period": {"key": "this_month"},
    "filters": [],
    "groups": ["project"],
    "columns": ["minutes"],
    "sort": {},
    "chart": {"kind": "bars", "column": "minutes"},
}
HOURS = {"name": "Hours by project", "definition": DEFINITION}


def _save(client, **changes):
    response = client.post(REPORTS, {**HOURS, **changes}, format="json")
    assert response.status_code == 201, response.data
    return response.json()


def _patch(client, report, **changes):
    return client.patch(f"{REPORTS}{report['id']}/", changes, format="json")


def _names(client, **query):
    return [row["name"] for row in client.get(REPORTS, query).json()["results"]]


@pytest.fixture
def mia(ws, web):
    return make_member(ws, "Mia", "Stone", projects=[web])


def test_save_and_open(admin, tess):
    saved = _save(admin, text="For Monday")
    assert saved == {
        "id": saved["id"],
        "name": "Hours by project",
        "text": "For Monday",
        "source": "hours",
        "definition": DEFINITION,
        "version": Report.objects.get().version(),
        "project_id": None,
        "owner_id": str(tess.id),
        "owner_name": "Tess Hill",
        "sharing": "private",
        "people": [],
        "can_edit": True,
        "last_opened_at": None,
        "is_unused": False,
        "schedule": None,
    }
    opened = admin.get(f"{REPORTS}{saved['id']}/").json()
    assert opened["last_opened_at"] is not None
    listed = admin.get(REPORTS).json()
    assert listed["total"] == 1 and listed["results"][0]["id"] == saved["id"] and listed["stopped"] == []


def test_opening_is_noted_once_an_hour_and_is_no_change(admin):
    saved = _save(admin)
    report = Report.objects.get(pk=saved["id"])
    before, long_ago = report.updated_at, timezone.now() - timedelta(minutes=30)
    Report.objects.filter(pk=report.pk).update(last_opened_at=long_ago)
    admin.get(f"{REPORTS}{saved['id']}/")
    report.refresh_from_db()
    assert report.last_opened_at == long_ago and report.updated_at == before


def test_change_a_part(admin):
    saved = _save(admin)
    by_person = {**DEFINITION, "groups": ["person"]}
    changed = _patch(admin, saved, definition=by_person, name="Hours by person").json()
    assert changed["definition"] == by_person and changed["name"] == "Hours by person"
    assert _patch(admin, saved, text="x").json()["definition"] == by_person


@pytest.mark.parametrize(
    "change,field",
    [
        ({"name": " "}, "name"),
        ({"name": "x" * 101}, "name"),
        ({"text": "x" * 501}, "text"),
        ({"sharing": "world"}, "sharing"),
        ({"people": ["x"]}, "people"),
        ({"project_id": "x"}, "project_id"),
        ({"definition": {**DEFINITION, "columns": []}}, "columns"),
        ({"definition": None}, "source"),
    ],
)
def test_refuses(admin, change, field):
    response = admin.post(REPORTS, {**HOURS, **change}, format="json")
    assert response.status_code == 400
    assert field in response.json() or response.json()["field"] == field
    assert not Report.objects.exists()


def test_only_its_maker_and_admins_change_a_report(admin, member, omar, mia):
    saved = _save(member, sharing="people", people=[str(mia.id)])
    shared = client_for(mia)
    assert shared.get(f"{REPORTS}{saved['id']}/").json()["can_edit"] is False
    assert _patch(shared, saved, name="Mine now").status_code == 403
    assert shared.delete(f"{REPORTS}{saved['id']}/").status_code == 403
    assert _patch(admin, saved, name="Better name").json()["owner_id"] == str(omar.id)
    # Not shared anymore
    _patch(member, saved, sharing="private")
    assert _names(shared) == []
    for call in (
        shared.get(f"{REPORTS}{saved['id']}/"),
        _patch(shared, saved, name="x"),
        shared.delete(f"{REPORTS}{saved['id']}/"),
    ):
        assert call.status_code == 404
    assert member.delete(f"{REPORTS}{saved['id']}/").status_code == 204
    assert _names(admin) == []


def test_sharing_never_gives_more_access(admin, member, tess, web, shop):
    log_time(make_issue(web), tess, 60)
    log_time(make_issue(shop), tess, 30)
    saved = _save(admin, sharing="team")
    body = {"report_id": saved["id"], "today": TODAY.isoformat()}
    answer = member.post(f"{REPORTS}run/", body, format="json").json()
    assert answer["totals"] == {"minutes": 60} and answer["scope"] == {"seen": 1, "all": 2}


def test_a_member_never_sees_who_else_it_is_shared_with(admin, member, omar, mia):
    saved = _save(admin, sharing="people", people=[str(omar.id), str(mia.id)])
    assert set(saved["people"]) == {str(omar.id), str(mia.id)}
    seen = member.get(f"{REPORTS}{saved['id']}/").json()
    assert "people" not in seen and "schedule" not in seen and str(mia.id) not in str(member.get(REPORTS).json())


def test_a_copy_belongs_to_whoever_makes_it(admin, member, omar, shop):
    """A copy is a new report. Filters someone can't see come along, and still find nothing for them."""
    filters = [{"field": "project", "op": "is", "value": [str(shop.id)]}]
    saved = _save(admin, sharing="team", definition={**DEFINITION, "filters": filters})
    copied = _save(member, name="My copy", definition=saved["definition"], copy_of=saved["id"])
    assert copied["owner_id"] == str(omar.id) and copied["sharing"] == "private" and copied["can_edit"]
    assert copied["definition"]["filters"] == filters
    # Without saying what it's a copy of, or of something they can't open, the ids are refused
    plain = member.post(REPORTS, {**HOURS, "definition": saved["definition"]}, format="json")
    assert plain.status_code == 400 and plain.json()["field"] == "filters"
    _patch(admin, saved, sharing="private")
    body = {**HOURS, "definition": saved["definition"], "copy_of": saved["id"]}
    assert member.post(REPORTS, body, format="json").status_code == 404


def test_a_filter_out_of_reach_stays_when_its_maker_changes_the_rest(admin, member, omar, ws, shop):
    filters = [{"field": "project", "op": "is", "value": [str(shop.id)]}]
    report = Report.objects.create(workspace=ws, owner=omar, name="Mine", **{**DEFINITION, "filters": filters})
    changed = {**DEFINITION, "filters": filters, "groups": ["person"]}
    assert _patch(member, {"id": report.id}, definition=changed).status_code == 200


def test_people_and_projects_must_belong_here(admin, ws, shop, omar):
    other = make_workspace("other", UserFactory())
    guest = make_member(ws, "Gina", role=5)
    left = make_member(ws, "Leo")
    ws.workspace_member.filter(member=left).update(is_active=False)
    for person in (other.owner, guest, left):
        response = admin.post(REPORTS, {**HOURS, "people": [str(omar.id), str(person.id)]}, format="json")
        assert response.status_code == 400 and response.json()["field"] == "people"
    theirs = make_project_in(other, "THEIRS", ws.owner)
    away = make_project_in(ws, "AWAY")
    for project in (theirs, away):
        response = admin.post(REPORTS, {**HOURS, "project_id": str(project.id)}, format="json")
        assert response.status_code == 400 and response.json()["field"] == "project_id"
        assert admin.get(REPORTS, {"project": str(project.id)}).status_code == 404
    assert not Report.objects.exists()


def test_placed_in_a_project_counts_only_that_project(admin, member, tess, web, shop):
    log_time(make_issue(web), tess, 60)
    log_time(make_issue(shop), tess, 30)
    saved = _save(admin, project_id=str(shop.id), sharing="team")
    # The project is a place, so it isn't one of the filters people see
    assert saved["project_id"] == str(shop.id) and saved["definition"]["filters"] == []
    body = {"report_id": saved["id"], "today": TODAY.isoformat()}
    assert admin.post(f"{REPORTS}run/", body, format="json").json()["totals"] == {"minutes": 30}
    _save(admin, name="Everything", sharing="team")
    assert _names(admin, project=str(shop.id)) == ["Hours by project"]
    assert _names(admin, project=str(web.id)) == []
    assert member.get(REPORTS, {"project": str(shop.id)}).status_code == 404
    # Clients have more than one project, so a report about them can't be about one
    clients = {**DEFINITION, "source": "clients", "groups": [], "columns": ["client", "minutes"]}
    response = admin.post(REPORTS, {**HOURS, "definition": clients, "project_id": str(shop.id)}, format="json")
    assert response.status_code == 400 and response.json()["field"] == "project_id"
    assert _patch(admin, saved, definition=clients).status_code == 400
    assert _patch(admin, saved, definition=clients, project_id=None).status_code == 200


def test_a_project_someone_left_can_stay(admin, member, omar, ws, shop):
    """Its maker can still change the name after leaving the project."""
    report = Report.objects.create(workspace=ws, owner=omar, name="Shop", project=shop, **DEFINITION)
    assert _patch(member, {"id": report.id}, name="Shop hours").status_code == 200
    assert _patch(member, {"id": report.id}, project_id=str(shop.id)).status_code == 200


def test_the_list_can_be_narrowed_and_paged(admin, member):
    _save(admin, name="A", sharing="team")
    _save(member, name="B")
    _save(member, name="C")
    assert _names(admin) == ["A", "B", "C"] and _names(member) == ["A", "B", "C"]
    assert _names(admin, show="mine") == ["A"] and _names(member, show="mine") == ["B", "C"]
    page = member.get(REPORTS, {"limit": 1, "offset": 1}).json()
    assert [row["name"] for row in page["results"]] == ["B"] and page["total"] == 3
    for query in ({"limit": 201}, {"show": "x"}, {"project": "x"}):
        assert admin.get(REPORTS, query).status_code == 400


def test_unused_after_six_months(admin, ws):
    long_ago = timezone.now() - timedelta(days=200)
    saved = {
        name: _save(admin, name=name) for name in ("Never opened", "Long ago", "Lately", "Emailed", "Paused", "Placed")
    }
    Report.objects.update(created_at=long_ago)
    Report.objects.filter(name="Long ago").update(last_opened_at=long_ago)
    Report.objects.filter(name="Lately").update(last_opened_at=timezone.now())
    for name, state in (("Emailed", "on"), ("Paused", "off")):
        report = Report.objects.get(name=name)
        ReportSchedule.objects.create(workspace=ws, report=report, every="day", time="09:00", format="csv", state=state)
    chart = {"id": "a", "name": "", "width": 2, "report_id": saved["Placed"]["id"]}
    Dashboard.objects.create(workspace=ws, name="Mine", charts=[chart])
    _save(admin, name="New")
    assert _names(admin, show="unused") == ["Long ago", "Never opened", "Paused"]
    unused = {row["name"]: row["is_unused"] for row in admin.get(REPORTS).json()["results"]}
    assert [name for name, value in unused.items() if value] == ["Long ago", "Never opened", "Paused"]
    # Opening one is enough
    admin.get(f"{REPORTS}{saved['Long ago']['id']}/")
    assert "Long ago" not in _names(admin, show="unused")


def test_admins_hear_which_reports_stopped(admin, member, ws, omar):
    report = Report.objects.create(workspace=ws, owner=omar, name="Hours", **DEFINITION)
    ReportSchedule.objects.create(
        workspace=ws, report=report, owner=omar, every="day", time="09:00", format="csv", state="stopped"
    )
    assert admin.get(REPORTS).json()["stopped"] == [
        {"report_id": str(report.id), "name": "Hours", "owner_name": "Omar Reyes"}
    ]
    assert "stopped" not in member.get(REPORTS).json()


def test_two_workspaces(admin, tess, ws):
    other = make_workspace("other", tess)
    report = Report.objects.create(workspace=other, owner=tess, name="Theirs", sharing="team", **DEFINITION)
    assert _names(admin) == []
    for call in (
        admin.get(f"{REPORTS}{report.id}/"),
        _patch(admin, {"id": report.id}, name="x"),
        admin.delete(f"{REPORTS}{report.id}/"),
        admin.get(f"{REPORTS}{uuid4()}/"),
    ):
        assert call.status_code == 404
    report.refresh_from_db()
    assert report.name == "Theirs" and report.deleted_at is None


def test_every_change_is_recorded(admin):
    with mock.patch("plane.app.views.reports.record_activity") as record:
        saved = _save(admin)
        _patch(admin, saved, name="Other name")
        _patch(admin, saved, name="Other name")
        admin.delete(f"{REPORTS}{saved['id']}/")
    assert [call.args[1] for call in record.call_args_list] == ["created", "updated", "deleted"]
    [change] = record.call_args_list[1].kwargs["changes"]
    assert (change.field, change.old, change.new) == ("name", "Hours by project", "Other name")


def test_the_history_never_says_who_gets_it(admin, omar, mia):
    """Everyone who can open a report can read its history."""
    with mock.patch("plane.app.views.reports.record_activity") as record:
        saved = _save(admin, sharing="people", people=[str(omar.id)])
        _patch(admin, saved, people=[str(mia.id)])
        daily = {"every": "day", "time": "09:00", "format": "csv", "people": [str(omar.id)]}
        path = f"{REPORTS}{saved['id']}/schedule/"
        assert admin.put(path, daily, format="json").status_code == 200
        outside = {**daily, "emails": ["books@office.test"], "confirms_outside": True, "version": saved["version"]}
        assert admin.put(path, outside, format="json").status_code == 200
        admin.delete(path)
    changes = [change for call in record.call_args_list for change in call.kwargs.get("changes", ())]
    told = str([(change.field, change.old, change.new) for change in changes])
    for secret in (str(omar.id), str(mia.id), "books@office.test"):
        assert secret not in told
    # The first schedule had no addresses, so there's nothing to say about them
    assert "schedule.emails_count" not in [change.field for change in record.call_args_list[2].kwargs["changes"]]
    # That it changed is still there, also when one person takes the place of another
    [shared] = record.call_args_list[1].kwargs["changes"]
    assert (shared.field, shared.old, shared.new) == ("people_count", 1, 1)
    [sent] = record.call_args_list[3].kwargs["changes"]
    assert (sent.field, sent.old, sent.new) == ("schedule.emails_count", 0, 1)


def test_a_report_goes_with_its_project(admin, eager, tess, web, shop, django_capture_on_commit_callbacks):
    """Without its project it would count every other one."""
    log_time(make_issue(web), tess, 60)
    log_time(make_issue(shop), tess, 600)
    placed, own = _save(admin, project_id=str(web.id), sharing="team"), _save(admin, name="Everything")
    schedule = {"every": "day", "time": "09:00", "format": "csv", "people": [str(tess.id)]}
    assert admin.put(f"{REPORTS}{placed['id']}/schedule/", schedule, format="json").status_code == 200
    # A project with hours stays
    TimeEntry.objects.filter(project=web).delete()
    with django_capture_on_commit_callbacks(execute=True):
        assert admin.delete(f"/api/workspaces/northside/projects/{web.id}/").status_code == 204
    assert _names(admin) == ["Everything"]
    body = {"report_id": placed["id"], "today": TODAY.isoformat()}
    assert admin.post(f"{REPORTS}run/", body, format="json").status_code == 404
    assert not ReportSchedule.objects.exists()
    assert admin.get(f"{REPORTS}{own['id']}/").status_code == 200
