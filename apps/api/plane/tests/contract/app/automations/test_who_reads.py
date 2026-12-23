# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Whoever reads something of a rule, only reads what they could open themselves: in a test, a message or a run."""

from datetime import date, timedelta

import pytest

from plane.db.models import (
    AutomationRun,
    ClientCompanyProject,
    ClientWorkItem,
    Issue,
    IssueComment,
    Label,
    Project,
)

from .helpers import BASE, add_client, add_item, add_person, add_rule, api, content, event, only, share, tell, when

pytestmark = [pytest.mark.contract, pytest.mark.django_db]

WEEKLY = {"every": "week", "weekday": 0, "day": 1, "time": "09:00"}


def make(project=None, name="Check {name}", **data):
    where = {"id": str(project.id)} if project else {"same": True}
    return {"do": "make_work_item", "project": where, "name": name, "text": "", "people": [], **data}


def try_it(user, rule, record=None, **data):
    body = {"record_id": str(record.id) if record else None, **data}
    return api(user).post(f"{BASE}/automations/{rule.id}/test/", body, format="json")


def runs_of(user, rule):
    return api(user).get(f"{BASE}/automations/{rule.id}/runs/").data["results"]


@pytest.fixture
def secret(shop):
    Project.objects.filter(pk=shop.pk).update(name="Merger SECRET")
    shop.refresh_from_db()
    return shop


@pytest.fixture
def bea(ws, web):
    """An admin who isn't in every project."""
    return add_person(ws, "Bea Lund", role=20, web=(web, 20))


class TestAList:
    @pytest.fixture
    def rule(self, ws, tess, web, secret):
        late = {"target_date": date.today() - timedelta(days=3)}
        add_item(web, "Open one", **late)
        add_item(secret, "Buy out rival", **late)
        each = {"about": "work_item", "conditions": only(when("is_late", "is", True)), "as": "list"}
        trigger = {"key": "clock", "clock": WEEKLY, "each": each}
        return add_rule(tess, ws, trigger, [tell(tess, text="Late:\n{list}")])

    def test_someone_else_tests_it(self, rule, tess, bea):
        assert "Buy out rival" in str(try_it(tess, rule).data)
        answer = try_it(bea, rule).data
        assert "Open one" in str(answer) and "Buy out rival" not in str(answer)

    def test_someone_else_sends_it_to_themselves(self, rule, bea, mailbox):
        assert try_it(bea, rule, send_to_me=0).status_code == 204
        (mail,) = mailbox.outbox
        assert mail.to == [bea.email] and "Open one" in mail.body and "Buy out rival" not in mail.body


class TestNewWork:
    def test_a_test_does_not_name_a_project_someone_is_not_in(self, ws, tess, lena, web, secret):
        label = Label.objects.create(name="Hush", project=secret, workspace=ws)
        rule = add_rule(tess, ws, actions=[make(secret, labels=[str(label.id)])], projects=[web])
        item = add_item(web)
        (step,) = try_it(lena, rule, item).data["steps"]
        assert step["state"] == "would" and "SECRET" not in str(step) and "Hush" not in str(step)
        assert [note["code"] for note in step["notes"]] == ["hidden_project"]
        (step,) = try_it(tess, rule, item).data["steps"]
        assert "Merger SECRET" in str(step) and "Hush" in str(step) and step["notes"] == []

    def test_a_message_names_it_only_for_who_can_open_it(self, ws, tess, omar, web, secret, fire, told):
        text = "made {new_item} {new_item_link}"
        rule = add_rule(tess, ws, actions=[make(secret, "Fire Omar"), tell(omar, tess, text=text)], projects=[web])
        item = add_item(web)
        fire(event("work_item", "created", item))
        texts = dict(zip(told.names, told.texts, strict=True))
        assert texts["Omar"].strip() == "made" and "SHOP-1 Fire Omar" in texts["Tess"]
        messages = {message["to"]: message for message in try_it(tess, rule, item).data["steps"][1]["messages"]}
        assert messages["Omar Reed"]["left_out"] == ["new_item", "new_item_link"]
        assert "Fire Omar" in messages["Tess Hill"]["text"]
        # Its run says that something was made, and what it was only to who can open it
        assert "Fire Omar" in str(runs_of(tess, rule)) and "Fire Omar" not in str(runs_of(omar, rule))

    def test_who_would_get_an_empty_message_is_left_out(self, ws, tess, omar, web, secret, fire, told):
        rule = add_rule(tess, ws, actions=[make(secret), tell(omar, tess, text="{new_item}")], projects=[web])
        fire(event("work_item", "created", add_item(web)))
        assert told.names == ["Tess"]
        (run,) = runs_of(tess, rule)
        assert {"code": "nothing_to_say_to", "params": {"names": ["Omar Reed"]}} in run["steps"][1]["notes"]

    def test_everyone_on_the_project_reads_a_comment(self, ws, tess, omar, web, secret, fire):
        comment = {"do": "comment", "text": "See {new_item}. Soon", "for_client": False}
        add_rule(tess, ws, actions=[make(secret, "Fire Omar"), comment, make(web, "After {new_item}")], projects=[web])
        fire(event("work_item", "created", add_item(web)))
        assert "Fire Omar" not in IssueComment.objects.get().comment_stripped
        assert not Issue.objects.filter(project=web, name__contains="Fire Omar").exists()

    def test_in_the_same_project_everyone_can(self, ws, tess, omar, web, fire, told):
        comment = {"do": "comment", "text": "See {new_item}", "for_client": False}
        add_rule(tess, ws, actions=[make(), tell(omar, text="{new_item}"), comment], projects=[web])
        fire(event("work_item", "created", add_item(web)))
        assert "Check Homepage" in told.texts[0] and "Check Homepage" in IssueComment.objects.get().comment_stripped

    def test_a_warning_while_writing(self, ws, tess, omar, web, shop):
        def warnings(*actions):
            answer = api(tess).post(f"{BASE}/automations/", content(actions=actions, projects=[web]), format="json")
            return [row for row in answer.data["warnings"] if row["code"] == "new_item_hidden"]

        assert warnings(make(shop), tell(omar, text="{new_item}")) == [
            {"code": "new_item_hidden", "index": 1, "word": "new_item"}
        ]
        assert warnings(make(shop), tell("assigned", text="{new_item_link}"))[0]["word"] == "new_item_link"
        assert warnings(make(shop), tell(tess, text="{new_item}")) == []
        assert warnings(make(web), tell(omar, text="{new_item}")) == []
        assert warnings(make(shop), tell(omar, text="Done")) == []


class TestProjectsOfAClient:
    @pytest.fixture
    def both(self, acme, secret):
        ClientCompanyProject.objects.create(company=acme, project=secret)
        return acme

    def test_a_message_names_the_projects_its_reader_is_on(self, ws, tess, omar, both, fire, told):
        add_rule(tess, ws, "client.created", [tell(omar, tess, text="{client}: {project}")])
        fire(event("client", "created", both))
        texts = dict(zip(told.names, told.texts, strict=True))
        assert texts == {"Omar": "Acme: Project WEB", "Tess": "Acme: Project WEB, Merger SECRET"}

    def test_a_preview_names_those_of_both(self, lena, tess, web, both):
        def shown(user, reader):
            body = {
                "is_everywhere": False,
                "project_ids": [str(web.id)],
                "trigger": {"key": "client.contact_joined"},
                "action": tell(reader, text="{project}"),
            }
            answer = api(user).post(f"{BASE}/automations/preview/", body, format="json")
            return [message["text"] for message in answer.data["messages"]]

        # Tess is in both projects, but Lena reads along
        assert shown(lena, tess) == ["Project WEB"]
        assert shown(tess, tess) == ["Project WEB, Merger SECRET"]

    def test_new_work_names_what_its_team_is_on(self, ws, tess, omar, web, both, fire):
        add_rule(tess, ws, "client.created", [make(web, "{client}: {project}")])
        fire(event("client", "created", both))
        assert Issue.objects.get().name == "Acme: Project WEB"

    def test_a_skipped_run_does_not_name_them(self, ws, tess, omar, both, web, fire):
        other = Project.objects.create(name="Else", identifier="ELSE", workspace=ws)
        conditions = only(when("project", "is", [str(other.id)]))
        rule = add_rule(tess, ws, "client.created", [tell(tess)], conditions=conditions)
        fire(event("client", "created", both))
        (run,) = runs_of(omar, rule)
        assert run["reason"] == {"code": "condition", "params": {"field": "project", "value": ""}}


class TestNewWorkForAClient:
    """In a project whose client sees all new work, the client reads the name of what a rule makes there."""

    @pytest.fixture
    def shares(self, acme):
        acme.shares_new_work = True
        acme.save()
        return acme

    def test_words_for_the_team_stay_out(self, ws, lena, omar, web, shares, fire, tess):
        rule = add_rule(
            lena, ws, "work_item.commented", [make(name="{client}: {author} {comment} {state}")], projects=[web]
        )
        item = add_item(web)
        IssueComment.objects.create(
            issue=item, project=web, workspace=ws, actor=omar, comment_html="<p>PRIVATE margin</p>", access="INTERNAL"
        )
        ClientWorkItem.objects.filter(issue=item).update(is_shared=True)
        fire(event("work_item", "commented", item, actor=omar))
        made = Issue.objects.exclude(pk=item.pk).get()
        assert ClientWorkItem.objects.get(issue=made).is_shared and made.name == "Acme:"
        (step,) = AutomationRun.objects.get().steps
        assert step["notes"] == [{"code": "left_out", "params": {"words": ["author", "comment", "state"]}}]
        assert "PRIVATE" not in str(try_it(tess, rule, item).data["steps"][0]["changes"])

    def test_nor_does_the_client_hear_of_work_it_cannot_see(self, ws, tess, web, shares, fire):
        add_rule(tess, ws, actions=[make(name="Check {name}")], projects=[web])
        hidden = add_item(web, "Raise their price")
        ClientWorkItem.objects.filter(issue=hidden).update(is_shared=False)
        fire(event("work_item", "created", hidden))
        assert Issue.objects.exclude(pk=hidden.pk).get().name == "Check"

    def test_nor_of_another_client(self, ws, tess, web, shares, fire):
        add_rule(tess, ws, "client.created", [make(web, "Welcome {client}")])
        fire(event("client", "created", add_client(ws, "Rival")))
        assert Issue.objects.get().name == "Welcome"

    def test_shared_work_keeps_its_name(self, ws, tess, web, shares, fire):
        add_rule(tess, ws, actions=[make(name="Check {name}")], projects=[web])
        item = add_item(web)
        ClientWorkItem.objects.filter(issue=item).delete()
        share(item, shares)
        fire(event("work_item", "created", item))
        assert Issue.objects.exclude(pk=item.pk).get().name == "Check Homepage"

    def test_the_team_words_stay_where_no_client_reads(self, ws, tess, omar, web, acme, fire):
        """This client only sees what someone shares."""
        add_rule(tess, ws, actions=[make(name="{state} {name}")], projects=[web])
        item = add_item(web)
        fire(event("work_item", "created", item))
        assert Issue.objects.exclude(pk=item.pk).get().name == "Todo Homepage"

    def test_a_warning_while_writing(self, ws, tess, web, shop, shares):
        def warnings(action, projects):
            answer = api(tess).post(f"{BASE}/automations/", content(actions=[action], projects=projects), format="json")
            return answer.data["warnings"]

        expected = [{"code": "word_not_for_client", "index": 0, "word": "state"}]
        assert warnings(make(name="{state} {name}"), [web]) == expected
        assert warnings(make(web, name="{state} {name}"), [shop]) == expected
        assert warnings(make(name="{state}"), [shop]) == []
        assert warnings(make(name="{name}", text="{state}"), [web]) == []
        assert warnings(make(name="{state}"), []) == expected


def test_a_project_someone_else_made(ws, tess, bea, shop, fire, told):
    """A rule sees what its owner is in. Someone who isn't in a new project never hears of it."""
    add_rule(bea, ws, "project.created", [tell("workspace_admins")])
    sent = event("project", "created", shop)
    fire({**sent, "project_id": str(shop.id)})
    assert told.messages == [] and not AutomationRun.objects.exists()
