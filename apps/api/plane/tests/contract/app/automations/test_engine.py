# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""When rules run, when they're skipped, and what stops them."""

from datetime import timedelta
from unittest import mock
from uuid import uuid4

import pytest
from django.db import connection
from django.test.utils import CaptureQueriesContext
from django.utils import timezone

from plane.db.models import (
    Automation,
    AutomationRun,
    AutomationSettings,
    AutomationVersion,
    Issue,
    ProjectMember,
    WorkspaceMember,
)
from plane.utils.automations.actions.tell import Tell
from plane.utils.automations.engine import on_event
from plane.utils.automations.runs import execute

from .helpers import add_item, add_person, add_request, add_rule, change, event, only, state, tell, when

pytestmark = [pytest.mark.contract, pytest.mark.django_db]


def created(item, **data):
    return event("work_item", "created", item, **data)


def updated(item, *changes, **data):
    return event("work_item", "updated", item, changes=changes, **data)


def moved(item, old, new, **data):
    return updated(item, ("state", str(state(item.project, old).id), str(state(item.project, new).id)), **data)


def runs(rule=None):
    rows = AutomationRun.objects.order_by("created_at")
    rows = rows.filter(automation=rule) if rule else rows
    return [(run.state, run.reason.get("code", "")) for run in rows]


class TestStart:
    def test_an_event_starts_the_rules_that_wait_for_it(self, ws, tess, omar, item, fire, told):
        rule = add_rule(tess, ws, actions=[tell("workspace_admins")])
        add_rule(tess, ws, "work_item.changed", [tell("workspace_admins")])
        add_rule(tess, ws, actions=[tell("workspace_admins")], state="off")
        sent = created(item, actor=omar)
        fire(sent)
        assert told.messages == [("Tess", "automation_rules.message", {"text": "Homepage needs you", "rule": "Rule"})]
        run = AutomationRun.objects.get()
        assert (run.automation, run.state, run.version, run.attempts) == (rule, "done", 1, 1)
        assert (run.record_type, run.record_id, run.project_id) == ("work_item", item.id, item.project_id)
        assert run.record_name == f"WEB-{item.sequence_id} Homepage"
        assert run.started_by == {"kind": "event", "actor": "Omar Reed", "actor_id": str(omar.id)}
        assert run.started_at and run.finished_at and sent["id"] in run.event_key

    def test_only_where_the_rule_works(self, ws, tess, web, shop, fire):
        add_rule(tess, ws, actions=[tell("workspace_admins")], projects=[shop])
        fire(created(add_item(web)))
        assert runs() == []
        fire(created(add_item(shop)))
        assert runs() == [("done", "")]

    def test_another_workspace_starts_nothing(self, ws, tess, other, item, fire, told):
        add_rule(tess, ws, actions=[tell("workspace_admins")], name="Ours")
        Automation.objects.filter(pk=other.rule.pk).update(actions=[tell("workspace_admins")])
        fire(created(item))
        assert set(AutomationRun.objects.values_list("automation__name", flat=True)) == {"Ours"}
        # An event that names the wrong workspace finds no record there
        fire({**created(other.item), "workspace_id": str(ws.id), "slug": ws.slug})
        assert told.names == ["Tess"]

    def test_changes_of_one_field(self, ws, tess, item, fire):
        rule = add_rule(tess, ws, {"key": "work_item.changed", "field": "due_date"}, [tell("workspace_admins")])
        fire(updated(item, ("priority", "low", "high")))
        assert runs(rule) == []
        fire(updated(item, ("target_date", None, "2027-01-01")))
        assert runs(rule) == [("done", "")]
        assert AutomationRun.objects.get().changes == [{"field": "due_date", "old": None, "new": "2027-01-01"}]

    def test_one_event_twice_is_one_run(self, ws, tess, item, fire, told):
        add_rule(tess, ws, actions=[tell("workspace_admins")])
        sent = created(item)
        fire(sent, sent)
        fire(sent)
        assert len(runs()) == 1 and told.names == ["Tess"]

    def test_bulk_import_and_template_need_the_tick(self, ws, tess, item, fire):
        without = add_rule(tess, ws, actions=[tell("workspace_admins")])
        ticked = add_rule(tess, ws, {"key": "work_item.created", "include_bulk": True}, [tell("workspace_admins")])
        for source in ("bulk", "import", "template"):
            fire(created(item, source=source))
        assert len(runs(ticked)) == 3 and runs(without) == []
        fire(created(item, source="app"))
        assert len(runs(without)) == 1

    def test_a_private_project_leaves_no_trace(self, ws, tess, lena, shop, fire):
        """An admin who isn't in the project can't read about it, so their rule doesn't either."""
        add_rule(tess, ws, actions=[tell("workspace_admins")])
        ProjectMember.objects.filter(project=shop, member=tess).update(is_active=False)
        fire(created(add_item(shop, "Secret")))
        assert runs() == [] and Automation.objects.get().state == "on"

    def test_all_paused_does_nothing(self, ws, tess, item, fire, monkeypatch):
        add_rule(tess, ws, actions=[tell("workspace_admins")])
        paused = AutomationSettings.objects.create(workspace=ws, is_paused=True)
        fire(created(item))
        assert runs() == []
        paused.delete()
        monkeypatch.setattr("plane.utils.modules.modules_on", lambda slug: {"projects", "clients"})
        fire(created(item))
        assert runs() == []

    def test_a_workspace_without_rules_costs_one_query(self, ws, item, other):
        with CaptureQueriesContext(
            connection,
        ) as queries:
            on_event(created(item))
            on_event(event("budget", "finished", item))
        assert len(queries) == 1

    def test_many_rules_share_their_questions(self, ws, tess, web, item):
        def cost():
            with CaptureQueriesContext(connection) as queries:
                on_event(created(item))
            return len([query for query in queries.captured_queries if "SAVEPOINT" not in query["sql"]])

        add_rule(tess, ws, actions=[tell("workspace_admins")])
        one = cost()
        for _ in range(5):
            add_rule(tess, ws, actions=[tell("workspace_admins")], projects=[web])
        # Each rule adds its two loop checks and its own run. The projects of all of them are two more
        assert cost() - one == 5 * 3 + 2

    def test_a_broken_event_never_reaches_the_sender(self, ws, tess, item):
        add_rule(tess, ws)
        on_event({**created(item), "record_id": "nope"})
        on_event({"record_type": "work_item", "verb": "created"})
        assert runs() == []


class TestConditions:
    def test_a_false_condition_is_skipped_with_the_reason(self, ws, tess, item, acme, fire, told):
        rule = add_rule(
            tess,
            ws,
            actions=[tell("workspace_admins")],
            conditions=only(when("client", "is_not", [str(acme.id)])),
        )
        fire(created(item))
        run = AutomationRun.objects.get()
        assert run.state == "skipped" and told.messages == []
        assert run.reason == {"code": "condition", "params": {"field": "client", "value": "Acme"}}
        rule.refresh_from_db()
        assert rule.failures == 0 and rule.state == "on"

    def test_the_change_is_still_known_when_it_runs(self, ws, tess, item, fire):
        done = str(state(item.project, "Done").id)
        add_rule(
            tess,
            ws,
            "work_item.changed",
            [tell("workspace_admins")],
            conditions=only(when("state", "changed_to", [done])),
            projects=[item.project],
        )
        fire(moved(item, "Todo", "Doing"))
        fire(moved(item, "Doing", "Done"))
        assert runs() == [("skipped", "not_changed_to"), ("done", "")]
        # What it is now would only confuse: it did change, to something else
        assert AutomationRun.objects.earliest("created_at").reason["params"] == {"field": "state"}

    def test_days_and_choices_wait_for_the_language_of_the_reader(self, ws, tess, web, item, fire):
        type(item).objects.filter(pk=item.pk).update(target_date="2026-12-30", priority="high")
        for asks in (when("due_date", "less", "2026-01-01"), when("priority", "is", ["low"])):
            add_rule(tess, ws, actions=[tell("workspace_admins")], conditions=only(asks))
        fire(created(item))
        shown = [run.reason["params"]["value"] for run in AutomationRun.objects.order_by("automation__created_at")]
        assert shown == ["2026-12-30", "high"]

    def test_a_record_that_is_gone(self, ws, tess, item, django_capture_on_commit_callbacks):
        add_rule(tess, ws, actions=[tell("workspace_admins")])
        with django_capture_on_commit_callbacks() as callbacks:
            on_event(created(item))
        Issue.objects.filter(pk=item.pk).delete()
        for callback in callbacks:
            callback()
        assert runs() == [("skipped", "record_gone")]

    def test_turned_off_before_it_ran(self, ws, tess, item, django_capture_on_commit_callbacks, told):
        add_rule(tess, ws, actions=[tell("workspace_admins")])
        with django_capture_on_commit_callbacks() as callbacks:
            on_event(created(item))
        Automation.objects.update(state="off")
        for callback in callbacks:
            callback()
        assert runs() == [("skipped", "turned_off")] and told.messages == []


class TestLoops:
    def undo_each_other(self, ws, tess):
        start = add_rule(
            tess,
            ws,
            {"key": "work_item.changed", "field": "state"},
            [change(state={"group": "started"})],
            conditions=only(when("state_group", "is", ["completed"])),
            name="Start again",
        )
        finish = add_rule(
            tess,
            ws,
            {"key": "work_item.changed", "field": "state"},
            [change(state={"group": "completed"})],
            conditions=only(when("state_group", "is", ["started"])),
            name="Finish",
        )
        return start, finish

    def test_two_rules_that_undo_each_other_stop(self, ws, tess, web, fire, history):
        start, finish = self.undo_each_other(ws, tess)
        item = add_item(web, state_name="Done")
        fire(moved(item, "Todo", "Done"))
        done = AutomationRun.objects.filter(state="done").order_by("created_at")
        assert [(run.automation.name, run.depth) for run in done] == [
            ("Start again", 0),
            ("Finish", 1),
            ("Start again", 2),
        ]
        stopped = AutomationRun.objects.filter(depth=3)
        assert stopped and {run.reason["code"] for run in stopped} == {"three_in_a_row"}
        assert history.call_count == 3
        item.refresh_from_db()
        assert item.state.group == "started"

    def test_a_lost_depth_still_stops(self, ws, tess, web, fire):
        """If the count of rules in a row gets lost on the way, the same record still can't go round forever."""
        from plane.bgtasks.issue_activities_task import issue_activity

        from .helpers import publish_activity

        start, finish = self.undo_each_other(ws, tess)
        item = add_item(web, state_name="Done")
        with (
            mock.patch("plane.utils.automations.engine.MAX_FOR_RECORD", 5),
            mock.patch.object(
                issue_activity, "delay", side_effect=lambda **kwargs: publish_activity(keep_depth=False, **kwargs)
            ),
        ):
            fire(moved(item, "Todo", "Done"))
        assert AutomationRun.objects.filter(state="done").count() <= 10
        assert AutomationRun.objects.order_by("-created_at").first().reason["code"] == "same_record_again"

    def test_people_who_are_busy_with_one_record_are_all_heard(self, ws, tess, omar, item, fire, told):
        """Seven short comments, or a day's worth of small changes, aren't rules going round."""
        comments = add_rule(tess, ws, "work_item.commented", [tell("workspace_admins")])
        changes = add_rule(tess, ws, "work_item.changed", [tell("workspace_admins")])
        for number in range(7):
            fire(event("work_item", "commented", item, actor=omar))
            fire(updated(item, ("name", str(number), str(number + 1))))
        assert runs(comments) == runs(changes) == [("done", "")] * 7 and len(told.messages) == 14

    def test_a_rule_does_not_start_itself(self, ws, tess, item, fire, history):
        rule = add_rule(tess, ws, "work_item.changed", [change(priority="high"), change(priority="low")])
        fire(updated(item, ("name", "a", "b")))
        assert runs(rule) == [("done", ""), ("skipped", "itself"), ("skipped", "itself")]

    def test_work_it_makes_does_not_start_it_again(self, ws, tess, item, fire, history):
        make = {"do": "make_work_item", "project": {"same": True}, "name": "Check {name}"}
        rule = add_rule(tess, ws, actions=[make])
        fire(created(item))
        assert runs(rule) == [("done", ""), ("skipped", "itself")]
        assert Issue.objects.count() == 2

    def test_a_change_by_another_rule_still_counts(self, ws, tess, item, fire, history):
        """Two rules change the same work at once. One of them waits for what the other did."""
        sort = add_rule(tess, ws, actions=[change(priority="high")], name="Sort")
        both = add_rule(tess, ws, actions=[change(state={"group": "started"})], name="Start")
        follow = add_rule(
            tess, ws, {"key": "work_item.changed", "field": "priority"}, [tell("workspace_admins")], name="Follow"
        )
        fire(created(item))
        assert runs(sort) == runs(both) == runs(follow) == [("done", "")]
        assert AutomationRun.objects.get(automation=follow).depth == 1

    def test_the_201st_run_pauses_and_tells_the_owner(self, ws, tess, item, fire, told):
        rule = add_rule(tess, ws, actions=[tell("workspace_admins")])
        AutomationRun.objects.bulk_create(
            AutomationRun(automation=rule, workspace=ws, version=1, event_key=str(number), state="done")
            for number in range(199)
        )
        fire(created(item))
        rule.refresh_from_db()
        assert rule.state == "on" and told.keys == ["message"]
        fire(created(item))
        rule.refresh_from_db()
        assert (rule.state, rule.pause_reason) == ("paused", "too_many")
        assert told.keys == ["message", "too_many"] and AutomationRun.objects.count() == 200
        version = AutomationVersion.objects.get()
        assert (version.changed, version.made_by, version.number) == (["off"], None, 2)

    def test_runs_from_before_it_was_turned_on_do_not_count(self, ws, tess, item, fire):
        rule = add_rule(tess, ws, actions=[tell("workspace_admins")], version=3)
        AutomationRun.objects.bulk_create(
            AutomationRun(automation=rule, workspace=ws, version=1, event_key=str(number), state="done")
            for number in range(200)
        )
        AutomationVersion.objects.create(automation=rule, number=3, changed=["on"], made_by=tess)
        fire(created(item))
        rule.refresh_from_db()
        assert rule.state == "on"

    def test_skipped_runs_and_old_runs_do_not_count(self, ws, tess, item, fire):
        rule = add_rule(tess, ws, actions=[tell("workspace_admins")])
        AutomationRun.objects.bulk_create(
            AutomationRun(automation=rule, workspace=ws, version=1, event_key=f"s{number}", state="skipped")
            for number in range(200)
        )
        fire(created(item))
        AutomationRun.objects.update(state="done", created_at=timezone.now() - timedelta(minutes=11))
        fire(created(item))
        rule.refresh_from_db()
        assert rule.state == "on" and runs(rule).count(("done", "")) == 202


class TestOwner:
    def test_an_owner_who_left_pauses_it(self, ws, tess, lena, web, item, fire, told):
        rule = add_rule(lena, ws, actions=[change(priority="high")], projects=[web], name="Hers")
        boss = add_person(ws, "Bea Stone", role=20)
        WorkspaceMember.objects.filter(member=lena).update(is_active=False)
        fire(created(item))
        rule.refresh_from_db()
        item.refresh_from_db()
        assert (rule.state, rule.pause_reason, item.priority) == ("paused", "owner_left", "none")
        assert sorted(told.messages) == [
            (name, "automation_rules.notices.owner_left", {"rule": "Hers"}) for name in ("Bea", "Tess")
        ]
        assert boss and runs() == []

    def test_an_owner_who_lost_access(self, ws, tess, lena, web, item, fire, told):
        hers = add_rule(lena, ws, actions=[change(priority="high")], projects=[web])
        ProjectMember.objects.filter(member=lena).update(role=15)
        fire(created(item))
        hers.refresh_from_db()
        assert (hers.state, hers.pause_reason, told.names) == ("paused", "owner_lost_access", ["Tess"])

    def test_an_owner_who_leaves_just_before_it_runs(
        self, ws, tess, lena, web, item, django_capture_on_commit_callbacks
    ):
        add_rule(lena, ws, actions=[change(priority="high")], projects=[web])
        with django_capture_on_commit_callbacks() as callbacks:
            on_event(created(item))
        WorkspaceMember.objects.filter(member=lena).update(is_active=False)
        for callback in callbacks:
            callback()
        item.refresh_from_db()
        assert item.priority == "none" and runs() == [("skipped", "turned_off")]
        assert Automation.objects.get().pause_reason == "owner_left"

    def test_a_deleted_state_or_person_pauses_it(self, ws, tess, web, omar, item, fire, told):
        done = state(web, "Done")
        of_state = add_rule(tess, ws, actions=[change(state={"id": str(done.id)})], projects=[web], name="State")
        of_person = add_rule(tess, ws, actions=[tell(omar)], name="Person")
        type(done).objects.filter(pk=done.pk).delete()
        WorkspaceMember.objects.filter(member=omar).update(is_active=False)
        fire(created(item))
        for rule, code in ((of_state, "state"), (of_person, "person")):
            rule.refresh_from_db()
            assert (rule.state, rule.pause_reason) == ("paused", "missing")
            assert rule.pause_detail == {"missing": [{"part": "then", "index": 0, "code": code}]}
        assert told.names == ["Tess", "Tess"] and set(told.keys) == {"missing"}

    def test_work_is_done_in_the_owners_name(self, ws, tess, lena, web, item, fire, history):
        add_rule(
            lena,
            ws,
            actions=[{"do": "make_work_item", "project": {"same": True}, "name": "x"}, change(priority="low")],
            projects=[web],
        )
        fire(created(item, actor=tess))
        assert Issue.objects.get(name="x").created_by == lena
        assert {call.kwargs["actor_id"] for call in history.call_args_list} == {str(lena.id)}


class TestFailures:
    @pytest.fixture
    def broken(self):
        with mock.patch.object(Tell, "do", side_effect=ValueError("boom")) as patched:
            yield patched

    def test_three_and_ten_failures(self, ws, tess, web, item, fire, told, broken):
        rule = add_rule(tess, ws, actions=[tell("workspace_admins")])
        with mock.patch("plane.utils.automations.runs.log_exception"):
            for number in range(1, 11):
                fire(created(add_item(web, f"Item {number}")))
                rule.refresh_from_db()
                assert told.keys == ["failing_soon"] * (number >= 3) + ["failing"] * (number >= 10)
                assert rule.state == ("on" if number < 10 else "paused")
        assert rule.pause_reason == "failing" and set(runs()) == {("failed", "step")}
        assert AutomationRun.objects.first().steps[0]["code"] == "unexpected"

    def test_a_good_run_starts_the_count_again(self, ws, tess, web, item, fire):
        rule = add_rule(tess, ws, actions=[tell("workspace_admins")], failures=2)
        fire(created(item))
        rule.refresh_from_db()
        assert rule.failures == 0

    def test_a_skipped_run_says_nothing_about_failures(self, ws, tess, item, fire):
        rule = add_rule(
            tess, ws, actions=[tell("workspace_admins")], failures=2, conditions=only(when("name", "is", "x"))
        )
        fire(created(item))
        rule.refresh_from_db()
        assert rule.failures == 2

    def test_a_failed_step_keeps_nothing_and_the_others_go_on(self, ws, tess, item, fire, broken, history):
        add_rule(tess, ws, actions=[change(priority="low"), tell("workspace_admins"), change(priority="high")])
        with mock.patch("plane.utils.automations.runs.log_exception"):
            fire(created(item))
        run = AutomationRun.objects.get()
        assert run.state == "failed" and [step["state"] for step in run.steps] == ["done", "failed", "done"]
        item.refresh_from_db()
        assert item.priority == "high"

    def test_an_interrupted_run_is_not_repeated(self, ws, tess, item, told):
        rule = add_rule(tess, ws, actions=[tell("workspace_admins")])
        run = AutomationRun.objects.create(
            automation=rule,
            workspace=ws,
            version=1,
            event_key="x",
            record_type="work_item",
            record_id=item.id,
            started_at=timezone.now(),
        )
        execute(str(run.id))
        run.refresh_from_db()
        assert run.state == "waiting" and told.messages == []
        execute(str(uuid4()))


def test_a_request_and_its_work_are_both_seen(ws, tess, web, acme, fire, told):
    add_rule(tess, ws, "request.finished", [tell("workspace_admins", text="{name} is done")])
    request = add_request(web, acme, status=1)
    Issue.objects.filter(pk=request.issue_id).update(state=state(web, "Done"))
    fire(moved(request.issue, "Doing", "Done"))
    assert told.texts == ["Spring page is done"]
    assert AutomationRun.objects.get().record_id == request.id
