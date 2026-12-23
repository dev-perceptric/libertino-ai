# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Admins and project admins log and fix time for someone else, and that person hears about it."""

import pytest
from django.core import mail

from plane.db.models import Notification, ProjectMember, TimeEntry, WorkspaceMember
from plane.tests.contract.app.time_weeks.conftest import add, added, shown
from plane.tests.factories import UserFactory, WorkspaceFactory, WorkspaceMemberFactory

pytestmark = [pytest.mark.contract, pytest.mark.django_db]

NOT_ON_THE_TEAM = ("Pick someone from this project's team.", "user_id")


@pytest.fixture
def marco(person, web):
    return person(projects=[web], name="Marco")


def told():
    """Who heard what, the oldest first."""
    rows = Notification.objects.order_by("created_at").select_related("receiver")
    return [(row.receiver.first_name, row.title.rsplit(".", 1)[-1]) for row in rows]


def test_admin_logs_for_marco(admin, web, marco, django_capture_on_commit_callbacks):
    with django_capture_on_commit_callbacks(execute=True):
        entry = added(admin, web, 90, user_id=str(marco.user.id))
    assert (entry["user_name"], entry["added_by"]) == ("Marco Diaz", "Tess Hill")
    assert shown(marco, entry)["added_by"] == "Tess Hill"
    message = Notification.objects.get()
    assert (message.receiver, message.sender, message.entity_name) == (marco.user, "module:time", "time_entry")
    assert message.data == {
        "text_key": "time_weeks.notify.added",
        "params": {"name": "Tess Hill", "hours": "1h 30m", "date": "2026-12-10", "what": "Call"},
        "url": "/northside/time/?week=2026-12-07",
    }
    assert mail.outbox == []


def test_own_time_tells_nobody(admin, web, marco):
    entry = added(marco, web)
    assert entry["added_by"] is None
    marco.ok("patch", f"time/entries/{entry['id']}/", {"minutes": 5})
    marco.ok("delete", f"time/entries/{entry['id']}/")
    assert told() == []


def test_project_admin_only_in_their_project(web, marco, person, make_project):
    ops = make_project("OPS")
    lena = person(projects=[web], project_role=20, name="Lena")
    ProjectMember.objects.create(project=ops, member=lena.user, role=15)
    ProjectMember.objects.create(project=ops, member=marco.user, role=15)
    assert add(lena, web, user_id=str(marco.user.id)).status_code == 201
    assert add(lena, ops, user_id=str(marco.user.id)).status_code == 403
    entry = TimeEntry.objects.get()
    # Nor can they put it where they aren't in charge
    path = f"time/entries/{entry.id}/"
    assert lena.call("patch", path, {"project_id": str(ops.id)}).status_code == 403


def test_member_and_manager_cannot(ws, web, marco, person):
    omar = person(projects=[web])
    WorkspaceMember.objects.filter(member=marco.user).update(manager=omar.user)
    assert add(omar, web, user_id=str(marco.user.id)).status_code == 403
    entry = added(omar, web)
    assert omar.call("patch", f"time/entries/{entry['id']}/", {"user_id": str(marco.user.id)}).status_code == 403
    assert TimeEntry.objects.get().user == omar.user


def test_the_person_must_be_on_the_team(admin, web, person):
    stranger = UserFactory()
    WorkspaceMemberFactory(workspace=WorkspaceFactory(slug="southside", owner=stranger), member=stranger, role=20)
    gone = person(projects=[web])
    WorkspaceMember.objects.filter(member=gone.user).update(is_active=False)
    closed = person(projects=[web])
    closed.user.is_active = False
    closed.user.save()
    for user in (
        person(projects=[web], role=5).user,
        person(projects=[web], project_role=5).user,
        person().user,
        gone.user,
        closed.user,
        stranger,
    ):
        data = {"project_id": str(web.id), "minutes": 5, "date": "2026-12-10", "user_id": str(user.id)}
        assert admin.refused("post", "time/entries/", data) == NOT_ON_THE_TEAM
    assert not TimeEntry.objects.exists() and told() == []


def test_changing_and_deleting(admin, web, marco):
    entry = added(marco, web)
    path = f"time/entries/{entry['id']}/"
    admin.ok("patch", path, {"minutes": 30})
    # Nothing changed, so there's nothing to say
    admin.ok("patch", path, {"minutes": 30})
    admin.ok("delete", path)
    assert told() == [("Marco", "changed"), ("Marco", "removed")]


def test_who_loses_hours_hears_about_their_own(admin, web, person, marco, make_project, make_item):
    """The entry goes to someone else and to a project Marco isn't in. That work is no business of his."""
    secret = make_project("SEC")
    lena = person(projects=[secret], name="Lena")
    for target in ({"issue_id": str(make_item(secret).id)}, {"project_id": str(secret.id), "note": "Acquisition"}):
        entry = added(marco, web, date="2026-12-10", note="Call")
        changes = {**target, "user_id": str(lena.user.id), "date": "2026-12-01", "minutes": 5}
        admin.ok("patch", f"time/entries/{entry['id']}/", changes)
        message = Notification.objects.filter(receiver=marco.user).order_by("created_at").last()
        assert message.data == {
            "text_key": "time_weeks.notify.removed",
            "params": {"name": "Tess Hill", "hours": "1h", "date": "2026-12-10", "what": "Call"},
            "url": "/northside/time/?week=2026-12-07",
        }
        assert message.project_id == web.id


def test_handing_an_entry_over(admin, web, bakery, marco, person):
    omar = person(projects=[web])
    line = admin.make_budget([{"name": "Design"}], project_id=str(web.id))["lines"][0]["id"]
    entry = added(marco, web)
    assert entry["service_id"] == line
    admin.ok("patch", f"time/entries/{entry['id']}/", {"user_id": str(omar.user.id)})
    now = shown(admin, entry)
    assert (now["user_name"], now["service_id"], now["added_by"]) == ("Omar Diaz", line, "Marco Diaz")
    assert sorted(told()) == [("Marco", "removed"), ("Omar", "added")]
    data = {"user_id": str(person().user.id)}
    assert admin.refused("patch", f"time/entries/{entry['id']}/", data) == NOT_ON_THE_TEAM
