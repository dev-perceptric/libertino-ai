# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""The rules the database itself keeps for the parts every module shares."""

from datetime import date
from uuid import uuid4

import pytest
from django.db import IntegrityError, transaction

from plane.db.models import (
    Approval,
    ApprovalStandIn,
    ApprovalState,
    Holiday,
    HolidayCalendar,
    NumberSeries,
    RecordActivity,
    WorkingHours,
    WorkspaceMember,
    WorkspaceModule,
)
from plane.tests.team import BASE, admin, member_of, person, ws
from plane.utils import registry

pytestmark = [pytest.mark.contract, pytest.mark.django_db]


def refused(make):
    with pytest.raises(IntegrityError), transaction.atomic():
        make()


def test_history_cannot_be_changed(ws):
    row = RecordActivity.objects.create(
        workspace=ws, record_type="project", record_id=uuid4(), event_id=uuid4(), verb="created"
    )
    row.verb = "deleted"
    with pytest.raises(TypeError):
        row.save()
    with pytest.raises(TypeError):
        row.delete()
    assert RecordActivity.objects.get().verb == "created"


def test_history_cannot_be_changed_in_bulk(ws):
    RecordActivity.objects.create(
        workspace=ws, record_type="project", record_id=uuid4(), event_id=uuid4(), verb="created"
    )
    with pytest.raises(TypeError):
        RecordActivity.objects.update(verb="deleted")
    with pytest.raises(TypeError):
        RecordActivity.objects.filter(verb="created").delete()
    assert RecordActivity.objects.get().verb == "created"


def test_only_one_waiting_approval_per_record(ws):
    asked = {"workspace": ws, "kind": "time_off", "record_id": uuid4(), "person": ws.owner}
    first = Approval.objects.create(**asked)
    assert first.state == ApprovalState.WAITING
    refused(lambda: Approval.objects.create(**asked))
    first.state = ApprovalState.SENT_BACK
    first.save()
    assert Approval.objects.create(**asked).state == "waiting"


def test_one_default_calendar_and_one_date_per_calendar(ws):
    calendar = HolidayCalendar.objects.create(workspace=ws, name="Poland", country="PL", is_default=True)
    refused(lambda: HolidayCalendar.objects.create(workspace=ws, name="Spain", country="ES", is_default=True))
    HolidayCalendar.objects.create(workspace=ws, name="Spain", country="ES")
    day = {"calendar": calendar, "workspace": ws, "date": date(2027, 1, 6), "name": "Epiphany"}
    Holiday.objects.create(**day)
    refused(lambda: Holiday.objects.create(**day))


def test_hours_are_unique_per_person_and_start_date(ws):
    week = {"workspace": ws, "starts_on": date(2027, 1, 4), "minutes": [480] * 7}
    # No user: the hours of the whole workspace
    WorkingHours.objects.create(user=None, **week)
    refused(lambda: WorkingHours.objects.create(user=None, **week))
    WorkingHours.objects.create(user=ws.owner, **week)
    refused(lambda: WorkingHours.objects.create(user=ws.owner, **week))
    # A suggestion doesn't count yet, and there's one at a time
    WorkingHours.objects.create(user=ws.owner, state="suggested", **week)
    refused(
        lambda: WorkingHours.objects.create(
            user=ws.owner, state="suggested", **{**week, "starts_on": date(2027, 2, 1)}
        )
    )


def test_one_switch_series_and_stand_in_each(ws, person):
    lena = person("Lena Berg")
    WorkspaceModule.objects.create(workspace=ws, module="time", is_on=False)
    refused(lambda: WorkspaceModule.objects.create(workspace=ws, module="time", is_on=True))
    NumberSeries.objects.create(workspace=ws, series="invoice", prefix="INV")
    refused(lambda: NumberSeries.objects.create(workspace=ws, series="invoice", prefix="IN"))
    refused(lambda: NumberSeries.objects.create(workspace=ws, series="budget", prefix="B", restarts_yearly=True))
    refused(
        lambda: ApprovalStandIn.objects.create(
            workspace=ws,
            person=ws.owner,
            stand_in=lena,
            first_day=date(2027, 1, 2),
            last_day=date(2027, 1, 1),
        )
    )


def test_registry_starts_empty_and_loads_dotted_paths():
    assert [registry.APPROVAL_KINDS, registry.EVENT_LISTENERS, registry.ABSENCES] == [[], [], []]
    assert [registry.CLOSE_CHECKS, registry.TEMPLATE_PARTS, registry.PORTAL_SECTIONS] == [[], [], []]
    assert registry.load(["datetime.date"]) == [date]


def test_member_patch_refuses_manager(ws, admin, person):
    """Managers have their own endpoint, which checks who can be one."""
    marco = person()
    member = member_of(ws, marco)
    for data in ({"manager": str(ws.owner_id)}, {"role": 15, "manager": str(ws.owner_id)}):
        response = admin.patch(f"{BASE}/members/{member.id}/", data, format="json")
        assert response.status_code == 400, response.data
    assert WorkspaceMember.objects.get(pk=member.id).manager is None
