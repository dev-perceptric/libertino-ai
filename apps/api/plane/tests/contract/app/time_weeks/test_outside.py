# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""What other parts of the app tell about hours that need a yes: reports to clients, and the runs of rules."""

import pytest
from django.core import mail

from plane.db.models import AutomationRun, ClientContact, Report, ReportSchedule
from plane.tests.contract.app.automations.helpers import add_rule, tell
from plane.tests.contract.app.time_weeks.conftest import HOUR, added, decide, send, set_manager, switch
from plane.utils.modules import turn_on
from plane.utils.reporting.schedule import send_to_one, send_to_user

pytestmark = [pytest.mark.contract, pytest.mark.django_db, pytest.mark.usefixtures("approval")]


class TestReportsToAClient:
    """Clients only read hours that were approved. The team reads all of them."""

    def report(self, ws, admin, bakery, source="hours", **fields):
        groups = {"groups": ["person"]} if source == "hours" else {"groups": []}
        return Report.objects.create(
            **{
                "workspace": ws,
                "owner": admin.user,
                "name": "Hours",
                "source": source,
                "date": "date",
                "period": {"key": "this_month"},
                "filters": [{"field": "client", "op": "is", "value": [str(bakery.id)]}],
                "columns": ["minutes", "billable_minutes"],
                "sort": {},
                "chart": {"kind": "table"},
                **groups,
                **fields,
            }
        )

    @pytest.fixture(autouse=True)
    def by_mail(self, ws, monkeypatch):
        turn_on(ws, "reports")
        config = ("localhost", "", "", "25", "0", "0", "Libertino <hi@libertino.test>")
        monkeypatch.setattr("plane.utils.reporting.mail.get_email_configuration", lambda: config)
        backend = "django.core.mail.backends.locmem.EmailBackend"
        monkeypatch.setattr("plane.utils.reporting.mail.get_connection", lambda **_: mail.get_connection(backend))

    @pytest.fixture
    def schedule(self, ws, admin, bakery):
        ClientContact.objects.create(company=bakery, name="Cleo", email="cleo@bakery.test")

        def make(report):
            data = {"every": "day", "weekday": 0, "day": 1, "time": "09:00", "people": [], "format": "csv"}
            data |= {"emails": ["cleo@bakery.test"], "skips_empty": False, "state": "on", "confirms_outside": True}
            admin.ok("put", f"reports/{report.id}/schedule/", {**data, "version": report.version()})
            return ReportSchedule.objects.get(report=report)

        return make

    def sent(self, schedule):
        mail.outbox.clear()
        send_to_one(schedule, "2026-12-22", email="cleo@bakery.test")
        [message] = mail.outbox
        return [content for _, content, _ in message.attachments], message.body

    def test_only_what_was_approved(self, ws, admin, web, bakery, marco, schedule):
        yes = added(marco, web, minutes=2 * HOUR, date="2026-12-15")
        report = self.report(ws, admin, bakery)
        plan = schedule(report)
        week_id = send(marco)
        decide(admin, week_id)
        added(marco, web, minutes=5 * HOUR, date="2026-12-15")
        [file], body = self.sent(plan)
        assert "Marco Diaz,2.00,2.00" in str(file) and "7" not in str(file), yes
        assert "2h" in body and "7h" not in body
        # The team works with all of them
        mail.outbox.clear()
        send_to_user(report, admin.user, "2026-12-22", "csv", skips_empty=False)
        assert "Marco Diaz,7.00,7.00" in str(mail.outbox[0].attachments[0])
        # Nobody has to approve anything here anymore
        switch(admin, False)
        [file], _ = self.sent(plan)
        assert "Marco Diaz,7.00,7.00" in str(file)

    def test_hours_in_a_report_about_clients(self, ws, admin, web, bakery, marco, schedule):
        added(marco, web, minutes=5 * HOUR, date="2026-12-15")
        send(marco)
        plan = schedule(self.report(ws, admin, bakery, "clients", columns=["client", "minutes"], date="", period={}))
        [file], _ = self.sent(plan)
        assert "Bakery" in str(file) and "5" not in str(file)


class TestRunsAboutAWeek:
    """A week has no project. Only its person and whoever approves it read about it."""

    def test_who_reads_them(self, ws, admin, web, marco, nora, person, monkeypatch, django_capture_on_commit_callbacks):
        turn_on(ws, "automations")
        omar = person(projects=[web], name="Omar")
        rule = add_rule(admin.user, ws, "time_week.sent", [tell("workspace_admins", text="{person} {first_day}")])
        added(marco, web, date="2026-12-15")
        monkeypatch.setattr("plane.celery.app.conf.task_always_eager", True)
        with django_capture_on_commit_callbacks(execute=True):
            send(marco)
        assert AutomationRun.objects.get().record_name == "Marco Diaz, 2026-12-14"

        def names(who):
            runs = who.ok("get", f"automations/{rule.id}/runs/")["results"]
            [row] = [row for row in who.ok("get", "automations/")["automations"] if row["id"] == str(rule.id)]
            assert bool(row["last_run"]) == bool(runs)
            return [run["record_name"] for run in runs]

        assert names(omar) == []
        assert names(admin) == names(nora) == names(marco) == ["Marco Diaz, 2026-12-14"]
        set_manager(marco, omar)
        assert names(omar) == ["Marco Diaz, 2026-12-14"]
