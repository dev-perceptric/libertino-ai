# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Two things at the same moment, each with its own connection to the database."""

from datetime import timedelta
from threading import Barrier, Thread
from unittest import mock

import pytest
from django.db import connection
from django.utils import timezone

from plane.db.models import (
    Automation,
    AutomationMark,
    AutomationRun,
    AutomationVersion,
    ClientContact,
    Issue,
    ReviewRound,
)
from plane.utils.automations import clock, rules
from plane.utils.automations.engine import on_event, pause
from plane.utils.automations.errors import RuleError
from plane.utils.automations.parts import Offer
from plane.utils.automations.runs import execute

from .helpers import BASE, add_item, add_review, add_rule, api, content, event, share, tell

pytestmark = [pytest.mark.contract, pytest.mark.django_db(transaction=True)]

WRITE = {"do": "email_client", "subject": "News", "text": "Hi"}
LATE = {"key": "work_item.late", "days": 2}


def together(*calls):
    """Start all calls at once. Gives back what each returned or raised, in their order."""
    answers, start = [None] * len(calls), Barrier(len(calls))

    def go(index, call):
        try:
            start.wait(timeout=10)
            answers[index] = call()
        except Exception as error:
            answers[index] = error
        finally:
            connection.close()

    threads = [Thread(target=go, args=pair) for pair in enumerate(calls)]
    for thread in threads:
        thread.start()
    for thread in threads:
        thread.join(timeout=30)
    assert not any(thread.is_alive() for thread in threads)
    return answers


def test_the_same_event_twice(ws, tess, item, told):
    add_rule(tess, ws, actions=[tell("workspace_admins")])
    sent = event("work_item", "created", item)
    together(*[lambda: on_event(sent)] * 4)
    assert AutomationRun.objects.count() == 1 and len(told.messages) == 1


def test_two_workers_with_the_same_run(ws, tess, item, told):
    add_rule(tess, ws, actions=[tell("workspace_admins")])
    with mock.patch("plane.bgtasks.automations_task.run_automation.delay") as queued:
        on_event(event("work_item", "created", item))
    (run_id,) = queued.call_args.args
    together(*[lambda: execute(run_id)] * 4)
    run = AutomationRun.objects.get()
    assert (run.state, run.attempts, len(told.messages)) == ("done", 1, 1)


def test_the_last_client_message_of_the_day(ws, tess, web, acme, mailbox):
    items = [share(add_item(web, f"Item {number}"), acme).issue for number in range(8)]
    add_rule(tess, ws, actions=[WRITE])
    together(*[lambda item=item: on_event(event("work_item", "created", item)) for item in items])
    codes = [run.steps[0]["code"] for run in AutomationRun.objects.all()]
    assert sorted(codes) == [""] * 5 + ["client_limit"] * 3
    assert len(mailbox.outbox) == 5


def test_two_rules_that_remind_about_one_review(ws, tess, web, acme, mailbox):
    review = add_review(share(add_item(web), acme))
    add_rule(tess, ws, "review.sent", [WRITE])
    add_rule(tess, ws, "review.sent", [WRITE])
    with mock.patch("plane.bgtasks.automations_task.run_automation.delay") as queued:
        on_event(event("review", "sent", review))
    together(*[lambda call=call: execute(call.args[0]) for call in queued.call_args_list])
    assert sorted(run.steps[0]["code"] for run in AutomationRun.objects.all()) == ["", "heard_today"]
    assert len(mailbox.outbox) == 1 and ReviewRound.objects.get().reminded_at
    assert ClientContact.objects.count() == 1


def test_two_editors(ws, tess):
    rule = add_rule(tess, ws, actions=[tell("workspace_admins")], state="off")
    first, second = together(
        *[lambda name=name: rules.change(rule, {"version": 1, "name": name}, tess) for name in ("One", "Two")]
    )
    lost = [answer for answer in (first, second) if isinstance(answer, RuleError)]
    assert len(lost) == 1
    rule.refresh_from_db()
    assert rule.version == 2 and AutomationVersion.objects.filter(automation=rule).count() == 1


def test_a_rule_pauses_once(ws, tess, told):
    rule = add_rule(tess, ws, actions=[tell("workspace_admins")])
    together(*[lambda: pause(rule, "too_many")] * 4)
    rule.refresh_from_db()
    assert (rule.state, rule.version, told.keys) == ("paused", 2, ["too_many"])


def test_failures_of_two_runs_both_count(ws, tess, web):
    items = [add_item(web, f"Item {number}") for number in range(2)]
    rule = add_rule(tess, ws, actions=[tell("workspace_admins")])
    with (
        mock.patch("plane.utils.automations.actions.tell.Tell.do", side_effect=ValueError),
        mock.patch("plane.utils.automations.runs.log_exception"),
    ):
        together(*[lambda item=item: on_event(event("work_item", "created", item)) for item in items])
    rule.refresh_from_db()
    assert rule.failures == 2


def late_item(project, days=5):
    return add_item(project, target_date=timezone.now().date() - timedelta(days=days))


def test_two_ticks_mark_a_record_once(ws, tess, web, told):
    now = timezone.now().replace(hour=10)
    add_rule(tess, ws, LATE, [tell("workspace_admins")])
    late_item(web)
    together(*[lambda: clock.tick(now)] * 3)
    assert AutomationMark.objects.count() == 1 and len(told.messages) == 1


def test_two_ticks_start_a_clock_rule_once(ws, tess, told):
    now = timezone.now().replace(hour=10)
    daily = {"key": "clock", "clock": {"every": "day", "weekday": 0, "day": 1, "time": "09:00"}}
    add_rule(tess, ws, daily, [tell("workspace_admins", text="Hi")])
    together(*[lambda: clock.tick(now)] * 3)
    assert len(told.messages) == 1


def test_a_tick_uses_the_rule_as_it_is_now(ws, tess, web, told):
    """Someone changes the days, or turns the rule off, after the tick read its rules."""
    now = timezone.now().replace(hour=10)
    rule = add_rule(tess, ws, LATE, [tell("workspace_admins")])
    late_item(web, days=3)
    old = Automation.objects.select_related("workspace", "owner").get(pk=rule.pk)
    rules.change(rule, {"version": 1, "trigger": {**LATE, "days": 10}}, tess)
    clock.check_marks(old, Offer(ws.slug), now)
    assert told.messages == []
    rules.change(rule, {"state": "off"}, tess)
    late_item(web, days=20)
    clock.check_marks(old, Offer(ws.slug), now)
    assert told.messages == []


def test_the_last_two_of_a_list(ws, tess, acme, bolt, told):
    rule = add_rule(tess, ws, "client.created", [tell("workspace_admins")])
    parent = AutomationRun.objects.create(
        automation=rule, workspace=ws, version=1, event_key="clock:x", started_at=timezone.now()
    )
    children = [
        AutomationRun.objects.create(
            automation=rule,
            workspace=ws,
            version=1,
            event_key=f"clock:x:{client.id}",
            parent=parent,
            record_type="client",
            record_id=client.id,
        ).id
        for client in (acme, bolt)
    ]
    together(*[lambda pk=pk: execute(pk) for pk in children])
    parent.refresh_from_db()
    assert parent.state == "done" and parent.finished_at and len(told.messages) == 2


def test_two_people_switch_and_delete(ws, tess, lena, web):
    rule = add_rule(lena, ws, actions=[tell("workspace_admins")], projects=[web], state="off")
    path = f"{BASE}/automations/{rule.id}/"
    answers = together(
        lambda: api(lena).patch(path, {"state": "on"}, format="json").status_code,
        lambda: api(tess).delete(path).status_code,
    )
    assert answers[1] == 204 and answers[0] in (200, 404)
    assert not Automation.objects.exists()


def test_the_same_rule_saved_twice_at_once(ws, tess, web):
    """Two new rules are two rules. Nothing they share gets in the way."""
    answers = together(
        *[lambda: api(tess).post(f"{BASE}/automations/", content(actions=[tell(tess)]), format="json").status_code] * 2
    )
    assert answers == [201, 201] and Issue.objects.count() == 0


def test_two_people_retry_the_same_run(ws, tess, item, told):
    rule = add_rule(tess, ws, actions=[tell("workspace_admins")])
    run = AutomationRun.objects.create(
        automation=rule,
        workspace=ws,
        version=1,
        event_key="x",
        record_type="work_item",
        record_id=item.id,
        project_id=item.project_id,
        state="failed",
        attempts=1,
    )
    path = f"{BASE}/automation-runs/{run.id}/retry/"
    answers = together(*[lambda: api(tess).post(path).status_code] * 3)
    assert sorted(answers) == [200, 400, 400] and len(told.messages) == 1
