# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""A draft for each client on the first working day of the month, and who hears about it."""

from datetime import date

import pytest
from django.core import mail
from django.utils import timezone

from plane.bgtasks.client_report_task import make_monthly_drafts
from plane.db.models import (
    Budget,
    ClientReport,
    ClientReportSettings,
    Holiday,
    HolidayCalendar,
    Notification,
    WorkingHours,
    WorkspaceMember,
)
from plane.tests.contract.app.budget.conftest import Person
from plane.utils.modules import turn_off

pytestmark = [pytest.mark.contract, pytest.mark.django_db]


@pytest.fixture
def new_year(ws):
    calendar, _ = HolidayCalendar.objects.get_or_create(workspace=ws, is_default=True, defaults={"name": "Ours"})
    Holiday.objects.create(calendar=calendar, workspace=ws, date=date(2027, 1, 1), name="New Year's Day")


@pytest.fixture
def switched_on(ws, admin, bakery, december, new_year):
    return settings_of(admin, bakery, makes_drafts=True, person_id=str(admin.user.id))


@pytest.fixture
def run(clock):
    """The hourly check at a moment in UTC."""

    def go(moment):
        clock(moment)
        return make_monthly_drafts(timezone.now())

    return go


def settings_of(who, client, **data):
    return who.ok("patch" if data else "get", f"clients/{client.id}/report-settings/", data or None)


class TestWhen:
    def test_january(self, admin, switched_on, run):
        """The 1st is a holiday, and then it's a weekend."""
        for moment in ("2027-01-01T09:20", "2027-01-02T09:20", "2027-01-03T23:20", "2027-01-04T06:20"):
            assert run(moment) == 0, moment
        assert run("2027-01-04T07:20") == 1
        report = ClientReport.objects.get()
        assert (report.first_day, report.last_day) == (date(2026, 12, 1), date(2026, 12, 31))
        assert (report.is_whole_client, report.is_by_itself, report.owner) == (True, True, admin.user)
        [created] = admin.ok("get", f"activity/client_report/{report.id}/")["results"]
        assert (created["verb"], created["actor"]) == ("created", None)

    def test_somebody_who_starts_on_wednesday(self, ws, admin, switched_on, run):
        hours = {"minutes": [0, 0, 480, 480, 480, 0, 0], "starts_on": date(2020, 1, 1), "state": "confirmed"}
        WorkingHours.objects.create(workspace=ws, user=admin.user, **hours)
        assert run("2027-01-05T09:20") == 0
        assert run("2027-01-06T09:20") == 1

    def test_twice_an_hour_and_after_downtime(self, switched_on, run):
        assert run("2027-01-06T09:20") == 1
        assert run("2027-01-06T09:21") == 0
        assert run("2027-01-07T09:20") == 0
        assert ClientReport.objects.count() == 1

    def test_too_late(self, switched_on, run):
        assert run("2027-01-15T09:20") == 0

    def test_a_deleted_draft_stays_away(self, admin, switched_on, run):
        run("2027-01-04T09:20")
        admin.call("delete", f"client-reports/{ClientReport.objects.get().id}/")
        assert run("2027-01-04T10:20") == 0

    def test_one_that_is_there_already(self, admin, switched_on, make_report, run):
        make_report()
        assert run("2027-01-04T09:20") == 0

    def test_sydney(self, ws, switched_on, run):
        """Monday morning there is still Sunday evening in UTC."""
        ws.timezone = "Australia/Sydney"
        ws.save()
        assert run("2027-01-03T19:20") == 0
        assert run("2027-01-03T20:20") == 1


class TestWhat:
    def test_an_empty_month(self, admin, make_client, web, new_year, run):
        settings_of(admin, make_client("Quiet", web), makes_drafts=True)
        assert run("2027-01-04T09:20") == 0
        assert not ClientReport.all_objects.exists()
        assert not Notification.objects.exists()

    def test_switched_off(self, ws, admin, bakery, switched_on, run):
        settings_of(admin, bakery, makes_drafts=False)
        assert run("2027-01-04T09:20") == 0
        settings_of(admin, bakery, makes_drafts=True)
        turn_off(ws, "reports")
        assert run("2027-01-04T09:20") == 0

    def test_a_client_who_left(self, bakery, switched_on, run):
        bakery.archived_at = timezone.now()
        bakery.save()
        assert run("2027-01-04T09:20") == 0

    def test_nobody_outside_hears(self, admin, switched_on, run, django_capture_on_commit_callbacks):
        mail.outbox.clear()
        with django_capture_on_commit_callbacks(execute=True):
            run("2027-01-04T09:20")
        [message] = Notification.objects.all()
        assert (message.receiver, message.data["text_key"]) == (admin.user, "client_reports.notify.ready")
        assert message.data["params"] == {
            **{"client": "Bakery", "starts_on": "2026-12-01", "ends_on": "2026-12-31", "every": "month"},
        }
        assert message.data["url"] == f"/northside/reports/client-reports/{ClientReport.objects.get().id}/"
        assert mail.outbox == []

    def test_one_failing_client_does_not_stop_the_rest(
        self, admin, web, make_client, share, switched_on, run, monkeypatch
    ):
        lumen = make_client("Lumen", web)
        share(lumen, web, "Lamp shop", "completed", "2026-12-10T10:00:00Z")
        settings_of(admin, lumen, makes_drafts=True)
        from plane.utils import client_reports

        make = client_reports.make_report

        def breaks(scope, *args, **kwargs):
            if scope.client.name == "Bakery":
                raise ValueError("Something broke")
            return make(scope, *args, **kwargs)

        monkeypatch.setattr(client_reports, "make_report", breaks)
        assert run("2027-01-04T09:20") == 1
        assert ClientReport.objects.get().client == lumen


class TestWhoHears:
    @pytest.fixture
    def omar(self, person, web, december):
        """He owns the only budget there is."""
        omar = person("Omar", projects=[web])
        WorkspaceMember.objects.filter(member=omar.user).update(money_access="own")
        Budget.objects.filter(pk=december.budget["id"]).update(owner=omar.user)
        return omar

    def test_a_member_gets_a_draft_they_can_open(self, admin, omar, bakery, switched_on, run, december):
        """Someone who sees their own budgets gets a report about those, without the rest of the client."""
        settings_of(admin, bakery, person_id=str(omar.user.id))
        assert run("2027-01-04T09:20") == 1
        [row] = omar.ok("get", "client-reports/")["results"]
        assert row["is_whole_client"] is False
        assert ClientReport.objects.get().budget_ids == [december.budget["id"]]
        assert Notification.objects.get().receiver == omar.user

    def test_they_left(self, ws, admin, omar, bakery, switched_on, run):
        settings_of(admin, bakery, person_id=str(omar.user.id))
        WorkspaceMember.objects.filter(member=omar.user).update(is_active=False)
        assert settings_of(admin, bakery)["person_id"] is None
        assert run("2027-01-04T09:20") == 1
        assert ClientReport.objects.get().owner == admin.user

    def test_a_report_of_someone_else_about_their_budgets(self, admin, omar, switched_on, make_report, run):
        """Omar's is about his own budget only. The whole client still needs one."""
        make_report(omar)
        assert run("2027-01-04T09:20") == 1
        made = ClientReport.objects.get(is_whole_client=True)
        assert (made.owner, made.is_by_itself) == (admin.user, True)
        assert run("2027-01-04T10:20") == 0

    def test_a_draft_about_their_budgets_comes_once(self, admin, omar, bakery, switched_on, make_report, run):
        settings_of(admin, bakery, person_id=str(omar.user.id))
        # One about the whole client says nothing about what Omar still has to write
        make_report()
        assert run("2027-01-04T09:20") == 1
        mine = ClientReport.objects.get(is_whole_client=False)
        assert run("2027-01-04T10:20") == 0
        assert omar.call("delete", f"client-reports/{mine.id}/").status_code == 204
        assert run("2027-01-04T11:20") == 0

    def test_nobody_picked(self, admin, bakery, switched_on, run):
        settings_of(admin, bakery, person_id=None)
        assert run("2027-01-04T09:20") == 1
        assert Notification.objects.get().receiver == admin.user

    def test_only_admins_turn_it_on(self, admin, omar, person, stranger, bakery, december):
        nobody, guest = person("Nina"), person("Gus", role=5)
        path = f"clients/{bakery.id}/report-settings/"
        answer = settings_of(admin, bakery)
        assert answer == {
            **{"makes_drafts": False, "person_id": None},
            "people": [
                {"id": str(admin.user.id), "name": "Tess Hill", "avatar_url": None},
                {"id": str(omar.user.id), "name": "Omar Diaz", "avatar_url": None},
            ],
        }
        for who, code in ((omar, 403), (guest, 403), (stranger, 404)):
            assert who.call("get", path).status_code == code
            assert who.call("patch", path, {"makes_drafts": True}).status_code == code
        elsewhere = Person(stranger.user, base="/api/workspaces/southside")
        assert elsewhere.call("patch", path, {"makes_drafts": True}).status_code == 404
        for wrong in (nobody, guest, stranger):
            refused = admin.call("patch", path, {"makes_drafts": True, "person_id": str(wrong.user.id)})
            assert refused.status_code == 400
            text = "Pick an admin, or someone who's in charge of a budget for this client."
            assert refused.data == {"error": text, "field": "person_id"}
        assert not ClientReportSettings.objects.exists()
        assert settings_of(admin, bakery, person_id=str(omar.user.id))["person_id"] == str(omar.user.id)
        assert settings_of(admin, bakery, makes_drafts=True)["person_id"] == str(omar.user.id)

    def test_what_was_sent_is_checked(self, admin, bakery, december):
        path = f"clients/{bakery.id}/report-settings/"
        for wrong in ({"makes_drafts": "maybe"}, {"makes_drafts": None}, {"person_id": "x"}):
            assert admin.call("patch", path, wrong).status_code == 400
