# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Files of reports: the same as the page, safe to open, and private when they arrive by email."""

import csv
import io
from datetime import datetime, timedelta
from unittest import mock
from uuid import uuid4

import pytest
from django.urls import resolve
from django.utils import timezone
from openpyxl import load_workbook

from plane.bgtasks.report_task import delete_old_exports, export_report
from plane.db.models import ClientCompany, FileAsset, Report, ReportExport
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
from plane.utils.modules import turn_on
from plane.utils.reporting.limits import TooSlow

pytestmark = [pytest.mark.contract, pytest.mark.django_db]

BY_CLIENT = {
    "source": "hours",
    "period": {"key": "this_month"},
    "groups": ["client", "month"],
    "columns": ["minutes", "billable_share"],
}
EVERY_ENTRY = {
    "source": "hours",
    "period": {"key": "this_month"},
    "columns": ["date", "person", "client", "label", "is_billable", "minutes", "billable_share"],
    "sort": {"column": "minutes", "descending": True},
}


@pytest.fixture
def entries(tess, web, shop, riverside, harbor):
    issue = make_issue(web, labels=["Design", "Copy"])
    log_time(issue, tess, 90)
    log_time(issue, tess, 30, billable=False)
    log_time(make_issue(shop), tess, 20)


def _export(client, path="export/", **body):
    body = {"format": "csv", "today": TODAY.isoformat(), "week_start": 1, **body}
    return client.post(f"{REPORTS}{path}", body, format="json")


def _rows(response):
    assert response.status_code == 200, response.content
    if response["Content-Type"].startswith("text/csv"):
        text = response.content.decode("utf-8")
        assert text.startswith("\ufeff")
        return list(csv.reader(io.StringIO(text[1:])))
    sheet = load_workbook(io.BytesIO(response.content)).active
    return [[cell.value for cell in row] for row in sheet.iter_rows()]


class TestFiles:
    def test_a_grouped_csv(self, admin, entries):
        response = _export(admin, definition=BY_CLIENT, name="Hours by client")
        assert _rows(response) == [
            ["Client", "Month", "Hours", "Billable share"],
            ["Riverside", "2026-12-01", "2.00", "75.00%"],
            ["Harbor", "2026-12-01", "0.33", "100.00%"],
        ]
        assert response["Content-Disposition"] == "attachment; filename*=UTF-8''Hours%20by%20client.csv"

    def test_a_csv_of_every_record(self, admin, entries):
        assert _rows(_export(admin, definition=EVERY_ENTRY)) == [
            ["Date", "Person", "Client", "Labels", "Billable", "Hours", "Billable share"],
            ["2026-12-22", "Tess Hill", "Riverside", "Copy, Design", "Yes", "1.50", "100.00%"],
            ["2026-12-22", "Tess Hill", "Riverside", "Copy, Design", "No", "0.50", "0.00%"],
            ["2026-12-22", "Tess Hill", "Harbor", "", "Yes", "0.33", "100.00%"],
        ]

    def test_excel_has_real_dates_and_ends_with_the_total(self, admin, entries):
        response = _export(admin, definition=EVERY_ENTRY, format="xlsx", name="x")
        rows = _rows(response)
        assert rows[1][0] == datetime(2026, 12, 22) and rows[1][5] == 1.5 and rows[1][6] == 1
        assert rows[-1] == ["Total", None, None, None, None, pytest.approx(140 / 60, abs=0.01), 0.7857]
        sheet = load_workbook(io.BytesIO(response.content)).active
        assert sheet["G2"].number_format == "0.00%" and sheet["F2"].number_format == "0.00"
        assert _rows(_export(admin, definition=BY_CLIENT, format="xlsx"))[1][1] == datetime(2026, 12, 1)

    def test_the_words_of_the_reader(self, admin, web, tess, entries):
        labels = {"client": "Klant", "minutes": "Uren", "none": "-", "unknown": "x", "month": "m" * 101}
        rows = _rows(_export(admin, definition=BY_CLIENT, labels=labels))
        assert rows[0] == ["Klant", "Month", "Uren", "Billable share"]
        without_client = {**BY_CLIENT, "groups": ["priority"], "columns": ["minutes"]}
        rows = _rows(_export(admin, definition=without_client, labels={"priority.none": "Geen"}))
        assert rows[1:] == [["Geen", "2.33"]]

    def test_work_without_a_client(self, admin, ws, tess):
        project = make_project_in(ws, "INT", tess)
        log_time(make_issue(project), tess, 60)
        assert _rows(_export(admin, definition=BY_CLIENT))[1][0] == "Without a client"
        labels = {"none": "Geen", "none.client": "Zonder klant"}
        assert _rows(_export(admin, definition=BY_CLIENT, labels=labels))[1][0] == "Zonder klant"
        assert _rows(_export(admin, definition={**BY_CLIENT, "groups": ["label"]}, labels=labels))[1][0] == "Geen"

    def test_projects_and_clients(self, admin, entries):
        definition = {
            "source": "projects",
            "period": {"key": "this_month"},
            "columns": ["project", "client", "is_archived", "minutes", "open_count"],
        }
        rows = _rows(_export(admin, definition=definition, format="xlsx"))
        assert rows[1:] == [
            ["Project SHOP", "Harbor", "No", 0.33, 1],
            ["Project WEB", "Riverside", "No", 2, 1],
            ["Total", None, None, 2.33, 2],
        ]

    @pytest.mark.parametrize("format", ["csv", "xlsx"])
    def test_each_person_gets_their_own_numbers(self, member, admin, entries, format):
        assert [row[0] for row in _rows(_export(member, definition=BY_CLIENT, format=format))][1:2] == ["Riverside"]
        assert "Harbor" not in str(_rows(_export(member, definition=BY_CLIENT, format=format)))
        assert "Harbor" in str(_rows(_export(admin, definition=BY_CLIENT, format=format)))

    @pytest.mark.parametrize("format", ["csv", "xlsx"])
    def test_names_cannot_start_a_formula(self, admin, ws, tess, format):
        project = make_project_in(ws, "ODD", tess)
        company = make_company(ws, "=HYPERLINK(1)", project)
        issue = make_issue(project, labels=["+1"])
        log_time(issue, tess, 60)
        definition = {**EVERY_ENTRY, "columns": ["client", "label", "minutes"], "sort": {}}
        rows = _rows(_export(admin, definition=definition, name="@x", format=format, labels={"client": "=1+1"}))
        assert rows[0][0] == "'=1+1" and rows[1][:2] == ["'" + company.name, "'+1"]
        assert _rows(_export(admin, definition=BY_CLIENT, format=format))[1][0] == "'=HYPERLINK(1)"

    def test_odd_characters_do_not_break_excel(self, admin, web, tess):
        log_time(make_issue(web), tess, 60, note="a\x07b\x0bc")
        rows = _rows(_export(admin, definition={**EVERY_ENTRY, "columns": ["note", "minutes"]}, format="xlsx"))
        assert rows[1][0] == "abc"

    def test_a_saved_report_has_its_own_name(self, admin, member, ws, tess, entries):
        report = Report.objects.create(workspace=ws, owner=tess, name="Hours/of: us\r\nx", **BY_CLIENT)
        response = _export(admin, f"{report.id}/export/")
        assert len(_rows(response)) == 3
        assert "%0D" not in response["Content-Disposition"] and "%2F" not in response["Content-Disposition"]
        changed = {**BY_CLIENT, "groups": ["person"]}
        assert _rows(_export(admin, f"{report.id}/export/", definition=changed))[1][0] == "Tess Hill"
        # A private report of someone else
        assert _export(member, f"{report.id}/export/").status_code == 404

    @pytest.mark.parametrize("body", [{"format": "docx"}, {"definition": None}, {"name": "x" * 101}, {"labels": "x"}])
    def test_refuses(self, admin, body):
        assert _export(admin, **{"definition": BY_CLIENT, **body}).status_code == 400

    def test_guests_and_strangers_stay_out(self, ws, web):
        report = Report.objects.create(workspace=ws, name="Hours", sharing="team", **BY_CLIENT)
        for user in (make_member(ws, "Gina", role=5, projects=[web]), UserFactory()):
            client = client_for(user)
            assert _export(client, definition=BY_CLIENT).status_code == 403
            assert _export(client, f"{report.id}/export/").status_code == 403
            assert client.get(f"{REPORTS}exports/{uuid4()}/").status_code == 403


class TestLongFiles:
    @pytest.fixture(autouse=True)
    def small(self, monkeypatch):
        monkeypatch.setattr("plane.utils.reporting.export.MAX_DIRECT", 2)

    def _ask(self, client, **body):
        response = _export(client, definition=EVERY_ENTRY, name="Every entry", **body)
        assert response.status_code == 202, response.content
        return response.json()

    def test_they_arrive_by_email(self, admin, tess, ws, entries, eager, storage, mailoutbox):
        answer = self._ask(admin)
        assert answer["email"] == tess.email
        [message] = mailoutbox
        assert message.to == [tess.email] and "Every entry" in message.subject
        assert f"/northside/reports?download={answer['id']}" in message.alternatives[0][0]
        export = ReportExport.objects.get(pk=answer["id"])
        assert (export.state, export.rows) == ("ready", 3)
        assert timedelta(days=6) < export.expires_at - timezone.now() <= timedelta(days=7)
        assert export.asset.entity_type == "PRIVATE_REPORT_EXPORT" and export.asset.created_by_id is None
        [content] = storage.files.values()
        assert content.decode("utf-8-sig").splitlines()[1].startswith("2026-12-22,Tess Hill")

    def test_the_link_is_private_and_ends(self, admin, member, tess, ws, entries, eager, storage):
        path = f"{REPORTS}exports/{self._ask(admin)['id']}/"
        response = admin.get(path)
        assert response.status_code == 302 and response["Location"].startswith("https://files.test/")
        assert storage.links[-1] == {"expiration": 60, "disposition": "attachment", "filename": "Every entry.csv"}
        other_admin = client_for(make_member(ws, "Ada", role=20))
        for client in (member, other_admin):
            assert client.get(path).status_code == 404
        make_workspace("other", tess)
        assert admin.get(path.replace("northside", "other")).status_code == 404
        ReportExport.objects.update(expires_at=timezone.now() - timedelta(minutes=1))
        assert admin.get(path).status_code == 410
        ReportExport.objects.update(expires_at=timezone.now() + timedelta(days=1))
        ws.workspace_member.filter(member=tess).update(is_active=False)
        assert admin.get(path).status_code == 403

    def test_someone_who_may_not_see_the_amounts_anymore(
        self, ws, web, riverside, entries, eager, storage, monkeypatch
    ):
        """Asking for a file takes the access they have now, and so does getting it."""
        monkeypatch.setattr("plane.utils.reporting.export.MAX_DIRECT", 0)
        turn_on(ws, "budgets")
        ClientCompany.objects.filter(pk=riverside.pk).update(hourly_rate="123.00")
        mia = make_member(ws, "Mia", projects=[web])
        client, mine = client_for(mia), ws.workspace_member.filter(member=mia)

        def ask(money):
            mine.update(money_access=money)
            definition = {**EVERY_ENTRY, "columns": [*EVERY_ENTRY["columns"], "worth"]}
            response = _export(client, definition=definition, name=f"Money {money}")
            assert response.status_code == 202, response.content
            return f"{REPORTS}exports/{response.json()['id']}/"

        without, with_amounts = ask("none"), ask("all")
        assert [b"123.00" in content for content in storage.files.values()] == [False, True]
        assert client.get(with_amounts).status_code == 302
        mine.update(money_access="none")
        refused = client.get(with_amounts)
        assert (refused.status_code, refused.json()["error"]) == (
            403,
            "This file has numbers you can't see anymore. Download the report again.",
        )
        # That one never had them
        assert client.get(without).status_code == 302

    def test_the_file_is_closed_everywhere_else(self, admin, tess, ws, web, entries, eager, storage):
        self._ask(admin)
        asset = FileAsset.objects.get(entity_type="PRIVATE_REPORT_EXPORT")
        key = str(asset.asset).split("/", 1)[1]
        app, project = f"/api/assets/v2/workspaces/{ws.slug}/", f"projects/{web.id}/"
        body = {"entity_type": "PROJECT_COVER", "project_id": str(web.id), "asset_ids": [str(asset.id)]}
        tries = [
            ("get", f"{app}{asset.id}/"),
            ("patch", f"{app}{asset.id}/"),
            ("delete", f"{app}{asset.id}/"),
            ("get", f"{app}{project}{asset.id}/"),
            ("patch", f"{app}{project}{asset.id}/"),
            ("delete", f"{app}{project}{asset.id}/"),
            ("get", f"{app}download/{asset.id}/"),
            ("get", f"{app}{project}download/{asset.id}/"),
            ("post", f"{app}duplicate-assets/{asset.id}/"),
            ("post", f"{app}restore/{asset.id}/"),
            ("get", f"{app}check/{asset.id}/"),
            ("post", f"{app}{project}{web.id}/bulk/"),
            ("get", f"/api/assets/v2/static/{asset.id}/"),
            ("patch", f"/api/assets/v2/user-assets/{asset.id}/"),
            ("delete", f"/api/assets/v2/user-assets/{asset.id}/"),
            ("delete", f"/api/workspaces/file-assets/{ws.id}/{key}/"),
            ("post", f"/api/workspaces/file-assets/{ws.id}/{key}/restore/"),
            ("get", f"/api/workspaces/file-assets/{ws.id}/{key}/"),
            ("get", f"/api/v1/workspaces/{ws.slug}/assets/{asset.id}/"),
            ("patch", f"/api/v1/workspaces/{ws.slug}/assets/{asset.id}/"),
            ("patch", f"/api/v1/assets/user-assets/{asset.id}/"),
            ("delete", f"/api/v1/assets/user-assets/{asset.id}/"),
        ]
        for method, path in tries:
            resolve(path)  # A typo here would look like a refusal
            answer = admin.get(path) if method == "get" else getattr(admin, method)(path, body, format="json")
            # Two of them answer 200, and say it isn't there
            refused = answer.status_code in (400, 401, 403, 404) or (
                answer.status_code == 200 and False in (answer.json().get("status"), answer.json().get("exists"))
            )
            assert refused, (method, path, answer.status_code)
        before = asset.updated_at
        asset.refresh_from_db()
        assert asset.updated_at == before and not asset.is_deleted and asset.project_id is None

    def test_a_slow_file_arrives_by_email_too(self, admin, entries, monkeypatch, eager, storage, mailoutbox):
        monkeypatch.setattr("plane.utils.reporting.export.MAX_DIRECT", 50_000)
        from plane.utils.reporting.limits import limited_time

        slow = lambda seconds: limited_time(0 if seconds <= 30 else seconds)  # noqa: E731
        monkeypatch.setattr("plane.utils.reporting.export.limited_time", slow)
        self._ask(admin)
        assert len(mailoutbox) == 1

    def test_far_too_many_rows(self, admin, entries, monkeypatch):
        monkeypatch.setattr("plane.utils.reporting.export.MAX_ROWS", 2)
        response = _export(admin, definition=EVERY_ENTRY)
        assert response.status_code == 400 and "Pick a shorter period" in response.json()["error"]
        assert not ReportExport.objects.exists()

    def test_asking_twice_makes_one_file(self, admin, member, entries, monkeypatch):
        with mock.patch("plane.bgtasks.report_task.export_report.delay") as start:
            first = self._ask(admin)
            assert self._ask(admin) == first
            assert self._ask(admin, format="xlsx") != first
        assert start.call_count == 2
        # It isn't there yet
        assert admin.get(f"{REPORTS}exports/{first['id']}/").status_code == 202

    @pytest.mark.parametrize("trouble", ["storage", "slow", "bug"])
    def test_a_failed_export_says_so(self, admin, tess, entries, eager, storage, mailoutbox, monkeypatch, trouble):
        if trouble == "storage":
            storage.is_down = True
        else:
            error = TooSlow if trouble == "slow" else RuntimeError("secret")
            monkeypatch.setattr("plane.utils.reporting.export.make_file", mock.Mock(side_effect=error))
        answer = self._ask(admin)
        export = ReportExport.objects.get(pk=answer["id"])
        assert export.state == "failed" and export.asset is None and not FileAsset.objects.exists()
        [message] = mailoutbox
        assert message.to == [tess.email] and "We couldn't make your file" in message.subject
        assert "secret" not in message.body
        assert admin.get(f"{REPORTS}exports/{export.id}/").status_code == 400

    def test_delivered_twice_makes_one_file(self, admin, entries, eager, storage, mailoutbox):
        answer = self._ask(admin)
        export_report(answer["id"])
        assert len(mailoutbox) == 1 and len(storage.files) == 1

    def test_someone_who_left_gets_no_file(self, admin, tess, ws, entries, storage, mailoutbox):
        with mock.patch("plane.bgtasks.report_task.export_report.delay"):
            answer = self._ask(admin)
        ws.workspace_member.filter(member=tess).update(is_active=False)
        export_report(answer["id"])
        assert not mailoutbox and not storage.files
        assert ReportExport.objects.get(pk=answer["id"]).state == "failed"

    def test_old_files_go_away(self, admin, entries, eager, storage):
        old, new = self._ask(admin), self._ask(admin, format="xlsx")
        ReportExport.objects.filter(pk=old["id"]).update(expires_at=timezone.now() - timedelta(days=1))
        delete_old_exports()
        assert len(storage.files) == 1 and FileAsset.all_objects.count() == 1
        assert admin.get(f"{REPORTS}exports/{old['id']}/").status_code == 410
        assert admin.get(f"{REPORTS}exports/{new['id']}/").status_code == 302
        ReportExport.objects.filter(pk=old["id"]).update(created_at=timezone.now() - timedelta(days=60))
        delete_old_exports()
        assert not ReportExport.all_objects.filter(pk=old["id"]).exists()

    def test_a_file_that_cannot_be_deleted_is_tried_again(self, admin, entries, eager, storage):
        self._ask(admin)
        ReportExport.objects.update(expires_at=timezone.now() - timedelta(days=1))
        storage.is_down = True
        delete_old_exports()
        assert FileAsset.objects.count() == 1
        storage.is_down = False
        delete_old_exports()
        assert not FileAsset.all_objects.exists() and not storage.files
