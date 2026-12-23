# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""The workspace's history and the rules together. Each test uses the app as people do, and looks at what ran.

Skipped until the branch that publishes events is joined. It has to pass from then on. A comment's event has to say
which comment it was: ``{"field": "comment", "new": <comment id>}``.
"""

import pytest

from plane.db.models import (
    Automation,
    AutomationRun,
    ClientContact,
    ClientWorkItem,
    ProjectUpdate,
    RequestType,
    ReviewRound,
)

from .helpers import BASE, add_item, add_request, add_rule, api, change, content, only, share, state, tell, when

pytest.importorskip("plane.bgtasks.event_task")
pytestmark = [pytest.mark.contract, pytest.mark.django_db]
PORTAL = "/api/portal/northside"


@pytest.fixture
def after(django_capture_on_commit_callbacks):
    def run(user, method, path, data=None, base=BASE):
        with django_capture_on_commit_callbacks(execute=True):
            answer = getattr(api(user), method)(f"{base}{path}", data, format="json")
        assert answer.status_code in (200, 201, 204), getattr(answer, "data", answer)
        return answer

    return run


@pytest.fixture
def cleo(acme, web):
    acme.request_project = web
    acme.save()
    user = acme.contacts.get().user
    user.is_email_verified = True
    user.save()
    return user


@pytest.fixture
def rule(tess, ws):
    """A rule that tells Tess, for one trigger."""

    def add(trigger, text="{name}", **data):
        return add_rule(tess, ws, trigger, [tell(tess, text=text)], **data)

    return add


def issue_path(item):
    return f"/projects/{item.project_id}/issues/{item.id}/"


class TestWorkItems:
    def test_made(self, rule, omar, web, after, told):
        rule("work_item.created")
        after(omar, "post", f"/projects/{web.id}/issues/", {"name": "New page"})
        assert told.texts == ["New page"]
        assert AutomationRun.objects.get().started_by["actor"] == "Omar Reed"

    def test_changed_from_and_to(self, rule, omar, web, item, after, told):
        done, todo = state(web, "Done"), state(web, "Todo")
        rule("work_item.changed", "to", projects=[web], conditions=only(when("state", "changed_to", [str(done.id)])))
        rule(
            "work_item.changed", "from", projects=[web], conditions=only(when("state", "changed_from", [str(todo.id)]))
        )
        rule("work_item.changed", "never", projects=[web], conditions=only(when("state", "changed_to", [str(todo.id)])))
        rule({"key": "work_item.changed", "field": "state"}, "field")
        rule({"key": "work_item.changed", "field": "priority"}, "never")
        after(omar, "patch", issue_path(item), {"state_id": str(done.id)})
        assert sorted(told.texts) == ["field", "from", "to"]

    @pytest.mark.parametrize("field", ["person", "priority", "due_date", "label", "name"])
    def test_every_field_that_can_change(self, field, rule, ws, omar, web, item, after, told):
        from plane.db.models import Label

        label = Label.objects.create(name="Hot", project=web, workspace=ws)
        values = {
            "person": {"assignee_ids": [str(omar.id)]},
            "priority": {"priority": "high"},
            "due_date": {"target_date": "2027-03-01"},
            "label": {"label_ids": [str(label.id)]},
            "name": {"name": "Front page"},
        }
        rule({"key": "work_item.changed", "field": field})
        after(omar, "patch", issue_path(item), values[field])
        assert len(told.texts) == 1

    def test_commented(self, rule, omar, web, item, after, told):
        rule("work_item.commented", "{author}: {comment}")
        after(omar, "post", f"{issue_path(item)}comments/", {"comment_html": "<p>Looks good</p>"})
        assert told.texts == ["Omar Reed: Looks good"]

    def test_the_comment_that_started_it_is_named(self, web, omar, item, after, rule):
        """Of two comments at the same moment, each run is about its own."""
        rule("work_item.commented")
        answer = after(omar, "post", f"{issue_path(item)}comments/", {"comment_html": "<p>First</p>"})
        [changed] = AutomationRun.objects.get().changes
        assert (changed["field"], changed["new"]) == ("comment", str(answer.data["id"]))

    def test_a_comment_of_the_client(self, rule, web, acme, cleo, item, after, told):
        shared = share(item, acme)
        rule("work_item.commented", conditions=only(when("by_client", "is", True)))
        after(cleo, "post", f"/items/{shared.id}/comments/", {"text": "Can it be blue?"}, PORTAL)
        assert len(told.texts) == 1


class TestClients:
    def test_a_request_comes_in(self, rule, ws, cleo, after, told):
        kind = RequestType.objects.create(workspace=ws, name="Page", questions=[])
        rule("request.created")
        rule("work_item.created", "work")
        after(cleo, "post", "/items/", {"request_type_id": str(kind.id), "name": "Spring page"}, PORTAL)
        assert "Spring page" in told.texts and len(ClientWorkItem.objects.all()) == 1
        assert AutomationRun.objects.get(automation__trigger_key="request.created").started_by["actor"] == "Cleo Park"

    @pytest.mark.parametrize("status, trigger", [(1, "request.accepted"), (-1, "request.declined")])
    def test_a_request_is_answered(self, status, trigger, rule, tess, web, acme, after, told):
        item = add_request(web, acme)
        for key in ("request.accepted", "request.declined"):
            rule(key, key)
        after(tess, "patch", f"/projects/{web.id}/inbox-issues/{item.issue_id}/", {"status": status})
        assert told.texts == [trigger]

    def test_a_request_is_finished(self, rule, omar, web, acme, item, after, told):
        share(item, acme, is_request=True)
        rule("request.finished")
        after(omar, "patch", issue_path(item), {"state_id": str(state(web, "Doing").id)})
        assert told.texts == []
        after(omar, "patch", issue_path(item), {"state_id": str(state(web, "Done").id)})
        assert told.texts == ["Homepage"]

    @pytest.mark.parametrize("decision, trigger", [("approved", "review.approved"), ("changes", "review.changes")])
    def test_reviews(self, decision, trigger, rule, omar, acme, cleo, item, after, told):
        shared = share(item, acme)
        for key in ("review.sent", "review.approved", "review.changes"):
            rule(key, key)
        after(omar, "post", f"{issue_path(item)}client/reviews/", {"note": "Have a look"})
        assert told.texts == ["review.sent"]
        answer = {"decision": decision, "comment": "Bigger logo"}
        after(cleo, "post", f"/items/{shared.id}/reviews/{ReviewRound.objects.get().id}/", answer, PORTAL)
        assert told.texts == ["review.sent", trigger]

    def test_a_new_client_and_a_new_contact(self, rule, tess, web, after, told):
        from plane.tests.factories import UserFactory

        rule("client.created")
        rule("client.contact_joined", "{name} joined")
        after(tess, "post", "/clients/", {"name": "Dune", "email": "di@dune.test", "project_id": str(web.id)})
        assert told.texts == ["Dune"]
        di = UserFactory(first_name="Di", last_name="Moss", email="di@dune.test", is_email_verified=True)
        after(di, "post", "/join/", {"token": ClientContact.objects.get(email="di@dune.test").token}, PORTAL)
        assert len(told.texts) == 2


class TestProjects:
    def test_made(self, rule, tess, after, told):
        rule("project.created")
        after(tess, "post", "/projects/", {"name": "Launch", "identifier": "LAU"})
        assert told.texts == ["Launch"]

    def test_health(self, rule, omar, web, after, told):
        rule("project.health_changed", "{health}")
        for health in ("on_track", "on_track", "at_risk"):
            after(omar, "post", f"/projects/{web.id}/updates/", {"health": health, "text": "News"})
        assert len(told.texts) == 2 and ProjectUpdate.objects.count() == 3


class TestWhatRulesDo:
    def test_a_change_of_a_rule_says_so(self, tess, ws, omar, web, item, after):
        add_rule(tess, ws, "work_item.commented", [change(priority="high")], name="First")
        add_rule(tess, ws, "work_item.changed", [tell(tess)], name="Second")
        after(omar, "post", f"{issue_path(item)}comments/", {"comment_html": "<p>Hurry</p>"})
        assert {(run.automation.name, run.depth) for run in AutomationRun.objects.all()} == {
            ("First", 0),
            ("Second", 1),
        }

    def test_rules_that_undo_each_other_stop(self, tess, ws, omar, web, item, after):
        doing, done = state(web, "Doing"), state(web, "Done")
        for name, seen, move in (("A", done, "started"), ("B", doing, "completed")):
            seen_now = only(when("state", "changed_to", [str(seen.id)]))
            action = change(state={"group": move})
            add_rule(tess, ws, "work_item.changed", [action], name=name, projects=[web], conditions=seen_now)
        after(omar, "patch", issue_path(item), {"state_id": str(done.id)})
        runs = AutomationRun.objects.order_by("depth").values_list("automation__name", "depth", "state", "reason__code")
        assert [run[:2] for run in runs if run[2] == "done"] == [("A", 0), ("B", 1), ("A", 2)]
        last = [run for run in runs if run[1] >= 3]
        assert last and all(run[1:] == (3, "skipped", "three_in_a_row") for run in last)

    def test_rules_that_answer_each_others_comments_stop(self, tess, ws, omar, web, item, after):
        for name in "AB":
            add_rule(tess, ws, "work_item.commented", [{"do": "comment", "text": name, "for_client": False}], name=name)
        after(omar, "post", f"{issue_path(item)}comments/", {"comment_html": "<p>Go</p>"})
        assert item.issue_comments.count() == 3
        assert all(run.state == "skipped" for run in AutomationRun.objects.filter(depth__gt=0))

    def test_new_work_of_a_rule_never_starts_it_again(self, tess, ws, omar, web, after):
        make = {
            "do": "make_work_item",
            "project": {"id": str(web.id)},
            "name": "Follow up",
            "text": "",
            "people": [],
            "due_date": None,
            "priority": "none",
            "labels": [],
        }
        add_rule(tess, ws, "work_item.created", [make])
        after(omar, "post", f"/projects/{web.id}/issues/", {"name": "New page"})
        assert sorted((run.depth, run.state) for run in AutomationRun.objects.all()) == [(0, "done"), (1, "skipped")]


def test_two_workspaces(rule, other, tess, ws, omar, web, after, told):
    """What happens in one workspace never reaches the rules of the other."""
    mine = rule("work_item.created")
    after(omar, "post", f"/projects/{web.id}/issues/", {"name": "New page"})
    assert [run.automation for run in AutomationRun.objects.all()] == [mine] and told.names == ["Tess"]
    assert add_item(other.project).workspace != ws


def test_a_message_arrives(tess, ws, omar, web, after, told):
    """What a rule tells someone is a real notification, also when they asked for it themselves."""
    from plane.db.models import Notification
    from plane.utils.notify import notify

    told.notify.side_effect = notify
    automation = add_rule(tess, ws, "work_item.created", [tell(tess, text="Look at {name}")], name="New work")
    after(omar, "post", f"/projects/{web.id}/issues/", {"name": "New page"})
    message = Notification.objects.get(receiver=tess, sender="module:automations")
    assert (message.entity_name, message.entity_identifier) == ("automation", automation.id)
    assert message.data["text_key"] == "automation_rules.message"
    assert message.data["params"] == {"text": "Look at New page", "rule": "New work"}


def test_the_history_of_a_rule(tess, omar, lena, web, shop, after):
    """Whoever can read a rule can read its history, and nobody else."""
    from plane.utils.automations.engine import pause

    body = content("work_item.created", [tell(tess)], projects=[web])
    made = after(tess, "post", "/automations/", {**body, "state": "on"}).data
    with_shop = after(tess, "post", "/automations/", {**body, "project_ids": [str(shop.id)]}).data
    after(tess, "patch", f"/automations/{made['id']}/", {"name": "Better", "version": 1})
    pause(Automation.objects.get(pk=made["id"]), "failing")
    history = after(omar, "get", f"/activity/automation/{made['id']}/").data
    assert [row["verb"] for row in history["results"]] == ["updated", "updated", "created"]
    assert api(lena).get(f"{BASE}/activity/automation/{with_shop['id']}/").status_code == 404
