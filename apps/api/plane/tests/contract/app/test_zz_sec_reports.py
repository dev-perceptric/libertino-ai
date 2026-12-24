import json
from datetime import timedelta
from unittest import mock

import pytest

from plane.bgtasks.report_task import send_due_reports
from plane.db.models import ClientCompany, ClientContact, Report, ReportSchedule, WorkspaceMember
from plane.tests.contract.app.report_fixtures import *  # noqa: F403
from plane.tests.contract.app.report_fixtures import REPORTS, TODAY, client_for, log_time, make_issue, make_member
from plane.tests.contract.app.test_document_app import files, live  # noqa: F401
from plane.tests.contract.app.test_report_pdf_app import NOW
from plane.utils.modules import turn_on

pytestmark = [pytest.mark.contract, pytest.mark.django_db]


@pytest.mark.parametrize("format", ["pdf", "csv"])
def test_contact_pdf_names_other_client(
    ws, tess, admin, web, shop, riverside, harbor, eager, outbox, live, format, django_capture_on_commit_callbacks  # noqa: F811
):
    log_time(make_issue(web), tess, 60)
    log_time(make_issue(shop), tess, 30)
    ClientContact.objects.create(company=riverside, name="Cleo", email="cleo@riverside.test")
    definition = {
        "source": "hours",
        "date": "date",
        "period": {"key": "this_month"},
        "groups": ["month"],
        "columns": ["minutes"],
        "chart": {"kind": "table"},
        "filters": [
            {"field": "client", "op": "is", "value": [str(riverside.id)]},
            {"field": "client", "op": "is_not", "value": [str(harbor.id)]},
            {"field": "project", "op": "is_not", "value": [str(shop.id)]},
        ],
    }
    made = admin.post(REPORTS, {"name": "Hours", "definition": definition}, format="json")
    assert made.status_code == 201, made.content
    report = Report.objects.get()
    body = {
        **{"every": "day", "time": "09:00", "format": format, "state": "on", "emails": ["cleo@riverside.test"]},
        **{"confirms_outside": True, "version": report.version()},
    }
    saved = admin.put(f"{REPORTS}{report.id}/schedule/", body, format="json")
    assert saved.status_code == 200, saved.content
    ReportSchedule.objects.update(next_at=NOW - timedelta(minutes=5))
    with mock.patch("django.utils.timezone.now", return_value=NOW), django_capture_on_commit_callbacks(execute=True):
        send_due_reports()
    [message] = outbox
    assert message.to == ["cleo@riverside.test"]
    assert "Harbor" not in message.alternatives[0][0] and "SHOP" not in message.alternatives[0][0]
    if format == "csv":
        text = str(message.attachments[0][1])
        assert "Harbor" not in text and "SHOP" not in text
        return
    print("FILTERS", live.bodies()[-1]["data"]["filters"])
    drawn = json.dumps(live.bodies()[-1]["data"])
    assert "Harbor" not in drawn and "SHOP" not in drawn


def test_export_after_money_taken_away(ws, tess, web, riverside, eager, storage, mailoutbox, monkeypatch):
    turn_on(ws, "budgets")
    ClientCompany.objects.filter(pk=riverside.pk).update(hourly_rate="123.45")
    mia = make_member(ws, "Mia", projects=[web])
    WorkspaceMember.objects.filter(member=mia).update(money_access="all")
    log_time(make_issue(web), tess, 60)
    monkeypatch.setattr("plane.utils.reporting.export.MAX_DIRECT", 0)
    client = client_for(mia)
    definition = {"source": "hours", "period": {"key": "this_month"}, "groups": ["client"], "columns": ["worth"]}
    body = {"format": "csv", "today": TODAY.isoformat(), "week_start": 1, "definition": definition}
    answer = client.post(f"{REPORTS}export/", body, format="json")
    assert answer.status_code == 202, answer.content
    assert "123.45" in str(list(storage.files.values()))
    WorkspaceMember.objects.filter(member=mia).update(money_access="none")
    again = client.get(f"{REPORTS}exports/{answer.json()['id']}/")
    print("DOWNLOAD", again.status_code, again.get("Location"))
    assert again.status_code in (403, 404, 410)
