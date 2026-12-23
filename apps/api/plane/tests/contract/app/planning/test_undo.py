# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Taking back the last things someone did in the plan."""

from uuid import uuid4

import pytest

from plane.db.models import Booking, Issue, Placeholder, PlanChange, ProjectMember, RecordActivity
from plane.tests.contract.app.planning.helper import PLAN, SPAN, UNDO, change, jan, new, patch, post, remove
from plane.tests.factories import ProjectMemberFactory
from plane.tests.team import client_for, member_of, while_open
from plane.utils.planning.undo import SNAPSHOT_FIELDS

pytestmark = [pytest.mark.contract, pytest.mark.django_db]

NOTHING = {"error": "There's nothing to undo."}
SINCE = {"error": "Someone changed these bookings since, so this can't be undone."}


def rows():
    """Every booking as it is, with its stamp."""
    return list(Booking.objects.order_by("id").values(*SNAPSHOT_FIELDS))


def undo(client, response_or_id):
    change_id = response_or_id if isinstance(response_or_id, str) else response_or_id.data["undo"]["id"]
    return client.post(UNDO, {"change_id": change_id}, format="json")


ACTIONS = {
    "book": lambda client, one, two, user, project: post(client, new(project, user)),
    "change": lambda client, one, two, user, project: patch(
        client, one, user_id=str(user.id), first_day="2027-01-05", divide="total", minutes=90, note="x", is_firm=False
    ),
    "change_all": lambda client, one, two, user, project: patch(client, one, scope="all", last_day="2027-01-05"),
    "delete": lambda client, one, two, user, project: remove(client, one),
    "delete_all": lambda client, one, two, user, project: remove(client, one, scope="all"),
    "move": lambda client, one, two, user, project: change(client, "move", one, two, days=7),
    "hand_over": lambda client, one, two, user, project: change(client, "hand_over", one, two, user_id=str(user.id)),
    "split": lambda client, one, two, user, project: change(client, "split", one, on="2027-01-05"),
    "copy_week": lambda client, one, two, user, project: change(
        client, "copy_week", user_id=str(one.user_id), first_day="2027-01-04"
    ),
    "repeat": lambda client, one, two, user, project: post(
        client, new(project, user, repeat={"every": "week", "until": "2027-02-01"})
    ),
}


@pytest.mark.parametrize("action", ACTIONS)
def test_undo_every_action(admin, ana, marco, project, book, action):
    series = uuid4()
    one = book(ana, last=jan(6), series=series)
    two = book(ana, first=jan(11), last=jan(13), series=series, divide="total", minutes=100)
    before = rows()
    response = ACTIONS[action](admin, one, two, marco, project)
    assert response.status_code in (200, 201), response.data
    changed = rows()
    assert changed != before
    undone = undo(admin, response)
    assert (undone.status_code, undone.data["undo"]) == (200, None)
    assert rows() == before
    shown = {row["id"]: row["version"] for row in undone.data["bookings"]}
    now = {str(row["id"]): str(row["stamp"]) for row in before}
    assert shown.items() <= now.items()
    new_ones = {str(row["id"]) for row in changed} - set(now)
    assert set(undone.data["removed"]) == new_ones
    assert not PlanChange.all_objects.exists()


def test_history_tells_about_it(admin, ana, book):
    undo(admin, patch(admin, book(ana), last_day="2027-01-06"))
    last = RecordActivity.objects.order_by("-created_at").first()
    assert (last.verb, last.field, last.old_value, last.new_value) == (
        "updated",
        "last_day",
        "2027-01-06",
        "2027-01-08",
    )


def test_ten_in_a_row(admin, ana, book):
    booking, ids = book(ana), []
    for number in range(11):
        response = patch(admin, booking, note=str(number))
        ids.append(response.data["undo"]["id"])
        booking.refresh_from_db()
    assert PlanChange.all_objects.count() == 10
    for change_id in reversed(ids[1:]):
        assert undo(admin, change_id).status_code == 200
    assert Booking.objects.get().note == "0"
    response = undo(admin, ids[0])
    assert (response.status_code, response.data) == (409, NOTHING)


def test_twice_on_one_booking(admin, ana, book):
    booking = book(ana)
    first = change(admin, "move", booking, days=7)
    booking.refresh_from_db()
    second = change(admin, "move", booking, days=7)
    answer = undo(admin, second)
    assert answer.data["undo"] == first.data["undo"]
    assert undo(admin, first).status_code == 200
    assert Booking.objects.get().first_day == jan(4)


def test_someone_else_changed_it(admin, as_lead, ana, book):
    rows_ = [book(ana), book(ana)]
    moved = change(admin, "move", *rows_, days=7)
    rows_[1].refresh_from_db()
    patch(as_lead, rows_[1], note="Mine")
    response = undo(admin, moved)
    assert (response.status_code, response.data) == (409, SINCE)
    assert set(Booking.objects.values_list("first_day", flat=True)) == {jan(11)}
    # It stays the one to undo, and says so again
    assert undo(admin, moved).status_code == 409


def test_someone_else_deleted_it(admin, as_lead, ana, book):
    booking = book(ana)
    moved = change(admin, "move", booking, days=7)
    booking.refresh_from_db()
    remove(as_lead, booking)
    assert undo(admin, moved).data == SINCE
    assert not Booking.objects.exists()


def test_only_the_latest(admin, ana, book):
    first = patch(admin, book(ana), note="1")
    patch(admin, book(ana), note="2")
    response = undo(admin, first)
    assert (response.status_code, response.data) == (
        409,
        {"error": "You changed something else after that. Undo that first."},
    )


def test_needs_access(ws, lead, as_lead, ana, project, book):
    changed = patch(as_lead, book(ana), note="x")
    ProjectMember.objects.filter(member=lead).update(role=15)
    response = undo(as_lead, changed)
    assert (response.status_code, response.data) == (
        403,
        {"error": "You can only change bookings on projects you run."},
    )
    assert Booking.objects.get().note == "x"


def test_a_private_project_they_left(ws, lead, as_lead, ana, project, secret, book):
    member = ProjectMemberFactory(project=secret, workspace=ws, member=lead, role=20)
    ProjectMemberFactory(project=secret, workspace=ws, member=ana, role=15)
    changed = patch(as_lead, book(ana, project=secret), note="x")
    member.is_active = False
    member.save()
    response = undo(as_lead, changed)
    assert response.status_code == 403
    assert "Hush" not in str(response.data)


def test_someone_elses_change(admin, as_lead, ana, book):
    changed = patch(admin, book(ana), note="x")
    assert undo(as_lead, changed).status_code == 404
    assert Booking.objects.get().note == "x"


@pytest.mark.parametrize("change_id", [None, "", "x", []])
def test_bad_ids(admin, change_id):
    assert admin.post(UNDO, {"change_id": change_id}, format="json").status_code == 400


def test_nothing_to_undo(admin):
    assert undo(admin, str(uuid4())).data == NOTHING


def test_after_a_reload(admin, as_lead, ana, book):
    changed = change(admin, "move", book(ana), days=7)
    assert admin.get(f"{PLAN}{SPAN}").data["undo"] == changed.data["undo"]
    assert as_lead.get(f"{PLAN}{SPAN}").data["undo"] is None


def test_the_person_stays_on_the_project(admin, person, project):
    nora = person("Nora Lind")
    undo(admin, post(admin, new(project, nora, add_people=True)))
    assert not Booking.objects.exists()
    assert ProjectMember.objects.filter(member=nora, project=project, is_active=True).exists()


def test_project_closed_since(admin, ana, project, book, clock):
    booking = book(ana)
    changed, booked = patch(admin, booking, note="x"), post(admin, new(project, ana))
    project.archived_at = clock()
    project.save()
    # Taking a booking away is fine, putting one back isn't
    assert undo(admin, booked).status_code == 200
    response = undo(admin, changed)
    assert (response.status_code, response.data) == (400, {"error": "This project is closed. Pick another one."})


def test_back_to_someone_who_left(ws, admin, ana, marco, book, leave):
    """They handed over the work of a colleague who left, and picked the wrong person."""
    booking = book(ana)
    leave(ws, ana)
    given = change(admin, "hand_over", booking, user_id=str(marco.id))
    assert undo(admin, given).status_code == 200
    assert Booking.objects.get().user == ana


def test_work_item_deleted_for_good_since(ws, admin, ana, project, book):
    item = Issue.objects.create(name="Homepage", project=project, workspace=ws)
    changed = patch(admin, book(ana, issue=item), issue_id=None)
    item.delete(soft=False)
    assert undo(admin, changed).status_code == 200
    assert Booking.objects.get().issue is None


def test_placeholder_deleted_since(ws, admin, ana, book):
    designer = Placeholder.objects.create(workspace=ws, name="Designer")
    given = change(admin, "hand_over", book(placeholder=designer), user_id=str(ana.id))
    Placeholder.objects.filter(id=designer.id).delete()
    assert undo(admin, given).data == {"error": "Designer isn't there anymore, so this can't be undone."}


@pytest.mark.django_db(transaction=True)
def test_a_double_click(ws, admin, ana, book):
    changed = patch(admin, book(ana), note="x")
    first, second = while_open(lambda: undo(client_for(ws.owner), changed), lambda: undo(client_for(ws.owner), changed))
    assert (first.status_code, second.status_code, second.data) == (200, 409, NOTHING)


@pytest.mark.django_db(transaction=True)
def test_someone_changes_it_at_the_same_moment(ws, admin, lead, ana, book):
    booking = book(ana)
    changed = patch(admin, booking, note="x")
    booking.refresh_from_db()
    first, second = while_open(
        lambda: patch(client_for(lead), booking, note="Mine"), lambda: undo(client_for(ws.owner), changed)
    )
    assert (first.status_code, second.status_code, second.data) == (200, 409, SINCE)
    assert Booking.objects.get().note == "Mine"


def test_changes_go_with_the_role(ws, admin, ana, book):
    """Someone who became a guest gets nothing of the plan, so no undo either."""
    changed = patch(admin, book(ana), note="x")
    member = member_of(ws, ws.owner)
    member.role = 5
    member.save()
    assert undo(admin, changed).status_code == 403
