# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Rules that wait for a day: work that gets late, answers that take long, and every Monday at nine."""

from datetime import date, datetime, timedelta
from unittest import mock
from zoneinfo import ZoneInfo

import pytest
from django.db import connection
from django.test.utils import CaptureQueriesContext
from django.utils import timezone

from plane.db.models import (
    Automation,
    AutomationMark,
    AutomationRun,
    AutomationSettings,
    AutomationTrace,
    Issue,
    ProjectMember,
    WorkspaceMember,
)
from plane.utils.automations import clock, rules
from plane.utils.automations.actions.tell import Tell
from plane.utils.automations.marks import seed

from .helpers import (
    BASE,
    add_client,
    add_item,
    add_project,
    add_review,
    add_rule,
    api,
    change,
    content,
    event,
    only,
    share,
    state,
    tell,
    when,
)

pytestmark = [pytest.mark.contract, pytest.mark.django_db]

UTC = ZoneInfo("UTC")
LATE = {"key": "work_item.late", "days": 2}
IS_LATE = only(when("is_late", "is", True))


def at(hour, minute=0, days=0, tz=UTC):
    """Today at this hour, or some days from now."""
    day = datetime.now(UTC).date() + timedelta(days=days)
    return datetime(day.year, day.month, day.day, hour, minute, tzinfo=tz)


def late_item(project, days=5, name="Late", **data):
    return add_item(project, name, target_date=datetime.now(UTC).date() - timedelta(days=days), **data)


def every_day(time="09:00", **data):
    return {"key": "clock", "clock": {"every": "day", "weekday": 0, "day": 1, "time": time}, **data}


def each(about="work_item", conditions=IS_LATE, mode="each", **data):
    return every_day(each={"about": about, "conditions": conditions, "as": mode}, **data)


@pytest.fixture
def tick(django_capture_on_commit_callbacks):
    def go(now=None):
        with django_capture_on_commit_callbacks(execute=True):
            clock.tick(now or at(10))

    return go


def add_project_without(workspace, user, key):
    """A project this person isn't in."""
    project = add_project(workspace, key)
    ProjectMember.objects.filter(project=project, member=user).update(is_active=False)
    return project


def codes():
    return [(run.state, run.reason.get("code", "")) for run in AutomationRun.objects.order_by("created_at")]


class TestLate:
    def test_turning_on_leaves_old_ones_alone(self, ws, tess, web, tick, told):
        for number in range(3):
            late_item(web, name=f"Old {number}")
        rule = add_rule(tess, ws, LATE, [tell("workspace_admins")], state="off")
        assert rules.change(rule, {"state": "on"}, tess).left_alone == 3
        tick()
        assert codes() == []
        late_item(web, name="New")
        tick()
        tick()
        assert told.texts == ["New needs you"]
        run = AutomationRun.objects.get()
        assert run.started_by == {"kind": "mark"} and run.record_name.endswith("New")

    def test_what_is_left_alone_follows_the_conditions(self, ws, tess, web):
        late_item(web, priority="high")
        late_item(web)
        rule = add_rule(
            tess, ws, LATE, [tell("workspace_admins")], conditions=only(when("priority", "is", ["high"])), state="off"
        )
        assert rules.change(rule, {"state": "on"}, tess).left_alone == 1
        assert AutomationMark.objects.count() == 2

    def test_it_fires_once_and_again_after_going_back(self, ws, tess, web, tick, told):
        add_rule(tess, ws, LATE, [tell("workspace_admins")])
        item = late_item(web)
        tick()
        tick()
        assert len(told.messages) == 1
        # A new due date, and then that one passes too
        Issue.objects.filter(pk=item.pk).update(target_date=date.today() + timedelta(days=3))
        tick()
        assert AutomationMark.all_objects.count() == 0
        Issue.objects.filter(pk=item.pk).update(target_date=date.today() - timedelta(days=4))
        tick()
        assert len(told.messages) == 2

    def test_a_due_date_that_is_removed_goes_back_too(self, ws, tess, web, tick):
        add_rule(tess, ws, LATE, [tell("workspace_admins")])
        item = late_item(web)
        tick()
        Issue.objects.filter(pk=item.pk).update(target_date=None)
        tick()
        assert AutomationMark.objects.count() == 0

    def test_a_hidden_record_stays_marked(self, ws, tess, web, tick, told):
        """Archived and back again isn't late again."""
        add_rule(tess, ws, LATE, [tell("workspace_admins")])
        item = late_item(web)
        tick()
        Issue.objects.filter(pk=item.pk).update(archived_at=date.today())
        tick()
        Issue.objects.filter(pk=item.pk).update(archived_at=None)
        tick()
        assert len(told.messages) == 1

    def test_not_before_eight_in_the_workspace(self, ws, tess, web, tick, told):
        ws.timezone = "America/New_York"
        ws.save()
        add_rule(tess, ws, LATE, [tell("workspace_admins")])
        late_item(web)
        tick(at(7, 59, tz=ZoneInfo("America/New_York")))
        assert told.messages == []
        tick(at(8, 1, tz=ZoneInfo("America/New_York")))
        assert len(told.messages) == 1

    def test_only_where_it_works_and_what_the_owner_opens(self, ws, tess, web, shop, other, tick, told):
        add_rule(tess, ws, LATE, [tell("workspace_admins")], projects=[web])
        late_item(shop)
        late_item(other.project)
        tick()
        assert told.messages == []
        add_rule(tess, ws, LATE, [tell("workspace_admins")])
        ProjectMember.objects.filter(member=tess, project=shop).update(is_active=False)
        tick()
        assert told.messages == [] and AutomationMark.objects.count() == 0

    def test_too_many_at_once_pause_it(self, ws, tess, web, tick, told):
        rule = add_rule(tess, ws, LATE, [tell("workspace_admins")])
        with mock.patch("plane.utils.automations.engine.MAX_IN_WINDOW", 2):
            for number in range(4):
                late_item(web, name=f"Late {number}")
            tick()
            tick()
        rule.refresh_from_db()
        assert (rule.state, rule.pause_reason) == ("paused", "too_many")
        # Nothing starts once it's paused, and its owner hears about it once
        assert AutomationRun.objects.count() == 2 and told.keys.count("too_many") == 1

    def test_a_project_that_becomes_visible_starts_with_what_is_new(self, ws, tess, web, tick, told):
        old = add_project_without(ws, tess, "OLD")
        for number in range(3):
            late_item(old, days=100, name=f"Old {number}")
        rule = add_rule(tess, ws, LATE, [tell("workspace_admins")])
        tick()
        ProjectMember.objects.filter(project=old, member=tess).update(is_active=True)
        # Seen in the night, while the rule itself waits for the morning
        tick(at(3))
        tick()
        assert told.messages == [] and codes() == []
        late_item(old, name="New")
        tick()
        assert told.texts == ["New needs you"]
        rule.refresh_from_db()
        assert str(old.id) in rule.seen_projects

    def test_a_project_that_comes_back_from_the_archive(self, ws, tess, web, shop, tick, told):
        type(shop).objects.filter(pk=shop.pk).update(archived_at=timezone.now())
        late_item(shop, days=100)
        rule = add_rule(tess, ws, LATE, [tell("workspace_admins")], state="off", projects=[shop])
        rules.change(rule, {"state": "on"}, tess)
        tick()
        type(shop).objects.filter(pk=shop.pk).update(archived_at=None)
        tick()
        assert told.messages == [] and AutomationMark.objects.count() == 1
        late_item(shop, name="New")
        tick()
        assert told.texts == ["New needs you"]

    def test_a_false_condition_is_skipped(self, ws, tess, web, tick, told):
        add_rule(tess, ws, LATE, [tell("workspace_admins")], conditions=only(when("priority", "is", ["high"])))
        item = late_item(web)
        tick()
        tick()
        assert codes() == [("skipped", "condition")] and told.messages == []
        # Still late, and now the rule is about it. It never ran for this one, so it does so now
        Issue.objects.filter(pk=item.pk).update(priority="high")
        tick()
        tick()
        assert codes() == [("skipped", "condition"), ("done", "")] and len(told.messages) == 1
        # Once is enough until it goes back
        for priority in ("low", "high"):
            Issue.objects.filter(pk=item.pk).update(priority=priority)
            tick()
        assert len(told.messages) == 1

    def test_new_conditions_leave_what_is_there_alone(self, ws, tess, web, tick, told):
        late_item(web, name="Old")
        rule = add_rule(tess, ws, LATE, [tell("workspace_admins")], conditions=only(when("priority", "is", ["high"])))
        tick()
        version = rules.change(rule, {"version": 1, "conditions": only()}, tess).version
        tick()
        assert told.messages == []
        # And what doesn't fit yet still gets its turn
        later = late_item(web, name="Later")
        rules.change(rule, {"version": version, "conditions": only(when("priority", "is", ["low"]))}, tess)
        tick()
        Issue.objects.filter(pk=later.pk).update(priority="low")
        tick()
        assert told.texts == ["Later needs you"]

    def test_what_was_left_alone_stays_so_unless_it_starts_to_match(self, ws, tess, web, tick, told):
        late_item(web, name="Old", priority="high")
        later = late_item(web, name="Later")
        rule = add_rule(
            tess, ws, LATE, [tell("workspace_admins")], conditions=only(when("priority", "is", ["high"])), state="off"
        )
        rules.change(rule, {"state": "on"}, tess)
        tick()
        assert told.messages == [] and codes() == []
        Issue.objects.filter(pk=later.pk).update(priority="high")
        tick()
        assert told.texts == ["Later needs you"]

    def test_other_triggers_wait_for_events(self, ws, tess, web, tick):
        add_rule(tess, ws, "work_item.created", [tell("workspace_admins")])
        late_item(web)
        tick()
        assert codes() == []


def test_a_review_that_waits_three_days(ws, tess, web, acme, tick, mailbox):
    remind = {"do": "email_client", "subject": "{name} waits", "text": "Hi {contact}"}
    add_rule(tess, ws, {"key": "review.waits", "days": 3}, [remind])
    review = add_review(share(add_item(web), acme), created_at=at(10) - timedelta(hours=71))
    tick()
    assert mailbox.outbox == []
    type(review).objects.update(created_at=at(10) - timedelta(hours=73))
    tick()
    tick()
    assert len(mailbox.outbox) == 1
    type(review).objects.update(decision="approved")
    tick()
    type(review).objects.update(created_at=at(10) - timedelta(days=30))
    tick()
    assert len(mailbox.outbox) == 1


def test_a_review_of_cancelled_work_waits_for_nobody(ws, tess, web, acme, tick, mailbox):
    remind = {"do": "email_client", "subject": "{name} waits", "text": "Hi {contact}"}
    add_rule(tess, ws, {"key": "review.waits", "days": 3}, [remind])
    add_review(share(add_item(web, state_name="Cancelled"), acme), created_at=at(10) - timedelta(days=4))
    tick()
    assert mailbox.outbox == [] and codes() == []


class TestTimes:
    def test_every_monday_in_the_workspace_timezone(self, ws, tess, django_capture_on_commit_callbacks, told):
        ws.timezone = "Pacific/Auckland"
        ws.save()
        clock_data = {"every": "week", "weekday": 0, "day": 1, "time": "09:00"}
        rule = add_rule(tess, ws, {"key": "clock", "clock": clock_data}, [tell("workspace_admins", text="Hi")])
        # Sunday 20:05 in UTC is Monday 09:05 there
        for now, ran in (
            (datetime(2026, 12, 20, 19, 55, tzinfo=UTC), 0),
            (datetime(2026, 12, 20, 20, 5, tzinfo=UTC), 1),
            (datetime(2026, 12, 21, 9, 5, tzinfo=UTC), 1),
        ):
            Automation.objects.filter(pk=rule.pk, clock_done_on=None).update(clock_done_on=date(2026, 12, 14))
            with django_capture_on_commit_callbacks(execute=True):
                clock.tick(now)
            assert len(told.messages) == ran, now
        assert AutomationRun.objects.get().event_key == "clock:2026-12-21"
        assert AutomationRun.objects.get().started_by == {"kind": "clock"}

    def test_a_clock_rule_runs_once_per_day(self, ws, tess, tick, told):
        rule = add_rule(tess, ws, every_day(), [tell("workspace_admins", text="Hi")])
        tick(at(9, 5))
        tick(at(9, 5))
        tick(at(14))
        # The workspace moves: nine o'clock comes once more on the same day
        ws.timezone = "America/New_York"
        ws.save()
        tick(at(14, 5))
        # Switched off and on again
        rules.change(rule, {"state": "off"}, tess)
        Automation.objects.update(clock_done_on=None)
        rules.change(rule, {"state": "on"}, tess)
        tick(at(14, 10))
        assert len(told.messages) == 1
        tick(at(15, days=1))
        assert len(told.messages) == 2

    def test_turned_on_after_the_hour_waits_for_the_next_one(self, ws, tess, tick, told):
        rule = add_rule(tess, ws, every_day("00:00"), [tell("workspace_admins", text="Hi")], state="off")
        rules.change(rule, {"state": "on"}, tess)
        tick(timezone.now())
        assert told.messages == []
        tick(at(0, 5, days=1))
        assert len(told.messages) == 1

    def test_a_late_start_is_skipped(self, ws, tess, tick, told):
        """The server was down all morning."""
        add_rule(tess, ws, every_day(), [tell("workspace_admins", text="Hi")])
        tick(at(15, 1))
        assert codes() == [("skipped", "too_late")] and told.messages == []

    def test_a_new_time_starts_from_now(self, ws, tess, tick, told):
        rule = add_rule(tess, ws, every_day("23:59"), [tell("workspace_admins", text="Hi")], state="off")
        rule = rules.change(rule, {"state": "on"}, tess)
        rules.change(rule, {"version": rule.version, "trigger": every_day("00:00")}, tess)
        tick(timezone.now())
        assert told.messages == []


class TestEach:
    def test_each_client_gets_its_own_run(self, ws, tess, acme, bolt, tick, web, shop):
        make = {"do": "make_work_item", "project": {"same": True}, "name": "Report {client}"}
        add_rule(tess, ws, each("client", only(when("name", "not_empty"))), [make])
        tick(at(9, 1))
        parent = AutomationRun.objects.get(parent=None)
        assert parent.state == "done" and parent.record_id is None
        assert {(run.record_name, run.state) for run in parent.children.all()} == {("Acme", "done"), ("Bolt", "done")}
        assert set(Issue.objects.values_list("name", "project__identifier")) == {
            ("Report Acme", "WEB"),
            ("Report Bolt", "SHOP"),
        }

    def test_one_that_fails_counts_once(self, ws, tess, acme, bolt, tick):
        rule = add_rule(tess, ws, each("client", only(when("name", "not_empty"))), [tell("workspace_admins")])
        original = Tell.do

        def do(self, plan, run):
            if run.record.name == "Bolt":
                raise ValueError("boom")
            return original(self, plan, run)

        with mock.patch.object(Tell, "do", do), mock.patch("plane.utils.automations.runs.log_exception"):
            tick(at(9, 1))
        parent = AutomationRun.objects.get(parent=None)
        assert parent.state == "failed" and sorted(parent.children.values_list("state", flat=True)) == [
            "done",
            "failed",
        ]
        rule.refresh_from_db()
        assert rule.failures == 1

    def test_both_groups_of_conditions_count(self, ws, tess, web, tick, told):
        late_item(web, name="Both", priority="high")
        late_item(web, name="Late")
        add_item(web, "High", priority="high")
        add_rule(tess, ws, each(), [tell("workspace_admins")], conditions=only(when("priority", "is", ["high"])))
        tick(at(9, 1))
        assert told.texts == ["Both needs you"]

    def test_nothing_matched(self, ws, tess, web, tick):
        add_rule(tess, ws, each(), [tell("workspace_admins")])
        tick(at(9, 1))
        assert codes() == [("skipped", "nothing_matched")]

    def test_501_records_do_500(self, ws, tess, web, tick, monkeypatch):
        monkeypatch.setattr("plane.utils.automations.runs.MAX_RECORDS", 3)
        for number in range(4):
            late_item(web, name=f"Late {number}")
        add_rule(tess, ws, each(), [tell("workspace_admins")])
        tick(at(9, 1))
        parent = AutomationRun.objects.get(parent=None)
        assert parent.children.count() == 3
        assert parent.reason == {"code": "only_first", "params": {"limit": 3, "total": 4}}

    def test_a_long_list_starts_with_few_questions(self, ws, tess, web, tick, django_capture_on_commit_callbacks):
        for number in range(20):
            late_item(web, name=f"Late {number}")
        add_rule(tess, ws, each(), [tell("workspace_admins")])
        with mock.patch("plane.bgtasks.automations_task.run_automation.delay") as queued:
            tick(at(9, 1))
            (parent_id,) = queued.call_args.args
            with CaptureQueriesContext(connection) as queries, django_capture_on_commit_callbacks(execute=True):
                from plane.utils.automations.runs import execute

                execute(parent_id)
        assert queued.call_count == 21 and len(queries) < 30

    def test_an_open_list_waits_for_its_last_one(self, ws, tess, acme, bolt, tick):
        rule = add_rule(tess, ws, each("client", only(when("name", "not_empty"))), [tell("workspace_admins")])
        parent = AutomationRun.objects.create(
            automation=rule, workspace=ws, version=1, event_key="clock:x", started_at=at(1), state="waiting"
        )
        for number, client in enumerate((acme, bolt)):
            AutomationRun.objects.create(
                automation=rule,
                workspace=ws,
                version=1,
                event_key=f"clock:x:{number}",
                parent=parent,
                record_type="client",
                record_id=client.id,
            )
        from plane.utils.automations.runs import execute

        first, second = parent.children.order_by("event_key")
        execute(first.id)
        parent.refresh_from_db()
        assert parent.state == "waiting"
        execute(second.id)
        parent.refresh_from_db()
        assert parent.state == "done" and parent.finished_at


class TestOneMessage:
    def test_one_message_with_the_list_per_reader(self, ws, tess, omar, web, shop, tick, told):
        late_item(web, name="Homepage")
        late_item(shop, name="Cart")
        add_rule(tess, ws, each(mode="list"), [tell(tess, omar, text="{count} late:{list}")])
        tick(at(9, 1))
        texts = dict(zip(told.names, told.texts, strict=True))
        assert texts["Omar"].startswith("1 late:- WEB-") and "Cart" not in texts["Omar"]
        assert texts["Tess"].startswith("2 late:") and "Cart" in texts["Tess"]
        assert AutomationRun.objects.count() == 1

    def test_the_list_goes_last_when_the_text_has_no_place_for_it(self, ws, tess, web, tick, told):
        late_item(web, name="Homepage")
        add_rule(tess, ws, each(mode="list"), [tell(tess, text="Late work {name}{link}")])
        tick(at(9, 1))
        assert told.texts[0].startswith("Late work \n- WEB-")

    def test_nobody_can_open_any(self, ws, tess, omar, shop, tick):
        late_item(shop)
        add_rule(tess, ws, each(mode="list"), [tell(omar)])
        tick(at(9, 1))
        assert AutomationRun.objects.get().steps[0]["code"] == "cannot_open"


class TestTick:
    def test_nothing_runs_while_all_are_paused(self, ws, tess, web, tick, told):
        saved = AutomationSettings.objects.create(workspace=ws, is_paused=True)
        add_rule(tess, ws, LATE, [tell("workspace_admins")])
        add_rule(tess, ws, every_day(), [tell("workspace_admins", text="Hi")])
        late_item(web)
        tick(at(9, 1))
        assert codes() == []
        # What happened meanwhile is left alone
        assert api(tess).patch(f"{BASE}/automation-settings/", {"is_paused": False}, format="json").status_code == 200
        tick(at(9, 2))
        assert told.texts in ([], ["Hi"]) and "Late needs you" not in told.texts
        assert saved

    def test_a_module_that_was_off_starts_from_now(self, ws, tess, web, tick, told):
        """As after a pause: what happened meanwhile is over."""
        add_rule(tess, ws, LATE, [tell("workspace_admins")])
        add_rule(tess, ws, every_day("11:00"), [tell("workspace_admins", text="Hi")])
        tick()
        with mock.patch("plane.utils.automations.engine.module_on", return_value=False):
            for number in range(4):
                late_item(web, name=f"Late {number}")
            tick(at(11, 30))
            clock.clean_up()
        tick(at(12))
        assert told.messages == [] and AutomationMark.objects.count() == 4
        late_item(web, name="New")
        tick(at(12, 5))
        assert told.texts == ["New needs you"]
        tick(at(11, 5, days=1))
        assert told.texts == ["New needs you", "Hi"]

    @pytest.mark.parametrize("seen", [None, []], ids=["all rules start again", "a project comes along"])
    def test_a_condition_on_a_field_that_is_gone(self, ws, tess, web, tick, told, seen):
        """What was late already is left alone. The next late work item starts the rule, and that pauses it."""
        gone = only(when("gone", "is", ["high"]))
        rule = add_rule(tess, ws, LATE, [tell("workspace_admins")], conditions=gone, seen_projects=seen)
        late_item(web, name="Old")
        tick()
        rule.refresh_from_db()
        assert (rule.seen_projects, rule.state) == ([str(web.id)], "on")
        assert AutomationMark.objects.filter(is_open=False).count() == 1 and codes() == []
        late_item(web, name="New")
        tick()
        rule.refresh_from_db()
        assert (rule.state, rule.pause_reason) == ("paused", "missing")

    def test_an_owner_who_left(self, ws, tess, lena, web, tick, told):
        rule = add_rule(lena, ws, LATE, [tell("lead")], projects=[web])
        WorkspaceMember.objects.filter(member=lena).update(is_active=False)
        tick()
        rule.refresh_from_db()
        assert (rule.state, rule.pause_reason, told.names) == ("paused", "owner_left", ["Tess"])

    def test_one_broken_rule_does_not_stop_the_others(self, ws, tess, web, tick, told):
        add_rule(tess, ws, {"key": "work_item.late"}, [tell("workspace_admins")])
        add_rule(tess, ws, LATE, [tell("workspace_admins")])
        late_item(web)
        with mock.patch("plane.utils.automations.clock.log_exception") as logged:
            tick()
        assert len(told.messages) == 1 and logged.called

    @pytest.fixture
    def stuck(self, ws, tess, item):
        rule = add_rule(tess, ws, actions=[tell("workspace_admins"), change(priority="high")])

        def make(created, started=None, **data):
            run = AutomationRun.objects.create(
                automation=rule,
                workspace=ws,
                version=1,
                event_key=str(created),
                record_type="work_item",
                record_id=item.id,
                started_at=started,
                **data,
            )
            AutomationRun.objects.filter(pk=run.pk).update(created_at=created, updated_at=created)
            return run

        return make

    def test_interrupted_runs_are_told_apart(self, stuck, tick, told):
        now = timezone.now()
        steps = [{"do": "tell", "state": "waiting", "code": "", "params": {}, "notes": []}]
        old = stuck(now - timedelta(minutes=20), now - timedelta(minutes=16), steps=steps)
        fresh = stuck(now - timedelta(minutes=14), now - timedelta(minutes=14))
        tick(now)
        old.refresh_from_db()
        fresh.refresh_from_db()
        assert (old.state, old.reason["code"], fresh.state) == ("failed", "interrupted", "waiting")
        assert old.steps[0]["state"] == "failed" and old.steps[0]["code"] == "interrupted"
        assert told.messages == []

    def test_runs_nobody_picked_up_start_again(self, stuck, tick, told):
        now = timezone.now()
        lost, too_old = stuck(now - timedelta(minutes=11)), stuck(now - timedelta(hours=7))
        waiting = stuck(now - timedelta(minutes=5))
        tick(now)
        for run in (lost, too_old, waiting):
            run.refresh_from_db()
        assert (lost.state, too_old.state, waiting.state) == ("done", "skipped", "waiting")
        assert too_old.reason["code"] == "too_late" and len(told.messages) == 1


class TestCleanUp:
    def test_runs_leave_after_90_days(self, ws, tess):
        rule = add_rule(tess, ws, actions=[tell("workspace_admins")])
        old, new = (
            AutomationRun.objects.create(automation=rule, workspace=ws, version=1, event_key=key, state="done")
            for key in ("old", "new")
        )
        child = AutomationRun.objects.create(
            automation=rule, workspace=ws, version=1, event_key="child", state="done", parent=old
        )
        AutomationRun.objects.filter(pk__in=[old.pk, child.pk]).update(created_at=timezone.now() - timedelta(days=91))
        clock.clean_up()
        assert list(AutomationRun.all_objects.all()) == [new]

    def test_rules_that_lost_something_pause(self, ws, tess, web, told, django_capture_on_commit_callbacks):
        done = state(web, "Done")
        rule = add_rule(tess, ws, actions=[change(state={"id": str(done.id)})], projects=[web])
        good = add_rule(tess, ws, actions=[tell("workspace_admins")])
        type(done).objects.filter(pk=done.pk).delete()
        with django_capture_on_commit_callbacks(execute=True):
            clock.clean_up()
        rule.refresh_from_db()
        good.refresh_from_db()
        assert (rule.pause_reason, good.state, told.keys) == ("missing", "on", ["missing"])

    def test_what_a_rule_told_leaves_too_and_what_it_changed_stays(self, ws, tess, item, fire, history):
        add_rule(tess, ws, actions=[tell("workspace_admins"), change(priority="high")])
        fire(event("work_item", "created", item))
        assert sorted(AutomationTrace.objects.values_list("do", flat=True)) == ["change", "tell"]
        AutomationTrace.objects.update(created_at=timezone.now() - timedelta(days=91))
        clock.clean_up()
        assert AutomationTrace.all_objects.get().do == "change"

    def test_marks_of_a_rule_that_is_off(self, ws, tess, web):
        late_item(web)
        rule = add_rule(tess, ws, LATE, [tell("workspace_admins")])
        assert seed(rule) == 1
        clock.clean_up()
        assert AutomationMark.objects.count() == 1
        Automation.objects.update(state="off")
        clock.clean_up()
        assert AutomationMark.all_objects.count() == 0


class TestMatches:
    PATH = f"{BASE}/automations/matches/"

    def ask(self, user, conditions=IS_LATE, about="work_item", projects=()):
        body = content(projects=projects)
        body = {key: body[key] for key in ("is_everywhere", "project_ids")}
        return api(user).post(self.PATH, {**body, "about": about, "conditions": conditions}, format="json")

    def test_it_counts_what_you_may_open(self, ws, tess, lena, omar, web, shop, other):
        for project in (web, shop, other.project):
            for number in range(6):
                late_item(project, name=f"Late {number}")
        mine = self.ask(tess).data
        assert mine["total"] == 12 and mine["limit"] == 500 and len(mine["first"]) == 5
        hers = self.ask(lena, projects=[web]).data
        assert hers["total"] == 6 and all(name.startswith("WEB-") for name in hers["first"])
        assert self.ask(lena).status_code == 403 and self.ask(lena, projects=[shop]).status_code == 403
        assert self.ask(omar, projects=[web]).status_code == 403

    def test_ids_of_another_workspace(self, tess, other, web):
        theirs = only(when("client", "is", [str(other.client.id)]))
        assert self.ask(tess, theirs).status_code == 400
        assert self.ask(tess, projects=[other.project]).status_code == 400

    def test_an_unfinished_filter(self, tess, web):
        late_item(web)
        answer = self.ask(tess, only(when("priority", "is", [])))
        assert answer.status_code == 400 and answer.data["missing"][0]["code"] == "value"
        assert self.ask(tess, only()).data["missing"][0]["code"] == "list_filter"
        assert self.ask(tess, about="time_entry").status_code == 400
        assert self.ask(tess, about=None).status_code == 400

    def test_two_clients(self, ws, tess, web, shop, acme, bolt):
        add_client(ws, "Dune")
        answer = self.ask(tess, only(when("project", "is", [str(web.id)])), about="client").data
        assert (answer["total"], answer["first"]) == (1, ["Acme"])
