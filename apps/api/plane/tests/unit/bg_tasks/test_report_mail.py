# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""What an emailed report says, to someone on the team and to someone outside."""

from datetime import date

import pytest

from plane.tests.contract.app.report_fixtures import *  # noqa: F403
from plane.tests.contract.app.report_fixtures import (
    TODAY,
    log_time,
    make_company,
    make_issue,
    make_project_in,
)
from plane.utils.reporting.definition import clean_definition
from plane.utils.reporting.limits import TooSlow
from plane.utils.reporting.mail import send_report
from plane.utils.reporting.query import Reader
from plane.utils.reporting.words import dates_text, duration

pytestmark = [pytest.mark.unit, pytest.mark.django_db]

BY_CLIENT = {
    "source": "hours",
    "period": {"key": "last_month"},
    "groups": ["client", "person"],
    "columns": ["minutes", "billable_share"],
}


@pytest.fixture
def november(tess, web, shop, riverside, harbor):
    log_time(make_issue(web), tess, 150, day=date(2026, 11, 3))
    log_time(make_issue(shop), tess, 45, day=date(2026, 11, 4))


def _send(outbox, user, workspace, definition=BY_CLIENT, name="Hours by client", **options):
    reader = Reader(user, workspace, TODAY, 1)
    options = {"to": user.email, "format": "csv", "url": "/northside/reports/1", "is_outside": False, **options}
    sent = send_report(clean_definition(definition, reader), reader, name=name, **options)
    return outbox[-1] if sent else None


def _html(message):
    return message.alternatives[0][0]


def test_what_it_says(outbox, tess, ws, november):
    message = _send(outbox, tess, ws)
    assert message.subject == "Hours by client, 1 – 30 November 2026"
    assert message.to == [tess.email] and message.from_email == "Northside <hello@libertino.test>"
    html = _html(message)
    for text in ("1 – 30 November 2026", "Riverside", "2h 30m", "Harbor", "45m", "Total", "3h 15m", "100%"):
        assert text in html, text
    assert "Open the report" in html and "/northside/reports/1" in html
    # Everything is in it, so there's nothing to say about what isn't
    assert "You see" not in html and "Sent by Northside" in html
    [(name, content, kind)] = message.attachments
    assert name == "Hours by client.csv" and "Tess Hill" in content and kind.startswith("text/csv")


def test_each_person_gets_their_own_numbers(outbox, tess, omar, ws, november):
    hers, his = _send(outbox, tess, ws), _send(outbox, omar, ws)
    assert "Harbor" in _html(hers) and "Harbor" in str(hers.attachments)
    assert "Harbor" not in _html(his) and "Harbor" not in str(his.attachments)
    assert "2h 30m" in _html(his) and "You see 1 of 2 projects" in _html(his)


def test_at_most_twenty_rows(outbox, tess, ws):
    for number in range(23):
        project = make_project_in(ws, f"P{number}", tess)
        make_company(ws, f"Client {number:02}", project)
        log_time(make_issue(project), tess, 100 - number, day=date(2026, 11, 3))
    html = _html(_send(outbox, tess, ws))
    assert "Client 19" in html and "Client 20" not in html and "And 3 more" in html


def test_a_name_with_a_line_break_or_html(outbox, tess, ws, november):
    message = _send(outbox, tess, ws, name="Hours\r\nBcc: x@y.test <b>now</b>")
    assert "\n" not in message.subject and message.subject.startswith("Hours Bcc: x@y.test")
    assert "<b>now</b>" not in _html(message) and "&lt;b&gt;now" in _html(message)
    assert message.recipients() == [tess.email]


def test_outside_has_no_link(outbox, tess, ws, november):
    message = _send(outbox, tess, ws, to="books@office.test", is_outside=True)
    html = _html(message)
    assert message.to == ["books@office.test"]
    assert "/northside/" not in html and "Open the report" not in html and "You see" not in html
    assert "Sent by Tess Hill at Northside" in html and "Harbor" in html


def test_empty_returns_false(outbox, tess, ws, web):
    assert _send(outbox, tess, ws) is None and not outbox
    message = _send(outbox, tess, ws, skips_empty=False)
    assert "Nothing in this period" in _html(message) and not message.attachments


def test_too_long_for_an_email(outbox, tess, ws, november, monkeypatch):
    monkeypatch.setattr("plane.utils.reporting.mail.MAX_ATTACHED", 1)
    message = _send(outbox, tess, ws)
    assert not message.attachments and "Riverside" in _html(message)
    assert "This one is too long for an email. Open the report to download it." in _html(message)
    outside = _html(_send(outbox, tess, ws, is_outside=True))
    assert "Open the report" not in outside and "Ask Tess Hill for the file" in outside


def test_too_slow_for_an_email(outbox, tess, ws, november, monkeypatch):
    def too_slow(*args, **kwargs):
        raise TooSlow

    monkeypatch.setattr("plane.utils.reporting.mail.run_report", too_slow)
    message = _send(outbox, tess, ws)
    assert "takes too long" in _html(message) and not message.attachments


def test_every_kind_of_report(outbox, tess, ws, november, riverside):
    items = {"source": "work_items", "columns": ["work_item", "client", "project", "is_late", "priority", "due_date"]}
    html = _html(_send(outbox, tess, ws, items, name="Open work"))
    assert "22 December 2026" in html and "WEB-1 Homepage" in html and ">No<" in html
    for group, text in (("month", "November 2026"), ("week", "Week of 2 November 2026"), ("quarter", "Q4 2026")):
        assert text in _html(_send(outbox, tess, ws, {**BY_CLIENT, "groups": [group]}))
    numbers = {**BY_CLIENT, "source": "clients", "groups": [], "columns": ["client", "minutes", "open_count"]}
    message = _send(outbox, tess, ws, numbers, format="xlsx")
    assert "Riverside" in _html(message) and message.attachments[0][0].endswith(".xlsx")


@pytest.mark.parametrize(
    "start,end,text",
    [
        (date(2026, 11, 1), date(2026, 11, 30), "1 – 30 November 2026"),
        (date(2026, 11, 30), date(2026, 12, 6), "30 November – 6 December 2026"),
        (date(2026, 12, 28), date(2027, 1, 3), "28 December 2026 – 3 January 2027"),
        (date(2026, 12, 1), date(2026, 12, 1), "1 December 2026"),
    ],
)
def test_dates_text(start, end, text):
    assert dates_text(start, end) == text


@pytest.mark.parametrize("minutes,text", [(0, "0m"), (45, "45m"), (60, "1h"), (6090, "101h 30m")])
def test_duration(minutes, text):
    assert duration(minutes) == text
