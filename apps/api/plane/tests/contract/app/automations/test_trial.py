# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Trying a rule on a real record, and reading a message before anyone gets it. Nothing changes and nothing is sent."""

from datetime import (
    date,
    datetime,
    timedelta,
    timezone as tz,
)
from unittest import mock

import pytest
from django.apps import apps
from django.utils import timezone

from plane.db.models import (
    AutomationRun,
    ClientCompanyProject,
    ClientContact,
    Issue,
    IssueAssignee,
    Label,
    Module,
    Project,
    ProjectMember,
    State,
)
from plane.utils.automations.parts.base import Word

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
    tell,
    when,
)

pytestmark = [pytest.mark.contract, pytest.mark.django_db]

WRITE = {"do": "email_client", "subject": "{name} moves", "text": "Hi {contact}\n{link}"}
MAKE = {"do": "make_work_item", "project": {"same": True}, "name": "Check {name}", "text": "", "people": []}
COMMENT = {"do": "comment", "text": "Look at {new_item}", "for_client": False}


def test_url(rule):
    return f"{BASE}/automations/{rule.id}/test/"


test_url.__test__ = False


def try_it(user, rule, record=None, **data):
    body = {"record_id": str(record.id) if record else None, **data}
    return api(user).post(test_url(rule), body, format="json")


def preview(user, trigger="work_item.created", action=None, record=None, projects=(), **data):
    body = {
        "is_everywhere": not projects,
        "project_ids": [str(project.id) for project in projects],
        "trigger": {"key": trigger} if isinstance(trigger, str) else trigger,
        "action": action,
        "record_id": str(record.id) if record else None,
        **data,
    }
    return api(user).post(f"{BASE}/automations/preview/", body, format="json")


@pytest.fixture
def six(ws, tess, web, omar, acme):
    """A rule that does everything there is, and a record it can do all of it with."""
    web.project_lead = omar
    web.save()
    label = Label.objects.create(name="Design", project=web, workspace=ws)
    module = Module.objects.create(name="Launch", project=web, workspace=ws)
    item = add_item(web)
    share(item, acme)
    actions = [
        change(
            state={"group": "started"},
            people={"how": "add", "who": [{"user": str(omar.id)}]},
            due_date={"days": 3, "unit": "calendar", "from": "today"},
            priority="high",
            labels={"how": "add", "ids": [str(label.id)]},
            module=str(module.id),
        ),
        tell("assigned", text="{name} is {state} now"),
        WRITE,
        MAKE,
        COMMENT,
        {"do": "ask_update"},
    ]
    return add_rule(tess, ws, actions=actions, projects=[web]), item


def everything():
    """Every row of every table, so a change of any kind shows."""
    return {
        model._meta.label: sorted(
            map(str, (getattr(model, "all_objects", None) or model._default_manager).values_list())
        )
        for model in apps.get_models()
        if model._meta.managed
    }


class TestTry:
    def test_a_test_changes_nothing(self, six, tess, told, mailbox, history, django_capture_on_commit_callbacks):
        rule, item = six
        before = everything()
        with (
            mock.patch("celery.app.task.Task.apply_async") as queued,
            django_capture_on_commit_callbacks(execute=True) as after,
        ):
            answer = try_it(tess, rule, item)
        assert answer.status_code == 200
        assert [(step["do"], step["state"], step["code"]) for step in answer.data["steps"]] == [
            (do, "would", "") for do in ("change", "tell", "email_client", "make_work_item", "comment", "ask_update")
        ]
        assert everything() == before
        assert (told.messages, mailbox.outbox, after, queued.called) == ([], [], [], False)

    def test_a_test_and_a_run_agree(self, six, tess, fire, told, mailbox, history):
        rule, item = six
        tested = try_it(tess, rule, item).data["steps"]
        history.side_effect = None
        fire(event("work_item", "created", item))
        run = AutomationRun.objects.get()
        assert [step["state"] for step in run.steps] == ["done"] * 6
        assert tested[0]["changes"] == run.steps[0]["params"]["changes"]
        messages = {step["do"]: step["messages"] for step in tested}
        assert [(message["to"], message["text"]) for message in messages["tell"]] == [
            ("Omar Reed", "Homepage is Doing now")
        ]
        assert told.messages[0] == (
            "Omar",
            "automation_rules.message",
            {"text": "Homepage is Doing now", "rule": "Rule"},
        )
        assert mailbox.outbox[0].subject == messages["email_client"][0]["subject"] == "Homepage moves"
        made = Issue.objects.exclude(pk=item.pk).get()
        assert made.name == next(change["new"] for change in tested[3]["changes"] if change["field"] == "name")

    def test_what_is_true_and_what_nobody_can_tell(self, ws, tess, web):
        state = State.objects.get(project=web, name="Done")
        rule = add_rule(
            tess,
            ws,
            "work_item.changed",
            [tell(tess)],
            projects=[web],
            conditions=only(
                when("state", "changed_to", [str(state.id)]),
                only(when("priority", "is", ["high"]), when("name", "contains", "zzz"), join="any"),
            ),
        )
        answer = try_it(tess, rule, add_item(web, priority="high")).data
        assert answer["matches"] is True and answer["reason"] == {}
        assert answer["conditions"] == [
            {"path": [0], "is_true": True, "cannot_tell": True},
            {"path": [1, 0], "is_true": True, "cannot_tell": False},
            {"path": [1, 1], "is_true": False, "cannot_tell": False},
        ]
        answer = try_it(tess, rule, add_item(web, priority="low")).data
        assert answer["matches"] is False and answer["reason"]["code"] == "none_true"
        # What it would do is still there to read
        assert answer["steps"][0]["messages"][0]["text"] == "Homepage needs you"

    def test_a_step_that_would_not_happen(self, ws, tess, web, acme):
        """Including the ones that need it."""
        rule = add_rule(
            tess,
            ws,
            actions=[
                WRITE,
                {**MAKE, "project": {"id": str(web.id)}},
                COMMENT,
                change(priority="high"),
            ],
        )
        item = add_item(web, priority="high")
        Project.objects.filter(pk=web.pk).update(archived_at=None)
        with mock.patch("plane.utils.automations.actions.work.MakeWorkItem.project") as project:
            from plane.utils.automations.actions import Skip

            project.side_effect = Skip("no_project")
            steps = try_it(tess, rule, item).data["steps"]
        assert [(step["state"], step["code"]) for step in steps] == [
            ("skipped", "not_shared"),
            ("skipped", "no_project"),
            ("skipped", "step_before_failed"),
            ("skipped", "already_so"),
        ]

    def test_a_step_that_breaks(self, ws, tess, item):
        rule = add_rule(tess, ws, actions=[tell(tess)])
        with (
            mock.patch("plane.utils.automations.actions.tell.Tell.plan", side_effect=ValueError),
            mock.patch("plane.utils.automations.trial.log_exception") as logged,
        ):
            (step,) = try_it(tess, rule, item).data["steps"]
        assert (step["state"], step["code"]) == ("failed", "unexpected") and logged.called

    def test_the_limits_for_clients_show_too(self, ws, tess, web, acme):
        review = add_review(share(add_item(web), acme), reminded_at=datetime.now(tz.utc) - timedelta(hours=3))
        remind = add_rule(tess, ws, "review.sent", [WRITE])
        assert try_it(tess, remind, review).data["steps"][0]["code"] == "heard_today"
        AutomationRun.objects.create(
            automation=remind,
            workspace=ws,
            version=1,
            event_key="x",
            client=acme,
            client_messages=5,
            started_at=datetime.now(tz.utc),
        )
        rule = add_rule(tess, ws, actions=[WRITE, {"do": "comment", "text": "Hi", "for_client": True}])
        steps = try_it(tess, rule, review.client_item.issue).data["steps"]
        assert [step["code"] for step in steps] == ["client_limit", "client_limit"]

    def test_an_invitation_stays_a_secret(self, ws, tess, web, acme):
        """The link in an invitation lets its reader in as the client."""
        ClientContact.objects.create(
            company=acme, invited_at=timezone.now(), email="new@acme.test", name="Nia Bell", token="s3cr3t"
        )
        item = add_item(web)
        share(item, acme)
        rule = add_rule(tess, ws, actions=[WRITE])
        answer = try_it(tess, rule, item)
        assert [message["to"] for message in answer.data["steps"][0]["messages"]] == ["Cleo Park", "Nia Bell"]
        assert "s3cr3t" not in str(answer.data)
        assert "s3cr3t" not in str(preview(tess, action=WRITE, record=item).data)

    def test_a_list(self, ws, tess, web, omar, shop):
        late = {"target_date": date.today() - timedelta(days=3)}
        add_item(web, "Late", **late)
        add_item(shop, "Cart", **late)
        clock = {"every": "week", "weekday": 0, "day": 1, "time": "09:00"}
        each = {"about": "work_item", "conditions": only(when("is_late", "is", True)), "as": "list"}
        rule = add_rule(
            tess, ws, {"key": "clock", "clock": clock, "each": each}, [tell(tess, omar, text="Late:{list}")]
        )
        assert api(tess).get(test_url(rule)).data == {"needs_record": False, "records": []}
        answer = try_it(tess, rule).data
        texts = {message["to"]: message["text"] for message in answer["steps"][0]["messages"]}
        assert "Cart" in texts["Tess Hill"] and "Cart" not in texts["Omar Reed"] and "Late" in texts["Omar Reed"]
        rule.trigger["each"]["conditions"] = only(when("name", "contains", "zzz"))
        rule.save()
        assert try_it(tess, rule).data["reason"]["code"] == "nothing_matched"

    def test_one_of_a_list_is_held_against_its_filter(self, ws, tess, web):
        clock = {"every": "week", "weekday": 0, "day": 1, "time": "09:00"}
        each = {"about": "work_item", "conditions": only(when("is_late", "is", True)), "as": "each"}
        rule = add_rule(tess, ws, {"key": "clock", "clock": clock, "each": each}, [tell(tess)])
        answer = try_it(tess, rule, add_item(web)).data
        assert answer["matches"] is False
        assert answer["list_conditions"] == [{"path": [0], "is_true": False, "cannot_tell": False}]
        assert answer["conditions"] == []

    def test_on_the_clock_without_a_record(self, ws, tess):
        clock = {"every": "week", "weekday": 0, "day": 1, "time": "09:00"}
        rule = add_rule(tess, ws, {"key": "clock", "clock": clock}, [tell(tess, text="Good morning")])
        answer = try_it(tess, rule).data
        assert answer["matches"] and answer["steps"][0]["messages"][0]["text"] == "Good morning"

    def test_a_rule_that_is_not_ready(self, ws, tess, item):
        answer = try_it(tess, add_rule(tess, ws, actions=[tell(text="")]), item)
        assert answer.status_code == 400
        assert [part["code"] for part in answer.data["missing"]] == ["person", "text"]


class TestRecords:
    def test_you_pick_from_what_you_and_the_owner_can_open(self, ws, tess, lena, web, shop, other):
        for project, name in ((web, "Homepage"), (web, "Header"), (shop, "Homepage"), (other.project, "Homepage")):
            add_item(project, name)
        rule = add_rule(tess, ws, actions=[tell(tess)])
        records = api(tess).get(f"{test_url(rule)}?search=home").data["records"]
        assert {(record["name"].split(" ")[1], record["detail"]) for record in records} == {
            ("Homepage", "Project WEB"),
            ("Homepage", "Project SHOP"),
        }
        lenas = add_rule(tess, ws, actions=[tell(tess)], projects=[web])
        records = api(lena).get(test_url(lenas)).data["records"]
        assert {record["detail"] for record in records} == {"Project WEB"} and len(records) == 2

    def test_twenty_at_most_and_new_ones_first(self, ws, tess, web):
        for number in range(22):
            add_item(web, f"Item {number}")
        records = api(tess).get(test_url(add_rule(tess, ws, actions=[tell(tess)]))).data["records"]
        assert len(records) == 20 and records[0]["name"].endswith("Item 21")

    def test_two_clients_two_answers(self, ws, tess, acme, bolt):
        rule = add_rule(tess, ws, "client.created", [tell(tess)])
        records = api(tess).get(f"{test_url(rule)}?search=ac").data["records"]
        assert [record["name"] for record in records] == ["Acme"]

    def test_a_record_you_cannot_open_is_404(self, ws, tess, lena, web, shop, other):
        rule = add_rule(tess, ws, actions=[tell(tess)], projects=[web])
        assert try_it(tess, rule, other.item).status_code == 404
        # The rule doesn't work there
        assert try_it(tess, rule, add_item(shop)).status_code == 404
        assert try_it(tess, rule).status_code == 404
        assert api(tess).post(test_url(rule), {"record_id": "x"}, format="json").status_code == 404
        # The owner isn't in this project anymore, and whoever asks is
        everywhere = add_rule(tess, ws, actions=[tell(tess)])
        ProjectMember.objects.filter(member=tess, project=shop).update(is_active=False)
        assert try_it(tess, everywhere, add_item(shop)).status_code == 404

    def test_only_whoever_may_change_it(self, ws, tess, lena, omar, web, item):
        everywhere = add_rule(tess, ws, actions=[tell(tess)])
        mine = add_rule(tess, ws, actions=[tell(tess)], projects=[web])
        assert try_it(lena, mine, item).status_code == 200
        for user, rule in ((omar, mine), (omar, everywhere), (lena, everywhere)):
            assert try_it(user, rule, item).status_code == 403
            assert api(user).get(test_url(rule)).status_code == 403


class TestSendToMe:
    def test_send_to_me_goes_only_to_me(self, ws, tess, web, acme, mailbox, told):
        item = add_item(web)
        share(item, acme)
        rule = add_rule(tess, ws, actions=[tell("workspace_admins"), WRITE])
        assert try_it(tess, rule, item, send_to_me=1).status_code == 204
        (sent,) = mailbox.outbox
        assert (sent.to, sent.subject) == ([tess.email], "Homepage moves")
        assert "Hi Cleo Park<br>" in sent.alternatives[0][0]
        assert try_it(tess, rule, item, send_to_me=0).status_code == 204
        assert mailbox.outbox[1].to == [tess.email] and "Homepage needs you" in mailbox.outbox[1].alternatives[0][0]
        assert told.messages == [] and AutomationRun.objects.count() == 0

    def test_a_step_without_a_message(self, ws, tess, item, mailbox):
        rule = add_rule(tess, ws, actions=[change(priority="high"), WRITE])
        for step in (0, 1, 7, -1, "0", True):
            answer = try_it(tess, rule, item, send_to_me=step)
            assert answer.status_code == 400 and answer.data["error"]
        assert mailbox.outbox == []

    def test_the_mail_server_is_down(self, ws, tess, item):
        rule = add_rule(tess, ws, actions=[tell(tess)])
        with (
            mock.patch("plane.utils.automations.trial.send_portal_email", side_effect=OSError),
            mock.patch("plane.utils.automations.trial.log_exception"),
        ):
            answer = try_it(tess, rule, item, send_to_me=0)
        assert answer.status_code == 400 and "email" in answer.data["error"]


class TestPreview:
    def test_it_takes_the_newest_record(self, ws, tess, web, shop, item):
        newest = add_item(web, "Footer")
        add_item(shop, "Cart")
        answer = preview(tess, action=tell(tess), projects=[web]).data
        assert answer["record"] == {"id": str(newest.id), "name": f"WEB-{newest.sequence_id} Footer"}
        assert answer["messages"] == [
            {"to": "Tess Hill", "subject": "Footer needs you", "text": "Footer needs you", "left_out": []}
        ]
        assert preview(tess, action=tell(tess), record=item).data["record"]["id"] == str(item.id)

    def test_preview_names_what_is_left_out(self, tess, web, acme):
        item = add_item(web)
        share(item, acme)
        write = {**WRITE, "subject": "{lead}: {state}", "text": "{name} is {state}, by {people}"}
        (message,) = preview(tess, action=write, record=item).data["messages"]
        assert (message["left_out"], message["text"]) == (["lead", "state", "people"], "Homepage is , by ")

    def test_an_amount_nobody_should_see(self, ws, tess, web, omar):
        """The one who asks reads a message to someone with more access. Its amounts stay out."""
        from plane.utils.automations.parts.work_items import WorkItemAbout

        words = [*WorkItemAbout.words, Word("fee", lambda issue, ctx: "$900", is_money=True)]
        rule = add_rule(tess, ws, actions=[tell(omar, text="Fee {fee}")])
        item = add_item(web)
        with mock.patch.object(WorkItemAbout, "words", words):
            for seeing, text in (((omar,), "Fee "), ((omar, tess), "Fee $900"), ((tess,), "Fee ")):
                with mock.patch(
                    "plane.utils.automations.words.sees_money", side_effect=lambda user, slug: user in seeing
                ):
                    message = try_it(tess, rule, item).data["steps"][0]["messages"][0]
                    assert message["text"].strip() == text.strip()
                    assert (
                        preview(tess, action=tell(omar, text="Fee {fee}")).data["messages"][0]["text"]
                        == message["text"]
                    )

    def test_limits_do_not_hide_the_message(self, ws, tess, web, acme):
        review = add_review(share(add_item(web), acme), reminded_at=datetime.now(tz.utc))
        answer = preview(tess, "review.sent", WRITE, review).data
        assert answer["code"] == "" and len(answer["messages"]) == 1

    def test_nothing_to_show_yet(self, tess, web):
        answer = preview(tess, action=tell(tess)).data
        assert (answer["record"], answer["messages"]) == (None, [])
        add_item(web)
        answer = preview(tess, action=tell("assigned")).data
        assert (answer["messages"], answer["code"]) == ([], "no_people")

    def test_an_unfinished_action(self, tess, web, item):
        for action in (
            {"do": "tell"},
            {"do": "email_client"},
            {"do": "make_work_item"},
            {"do": "comment"},
            {"do": "change"},
            {"do": "ask_update"},
        ):
            assert preview(tess, action=action).status_code == 200, action
        clock = {"key": "clock", "clock": None}
        assert preview(tess, clock, {"do": "make_work_item"}).data["code"] == "no_project"
        assert preview(tess, clock, tell(tess, text="Hi")).data["messages"][0]["text"] == "Hi"
        for action in (None, {}, "x", {"do": "x"}):
            assert preview(tess, action=action).status_code == 400
        assert preview(tess, None, tell(tess)).status_code == 400

    def test_a_list_without_a_filter(self, tess, web, item):
        for unfinished in (only(), only(when("priority", "is")), only(when("priority", ""))):
            each = {"about": "work_item", "conditions": unfinished, "as": "list"}
            answer = preview(tess, {"key": "clock", "clock": None, "each": each}, tell(tess, text="Now:{list}")).data
            assert (answer["messages"], answer["record"], answer["code"]) == ([], None, "nothing_matched")

    def test_new_work_shows_what_it_would_be(self, tess, web, item):
        changes = preview(tess, action=MAKE, record=item).data["changes"]
        assert {"field": "name", "old": "", "new": "Check Homepage"} in changes
        assert Issue.objects.count() == 1 and IssueAssignee.objects.count() == 0

    def test_ids_from_elsewhere(self, ws, tess, lena, omar, web, shop, item, other):
        assert preview(tess, action=tell(tess), record=other.item).status_code == 404
        assert preview(tess, action=tell(other.owner)).status_code == 400
        assert preview(tess, action={**MAKE, "project": {"id": str(other.project.id)}}).status_code == 400
        assert preview(tess, action=tell(tess), projects=[other.project]).status_code == 400
        assert preview(lena, action=tell(tess), projects=[web]).status_code == 200
        assert preview(lena, action=tell(tess), projects=[shop]).status_code == 403
        assert preview(lena, action=tell(tess)).status_code == 403
        assert preview(omar, action=tell(tess), projects=[web]).status_code == 403
        hidden = add_item(shop)
        assert preview(lena, action=tell(tess), projects=[web], record=hidden).status_code == 404

    def test_a_client_of_two_projects(self, ws, tess, web, shop, acme):
        """Its own message goes to its own people."""
        ClientCompanyProject.objects.create(
            company=add_client(ws, "Dune", contact="Dan Roe"), project=add_project(ws, "DUN")
        )
        answer = preview(tess, "client.created", {**WRITE, "text": "Hi {contact}"}, acme).data
        assert [message["to"] for message in answer["messages"]] == ["Cleo Park"]
        assert content()["name"] == "Rule"
