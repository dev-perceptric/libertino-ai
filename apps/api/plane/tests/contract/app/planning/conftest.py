# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""The team of the plan's tests, on a clock that stands still at Monday, January 4, 2027, 10:00."""

from datetime import date, datetime, timedelta, timezone

import pytest

from plane.db.models import Booking, Holiday, HolidayCalendar
from plane.tests.contract.app.planning import helper
from plane.tests.factories import ProjectFactory, ProjectMemberFactory
from plane.tests.team import client_for, member_of
from plane.utils import registry
from plane.utils.modules import turn_on


class Clock:
    """Stands still for people. Each look is a little later, so rows keep the order they were made in."""

    def __init__(self):
        self.at = datetime(2027, 1, 4, 10, tzinfo=timezone.utc)

    def __call__(self):
        self.at += timedelta(microseconds=100)
        return self.at

    def move(self, **by):
        self.at += timedelta(**by)


@pytest.fixture(autouse=True)
def clock(monkeypatch):
    clock = Clock()
    monkeypatch.setattr("django.utils.timezone.now", clock)
    return clock


@pytest.fixture(autouse=True)
def planning_on(ws, other_ws):
    turn_on(ws, "planning")
    turn_on(other_ws, "planning")


@pytest.fixture
def ana(person, project):
    return person("Ana Berg", projects=[project])


@pytest.fixture
def marco(person, project):
    return person("Marco Ruiz", projects=[project])


@pytest.fixture
def lead(person, project):
    """Runs the project, and is a member of the workspace like everyone else."""
    user = person("Lena Roth")
    ProjectMemberFactory(project=project, workspace=project.workspace, member=user, role=20)
    return user


@pytest.fixture
def secret(ws):
    """A private project that only the owner is in."""
    row = ProjectFactory(workspace=ws, name="Hush merger", identifier="HUSH", network=0)
    ProjectMemberFactory(project=row, workspace=ws, member=ws.owner, role=20)
    return row


@pytest.fixture
def holiday(ws):
    def add(day, half=False, name="Epiphany"):
        calendar, _ = HolidayCalendar.objects.get_or_create(
            workspace=ws, is_default=True, defaults={"name": "Poland", "country": "PL"}
        )
        return Holiday.objects.create(calendar=calendar, workspace=ws, date=day, name=name, is_half_day=half)

    return add


@pytest.fixture
def away(monkeypatch):
    """Approved time off: ``away(ana, date(2027, 1, 8), 480)``."""
    monkeypatch.setattr(registry, "ABSENCES", [f"{helper.__name__}.absences"])
    monkeypatch.setattr(helper, "AWAY", {})

    def add(user, day, minutes=480):
        helper.AWAY[user.id, day] = minutes

    return add


@pytest.fixture
def book(ws, project, request):
    """A booking that's just there. Without fields: Ana, on the project, January 4 to 8, full days."""

    def add(user=None, first=date(2027, 1, 4), last=date(2027, 1, 8), by=None, **fields):
        if user is None and "placeholder" not in fields:
            user = request.getfixturevalue("ana")
        values = {"workspace": ws, "project": project, "divide": "full", **fields}
        row = Booking(user=user, first_day=first, last_day=last, **values)
        row.save(created_by_id=(by or ws.owner).id)
        return row

    return add


@pytest.fixture
def leave():
    """Someone leaves the workspace."""

    def go(workspace, user):
        member = member_of(workspace, user)
        member.is_active = False
        member.save()

    return go


@pytest.fixture
def as_ana(ana):
    return client_for(ana)


@pytest.fixture
def as_marco(marco):
    return client_for(marco)


@pytest.fixture
def as_lead(lead):
    return client_for(lead)
