# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Fixtures of time off. It's Wednesday, December 23, 2026, noon in London, unless a test says otherwise."""

from datetime import date, datetime, timedelta, timezone
from itertools import count

import pytest

from plane.db.models import Holiday, HolidayCalendar, TimeOff, TimeOffKind, WorkingHours
from plane.tests.team import BASE
from plane.utils.modules import turn_on
from plane.utils.time_off.kinds import set_up

URL = f"{BASE}/time-off/"
TODAY = date(2026, 12, 23)
FULL = [480] * 5 + [0] * 2
NO_FRIDAYS = [480] * 4 + [0] * 3
EPIPHANY = date(2027, 1, 6)


def january(day):
    return date(2027, 1, day)


@pytest.fixture
def clock(monkeypatch):
    """Set the time in London: ``clock(2027, 1, 1, 9)``."""

    def set_to(*moment):
        now, ticks = datetime(*moment, tzinfo=timezone.utc), count()
        # It moves a little each time, so what comes later is also saved as later
        monkeypatch.setattr("django.utils.timezone.now", lambda: now + timedelta(microseconds=next(ticks)))

    set_to(2026, 12, 23, 12)
    return set_to


@pytest.fixture
def off(ws, clock):
    """Time off is on in this workspace, and has its four kinds."""
    turn_on(ws, "time_off")
    settings = set_up(ws)
    # Whoever a test adds was here before, so they get the full number of days
    settings.created_at += timedelta(minutes=1)
    settings.save()
    return settings


@pytest.fixture
def kind(ws, off):
    """A kind from the start, changed if you like: ``kind("holiday", unit="hours")``."""

    def get(preset, **fields):
        rows = TimeOffKind.objects.filter(workspace=ws, preset=preset)
        if fields:
            rows.update(**fields)
        return rows.get()

    return get


@pytest.fixture
def time_off(ws, kind):
    """Time off as it's saved, without asking anyone. Approved holiday, unless you say otherwise."""

    def add(person, first_day, last_day=None, preset="holiday", **fields):
        values = {"kind": kind(preset), "state": "approved", "workspace": ws, **fields}
        return TimeOff.objects.create(person=person, first_day=first_day, last_day=last_day, **values)

    return add


@pytest.fixture
def week(ws):
    """Someone's hours, from long ago on."""

    def add(person, minutes, **fields):
        values = {"workspace": ws, "starts_on": date(2020, 1, 1), **fields}
        return WorkingHours.objects.create(user=person, minutes=minutes, **values)

    return add


@pytest.fixture
def holiday(ws):
    """A public holiday for everyone here. Epiphany, unless you say otherwise."""

    def add(day=EPIPHANY, name="Epiphany", is_half_day=False):
        calendar, _ = HolidayCalendar.objects.get_or_create(
            workspace=ws, is_default=True, defaults={"name": "Poland", "country": "PL"}
        )
        return Holiday.objects.create(workspace=ws, calendar=calendar, date=day, name=name, is_half_day=is_half_day)

    return add
