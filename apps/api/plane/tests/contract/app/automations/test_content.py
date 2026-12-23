# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""What a rule may say, what it still misses, and what's worth a warning."""

from uuid import uuid4

import pytest

from plane.db.models import Label, Module, Project, WorkspaceMember
from plane.utils.automations.content import clean_content, missing_parts, names_for, warnings
from plane.utils.automations.errors import ContentError

from .helpers import add_rule, change, content, only, state, tell, when

pytestmark = [pytest.mark.contract, pytest.mark.django_db]

MONDAYS = {"every": "week", "weekday": 0, "day": 1, "time": "09:00"}


@pytest.fixture
def label(ws, web):
    return Label.objects.create(name="Design", project=web, workspace=ws)


@pytest.fixture
def module(ws, web):
    return Module.objects.create(name="Launch", project=web, workspace=ws)


@pytest.fixture
def clean(ws, tess):
    def ask(data, user=None, before=None):
        return clean_content(data, user or tess, ws, before)

    return ask


@pytest.fixture
def refused(clean):
    def ask(data, user=None, before=None):
        with pytest.raises(ContentError) as error:
            clean(data, user, before)
        return error.value.payload["part"], error.value.payload["index"]

    return ask


@pytest.fixture
def missing(ws, tess):
    def ask(trigger="work_item.created", actions=(), owner=None, **data):
        rule = add_rule(owner or tess, ws, trigger, actions, state="off", **data)
        return [
            (part["part"], part["index"], part["code"], *([part["path"]] if "path" in part else []))
            for part in missing_parts(rule)
        ]

    return ask


class TestClean:
    def test_a_full_rule_stays_as_it_is(self, clean, web, omar, acme, label, module):
        data = content(
            {"key": "work_item.changed", "field": "state", "include_bulk": True},
            [
                tell("assigned", omar, by_email=True),
                {"do": "email_client", "subject": "News", "text": "{name}"},
                change(
                    state={"id": str(state(web, "Done").id)},
                    people={"how": "add", "who": [{"role": "lead"}, {"user": str(omar.id)}]},
                    due_date={"days": 5, "unit": "working", "from": "today"},
                    start_date={"days": -3, "unit": "calendar", "from": "due_date"},
                    priority="high",
                    labels={"how": "set", "ids": [str(label.id)]},
                    module=str(module.id),
                ),
                {
                    "do": "make_work_item",
                    "project": {"same": True},
                    "name": "Check {name}",
                    "text": "",
                    "people": [{"user": str(omar.id)}],
                    "due_date": None,
                    "priority": "none",
                    "labels": [],
                },
                {"do": "comment", "text": "Hi", "for_client": False},
                {"do": "ask_update"},
            ],
            only(
                when("client", "is", [str(acme.id)]),
                only(when("priority", "is_not", ["low"]), when("due_date", "less", {"days": 2}), join="any"),
                when("state", "changed_to", [str(state(web, "Done").id)]),
                when("person", "empty"),
            ),
            [web],
        )
        assert clean(data) == data

    def test_what_nobody_asked_for_is_dropped(self, clean):
        data = content(
            {"key": "work_item.created", "days": 5, "x": 1, "clock": MONDAYS, "each": {"about": "client"}},
            [{**tell("lead"), "owner": "me"}],
            {"join": "all", "items": [{**when("name", "empty"), "value": "x", "y": 1}]},
            state="on",
            owner="x",
        )
        cleaned = clean(data)
        assert cleaned["trigger"] == {"key": "work_item.created", "include_bulk": False}
        assert cleaned["actions"] == [tell("lead")] and cleaned["conditions"] == only(when("name", "empty"))
        assert set(cleaned) == {"name", "is_everywhere", "project_ids", "trigger", "conditions", "actions"}

    def test_an_unfinished_rule_can_be_kept(self, clean):
        empty = {
            "name": "New",
            "is_everywhere": False,
            "project_ids": [],
            "trigger": {},
            "conditions": {},
            "actions": [],
        }
        assert clean(empty)["trigger"] == {}
        half = content(
            {"key": "clock", "clock": None, "each": {"about": "work_item", "conditions": None, "as": "each"}},
            [tell(text=""), change(), {"do": "make_work_item"}, {"do": "email_client"}, {"do": "comment"}],
            only({"field": "", "op": "", "value": None}, when("priority", "is", [])),
        )
        assert len(clean(half)["actions"]) == 5

    @pytest.mark.parametrize(
        "part, index, data",
        [
            ("name", None, {"name": " "}),
            ("name", None, {"name": "x" * 121}),
            ("name", None, {"name": 5}),
            ("where", None, {"is_everywhere": "yes"}),
            ("where", None, {"is_everywhere": False, "project_ids": ["nope"]}),
            ("where", None, {"is_everywhere": False, "project_ids": "nope"}),
            ("when", None, {"trigger": "work_item.created"}),
            ("when", None, {"trigger": {"key": "work_item.exploded"}}),
            ("when", None, {"trigger": {"key": ["x"]}}),
            ("when", None, {"trigger": {"key": "work_item.late", "days": 0}}),
            ("when", None, {"trigger": {"key": "work_item.late", "days": 366}}),
            ("when", None, {"trigger": {"key": "work_item.late", "days": True}}),
            ("when", None, {"trigger": {"key": "work_item.changed", "field": "by_client"}}),
            ("when", None, {"trigger": {"key": "clock", "clock": {**MONDAYS, "every": "hour"}}}),
            ("when", None, {"trigger": {"key": "clock", "clock": {**MONDAYS, "time": "25:00"}}}),
            ("when", None, {"trigger": {"key": "clock", "clock": {**MONDAYS, "time": "09:00:01"}}}),
            ("when", None, {"trigger": {"key": "clock", "clock": {**MONDAYS, "weekday": 7}}}),
            ("when", None, {"trigger": {"key": "clock", "clock": MONDAYS, "each": {"about": "time_entry"}}}),
            ("when", None, {"trigger": {"key": "clock", "clock": MONDAYS, "each": {"about": "client", "as": "x"}}}),
            ("if", 0, {"conditions": only(when("shoe_size", "is", 1))}),
            ("if", 0, {"conditions": only(when("name", "more", "x"))}),
            ("if", 0, {"conditions": only(when("priority", "is", ["huge"]))}),
            ("if", 1, {"conditions": only(when("name", "empty"), when("is_late", "is", "yes"))}),
            ("if", 0, {"conditions": only(when("due_date", "is", "2026-13-01"))}),
            ("if", 0, {"conditions": only(when("due_date", "is", {"days": 9999}))}),
            ("if", 0, {"conditions": only(when("by_client", "is", True))}),
            ("if", 0, {"conditions": only(only(only(when("name", "empty"))))}),
            ("if", None, {"conditions": only(*[when("name", "empty")] * 21)}),
            ("if", None, {"conditions": {"join": "maybe", "items": [when("name", "empty")]}}),
            ("if", 0, {"conditions": only(when("person", "is", [str(uuid4()) for _ in range(51)]))}),
            ("then", None, {"actions": [tell("lead")] * 11}),
            ("then", None, {"actions": {"do": "tell"}}),
            ("then", 1, {"actions": [tell("lead"), {"do": "delete"}]}),
            ("then", 0, {"actions": ["tell"]}),
            ("then", 0, {"actions": [tell("sent_by")]}),
            ("then", 0, {"actions": [tell("lead", text="x" * 2001)]}),
            ("then", 0, {"actions": [{"do": "email_client", "subject": "x" * 151, "text": "x"}]}),
            ("then", 0, {"actions": [change(state={"group": "triage"})]}),
            ("then", 0, {"actions": [change(priority="huge")]}),
            ("then", 0, {"actions": [change(due_date={"days": 1, "unit": "moon", "from": "today"})]}),
            ("then", 0, {"actions": [change(people={"how": "remove", "who": []})]}),
        ],
    )
    def test_nonsense_is_refused(self, refused, part, index, data):
        assert refused({**content(), **data}) == (part, index)

    @pytest.mark.parametrize("where", ["project", "person", "client", "state", "label", "module"])
    def test_ids_of_another_workspace_are_refused(self, refused, ws, web, other, where):
        theirs = {
            "project": other.project,
            "person": other.owner,
            "client": other.client,
            "state": state(other.project, "Done"),
            "label": Label.objects.create(name="x", project=other.project, workspace=other),
            "module": Module.objects.create(name="x", project=other.project, workspace=other),
        }[where]
        value = str(theirs.id)
        asked = content(conditions=only(when(where, "is", [value])), projects=[web])
        assert refused(asked) == ("if", 0)
        listed = {"key": "clock", "clock": MONDAYS, "each": {"about": "work_item", "conditions": asked["conditions"]}}
        assert refused(content(listed, projects=[web])) == ("when", None)
        action = {
            "project": {"do": "make_work_item", "project": {"id": value}},
            "person": tell(theirs),
            "state": change(state={"id": value}),
            "label": change(labels={"how": "add", "ids": [value]}),
            "module": change(module=value),
        }.get(where)
        if action:
            assert refused(content(actions=[action], projects=[web])) == ("then", 0)
        if where == "project":
            assert refused(content(projects=[theirs])) == ("where", None)

    def test_projects_you_are_not_in_are_refused(self, refused, clean, web, shop, lena):
        for data in (
            content(conditions=only(when("project", "is", [str(shop.id)])), projects=[web]),
            content(conditions=only(when("state", "is", [str(state(shop, "Done").id)])), projects=[web]),
            content(actions=[{"do": "make_work_item", "project": {"id": str(shop.id)}}], projects=[web]),
        ):
            refused(data, lena)
            clean(data)

    def test_what_was_there_before_is_kept(self, clean, ws, tess, web, omar):
        """Someone left after the rule was written. You can still rename it, and see what's missing."""
        rule = add_rule(tess, ws, actions=[tell(omar)], conditions=only(when("person", "is", [str(omar.id)])))
        WorkspaceMember.objects.filter(member=omar).update(is_active=False)
        data = {**content(actions=rule.actions, conditions=rule.conditions), "name": "Other"}
        assert clean(data, before=rule)["actions"] == rule.actions
        assert [part["code"] for part in missing_parts(rule)] == ["person", "person"]

    def test_amounts_need_the_right_to_see_them(self, clean, refused, monkeypatch):
        from plane.utils.automations.parts import triggers

        about_trigger = triggers("northside")["work_item.created"]
        monkeypatch.setitem(about_trigger.__dict__, "is_money", True)
        with monkeypatch.context() as patch:
            patch.setattr("plane.utils.automations.content.sees_money", lambda user, slug: False)
            assert refused(content()) == ("when", None)
        clean(content())


class TestMissing:
    def test_nothing_is_missing(self, missing, web, omar, acme):
        assert missing(actions=[tell("assigned", omar)], projects=[web]) == []

    def test_an_empty_rule(self, missing):
        assert missing(trigger={"key": ""}, is_everywhere=False) == [
            ("where", None, "where"),
            ("when", None, "trigger"),
            ("then", None, "action"),
        ]

    def test_parts_are_named(self, missing, tess):
        assert missing(
            {"key": "work_item.late"},
            [
                tell(text=""),
                {"do": "email_client", "subject": "", "text": "x"},
                change(),
                {"do": "make_work_item", "project": None, "name": ""},
                {"do": "comment", "text": ""},
            ],
            conditions=only(when("name", "is", ""), only(when("priority", "is", []), {"field": "", "op": ""})),
        ) == [
            ("when", None, "days"),
            ("if", 0, "value", [0]),
            ("if", 1, "value", [1, 0]),
            ("if", 1, "field", [1, 1]),
            ("then", 0, "person"),
            ("then", 0, "text"),
            ("then", 1, "subject"),
            ("then", 2, "nothing_to_change"),
            ("then", 3, "project"),
            ("then", 3, "text"),
            ("then", 4, "text"),
        ]

    def test_a_clock_needs_a_time_and_its_list_a_filter(self, missing):
        def clock(**data):
            return {"key": "clock", "clock": MONDAYS, **data}

        assert missing({"key": "clock"}, [tell("workspace_admins")]) == [("when", None, "clock")]
        assert missing(clock(), [tell("workspace_admins")]) == []
        assert missing(clock(), [tell("lead")]) == [("then", 0, "person")]
        assert missing(clock(), [tell("workspace_admins")], conditions=only(when("name", "empty"))) == [
            ("if", 0, "field", [0])
        ]
        assert missing(clock(), [change(priority="high")]) == [("then", 0, "action")]
        for conditions in (None, only(), only(only())):
            each = {"about": "work_item", "conditions": conditions, "as": "each"}
            assert missing(clock(each=each), [change(priority="high")]) == [("when", None, "list_filter")]
        each = {"about": "work_item", "conditions": only(when("is_late", "is", True)), "as": "list"}
        assert missing(clock(each=each), [tell("workspace_admins")]) == []
        assert missing(clock(each=each), [change(priority="high")]) == [("then", 0, "action")]

    def test_gone_things(self, missing, ws, web, shop, omar, label, module, acme, bolt):
        done = state(web, "Done")
        actions = [
            change(state={"id": str(done.id)}, module=str(module.id), labels={"how": "add", "ids": [str(label.id)]}),
            {"do": "make_work_item", "project": {"id": str(shop.id)}, "name": "x"},
        ]
        data = {"actions": actions, "projects": [web], "conditions": only(when("client", "is", [str(bolt.id)]))}
        assert missing(**data) == []
        for thing in (done, label, module, bolt):
            type(thing).objects.filter(pk=thing.pk).delete()
        Project.objects.filter(pk=shop.pk).delete()
        assert missing(**data) == [
            ("if", 0, "client", [0]),
            ("then", 0, "state"),
            ("then", 0, "label"),
            ("then", 0, "module"),
            ("then", 1, "project"),
        ]

    def test_a_guest_can_not_be_told(self, missing, gina):
        assert missing(actions=[tell(gina)]) == [("then", 0, "person")]

    def test_a_deleted_project_of_the_rule(self, missing, web, shop):
        Project.objects.filter(pk=shop.pk).delete()
        assert missing(actions=[tell("lead")], projects=[web, shop]) == [("where", None, "project")]

    def test_states_belong_to_one_project(self, missing, web, shop):
        """A rule for more than one project can't use a state of one of them."""
        actions = [change(state={"id": str(state(web, "Done").id)})]
        assert missing(actions=actions, projects=[web]) == []
        assert missing(actions=actions, projects=[web, shop]) == [("then", 0, "state")]
        assert missing(actions=actions, projects=[shop]) == [("then", 0, "state")]
        assert missing(actions=actions) == [("then", 0, "state")]
        assert missing(actions=[change(state={"group": "completed"})]) == []

    def test_what_the_owner_cannot_reach_is_missing(self, missing, ws, web, shop, lena, tess):
        actions = [{"do": "make_work_item", "project": {"id": str(shop.id)}, "name": "x"}]
        assert missing(owner=tess, actions=actions, projects=[web]) == []
        assert missing(owner=lena, actions=actions, projects=[web]) == [("then", 0, "project")]

    def test_a_module_that_is_off(self, missing, monkeypatch):
        monkeypatch.setattr("plane.utils.automations.parts.modules_on", lambda slug: {"projects", "automations"})
        assert missing("request.created", [tell("lead")])[0] == ("when", None, "trigger")
        assert missing(conditions=only(when("client", "empty")), actions=[tell("lead")]) == []


class TestWarnings:
    def test_people_outside_the_project_and_words_clients_never_read(self, ws, tess, web, shop, omar, acme):
        rule = add_rule(
            tess,
            ws,
            actions=[
                tell(omar, tess),
                {"do": "email_client", "subject": "{name}", "text": "{state} {client} {people}"},
                {"do": "comment", "text": "{lead}", "for_client": True},
                {"do": "comment", "text": "{lead}", "for_client": False},
            ],
            projects=[web, shop],
        )
        assert warnings(rule) == [
            {"code": "not_on_projects", "index": 0, "user_id": str(omar.id)},
            {"code": "word_not_for_client", "index": 1, "word": "state"},
            {"code": "word_not_for_client", "index": 1, "word": "people"},
            {"code": "word_not_for_client", "index": 2, "word": "lead"},
        ]

    def test_a_long_list(self, ws, tess, web, item, monkeypatch):
        each = {"about": "work_item", "conditions": only(when("name", "not_empty")), "as": "each"}
        rule = add_rule(tess, ws, {"key": "clock", "clock": MONDAYS, "each": each}, [tell("lead")])
        assert warnings(rule) == []
        monkeypatch.setattr("plane.utils.automations.content.MAX_RECORDS", 0)
        assert warnings(rule) == [{"code": "list_filter_soon_full", "total": 1}]


class TestNames:
    def test_names_hide_projects_you_cannot_open(self, ws, tess, web, shop, omar, acme, other):
        rule = add_rule(
            tess,
            ws,
            conditions=only(when("client", "is", [str(acme.id)]), when("person", "is", [str(other.owner.id)])),
            actions=[tell(omar), change(state={"id": str(state(shop, "Done").id)})],
            projects=[web, shop],
        )
        everything = {
            str(web.id): "Project WEB",
            str(shop.id): "Project SHOP",
            str(omar.id): "Omar Reed",
            str(acme.id): "Acme",
            str(state(shop, "Done").id): "Done",
        }
        assert names_for([rule], tess, "northside") == everything
        assert names_for([rule], omar, "northside") == {
            str(web.id): "Project WEB",
            str(omar.id): "Omar Reed",
            str(acme.id): "Acme",
        }

    def test_many_rules_cost_the_same(self, ws, tess, web, omar, acme, django_assert_max_num_queries):
        rules = [add_rule(tess, ws, actions=[tell(omar)], projects=[web]) for _ in range(8)]
        with django_assert_max_num_queries(8):
            names_for(rules, tess, "northside")
