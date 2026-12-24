# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Reports as PDF: the numbers of the page, in the agency's look, and never in the way of anything else."""

import io
from datetime import date, datetime, timedelta
from datetime import timezone as dt_timezone
from unittest import mock

import pytest
from django.db import connection
from openpyxl import load_workbook

from plane.bgtasks.report_task import send_due_reports
from plane.db.models import ClientContact, Profile, Report, ReportExport, ReportSchedule, TimeEntry
from plane.tests.contract.app.report_fixtures import *  # noqa: F403
from plane.tests.contract.app.report_fixtures import (
    REPORTS,
    TODAY,
    client_for,
    log_time,
    make_issue,
    make_project_in,
    make_workspace,
)
from plane.tests.contract.app.test_document_app import PDF, files, live  # noqa: F401
from plane.tests.factories import UserFactory

pytestmark = [pytest.mark.contract, pytest.mark.django_db]

BY_CLIENT = {
    "source": "hours",
    "period": {"key": "this_month"},
    "groups": ["client", "month"],
    "columns": ["minutes", "billable_share"],
    "chart": {"kind": "bars", "column": "minutes"},
}
EVERY_ENTRY = {
    "source": "hours",
    "period": {"key": "this_month"},
    "columns": ["date", "person", "client", "label", "is_billable", "minutes"],
}
TOO_MANY = "A PDF holds 1,000 rows. Pick Excel or CSV for all of them."
NOT_NOW = "We can't make a PDF right now. Pick Excel or CSV, or try again in a while."
UNSUPPORTED = (422, {"error": "unsupported_characters", "characters": ["ሀ"]})
# When the worker looks
NOW = datetime(2026, 12, 22, 9, 5, tzinfo=dt_timezone.utc)


@pytest.fixture
def entries(tess, web, shop, riverside, harbor):
    issue = make_issue(web, labels=["Design", "Copy"])
    log_time(issue, tess, 90)
    log_time(issue, tess, 30, billable=False)
    log_time(make_issue(shop), tess, 20)


def _export(client, base=REPORTS, **body):
    body = {"format": "pdf", "today": TODAY.isoformat(), "week_start": 1, "definition": BY_CLIENT, **body}
    return client.post(f"{base}export/", body, format="json")


def _drawn(client, live, **body):  # noqa: F811
    response = _export(client, **body)
    assert response.status_code == 200, response.content
    return live.bodies()[-1]


def _many(tess, web, count):
    issue = make_issue(web)
    log_time(issue, tess, 1)
    entry = TimeEntry.objects.get()
    TimeEntry.objects.bulk_create(
        TimeEntry(
            workspace=entry.workspace,
            project=entry.project,
            issue=issue,
            user=tess,
            date=entry.date,
            minutes=1,
            billable_minutes=1,
            is_billable=True,
        )
        for _ in range(count - 1)
    )


class TestADownload:
    def test_a_pdf(self, admin, entries, live):  # noqa: F811
        response = _export(admin, name="Hours by client")
        assert response.status_code == 200 and response.content == PDF
        assert response["Content-Type"] == "application/pdf"
        assert response["Content-Disposition"] == "attachment; filename*=UTF-8''Hours%20by%20client.pdf"
        [body] = live.bodies()
        assert (body["template"], body["language"]) == ("report", "en") and body["style"]["name"] == "Northside"
        assert body["data"] == {
            "name": "Hours by client",
            "first": "2026-12-01",
            "last": "2026-12-31",
            "today": "2026-12-22",
            "filters": [],
            "chart": {
                "kind": "bars",
                "label": "Hours",
                "unit": "minutes",
                "total": 140,
                "bars": [
                    {"label": "Riverside", "value": 120, "parts": []},
                    {"label": "Harbor", "value": 20, "parts": []},
                ],
            },
            "columns": [
                {"label": "Client", "kind": "text"},
                {"label": "Month", "kind": "time", "unit": "month"},
                {"label": "Hours", "kind": "minutes"},
                {"label": "Billable share", "kind": "share"},
            ],
            "rows": [["Riverside", "2026-12-01", 120, 0.75], ["Harbor", "2026-12-01", 20, 1.0]],
            "totals": ["Total", None, 140, 0.7857],
            "scope": None,
        }

    def test_the_same_numbers_as_excel(self, admin, entries, live):  # noqa: F811
        data = _drawn(admin, live, definition=EVERY_ENTRY)["data"]
        file = _export(admin, definition=EVERY_ENTRY, format="xlsx").content
        head, *rows, total = [[cell.value for cell in row] for row in load_workbook(io.BytesIO(file)).active]
        assert [column["label"] for column in data["columns"]] == head

        def like_excel(cells):
            cells = [date.fromisoformat(cells[0]) if cells[0] not in (None, "Total") else cells[0], *cells[1:]]
            return [round(cell / 60, 2) if isinstance(cell, int) else cell for cell in cells]

        excel = [[row[0].date(), *(cell or None for cell in row[1:])] for row in rows]
        assert [[cell or None for cell in like_excel(row)] for row in data["rows"]] == excel
        assert like_excel(data["totals"]) == total

    def test_the_words_and_the_language_of_the_reader(self, admin, tess, entries, live):  # noqa: F811
        Profile.objects.update_or_create(user=tess, defaults={"language": "nl"})
        definition = {**BY_CLIENT, "groups": ["client", "is_billable"]}
        labels = {"client": "Klant", "minutes": "Uren", "yes": "Ja", "total": "Totaal"}
        body = _drawn(admin, live, definition=definition, labels=labels)
        assert body["language"] == "nl"
        assert [column["label"] for column in body["data"]["columns"]][::2] == ["Klant", "Uren"]
        assert body["data"]["rows"][0][:2] == ["Riverside", "Ja"] and body["data"]["totals"][0] == "Totaal"
        assert body["data"]["chart"]["label"] == "Uren"

    def test_filters_in_words(self, admin, tess, riverside, entries, live, ws):  # noqa: F811
        filters = [
            {"field": "client", "op": "is", "value": [str(riverside.id), None]},
            {"field": "date", "op": "more", "value": "2026-12-02"},
            {"field": "minutes", "op": "less", "value": 600},
            {"field": "is_billable", "op": "is", "value": True},
            {"field": "priority", "op": "is_not", "value": ["urgent"]},
            {"field": "note", "op": "contains", "value": "call"},
        ]
        data = _drawn(admin, live, definition={**BY_CLIENT, "filters": filters}, labels={"client": "Klant"})["data"]
        assert data["filters"] == [
            {"label": "Klant", "op": "is", "value": "Riverside, Without a client"},
            {"label": "Date", "op": "after", "value": "2026-12-02"},
            {"label": "Hours", "op": "less", "value": 600},
            {"label": "Billable", "op": "is", "value": "Yes"},
            {"label": "Priority", "op": "is_not", "value": "Urgent"},
            {"label": "Note", "op": "contains", "value": "call"},
        ]
        empty = {
            "source": "work_items",
            "date": "created_at",
            "period": {"key": "this_month"},
            "columns": ["work_item", "due_date"],
            "filters": [{"field": "due_date", "op": "empty", "value": None}],
        }
        assert _drawn(admin, live, definition=empty)["data"]["filters"] == [
            {"label": "Due date", "op": "empty", "value": None}
        ]

    def test_a_client_reads_no_filters(
        self,
        admin,
        web,
        shop,
        riverside,
        harbor,
        entries,
        live,  # noqa: F811
        eager,
        outbox,
        django_capture_on_commit_callbacks,
    ):
        """What a report leaves out can be another client."""
        ClientContact.objects.create(company=riverside, name="Cleo", email="cleo@riverside.test")
        filters = [
            {"field": "client", "op": "is", "value": [str(riverside.id)]},
            {"field": "client", "op": "is_not", "value": [str(harbor.id)]},
            {"field": "project", "op": "is_not", "value": [str(shop.id)]},
        ]
        definition = {**BY_CLIENT, "groups": ["month"], "filters": filters}
        assert len(_drawn(admin, live, definition=definition)["data"]["filters"]) == 3
        made = admin.post(REPORTS, {"name": "Hours", "definition": definition}, format="json")
        report = Report.objects.get(pk=made.json()["id"])
        body = {
            **{"every": "day", "time": "09:00", "format": "pdf", "state": "on", "emails": ["cleo@riverside.test"]},
            **{"confirms_outside": True, "version": report.version()},
        }
        assert admin.put(f"{REPORTS}{report.id}/schedule/", body, format="json").status_code == 200
        ReportSchedule.objects.update(next_at=NOW - timedelta(minutes=5))
        with (
            mock.patch("django.utils.timezone.now", return_value=NOW),
            django_capture_on_commit_callbacks(execute=True),
        ):
            send_due_reports()
        [message] = outbox
        assert message.to == ["cleo@riverside.test"] and len(message.attachments) == 1
        data = live.bodies()[-1]["data"]
        assert data["filters"] == [] and data["rows"] == [["2026-12-01", 120, 0.75]]
        assert "Harbor" not in str(data) and "SHOP" not in str(data)

    def test_charts(self, admin, entries, live):  # noqa: F811
        def chart(**changes):
            return _drawn(admin, live, definition={**BY_CLIENT, **changes})["data"]["chart"]

        assert chart(chart={"kind": "table"}) is None
        number = chart(chart={"kind": "number", "column": "billable_share"})
        assert number == {"kind": "number", "label": "Billable share", "unit": "share", "total": 0.7857, "bars": []}
        stacked = chart(groups=["month", "client"], chart={"kind": "stacked", "column": "minutes"})
        assert stacked["time"] == "month" and stacked["bars"] == [
            {
                "label": "2026-12-01",
                "value": 140,
                "parts": [{"label": "Riverside", "value": 120}, {"label": "Harbor", "value": 20}],
            }
        ]
        assert chart(groups=["is_billable"], chart={"kind": "donut", "column": "minutes"})["bars"] == [
            {"label": "Yes", "value": 110, "parts": []},
            {"label": "No", "value": 30, "parts": []},
        ]

    def test_a_long_chart_says_what_it_leaves_out(self, admin, entries, live, monkeypatch):  # noqa: F811
        monkeypatch.setattr("plane.utils.reporting.query.MAX_CHART_ROWS", 1)
        chart = _drawn(admin, live)["data"]["chart"]
        assert len(chart["bars"]) == 1 and chart["rest"] == {"count": 1, "value": 20}

    def test_nothing_in_the_period(self, admin, riverside, live):  # noqa: F811
        for definition in (BY_CLIENT, EVERY_ENTRY):
            data = _drawn(admin, live, definition=definition)["data"]
            assert data["rows"] == [] and data["totals"][0] == "Total"

    def test_too_many_rows(self, admin, tess, web, live):  # noqa: F811
        _many(tess, web, 1000)
        assert len(_drawn(admin, live, definition=EVERY_ENTRY)["data"]["rows"]) == 1000
        log_time(make_issue(web), tess, 1)
        response = _export(admin, definition=EVERY_ENTRY)
        assert response.status_code == 400 and response.json() == {"error": TOO_MANY, "field": "format"}
        assert len(live.bodies()) == 1 and not ReportExport.objects.exists()

    def test_letters_it_cannot_draw(self, admin, entries, live):  # noqa: F811
        live.answer = UNSUPPORTED
        response = _export(admin)
        assert response.status_code == 400 and response.json()["field"] == "format"
        assert "can't show these letters" in response.json()["error"] and "ሀ" in response.json()["error"]
        assert len(live.bodies()) == 1

    @pytest.mark.parametrize("answer", [(500, {}), (503, {}), (413, {"error": "too_long"})])
    def test_the_live_app_is_down(self, admin, entries, live, answer):  # noqa: F811
        live.answer = answer
        response = _export(admin)
        assert response.status_code == 400 and response.json()["field"] == "format"
        text = "This report is too long for a PDF. Pick Excel or CSV." if answer[0] == 413 else NOT_NOW
        assert response.json()["error"] == text

    def test_no_live_app_at_all(self, admin, entries, settings):
        settings.LIVE_URL = None
        assert _export(admin).json() == {"error": NOT_NOW, "field": "format"}

    def test_a_slow_one_arrives_by_email(
        self,
        admin,
        entries,
        live,  # noqa: F811
        eager,
        storage,
        mailoutbox,
        monkeypatch,
    ):
        from plane.utils.reporting.limits import limited_time

        slow = lambda seconds: limited_time(0 if seconds <= 30 else seconds)  # noqa: E731
        monkeypatch.setattr("plane.utils.reporting.export.limited_time", slow)
        assert _export(admin).status_code == 202
        assert list(storage.files.values()) == [PDF] and "is ready" in mailoutbox[0].subject
        live.answer = (500, {})
        assert _export(admin).status_code == 202
        assert "We can&#x27;t make a PDF right now" in mailoutbox[1].alternatives[0][0]


class TestWhoSeesWhat:
    def test_only_your_own_projects(self, admin, member, omar, web, entries, live):  # noqa: F811
        log_time(make_issue(web), omar, 45)
        data = _drawn(member, live, definition={**BY_CLIENT, "groups": ["project"]})["data"]
        assert "SHOP" not in str(data) and data["scope"] == {"seen": 1, "all": 2}
        assert data["rows"] == [["Project WEB", *data["totals"][1:]]]

    def test_two_workspaces(self, admin, tess, entries, live):  # noqa: F811
        owner = UserFactory()
        other = make_workspace("southside", owner)
        log_time(make_issue(make_project_in(other, "SOUTH", owner)), owner, 600)
        assert "SOUTH" not in str(_drawn(admin, live, definition={**BY_CLIENT, "groups": ["project"]})["data"])
        theirs = REPORTS.replace("northside", "southside")
        assert _export(admin, base=theirs).status_code == 403
        report = Report.objects.create(workspace=other, owner=owner, name="Theirs", **BY_CLIENT, sharing="team")
        assert admin.post(f"{REPORTS}{report.id}/export/", {"format": "pdf", "today": "2026-12-22"}).status_code == 404
        # Riverside is a client of the other workspace here, so its name stays there
        data = _export(client_for(owner), base=theirs)
        assert data.status_code == 200 and "Riverside" not in str(live.bodies()[-1])


@pytest.mark.django_db(transaction=True)
def test_no_transaction_while_drawing(admin, entries, live, monkeypatch):  # noqa: F811
    open_ones = []
    draw = live.post

    def post(url, **kwargs):
        open_ones.append(connection.in_atomic_block)
        return draw(url, **kwargs)

    monkeypatch.setattr("plane.utils.documents.requests.post", post)
    assert _export(admin).status_code == 200
    assert open_ones and not any(open_ones)


class TestBySchedule:
    """The same through an email, where nobody is there to pick something else."""

    @pytest.fixture
    def report(self, ws, tess, entries):
        definition = {"date": "date", **BY_CLIENT, "chart": {"kind": "bars", "column": "minutes"}}
        return Report.objects.create(workspace=ws, owner=tess, name="Hours", sharing="team", **definition)

    @pytest.fixture
    def send(self, eager, outbox, admin, report, django_capture_on_commit_callbacks):
        def send(**changes):
            outbox.clear()
            ReportSchedule.objects.all().delete()
            body = {"every": "day", "time": "09:00", "format": "pdf", "state": "on", **changes}
            if changes.get("emails"):
                body = {**body, "confirms_outside": True, "version": Report.objects.get().version()}
            response = admin.put(f"{REPORTS}{report.id}/schedule/", body, format="json")
            assert response.status_code == 200, response.data
            assert response.json()["format"] == "pdf"
            ReportSchedule.objects.update(next_at=NOW - timedelta(minutes=5))
            with (
                mock.patch("django.utils.timezone.now", return_value=NOW),
                django_capture_on_commit_callbacks(execute=True),
            ):
                send_due_reports()
            return [*outbox]

        return send

    def test_everyone_gets_their_own_rows(self, tess, omar, send, live, report):  # noqa: F811
        messages = send(people=[str(tess.id), str(omar.id)])
        assert sorted(message.to[0] for message in messages) == sorted([tess.email, omar.email])
        assert all(message.attachments[0][0] == "Hours.pdf" for message in messages)
        assert all(message.attachments[0][1] == PDF for message in messages)
        drawn = {len(body["data"]["rows"]) for body in live.bodies()}
        assert drawn == {1, 2} and {body["language"] for body in live.bodies()} == {"en"}

    def test_a_test_email(self, admin, tess, report, eager, outbox, live):  # noqa: F811
        path = f"{REPORTS}{report.id}/schedule/test/"
        with mock.patch("django.utils.timezone.now", return_value=NOW):
            assert admin.post(path, {"format": "pdf"}, format="json").status_code == 202
        [message] = outbox
        assert message.to == [tess.email] and message.attachments[0][1] == PDF

    def test_one_that_grew(self, tess, omar, send, live, monkeypatch):  # noqa: F811
        monkeypatch.setattr("plane.utils.reporting.mail.MAX_PDF_ROWS", 1)
        [message] = send(people=[str(tess.id)])
        assert not message.attachments and not live.bodies()
        html = message.alternatives[0][0]
        assert "This one is too long for a PDF. Open the report to download it as Excel." in html
        assert "Riverside" in html

    @pytest.mark.parametrize("answer", [(500, {}), UNSUPPORTED])
    def test_a_pdf_that_fails(self, tess, send, live, answer):  # noqa: F811
        live.answer = answer
        [message] = send(people=[str(tess.id)])
        html = message.alternatives[0][0]
        assert not message.attachments and "Riverside" in html
        assert "Open the report to download it" in html

    def test_outside_the_team(self, tess, send, live, report):  # noqa: F811
        messages = send(emails=["books@office.test"])
        outside = next(message for message in messages if message.to == ["books@office.test"])
        assert outside.attachments[0][1] == PDF
        # No word on projects someone can't see, and no way back into the app
        assert all(body["data"]["scope"] is None for body in live.bodies())
        live.answer = (500, {})
        messages = send(emails=["books@office.test"])
        outside = next(message for message in messages if message.to == ["books@office.test"])
        assert "We couldn&#x27;t make the PDF this time. Ask Tess Hill for the file." in outside.alternatives[0][0]
