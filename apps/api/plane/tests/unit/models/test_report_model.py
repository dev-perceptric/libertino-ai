# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Saved reports: who may open and change them."""

import pytest

from plane.db.models import Report, ReportSchedule
from plane.tests.factories import ProjectFactory, UserFactory, WorkspaceFactory, WorkspaceMemberFactory

pytestmark = [pytest.mark.unit, pytest.mark.django_db]


def _person(workspace, role):
    user = UserFactory()
    WorkspaceMemberFactory(workspace=workspace, member=user, role=role)
    return user


@pytest.fixture
def ws(db):
    owner = UserFactory()
    workspace = WorkspaceFactory(name="Northside", slug="northside", owner=owner)
    WorkspaceMemberFactory(workspace=workspace, member=owner, role=20)
    return workspace


@pytest.fixture
def maker(ws):
    return _person(ws, 15)


@pytest.fixture
def report(ws, maker):
    return Report.objects.create(workspace=ws, owner=maker, name="Hours by client", source="hours")


def _reads(user, report):
    return list(Report.readable_by(user, "northside")) == [report]


def test_private_reports_are_for_their_maker_and_admins(ws, maker, report):
    assert _reads(maker, report) and _reads(ws.owner, report)
    assert not _reads(_person(ws, 15), report)


def test_shared_reports_are_for_the_people_they_are_shared_with(ws, report):
    shared, emailed, other, guest = _person(ws, 15), _person(ws, 15), _person(ws, 15), _person(ws, 5)
    report.people.add(shared, guest)
    # Picked, but the report is still private
    assert not _reads(shared, report)
    report.sharing = "people"
    report.save()
    assert _reads(shared, report) and not _reads(other, report)

    schedule = ReportSchedule.objects.create(workspace=ws, report=report, every="day", time="09:00", format="csv")
    schedule.people.add(emailed, shared)
    assert _reads(emailed, report)
    # Shared twice, listed once
    assert _reads(shared, report)
    schedule.delete()
    assert not _reads(emailed, report)

    report.sharing = "team"
    report.save()
    assert _reads(other, report) and not _reads(guest, report)


def test_people_who_left_or_became_guests_read_nothing(ws, maker, report):
    report.sharing = "team"
    report.save()
    member = ws.workspace_member.get(member=maker)
    member.role = 5
    member.save()
    assert not _reads(maker, report)
    member.role, member.is_active = 15, False
    member.save()
    assert not _reads(maker, report)


def test_another_workspace_reads_nothing(ws, report):
    stranger = UserFactory()
    other = WorkspaceFactory(name="Other", slug="other", owner=stranger)
    WorkspaceMemberFactory(workspace=other, member=stranger, role=20)
    report.sharing = "team"
    report.save()
    assert not Report.readable_by(stranger, "northside").exists()
    assert not Report.readable_by(stranger, "other").exists()


def test_only_its_maker_and_admins_change_it(ws, maker, report):
    assert report.can_be_changed_by(maker, is_admin=False)
    assert report.can_be_changed_by(ws.owner, is_admin=True)
    assert not report.can_be_changed_by(ws.owner, is_admin=False)


def test_definition_adds_the_project(ws, report):
    assert report.definition()["filters"] == []
    report.project = ProjectFactory(workspace=ws)
    report.filters = [{"field": "is_billable", "op": "is", "value": True}]
    definition = report.definition()
    assert definition["filters"] == [
        {"field": "is_billable", "op": "is", "value": True},
        {"field": "project", "op": "is", "value": [str(report.project.id)]},
    ]
    assert set(definition) == {"source", "date", "period", "filters", "groups", "columns", "sort", "chart"}
    # The report itself stays as it was
    assert len(report.filters) == 1
