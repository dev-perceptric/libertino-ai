# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Every address of this part: with ids of another workspace, as a guest, and while the module is off."""

import pytest
from rest_framework.test import APIClient

from plane.db.models import RecordActivity, TimeChange, TimeEntry, Timer, TimeWeek
from plane.tests.contract.app.time_weeks.conftest import Person, added, decide, send
from plane.utils.modules import turn_off

pytestmark = [pytest.mark.contract, pytest.mark.django_db, pytest.mark.usefixtures("approval")]
DAY = "2026-12-15"


@pytest.fixture
def ids(ws, admin, marco, web):
    """One of everything in Northside: a sent week with an entry, time to finish and a change."""
    entry = added(marco, web, date=DAY)
    admin.ok("post", "time/entries/change/", {"entry_ids": [entry["id"]], "changes": {"is_billable": False}})
    timer = Timer.objects.create(
        workspace=ws, user=marco.user, seconds=600, stopped_at="2026-12-21T10:00:00Z", day="2026-12-21"
    )
    return {
        "project": web.id,
        "entry": entry["id"],
        "week": send(marco),
        "change": TimeChange.objects.get().id,
        "timer": timer.id,
        "user": marco.user.id,
    }


def with_an_id(ids):
    """The addresses that name something."""
    new = {"project_id": str(ids["project"]), "minutes": 5, "date": DAY}
    note = {"note": "Why?"}
    return [
        ("get", f"projects/{ids['project']}/time/lines/", None),
        ("post", "time/entries/", new),
        ("post", "timer/", {"project_id": str(ids["project"])}),
        ("patch", f"time/entries/{ids['entry']}/", {"minutes": 5}),
        ("delete", f"time/entries/{ids['entry']}/", None),
        ("post", f"time/entries/{ids['entry']}/reopen/", note),
        ("post", "time/entries/send-back/", {"entry_ids": [ids["entry"]], **note}),
        ("get", f"time/changes/{ids['change']}/", None),
        ("post", f"time/unfinished/{ids['timer']}/", new),
        ("delete", f"time/unfinished/{ids['timer']}/", None),
        ("get", f"time/week/?user_id={ids['user']}", None),
        ("get", f"time/weeks/{ids['week']}/", None),
        ("post", f"time/weeks/{ids['week']}/decide/", {"version": "x"}),
        ("post", f"time/weeks/{ids['week']}/reopen/", note),
    ]


def without_an_id():
    return [
        ("get", "time/entries/?start=2026-12-01&end=2026-12-31&only=ids", None),
        ("get", "time/unfinished/", None),
        ("get", "time/changes/", None),
        ("get", "time/week/", None),
        ("get", "time/week/people/", None),
        ("get", "time/settings/", None),
        ("patch", "time/settings/", {"week_starts_on": 0}),
        ("post", "time/weeks/send/", {"first_day": DAY}),
        ("post", "time/weeks/withdraw/", {"first_day": DAY}),
    ]


def with_ids_in_a_list(ids):
    return [
        ("post", "time/entries/change/", {"entry_ids": [str(ids["entry"])], "delete": True}),
        ("post", "time/weeks/approve-unmarked/", {"week_ids": [str(ids["week"])]}),
    ]


def everything():
    """What may not change."""
    tables = (TimeEntry, TimeWeek, Timer, TimeChange, RecordActivity)
    return [list(table.objects.order_by("pk").values()) for table in tables]


def test_ids_of_another_workspace(admin, other_ws, ids):
    """The admin of both can't reach one from the other."""
    south, before = Person(admin.user, base="/api/workspaces/southside"), everything()
    for method, path, data in with_an_id(ids):
        assert south.call(method, path, data).status_code == 404, (method, path)
    for method, path, data in with_ids_in_a_list(ids):
        assert south.ok(method, path, data)["left_out"], path
    assert everything() == before


def test_a_guest_a_stranger_and_nobody(person, other_ws, ids):
    from plane.tests.factories import UserFactory, WorkspaceMemberFactory

    elsewhere = UserFactory()
    WorkspaceMemberFactory(workspace=other_ws, member=elsewhere, role=20)
    before = everything()
    for who in (person(role=5), Person(elsewhere)):
        for method, path, data in [*with_an_id(ids), *without_an_id(), *with_ids_in_a_list(ids)]:
            assert who.call(method, path, data).status_code == 403, (method, path)
    for method, path, data in [*with_an_id(ids), *without_an_id(), *with_ids_in_a_list(ids)]:
        answer = getattr(APIClient(), method)(f"/api/workspaces/northside/{path}", data, format="json")
        assert answer.status_code == 401, (method, path)
    assert everything() == before


def test_while_time_is_off(ws, admin, ids):
    turn_off(ws, "time")
    before = everything()
    for method, path, data in [*with_an_id(ids), *without_an_id(), *with_ids_in_a_list(ids)]:
        assert admin.call(method, path, data).status_code == 404, (method, path)
    assert everything() == before


def test_a_member_of_the_same_project(person, web, ids):
    """They read each other's hours in the project, and nothing about a week, a note or an answer."""
    omar, before = person(projects=[web]), everything()
    project, entry = f"projects/{ids['project']}/time/lines/", f"time/entries/{ids['entry']}/"
    expected = {
        ("patch", entry): 404,
        ("delete", entry): 404,
        ("post", f"{entry}reopen/"): 403,
        ("post", "time/entries/send-back/"): 404,
        ("get", f"time/changes/{ids['change']}/"): 404,
        ("post", f"time/unfinished/{ids['timer']}/"): 404,
        ("delete", f"time/unfinished/{ids['timer']}/"): 404,
        ("get", f"time/week/?user_id={ids['user']}"): 403,
        ("get", f"time/weeks/{ids['week']}/"): 403,
        ("post", f"time/weeks/{ids['week']}/decide/"): 403,
        ("post", f"time/weeks/{ids['week']}/reopen/"): 403,
        ("get", project): 200,
    }
    for method, path, data in with_an_id(ids):
        if (method, path) in expected:
            assert omar.call(method, path, data).status_code == expected[method, path], (method, path)
    for method, path, data in with_ids_in_a_list(ids):
        assert omar.ok(method, path, data)["left_out"], path
    assert everything() == before


def test_a_client_sees_none_of_it(admin, marco, web, ids):
    """What an approver says stays with the team, also in the history of the entry."""
    entry = {"id": ids["entry"]}
    decide(admin, str(ids["week"]), [(entry, "Between us")])
    answer = marco.ok("get", f"activity/time_entry/{ids['entry']}/")
    assert "Between us" not in str(answer)
