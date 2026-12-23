# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Making, changing, switching and deleting rules through the API."""

import re
from uuid import uuid4

import pytest

from plane.db.models import (
    Automation,
    AutomationRun,
    AutomationSettings,
    AutomationVersion,
    ClientContact,
    Project,
    ProjectMember,
    WorkspaceMember,
)
from plane.utils.automations import rules

from .helpers import BASE, add_person, add_rule, api, change, content, only, state, tell, when

pytestmark = [pytest.mark.contract, pytest.mark.django_db]

RULES = f"{BASE}/automations/"
HAS_ID = re.compile(r"[0-9a-f]{8}-[0-9a-f]{4}-")


def url(rule, base=RULES):
    return f"{base}{rule.id}/"


def make(user, data=None, **more):
    return api(user).post(RULES, {**(data or content(actions=[tell("lead")])), **more}, format="json")


def patch(user, rule, **data):
    return api(user).patch(url(rule), data, format="json")


@pytest.fixture
def rule(ws, tess, web):
    return rules.create(content(actions=[tell("lead")], projects=[web], name="Web"), tess, ws)


class TestMake:
    def test_a_new_rule_is_off_and_yours(self, ws, tess, web):
        answer = make(tess, content(actions=[tell("lead")], projects=[web], name="Sort"), recipe="work_urgent")
        assert answer.status_code == 201
        assert answer.data == {
            "id": str(Automation.objects.get().id),
            "name": "Sort",
            "state": "off",
            "pause_reason": "",
            "pause_detail": {},
            "owner": {"id": str(tess.id), "name": "Tess Hill", "avatar_url": tess.avatar_url},
            "is_everywhere": False,
            "project_ids": [str(web.id)],
            "hidden_projects": 0,
            "trigger": {"key": "work_item.created", "include_bulk": False},
            "conditions": {"join": "all", "items": []},
            "actions": [tell("lead")],
            "recipe": "work_urgent",
            "version": 1,
            "can_edit": True,
            "can_switch": True,
            "last_run": None,
            "names": {str(web.id): "Project WEB"},
            "missing": [],
            "warnings": [],
            "left_alone": 0,
            "versions": answer.data["versions"],
        }
        assert [(row["number"], row["changed"], row["made_by"]["name"]) for row in answer.data["versions"]] == [
            (1, [], "Tess Hill")
        ]

    def test_made_and_turned_on_at_once(self, tess):
        assert make(tess, state="on").data["state"] == "on"
        refused = make(tess, content(actions=[tell(text="")]), state="on")
        assert refused.status_code == 400
        assert refused.data["missing"] == [
            {"part": "then", "index": 0, "code": "person"},
            {"part": "then", "index": 0, "code": "text"},
        ]
        assert Automation.objects.count() == 1

    def test_who_may_make_which_rule(self, tess, lena, omar, gina, web, shop):
        everywhere, of_web, of_shop, of_both = (
            content(actions=[tell("lead")], projects=projects) for projects in ([], [web], [shop], [web, shop])
        )
        assert [make(tess, data).status_code for data in (everywhere, of_web, of_shop, of_both)] == [201] * 4
        assert [make(lena, data).status_code for data in (everywhere, of_web, of_shop, of_both)] == [403, 201, 403, 403]
        assert make(omar, of_web).status_code == 403 and make(gina, of_web).status_code == 403

    def test_the_answer_says_which_part_is_wrong(self, tess):
        answer = make(tess, content(actions=[tell("lead"), {"do": "delete"}]))
        assert answer.status_code == 400 and (answer.data["part"], answer.data["index"]) == ("then", 1)
        assert answer.data["error"]
        for body in ([], "x", {"name": "x", "trigger": [1]}, {"name": "x", "state": "paused"}):
            assert api(tess).post(RULES, body, format="json").status_code == 400

    def test_a_name_is_never_code(self, tess):
        assert make(tess, name="<b>x</b>\x00").data["name"] == "<b>x</b>"


class TestList:
    def test_a_list_with_names(self, ws, tess, omar, web, shop, other):
        add_rule(tess, ws, name="Web", projects=[web], actions=[tell(omar)])
        add_rule(tess, ws, name="Both", projects=[web, shop])
        add_rule(tess, ws, name="All")
        answer = api(tess).get(RULES).data
        assert [rule["name"] for rule in answer["automations"]] == ["Web", "Both", "All"]
        assert answer["is_paused"] is False and answer["can_create"] is True
        assert answer["names"] == {str(web.id): "Project WEB", str(shop.id): "Project SHOP", str(omar.id): "Omar Reed"}

        mine = api(omar).get(RULES).data
        both = next(rule for rule in mine["automations"] if rule["name"] == "Both")
        # A project he can't open is counted, and never named
        assert both["project_ids"] == [str(web.id)] and both["hidden_projects"] == 1
        assert str(shop.id) not in str(mine)
        assert not both["can_edit"] and not both["can_switch"] and mine["can_create"] is False

    def test_rules_of_one_project(self, ws, tess, omar, web, shop):
        for name, projects in (("Web", [web]), ("Shop", [shop]), ("All", [])):
            add_rule(tess, ws, name=name, projects=projects)
        answer = api(tess).get(RULES, {"project": str(shop.id)})
        assert [rule["name"] for rule in answer.data["automations"]] == ["Shop", "All"]
        assert api(omar).get(RULES, {"project": str(shop.id)}).status_code == 404
        assert api(tess).get(RULES, {"project": "x"}).status_code == 400

    def test_can_create_follows_the_project(self, tess, lena, web, shop, join):
        join(lena, shop)
        assert api(lena).get(RULES, {"project": str(web.id)}).data["can_create"] is True
        assert api(lena).get(RULES, {"project": str(shop.id)}).data["can_create"] is False

    def test_many_rules_cost_the_same(self, ws, tess, omar, web, django_assert_max_num_queries):
        for number in range(12):
            add_rule(tess, ws, name=f"Rule {number}", actions=[tell(omar)], projects=[web])
        client = api(tess)
        with django_assert_max_num_queries(16):
            assert len(client.get(RULES).data["automations"]) == 12


class TestChange:
    def test_history_names_what_changed(self, tess, rule, shop):
        answer = patch(
            tess, rule, version=1, name="New", conditions=only(when("priority", "is", ["high"])), project_ids=[]
        )
        assert answer.status_code == 200 and answer.data["version"] == 2
        assert answer.data["versions"][0]["changed"] == ["name", "where", "if"]
        assert AutomationVersion.objects.get(number=2).content["name"] == "New"
        # Sending the same again changes nothing
        assert patch(tess, rule, version=2, name="New").data["version"] == 2
        assert answer.data["missing"] == [{"part": "where", "index": None, "code": "where"}]

    def test_whoever_changes_what_it_does_becomes_owner(self, ws, tess, lena, web):
        hers = rules.create(content(actions=[tell("lead")], projects=[web]), lena, ws)
        assert patch(tess, hers, version=1, name="Renamed").data["owner"]["name"] == "Lena Voss"
        changed = patch(tess, hers, version=2, actions=[tell("made_by")]).data
        assert changed["owner"]["name"] == "Tess Hill" and changed["versions"][0]["changed"] == ["then", "owner"]
        # Turning it on or off doesn't make you its owner
        assert patch(lena, hers, state="on").data["owner"]["name"] == "Tess Hill"

    def test_a_lead_cannot_borrow_an_admins_access(self, ws, tess, lena, web, shop):
        everywhere = add_rule(tess, ws, state="off")
        assert patch(lena, everywhere, version=1, name="Mine").status_code == 403
        assert patch(lena, everywhere, take_over=True).status_code == 403
        assert patch(lena, everywhere, state="on").status_code == 403
        of_web = add_rule(tess, ws, state="off", projects=[web], actions=[tell("lead")])
        assert patch(lena, of_web, version=1, is_everywhere=True).status_code == 403
        assert patch(lena, of_web, version=1, project_ids=[str(shop.id)]).status_code == 403
        of_web.refresh_from_db()
        assert of_web.owner == tess and of_web.project_ids == [str(web.id)]

    def test_what_an_admin_wrote_does_not_run_for_a_lead(self, ws, tess, lena, web, shop):
        """She changes one step of his rule. The other one makes work in a project she isn't in."""
        make_there = {"do": "make_work_item", "project": {"id": str(shop.id)}, "name": "x"}
        rule = add_rule(tess, ws, state="on", projects=[web], actions=[make_there, tell("lead")])
        answer = patch(lena, rule, version=1, actions=[make_there, tell("made_by")])
        assert answer.status_code == 400 and answer.data["missing"] == [{"part": "then", "index": 0, "code": "project"}]

    def test_two_people_at_once(self, tess, lena, rule):
        assert patch(lena, rule, version=1, name="Hers").status_code == 200
        answer = patch(tess, rule, version=1, name="His")
        assert answer.status_code == 409 and answer.data["changed_by"] == "Lena Voss"
        assert api(tess).get(url(rule)).data["name"] == "Hers"
        assert patch(tess, rule, name="No version").status_code == 400

    def test_a_rule_that_is_on_stays_complete(self, tess, rule):
        assert patch(tess, rule, state="on").data["state"] == "on"
        answer = patch(tess, rule, version=2, actions=[])
        assert answer.status_code == 400 and answer.data["missing"] == [
            {"part": "then", "index": None, "code": "action"}
        ]
        assert patch(tess, rule, version=2, actions=[], state="off").status_code == 200

    def test_a_deleted_project_does_not_lock_the_rule(self, ws, tess, web, shop):
        rule = add_rule(tess, ws, state="off", projects=[web, shop], actions=[tell("lead")])
        Project.objects.filter(pk=shop.pk).delete()
        assert api(tess).get(url(rule)).data["can_edit"] is True
        assert patch(tess, rule, version=1, project_ids=[str(web.id)]).data["missing"] == []


class TestSwitch:
    def test_it_cannot_be_turned_on_while_a_part_is_missing(self, ws, tess):
        rule = add_rule(tess, ws, state="off", actions=[tell("lead", text="")])
        answer = patch(tess, rule, state="on")
        assert answer.status_code == 400
        assert answer.data["missing"] == [{"part": "then", "index": 0, "code": "text"}]
        rule.refresh_from_db()
        assert rule.state == "off" and rule.version == 1

    def test_on_and_off_are_in_the_history(self, tess, rule):
        assert patch(tess, rule, state="on").data["versions"][0]["changed"] == ["on"]
        assert patch(tess, rule, state="on").data["version"] == 2
        assert patch(tess, rule, state="off").data["versions"][0]["changed"] == ["off"]
        assert patch(tess, rule, state="paused").status_code == 400

    def test_turning_on_starts_over(self, tess, rule):
        Automation.objects.filter(pk=rule.pk).update(
            state="paused", pause_reason="failing", pause_detail={"x": 1}, failures=10
        )
        answer = patch(tess, rule, state="on").data
        assert (answer["state"], answer["pause_reason"], answer["pause_detail"]) == ("on", "", {})
        rule.refresh_from_db()
        assert rule.failures == 0

    def test_a_rule_without_a_good_owner(self, ws, tess, lena, web):
        """Someone else has to take it over before it runs again."""
        hers = add_rule(lena, ws, state="off", projects=[web], actions=[tell("lead")])
        WorkspaceMember.objects.filter(member=lena).update(is_active=False)
        answer = patch(tess, hers, state="on")
        assert answer.status_code == 400 and answer.data["owner_problem"] == "owner_left"
        answer = patch(tess, hers, take_over=True, state="on").data
        assert answer["state"] == "on" and answer["owner"]["name"] == "Tess Hill"
        assert answer["versions"][0]["changed"] == ["owner", "on"]

    def test_an_admin_can_stop_every_rule(self, ws, tess, lena, shop):
        ProjectMember.objects.filter(member=tess, project=shop).update(is_active=False)
        boss = add_person(ws, "Bea Stone", role=20)
        rule = add_rule(tess, ws, projects=[shop], actions=[tell("lead")])
        assert patch(boss, rule, state="off").status_code == 200
        assert patch(boss, rule, version=2, name="x").status_code == 403
        assert patch(boss, rule, take_over=True).status_code == 403


class TestDelete:
    def test_deleting(self, tess, lena, omar, rule):
        assert api(omar).delete(url(rule)).status_code == 403
        assert api(lena).delete(url(rule)).status_code == 204
        assert api(tess).get(url(rule)).status_code == 404
        assert Automation.all_objects.get(pk=rule.pk).deleted_at


class TestSettings:
    PATH = f"{BASE}/automation-settings/"

    def test_only_admins_pause_everything(self, ws, tess, lena, omar):
        assert api(omar).get(self.PATH).data == {
            "is_paused": False,
            "paused_by": None,
            "paused_at": None,
            "can_change": False,
        }
        assert api(lena).patch(self.PATH, {"is_paused": True}, format="json").status_code == 403
        assert api(tess).patch(self.PATH, {"is_paused": "x"}, format="json").status_code == 400
        paused = api(tess).patch(self.PATH, {"is_paused": True}, format="json").data
        assert paused["is_paused"] and paused["paused_by"] == "Tess Hill" and paused["paused_at"]
        assert paused["can_change"] is True and api(omar).get(RULES).data["is_paused"] is True
        again = api(tess).patch(self.PATH, {"is_paused": False}, format="json").data
        assert again == {"is_paused": False, "paused_by": None, "paused_at": None, "can_change": True}
        assert AutomationSettings.objects.count() == 1


class TestOptions:
    PATH = f"{BASE}/automations/options/"

    def test_what_the_builder_can_offer(self, tess, omar, monkeypatch):
        answer = api(omar).get(self.PATH).data
        triggers = {trigger["key"]: trigger for trigger in answer["triggers"]}
        late = triggers["work_item.late"]
        assert (late["about"], late["needs"], late["watches"]) == ("work_item", ["days"], [])
        assert late["actions"] == ["tell", "email_client", "change", "make_work_item", "comment", "ask_update"]
        assert "assigned" in late["roles"] and {"key": "client", "for_client": True} in late["words"]
        fields = {field["key"]: field for field in late["fields"]}
        assert fields["priority"] == {
            "key": "priority",
            "kind": "choice",
            "of": "",
            "choices": ["urgent", "high", "medium", "low", "none"],
            "can_change": False,
            "one_project": False,
            "ops": ["is", "is_not", "empty", "not_empty"],
        }
        assert "by_client" not in fields and fields["state"]["one_project"] is True
        assert "due_date" in triggers["work_item.changed"]["watches"]
        changed = {field["key"]: field for field in triggers["work_item.changed"]["fields"]}
        assert changed["state"]["can_change"] and "changed_to" in changed["state"]["ops"]
        assert "by_client" in {field["key"] for field in triggers["work_item.commented"]["fields"]}
        assert triggers["clock"] == {
            "key": "clock",
            "about": None,
            "needs": ["clock"],
            "watches": [],
            "has_bulk": False,
            "actions": ["tell", "make_work_item"],
            "roles": ["workspace_admins"],
            "words": [{"key": "today", "for_client": True}],
            "fields": [],
        }
        assert [item["about"] for item in answer["lists"]] == ["work_item", "request", "review", "project", "client"]

        monkeypatch.setattr("plane.utils.automations.parts.modules_on", lambda slug: {"projects", "automations"})
        assert not [item for item in api(tess).get(self.PATH).data["triggers"] if item["about"] == "request"]


class TestDoors:
    """Nobody gets further than they should, whatever they send."""

    def paths(self, rule):
        """Every address of the API that exists, with what can be done there."""
        run, _ = AutomationRun.objects.get_or_create(
            automation=rule, workspace=rule.workspace, version=1, event_key="x", defaults={"state": "failed"}
        )
        return [
            ("get", RULES, None),
            ("post", RULES, content()),
            ("get", url(rule), None),
            ("patch", url(rule), {"state": "off"}),
            ("delete", url(rule), None),
            ("get", f"{BASE}/automations/options/", None),
            ("get", f"{BASE}/automation-settings/", None),
            ("get", f"{BASE}/automation-recipes/", None),
            ("patch", f"{BASE}/automation-settings/", {"is_paused": True}),
            ("post", f"{BASE}/automations/matches/", {"about": "work_item"}),
            ("post", f"{BASE}/automations/preview/", {"trigger": {}}),
            ("get", f"{url(rule)}test/", None),
            ("post", f"{url(rule)}test/", {"record_id": None}),
            ("get", f"{url(rule)}runs/", None),
            ("get", f"{BASE}/automation-runs/?record_type=client&record_id={rule.id}", None),
            ("post", f"{BASE}/automation-runs/{run.id}/retry/", None),
        ]

    def ask(self, user, method, path, body):
        return (
            getattr(api(user), method)(path, body, format="json").status_code
            if body
            else getattr(api(user), method)(path).status_code
        )

    def test_guests_clients_and_strangers_get_nothing(self, rule, gina, acme, other):
        client = ClientContact.objects.get(company=acme).user
        for user in (gina, client, other.owner):
            for method, path, body in self.paths(rule):
                assert self.ask(user, method, path, body) == 403, (user.first_name, method, path)
        rule.refresh_from_db()
        assert rule.state == "off" and not rule.deleted_at

    def test_nobody_signed_in(self, rule):
        for method, path, body in self.paths(rule):
            assert self.ask(None, method, path, body) == 401, (method, path)

    def test_nobody_reaches_another_workspace(self, tess, other):
        for method, path, body in self.paths(other.rule):
            if HAS_ID.search(path):
                assert self.ask(tess, method, path, body) == 404, (method, path)
        # Nor by naming the workspace
        theirs = f"/api/workspaces/{other.slug}/automations/{other.rule.id}/"
        assert api(tess).get(theirs).status_code == 403
        assert api(tess).patch(url(other.rule), {"take_over": True}, format="json").status_code == 404
        other.rule.refresh_from_db()
        assert other.rule.owner == other.owner and other.rule.state == "on"

    def test_a_member_never_changes_anything(self, rule, omar):
        for method, path, body in self.paths(rule):
            if method != "get":
                assert self.ask(omar, method, path, body) == 403, (method, path)

    def test_a_rule_of_a_project_you_are_not_in(self, ws, tess, omar, lena, shop):
        rule = add_rule(tess, ws, projects=[shop])
        for user in (omar, lena):
            for method, path, body in self.paths(rule):
                if HAS_ID.search(path):
                    assert self.ask(user, method, path, body) == 404

    def test_module_off_is_404(self, rule, tess, monkeypatch):
        monkeypatch.setattr("plane.utils.modules.modules_on", lambda slug: {"projects"})
        for method, path, body in self.paths(rule):
            assert self.ask(tess, method, path, body) == 404, (method, path)

    def test_unknown_ids(self, tess):
        assert api(tess).get(f"{RULES}{uuid4()}/").status_code == 404

    def test_no_answer_holds_money(self, rule, tess, web, acme):
        type(acme).objects.filter(pk=acme.pk).update(hourly_rate=7391.25)
        patch(tess, rule, version=1, conditions=only(when("client", "is", [str(acme.id)])))
        for method, path, _ in self.paths(rule):
            if method == "get":
                text = str(api(tess).get(path).data).lower()
                for word in ("rate", "worth", "amount", "hourly", "cost"):
                    assert f"'{word}" not in text and f"{word}'" not in text, (path, word)
                assert "7391.25" not in text, path


def test_a_state_that_is_used_can_be_picked(tess, web, ws):
    answer = make(tess, content(actions=[change(state={"id": str(state(web, "Done").id)})], projects=[web]))
    assert answer.data["names"][str(state(web, "Done").id)] == "Done"
