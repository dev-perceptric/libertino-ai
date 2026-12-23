# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Telling people that their plan changed: once it's quiet, and several changes as one."""

from concurrent.futures import ThreadPoolExecutor
from threading import Barrier

import pytest
from django.core import mail
from django.db import connections

from plane.bgtasks.notify_task import send_record_emails
from plane.bgtasks.planning_task import tell_people_about_their_plan
from plane.celery import app
from plane.db.models import (
    Booking,
    Notification,
    NotificationSwitch,
    Placeholder,
    PlanMessage,
    PlanSettings,
    ProjectMember,
)
from plane.tests.contract.app.planning.helper import UNDO, change, new, patch, post, remove
from plane.tests.factories import ProjectFactory
from plane.utils.modules import turn_off
from plane.utils.planning import messages
from plane.utils.planning.messages import tell_people

pytestmark = [pytest.mark.contract, pytest.mark.django_db]


@pytest.fixture
def tell(clock, monkeypatch, django_capture_on_commit_callbacks):
    """Time passes, the task runs, and emails go out. Returns what people got since the last time."""
    monkeypatch.setattr(send_record_emails, "delay", send_record_emails)

    def run(minutes=10):
        clock.move(minutes=minutes)
        Notification.objects.all().delete()
        mail.outbox.clear()
        with django_capture_on_commit_callbacks(execute=True):
            tell_people()
        rows = Notification.objects.order_by("created_at")
        return [
            (row.receiver, row.data["text_key"].removeprefix("planning.notify."), row.data["params"]) for row in rows
        ]

    return run


def now(booking):
    return Booking.objects.get(id=booking.id)


def test_booked(ws, admin, ana, project, tell):
    post(admin, new(project, ana, last_day="2027-01-06"))
    [(who, key, params)] = tell()
    assert (who, key) == (ana, "booked")
    assert params == {
        "project": "Website",
        "named": "yes",
        "first": "2027-01-04",
        "last": "2027-01-06",
        "one_day": "no",
        "hours": 24,
    }
    row = Notification.objects.get()
    assert (row.data["url"], row.triggered_by, row.sender, row.project_id) == (
        f"/{ws.slug}/profile/{ana.id}/plan/",
        ws.owner,
        "module:planning",
        None,
    )
    [message] = mail.outbox
    assert (message.to, message.subject) == ([ana.email], "You're booked on Website")
    assert "You're booked on Website from January 4 to January 6, 24 hours." in message.body
    assert "Open my plan" in message.body
    # That was it
    assert not PlanMessage.all_objects.exists()
    assert tell(60) == []


@pytest.mark.parametrize(
    "fields, key, subject, line",
    [
        (
            {"first_day": "2027-01-05", "last_day": "2027-01-05"},
            "moved",
            "Your booking on Website moved",
            "Your booking on Website is on January 5 now, 8 hours.",
        ),
        (
            {"divide": "per_day", "minutes": 90},
            "changed",
            "Your booking on Website changed",
            "Your booking on Website from January 4 to January 8 has 7.5 hours now.",
        ),
        (
            {"is_firm": False},
            "unsure",
            "Your booking on Website isn't certain anymore",
            "Your booking on Website from January 4 to January 8 isn't certain anymore.",
        ),
    ],
)
def test_changed(admin, ana, book, tell, fields, key, subject, line):
    patch(admin, book(ana), **fields)
    [(who, found, params)] = tell()
    assert (who, found) == (ana, key)
    assert params["one_day"] == ("yes" if key == "moved" else "no")
    assert mail.outbox[0].subject == subject
    assert line in mail.outbox[0].body


def test_removed(admin, ana, book, tell):
    remove(admin, book(ana, divide="per_day", minutes=60))
    [(who, key, params)] = tell()
    assert (who, key, params["hours"]) == (ana, "removed", 5)
    assert mail.outbox[0].subject == "You're not booked on Website anymore"
    assert "You're not booked on Website from January 4 to January 8 anymore." in mail.outbox[0].body


def test_another_project(ws, admin, ana, person, book, tell):
    shop = ProjectFactory(workspace=ws, name="Shop", identifier="SHOP")
    patch(admin, book(ana), project_id=str(shop.id), add_people=True)
    [(_, key, params)] = tell()
    assert (key, params["project"]) == ("changed", "Shop")


def test_what_is_not_worth_a_message(admin, ana, book, tell):
    patch(admin, book(ana), note="Start with the header")
    assert tell() == []
    assert not PlanMessage.objects.exists()


def test_many_changes_are_one_message(admin, ana, project, tell, clock):
    for _ in range(6):
        post(admin, new(project, ana))
        clock.move(minutes=1)
    [(who, key, params)] = tell()
    assert (who, key, params) == (ana, "many", {"count": 6})
    [message] = mail.outbox
    assert message.subject == "Your plan changed"
    assert message.body.count("You're booked on Website") == 6


def test_waits_for_quiet(admin, ana, project, tell):
    post(admin, new(project, ana))
    assert tell(9) == []
    assert len(tell(1)) == 1


def test_but_not_longer_than_an_hour(admin, ana, project, tell):
    """Someone changes something every five minutes."""
    answers = []
    for _ in range(12):
        post(admin, new(project, ana))
        answers.append(tell(5))
    assert answers[:11] == [[]] * 11
    assert answers[11][0][2] == {"count": 12}


def test_there_and_back_says_nothing(admin, ana, book, tell):
    booking = book(ana)
    changed = change(admin, "move", booking, days=1)
    change(admin, "move", now(booking), days=-1)
    assert tell() == []
    assert not PlanMessage.all_objects.exists()
    change(admin, "move", now(booking), days=1)
    admin.post(UNDO, {"change_id": str(changed.data["undo"]["id"])}, format="json")
    assert len(tell()) == 1


def test_undo_in_time_says_nothing(admin, ana, project, tell):
    made = post(admin, new(project, ana))
    admin.post(UNDO, {"change_id": made.data["undo"]["id"]}, format="json")
    assert tell() == []


def test_only_the_whole_way(admin, ana, book, tell):
    """Two moves are one message, with where it ended up."""
    booking = book(ana)
    change(admin, "move", booking, days=1)
    change(admin, "move", now(booking), days=2)
    [(_, key, params)] = tell()
    assert (key, params["first"]) == ("moved", "2027-01-07")


def test_maybe_is_silent(admin, ana, project, tell):
    post(admin, new(project, ana, is_firm=False))
    assert tell() == []
    patch(admin, Booking.objects.get(), is_firm=True)
    [(_, key, _)] = tell()
    assert key == "booked"


def test_a_hidden_maybe_is_gone_for_them(ws, admin, ana, book, tell):
    PlanSettings.objects.create(workspace=ws, shows_maybe=False)
    patch(admin, book(ana), is_firm=False)
    [(_, key, _)] = tell()
    assert key == "removed"


def test_after_two_weeks(admin, ana, project, tell):
    post(admin, new(project, ana, first_day="2027-01-18", last_day="2027-01-19"))
    assert tell() == []
    change(admin, "move", Booking.objects.get(), days=-1)
    [(_, key, params)] = tell()
    assert (key, params["first"]) == ("moved", "2027-01-17")


def test_two_weeks_where_they_are(admin, ana, project, tell):
    """It's January 5 already on Kiritimati."""
    ana.user_timezone = "Pacific/Kiritimati"
    ana.save()
    post(admin, new(project, ana, first_day="2027-01-18", last_day="2027-01-18"))
    assert len(tell()) == 1


def test_what_is_over_is_silent(admin, ana, project, tell):
    post(admin, new(project, ana, first_day="2027-01-01", last_day="2027-01-01"))
    assert tell() == []


def test_own_changes_are_silent(ws, as_marco, marco, project, tell):
    PlanSettings.objects.create(workspace=ws, can_book_self=True)
    assert post(as_marco, new(project, marco)).status_code == 201
    assert tell() == []


def test_handed_over_tells_both(admin, ana, marco, book, tell):
    change(admin, "hand_over", book(ana), user_id=str(marco.id))
    assert {(who, key) for who, key, _ in tell()} == {(ana, "removed"), (marco, "booked")}


def test_placeholders_get_nothing(admin, ws, project, tell):
    designer = Placeholder.objects.create(workspace=ws, name="Designer")
    post(admin, new(project, user_ids=[], placeholder_ids=[str(designer.id)]))
    assert tell() == []


def test_module_off(ws, admin, ana, project, tell):
    post(admin, new(project, ana))
    turn_off(ws, "planning")
    assert (tell(), mail.outbox) == ([], [])
    assert not PlanMessage.all_objects.exists()


def test_switched_off(ws, admin, ana, project, tell):
    NotificationSwitch.objects.create(workspace=ws, user=ana, module="planning", in_app=False, email=False)
    post(admin, new(project, ana))
    assert (tell(), mail.outbox) == ([], [])


def test_left_the_project_since(ws, admin, ana, secret, book, tell):
    """A private project: they were booked, and they aren't in it."""
    member = ProjectMember.objects.create(project=secret, workspace=ws, member=ana, role=15)
    post(admin, new(secret, ana))
    member.is_active = False
    member.save()
    [(_, key, params)] = tell()
    assert (key, params["project"], params["named"]) == ("booked", "", "no")
    [message] = mail.outbox
    assert message.subject == "You're booked"
    assert "Hush" not in message.body
    assert "You're booked from January 4 to January 8, 40 hours." in message.body


def test_the_project_is_gone(admin, ana, project, book, tell):
    patch(admin, book(ana), last_day="2027-01-06")
    project.delete()
    [(_, key, params)] = tell()
    assert (key, params["project"]) == ("removed", "Website")


def test_left_the_workspace(ws, admin, ana, project, leave, tell):
    post(admin, new(project, ana))
    leave(ws, ana)
    assert tell() == []
    assert not PlanMessage.all_objects.exists()


def test_one_that_fails_does_not_stop_the_others(admin, ana, marco, project, tell, monkeypatch):
    post(admin, new(project, ana, marco))
    real = messages.notify

    def notify(receivers, **fields):
        if receivers == [ana.id]:
            raise ValueError("The outbox is full")
        real(receivers, **fields)

    monkeypatch.setattr(messages, "notify", notify)
    assert [who for who, _, _ in tell()] == [marco]
    assert set(PlanMessage.objects.values_list("user", flat=True)) == {ana.id}
    monkeypatch.undo()


@pytest.mark.django_db(transaction=True)
def test_two_workers_send_one(admin, ana, project, clock):
    post(admin, new(project, ana))
    clock.move(minutes=10)
    ready = Barrier(2)

    def work(_):
        ready.wait()
        try:
            return tell_people()
        finally:
            connections.close_all()

    with ThreadPoolExecutor(2) as pool:
        assert sorted(pool.map(work, range(2))) == [0, 1]
    assert Notification.objects.count() == 1


def test_the_task_runs_every_five_minutes():
    [entry] = [row for row in app.conf.beat_schedule.values() if row["task"] == tell_people_about_their_plan.name]
    assert entry["schedule"].minute == set(range(0, 60, 5))
    assert "plane.bgtasks.planning_task" in app.conf.imports


def test_people_take_as_many_queries(admin, person, project, tell, django_assert_max_num_queries):
    people = [person(f"Person {number}", projects=[project]) for number in range(3)]
    for _ in range(4):
        post(admin, new(project, *people))
    with django_assert_max_num_queries(3 * 25 + 5):
        assert len(tell()) == 3
