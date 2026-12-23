# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""What rules did, on their own page and on the record, and starting a failed run again."""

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
    ClientCompanyProject,
    Issue,
    IssueActivity,
    IssueComment,
    ProjectMember,
    WorkspaceMember,
)
from plane.utils.automations import clock, rules
from plane.utils.automations.actions.tell import Tell

from .helpers import BASE, add_item, add_person, add_rule, api, change, event, only, share, tell, when

pytestmark = [pytest.mark.contract, pytest.mark.django_db]

WRITE = {"do": "email_client", "subject": "News", "text": "Hi"}


def runs_url(rule):
    return f"{BASE}/automations/{rule.id}/runs/"


def runs_of(user, rule, **params):
    answer = api(user).get(runs_url(rule), params)
    assert answer.status_code == 200, answer.data
    return answer.data


def on_record(user, record, record_type="work_item"):
    return api(user).get(
        f"{BASE}/automation-runs/", {"record_type": record_type, "record_id": str(getattr(record, "id", record))}
    )


@pytest.fixture
def retry(django_capture_on_commit_callbacks):
    def go(user, run):
        with django_capture_on_commit_callbacks(execute=True):
            return api(user).post(f"{BASE}/automation-runs/{getattr(run, 'id', run)}/retry/")

    return go


@pytest.fixture
def no_mail():
    """The mail server is down."""
    with (
        mock.patch("plane.utils.automations.actions.client.send_portal_email", side_effect=OSError) as send,
        mock.patch("plane.utils.automations.actions.client.log_exception"),
    ):
        yield send


class TestList:
    def test_what_a_run_says(self, ws, tess, omar, web, fire):
        rule = add_rule(tess, ws, actions=[tell(omar), WRITE])
        item = add_item(web)
        fire(event("work_item", "created", item, actor=omar))
        answer = runs_of(tess, rule)
        assert answer["total"] == 1
        (run,) = answer["results"]
        assert run.pop("id") and run.pop("at")
        assert run == {
            "state": "done",
            "record_type": "work_item",
            "record_id": str(item.id),
            "record_name": f"WEB-{item.sequence_id} Homepage",
            "started_by": {"kind": "event", "actor": "Omar Reed"},
            "reason": {},
            "can_retry": False,
            "counts": None,
            "steps": [
                {"do": "tell", "state": "done", "code": "", "params": {"names": ["Omar Reed"]}, "notes": []},
                {"do": "email_client", "state": "skipped", "code": "not_shared", "params": {}, "notes": []},
            ],
        }

    def test_runs_hide_projects_you_are_not_on(self, ws, tess, omar, web, shop, fire):
        rule = add_rule(tess, ws, actions=[tell(tess)])
        for project in (web, shop, shop):
            fire(event("work_item", "created", add_item(project)))
        assert runs_of(tess, rule)["total"] == 3
        mine = runs_of(omar, rule)
        assert mine["total"] == 1 and mine["results"][0]["record_name"].startswith("WEB-")
        ProjectMember.objects.filter(member=tess, project=shop).update(is_active=False)
        assert runs_of(tess, rule)["total"] == 1
        # The rule itself is for a project he isn't in
        assert api(omar).get(runs_url(add_rule(tess, ws, projects=[shop]))).status_code == 404

    def test_limit_and_offset(self, ws, tess, web, fire):
        rule = add_rule(tess, ws, actions=[tell(tess)])
        for number in range(5):
            fire(event("work_item", "created", add_item(web, f"Item {number}")))
        page = runs_of(tess, rule, limit=2, offset=1)
        assert page["total"] == 5
        assert [run["record_name"].split(" ", 1)[1] for run in page["results"]] == ["Item 3", "Item 2"]
        assert runs_of(tess, rule, offset=9)["results"] == []
        for params in ({"limit": 0}, {"limit": 101}, {"limit": "x"}, {"offset": -1}, {"state": "x"}, {"parent": "x"}):
            assert api(tess).get(runs_url(rule), params).status_code == 400, params

    def test_by_state(self, ws, tess, web, fire):
        rule = add_rule(tess, ws, actions=[tell("assigned")])
        fire(event("work_item", "created", add_item(web, people=[tess])))
        fire(event("work_item", "created", add_item(web)))
        assert [run["state"] for run in runs_of(tess, rule, state="skipped")["results"]] == ["skipped"]
        assert runs_of(tess, rule, state="failed") == {"results": [], "total": 0}

    def test_a_list_and_what_is_in_it(self, ws, tess, omar, web, shop, django_capture_on_commit_callbacks):
        late = {"target_date": timezone.now().date() - timedelta(days=3)}
        for project in (web, web, shop):
            add_item(project, **late)
        each = {"about": "work_item", "conditions": only(when("is_late", "is", True)), "as": "each"}
        daily = {"every": "day", "weekday": 0, "day": 1, "time": "09:00"}
        rule = add_rule(tess, ws, {"key": "clock", "clock": daily, "each": each}, [tell(tess)])
        with django_capture_on_commit_callbacks(execute=True):
            clock.tick(timezone.now().replace(hour=10))
        (parent,) = runs_of(tess, rule)["results"]
        assert parent["counts"] == {"done": 3, "skipped": 0, "failed": 0, "waiting": 0}
        assert runs_of(tess, rule, parent=parent["id"])["total"] == 3
        # Someone else sees only what's theirs, also in the counts
        (parent,) = runs_of(omar, rule)["results"]
        assert parent["counts"]["done"] == 2 and runs_of(omar, rule, parent=parent["id"])["total"] == 2

    def test_a_list_of_another_rule(self, ws, tess, other):
        run = AutomationRun.objects.create(
            automation=other.rule, workspace=other, version=1, event_key="x", state="done"
        )
        rule = add_rule(tess, ws)
        assert runs_of(tess, rule, parent=str(run.id))["total"] == 0
        assert api(tess).get(runs_url(other.rule)).status_code == 404

    def test_a_long_page_asks_as_little_as_a_short_one(self, ws, tess, web, fire):
        rule = add_rule(tess, ws, actions=[tell(tess)])

        def cost():
            with CaptureQueriesContext(connection) as queries:
                runs_of(tess, rule)
            return len(queries)

        fire(event("work_item", "created", add_item(web)))
        first = cost()
        for _ in range(5):
            fire(event("work_item", "created", add_item(web)))
        assert cost() == first


class TestOnTheRecord:
    def test_runs_of_a_record(self, ws, tess, omar, web, shop, fire, history):
        add_rule(tess, ws, actions=[change(priority="high"), {"do": "comment", "text": "Hi", "for_client": False}])
        add_rule(tess, ws, name="Skips", actions=[tell("assigned")])
        item = add_item(web)
        fire(event("work_item", "created", item))
        (run,) = on_record(omar, item).data["results"]
        line = IssueActivity.objects.get(issue=item, field="priority")
        comment = IssueComment.objects.get(issue=item)
        assert run["name"] == "Rule" and run["steps"] == ["change", "comment"]
        assert line.epoch in run["epochs"] and run["comment_ids"] == [str(comment.id)]

    def test_work_a_rule_made(self, ws, tess, omar, web, shop, acme, fire, history):
        """It says which rule made it, and nothing about what made the rule start."""
        make = {"do": "make_work_item", "project": {"id": str(web.id)}, "name": "Check", "text": "", "people": []}
        add_rule(tess, ws, actions=[make, change(priority="high")], name="Checks")
        source = add_item(shop, "Secret")
        fire(event("work_item", "created", source))
        made = Issue.objects.get(name="Check")
        answer = on_record(omar, made).data
        assert [(run["name"], run["steps"]) for run in answer["results"]] == [("Checks", ["make_work_item"])]
        assert "Secret" not in str(answer)
        assert on_record(omar, source).status_code == 404

    def test_a_rule_that_is_gone_keeps_its_name(self, ws, tess, omar, web, shop, fire, history):
        """What it did stays as it is, so it still says who did it. Also when its runs are long gone."""
        hide = add_rule(tess, ws, actions=[change(priority="high")], name="Sorts", projects=[web])
        item = add_item(web)
        fire(event("work_item", "created", item))
        (before,) = on_record(omar, item).data["results"]
        assert (before["name"], before["is_gone"]) == ("Sorts", False)
        rules.change(hide, {"version": 1, "name": "Sorts new work"}, tess)
        assert on_record(omar, item).data["results"][0]["name"] == "Sorts new work"
        AutomationRun.all_objects.update(created_at=timezone.now() - timedelta(days=91))
        rules.delete(hide, tess)
        clock.clean_up()
        assert not AutomationRun.all_objects.exists()
        type(hide).all_objects.all().delete()
        (after,) = on_record(omar, item).data["results"]
        assert after == {**before, "is_gone": True}

    def test_a_rule_you_cannot_see(self, ws, tess, omar, web, shop, fire, history):
        make = {"do": "make_work_item", "project": {"id": str(web.id)}, "name": "Check", "text": "", "people": []}
        add_rule(tess, ws, actions=[make], projects=[shop])
        fire(event("work_item", "created", add_item(shop)))
        made = Issue.objects.get(name="Check")
        assert on_record(omar, made).data["results"] == [] and len(on_record(tess, made).data["results"]) == 1
        Automation.objects.all().delete()
        assert on_record(omar, made).data["results"] == [] and len(on_record(tess, made).data["results"]) == 1

    def test_only_records_you_can_open(self, ws, tess, omar, gina, web, shop, other, acme):
        assert on_record(omar, add_item(shop)).status_code == 404
        assert on_record(tess, other.item).status_code == 404
        assert on_record(tess, other.client, "client").status_code == 404
        assert on_record(tess, acme, "client").data == {"results": []}
        assert on_record(tess, acme, "nothing").status_code == 404
        assert on_record(tess, "x").status_code == 400 and api(tess).get(f"{BASE}/automation-runs/").status_code == 400
        assert on_record(gina, add_item(web)).status_code == 403


class TestRetry:
    def test_retry_skips_what_was_done(self, ws, tess, web, acme, fire, told, no_mail, retry, mailbox):
        item = add_item(web)
        share(item, acme)
        rule = add_rule(tess, ws, actions=[tell(tess), WRITE])
        fire(event("work_item", "created", item))
        (run,) = runs_of(tess, rule)["results"]
        assert run["state"] == "failed" and run["can_retry"] and run["steps"][1]["code"] == "email_failed"
        no_mail.side_effect = None
        answer = retry(tess, run["id"])
        assert answer.status_code == 200 and answer.data["id"] == run["id"]
        again = AutomationRun.objects.get()
        assert (again.state, again.attempts, again.reason) == ("done", 2, {})
        assert len(told.messages) == 1 and no_mail.call_count == 2
        # It was one message for the client, sent on the second try
        assert again.client_messages == 1
        rule.refresh_from_db()
        assert rule.failures == 0

    def test_a_contact_who_got_it_does_not_get_it_twice(self, ws, tess, web, acme, fire, retry):
        from plane.db.models import ClientContact

        ClientContact.objects.create(company=acme, invited_at=timezone.now(), email="nia@acme.test", name="Nia Bell")
        item = add_item(web)
        share(item, acme)
        add_rule(tess, ws, actions=[WRITE])
        sent = []

        def send(emails, *args, **kwargs):
            sent.extend(emails)
            if emails == ["nia@acme.test"] and len(sent) == 2:
                raise OSError

        with (
            mock.patch("plane.utils.automations.actions.client.send_portal_email", side_effect=send),
            mock.patch("plane.utils.automations.actions.client.log_exception"),
        ):
            fire(event("work_item", "created", item))
            run = AutomationRun.objects.get()
            assert run.steps[0]["params"] == {"names": ["Nia Bell"]}
            assert retry(tess, run).status_code == 200
        assert sent[2:] == ["nia@acme.test"]

    def test_retry_after_a_change_is_refused(self, ws, tess, web, fire, retry):
        """Old content with a new owner's access, or the other way round, is something nobody wrote."""
        rule = add_rule(tess, ws, actions=[tell(tess)])
        run = self.fail(rule, web, fire)
        rules.change(rule, {"version": 1, "name": "Another name"}, tess)
        assert runs_of(tess, rule)["results"][0]["can_retry"]
        rules.change(rule, {"version": 2, "actions": [tell("workspace_admins")]}, tess)
        assert not runs_of(tess, rule)["results"][0]["can_retry"]
        answer = retry(tess, run)
        assert answer.status_code == 400 and "changed" in answer.data["error"]
        run.refresh_from_db()
        assert run.state == "failed"

    def test_a_new_owner_counts_as_a_change(self, ws, tess, web, fire, retry):
        sam = add_person(ws, "Sam Ode", role=20, web=(web, 20))
        rule = add_rule(tess, ws, actions=[tell(tess)])
        run = self.fail(rule, web, fire)
        rules.change(rule, {"take_over": True}, sam)
        assert retry(sam, run).status_code == 400

    def fail(self, rule, project, fire):
        with (
            mock.patch.object(Tell, "do", side_effect=ValueError),
            mock.patch("plane.utils.automations.runs.log_exception"),
        ):
            fire(event("work_item", "created", add_item(project)))
        return AutomationRun.objects.filter(automation=rule).latest("created_at")

    def test_who_may(self, ws, tess, lena, omar, gina, web, shop, other, fire, retry):
        run = self.fail(add_rule(tess, ws, actions=[tell(tess)], projects=[web]), web, fire)
        for user in (omar, gina, other.owner):
            assert retry(user, run).status_code == 403
        everywhere = add_rule(tess, ws, actions=[tell(tess)])
        assert retry(lena, self.fail(everywhere, web, fire)).status_code == 403
        assert retry(lena, self.fail(everywhere, shop, fire)).status_code == 404
        theirs = AutomationRun.objects.create(
            automation=other.rule, workspace=other, version=1, event_key="x", state="failed"
        )
        assert retry(tess, theirs).status_code == 404 and retry(tess, uuid4()).status_code == 404
        assert retry(lena, run).status_code == 200
        run.refresh_from_db()
        assert run.state == "done"
        # Nothing left to try
        assert retry(lena, run).status_code == 400

    def test_a_rule_that_is_off(self, ws, tess, web, fire, retry):
        rule = add_rule(tess, ws, actions=[tell(tess)])
        run = self.fail(rule, web, fire)
        rule = rules.change(rule, {"state": "off"}, tess)
        assert "Turn" in retry(tess, run).data["error"]
        rules.change(rule, {"state": "on"}, tess)
        AutomationSettings.objects.create(workspace=ws, is_paused=True)
        assert "paused" in retry(tess, run).data["error"]
        AutomationSettings.objects.all().delete()
        assert retry(tess, run).status_code == 200

    def test_the_record_is_gone(self, ws, tess, web, fire, retry):
        run = self.fail(add_rule(tess, ws, actions=[tell(tess)]), web, fire)
        Issue.objects.filter(pk=run.record_id).update(archived_at=timezone.now().date())
        assert retry(tess, run).status_code == 200
        run.refresh_from_db()
        assert (run.state, run.reason["code"]) == ("skipped", "record_gone")

    def test_an_old_run_waits_its_turn(self, ws, tess, web, fire):
        """A run from this morning starts again now. It isn't late."""
        run = self.fail(add_rule(tess, ws, actions=[tell(tess)]), web, fire)
        AutomationRun.objects.update(created_at=timezone.now() - timedelta(hours=9))
        assert api(tess).post(f"{BASE}/automation-runs/{run.id}/retry/").status_code == 200
        clock.tick()
        run.refresh_from_db()
        assert run.state == "waiting"

    def test_the_failed_ones_of_a_list(
        self, ws, tess, web, acme, bolt, retry, django_capture_on_commit_callbacks, told
    ):
        daily = {"every": "day", "weekday": 0, "day": 1, "time": "09:00"}
        each = {"about": "client", "conditions": only(when("name", "not_empty")), "as": "each"}
        rule = add_rule(tess, ws, {"key": "clock", "clock": daily, "each": each}, [tell(tess)])
        original = Tell.do

        def do(self, plan, run):
            if run.record.name == "Bolt":
                raise ValueError
            return original(self, plan, run)

        with (
            mock.patch.object(Tell, "do", do),
            mock.patch("plane.utils.automations.runs.log_exception"),
            django_capture_on_commit_callbacks(execute=True),
        ):
            clock.tick(timezone.now().replace(hour=10))
        parent = AutomationRun.objects.get(parent=None)
        assert parent.state == "failed" and told.texts == ["Acme needs you"]
        assert retry(tess, parent).status_code == 200
        parent.refresh_from_db()
        assert parent.state == "done" and told.texts == ["Acme needs you", "Bolt needs you"]
        rule.refresh_from_db()
        assert rule.failures == 0

    def test_one_of_a_list(self, ws, tess, acme, bolt, retry):
        rule = add_rule(tess, ws, "client.created", [tell(tess)])
        shared = {"automation": rule, "workspace": ws, "version": 1, "state": "failed", "started_at": timezone.now()}
        parent = AutomationRun.objects.create(event_key="clock:x", **shared)
        first, second = (
            AutomationRun.objects.create(
                event_key=f"clock:x:{client.id}", parent=parent, record_type="client", record_id=client.id, **shared
            )
            for client in (acme, bolt)
        )
        assert retry(tess, first).status_code == 200
        parent.refresh_from_db()
        assert parent.state == "failed"
        assert retry(tess, second).status_code == 200
        parent.refresh_from_db()
        assert parent.state == "done"

    def test_someone_who_left_meanwhile(self, ws, tess, web, fire, retry, told):
        """The owner's access counts at the moment it starts again."""
        sam = add_person(ws, "Sam Ode", role=20, web=(web, 20))
        rule = add_rule(sam, ws, actions=[tell(tess)])
        run = self.fail(rule, web, fire)
        WorkspaceMember.objects.filter(member=sam).update(is_active=False)
        assert retry(tess, run).status_code == 200
        run.refresh_from_db()
        rule.refresh_from_db()
        assert (run.state, rule.pause_reason, told.keys) == ("skipped", "owner_left", ["owner_left"])
        assert ClientCompanyProject.objects.count() == 0
