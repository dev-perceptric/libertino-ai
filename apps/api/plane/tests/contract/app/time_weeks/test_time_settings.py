# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""When weeks start and when people are reminded."""

from datetime import date

import pytest
from django.utils import timezone

from plane.db.models import RecordActivity, TimeSettings, TimeWeek, WorkingHours
from plane.tests.contract.app.budget.conftest import Person

pytestmark = [pytest.mark.contract, pytest.mark.django_db]

PATH = "time/settings/"


def test_what_it_is_until_someone_changes_it(ws, admin):
    assert admin.ok("get", PATH) == {
        "week_starts_on": 1,
        "can_change_week_start": True,
        "reminder_weekday": None,
        "reminder_time": "09:00",
        "timezone": ws.timezone,
        "hours_are_set": False,
        "approval_is_on": False,
    }
    assert not TimeSettings.objects.exists()
    WorkingHours.objects.create(workspace=ws, minutes=[480] * 5 + [0] * 2, starts_on=date(2026, 1, 1))
    assert admin.ok("get", PATH)["hours_are_set"] is True


def test_week_start_can_change_until_a_week_was_sent(ws, admin, clock):
    clock("2026-12-22T10:00:00Z")
    settings = TimeSettings.objects.create(workspace=ws, approval_from=date(2026, 12, 21))
    TimeWeek.objects.create(workspace=ws, user=admin.user, first_day=date(2026, 12, 21))
    assert admin.ok("patch", PATH, {"week_starts_on": 0})["week_starts_on"] == 0
    assert admin.ok("get", "time/week/?day=2026-12-22")["first_day"] == date(2026, 12, 20)
    # This week still has to be approved
    settings.refresh_from_db()
    assert settings.approval_from == date(2026, 12, 20)
    admin.ok("patch", PATH, {"week_starts_on": 1})
    TimeWeek.objects.create(workspace=ws, user=admin.user, first_day=date(2026, 12, 21), sent_at=timezone.now())
    assert admin.ok("get", PATH)["can_change_week_start"] is False
    text = "Someone has already sent a week, so weeks keep starting on Monday."
    assert admin.refused("patch", PATH, {"week_starts_on": 0}) == (text, "week_starts_on")
    # The same day again is fine, with something else
    answer = admin.ok("patch", PATH, {"week_starts_on": 1, "reminder_weekday": 5, "reminder_time": "16:30"})
    assert (answer["reminder_weekday"], answer["reminder_time"]) == (5, "16:30")
    assert admin.ok("patch", PATH, {"reminder_weekday": None})["reminder_weekday"] is None
    fields = RecordActivity.objects.filter(record_type="time_settings").values_list("field", flat=True)
    assert sorted(fields) == [*["reminder_time"], *["reminder_weekday"] * 2, *["week_starts_on"] * 2]


def test_reminders_go_out_on_a_quarter_hour(admin):
    """The task that sends them runs every fifteen minutes, so at 23:50 it would never find one to send."""
    text = "Pick a quarter of an hour, such as 9:00 or 9:15."
    for time in ("23:50", "09:01", "09:15:30"):
        assert admin.refused("patch", PATH, {"reminder_time": time}) == (text, "reminder_time")
    assert admin.ok("patch", PATH, {"reminder_time": "23:45"})["reminder_time"] == "23:45"


def test_settings_are_for_admins(ws, admin, web, person, other_ws):
    for who in (person(projects=[web], project_role=20), person(role=5)):
        assert who.call("get", PATH).status_code == 403
        assert who.call("patch", PATH, {"week_starts_on": 0}).status_code == 403
    south = Person(admin.user, "/api/workspaces/southside")
    south.ok("patch", PATH, {"week_starts_on": 6})
    assert admin.ok("get", PATH)["week_starts_on"] == 1
    for data in ({"week_starts_on": 7}, {"reminder_weekday": -1}, {"reminder_time": "late"}):
        assert admin.call("patch", PATH, data).status_code == 400
