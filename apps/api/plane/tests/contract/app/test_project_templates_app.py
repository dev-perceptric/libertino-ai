# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

# Fixtures come in by import and are used by name
# ruff: noqa: F401, F811

"""Project templates: saving, using, copying, and who may do what."""

import json
from datetime import date
from unittest import mock

import pytest
from django.db import IntegrityError, transaction
from django.utils import timezone

from plane.app.views.asset.v2 import can_modify_asset
from plane.db.models import (
    FileAsset,
    Issue,
    IssueAssignee,
    IssueRelation,
    IssueView,
    ProjectTemplate,
    RepeatedWorkItem,
    RepeatRule,
    State,
)
from plane.tests.contract.app.project_template_fixtures import (
    START,
    client_for,
    make_person,
    make_project,
    other_ws,
    riverside,
    ws,
)
from plane.tests.factories import ProjectFactory
from plane.utils import project_templates
from plane.utils.project_templates import PARTS, Roles, TemplateError, TemplatePart, collect_content, describe_project

pytestmark = [pytest.mark.contract, pytest.mark.django_db]


class TestRecords:
    def test_a_workspace_has_each_starter_once(self, ws):
        ProjectTemplate.objects.create(workspace=ws, starter="website")
        ProjectTemplate.objects.create(workspace=ws), ProjectTemplate.objects.create(workspace=ws)
        with pytest.raises(IntegrityError), transaction.atomic():
            ProjectTemplate.objects.create(workspace=ws, starter="website")

    def test_a_rule_makes_one_copy_per_date(self, ws):
        rule = RepeatRule.objects.create(
            project=ProjectFactory(workspace=ws), unit="week", weekdays=[0], starts_on=date(2027, 1, 4)
        )
        RepeatedWorkItem.objects.create(rule=rule, date=date(2027, 1, 4)).delete()
        with pytest.raises(IntegrityError), transaction.atomic():
            RepeatedWorkItem.objects.create(rule=rule, date=date(2027, 1, 4))

    def test_the_file_endpoints_refuse_a_templates_images(self, ws):
        asset = FileAsset.objects.create(
            workspace=ws,
            asset="x/y.png",
            size=1,
            is_uploaded=True,
            entity_type="PRIVATE_PROJECT_TEMPLATE",
            created_by=ws.owner,
        )
        assert asset.is_project_accessible_to(ws.owner) is False
        assert can_modify_asset(ws.owner, asset) is False


class NotesPart(TemplatePart):
    key = "notes"

    def collect(self, project, start):
        return [{"day": (date(2027, 1, 7) - start).days}]


def _by_name(rows):
    return {row["name"]: row for row in rows}


class TestCollecting:
    @pytest.fixture
    def collect(self, riverside):
        def collect(parts=PARTS, roles=None, **kwargs):
            roles = roles or Roles({riverside.maya.id: "Designer"})
            return collect_content(riverside.project, parts=parts, start=START, roles=roles, **kwargs)

        return collect

    def test_dates_become_days(self, collect):
        content = collect()
        items = _by_name(content["work_items"])
        assert (items["Homepage"]["start"], items["Homepage"]["due"]) == (0, 10)
        assert (items["Header"]["start"], items["Header"]["due"]) == (None, 5)
        modules = _by_name(content["modules"])
        assert (modules["Build"]["start"], modules["Build"]["due"]) == (0, 16)
        assert content["settings"]["deadline"] == 30
        assert content["repeating_work"][0]["first"] == 27 and content["repeating_work"][0]["lasts"] is None

    def test_people_become_roles(self, collect):
        content = collect()
        homepage = _by_name(content["work_items"])["Homepage"]
        assert homepage["roles"] == ["r1"] and content["roles"] == [{"id": "r1", "name": "Designer"}]
        assert homepage["text"] == "<p>Ask @Designer</p>"
        design = _by_name(content["modules"])["Design"]
        assert design["lead"] == "r1" and design["members"] == ["r1"]
        assert content["lead"] is None

    def test_someone_without_a_role_is_only_a_name_in_a_text(self, collect, ws):
        content = collect(roles=Roles({ws.owner.id: "Project lead"}))
        assert content["roles"] == [{"id": "r1", "name": "Project lead"}] and content["lead"] == "r1"
        homepage = _by_name(content["work_items"])["Homepage"]
        assert homepage["roles"] == [] and homepage["text"] == "<p>Ask @Maya Cole</p>"

    def test_a_mention_of_someone_elsewhere_gives_no_name(self, collect, riverside, other_ws):
        text = f'<p>Ask <mention-component entity_name="user_mention" entity_identifier="{other_ws.owner.id}"/></p>'
        Issue.objects.filter(pk=riverside.homepage.id).update(description_html=text)
        assert _by_name(collect()["work_items"])["Homepage"]["text"] == "<p>Ask </p>"

    def test_finished_work_starts_again(self, collect):
        content = collect()
        items, states = _by_name(content["work_items"]), {row["id"]: row for row in content["states"]}
        assert states[items["Launch"]["state"]]["name"] == "Todo"
        assert states[items["Orphan"]["state"]]["name"] == "Todo"
        assert [row["name"] for row in content["states"] if row["default"]] == ["Todo"]
        assert "Triage" not in _by_name(content["states"])

    def test_work_hangs_together(self, collect, riverside):
        content = collect()
        items, ids = _by_name(content["work_items"]), {row["id"] for row in content["work_items"]}
        assert items["Header"]["parent"] == items["Homepage"]["id"]
        assert content["work_items"].index(items["Homepage"]) < content["work_items"].index(items["Header"])
        # Its parent is archived
        assert items["Orphan"]["parent"] is None
        assert content["relations"] == [
            {"item": items["Launch"]["id"], "other": items["Homepage"]["id"], "type": "blocked_by"}
        ]
        assert content["repeating_work"][0]["item"] in ids
        labels = _by_name(content["labels"])
        assert items["Homepage"]["labels"] == [labels["Copy"]["id"]]
        assert labels["Copy"]["parent"] == labels["Web"]["id"]
        assert items["Homepage"]["links"] == [{"title": "Board", "url": "https://example.com/board"}]
        assert items["Homepage"]["estimate"] == content["settings"]["estimate"]["points"][0]["id"]

    def test_private_things_stay_behind(self, collect, riverside):
        triage = State.all_state_objects.get(project=riverside.project, group="triage")
        Issue.objects.create(project=riverside.project, name="Waits in Intake", state=triage)
        content = collect()
        assert set(_by_name(content["work_items"])) == {"Homepage", "Header", "Launch", "Orphan"}
        text = json.dumps(content)
        person = riverside.maya
        for secret in (
            "Internal comment", "Hour note", "Lumen", "private", str(person.id), person.email, "Maya",
            "Archived item", "Request in triage", "Waits in Intake", "brief.pdf", str(riverside.project.id),
            "guest_view",
        ):  # fmt: skip
            assert secret not in text, secret

    def test_views_lose_people(self, collect, riverside):
        todo, done = (str(State.objects.get(project=riverside.project, name=name).id) for name in ("Todo", "Done"))
        (view,) = collect()["views"]
        assert view["name"] == "Open design"
        assert view["rich_filters"] == {
            "and": [
                {"state_id__in": f"{todo},{done}"},
                {"label_id__in": [str(riverside.labels["copy"].id)]},
                {"priority__in": "high"},
            ]
        }

    def test_only_picked_parts_go_in(self, collect):
        content = collect(parts=("work_items",))
        items = _by_name(content["work_items"])
        assert set(items) == {"Homepage", "Launch", "Orphan"}
        homepage = items["Homepage"]
        assert homepage["modules"] == homepage["labels"] == [] and homepage["state"] is homepage["estimate"] is None
        for part in ("states", "labels", "modules", "relations", "pages", "views", "settings", "repeating_work"):
            assert not content[part], part

    def test_sub_items_need_work_items(self, collect):
        with pytest.raises(TemplateError) as error:
            collect(parts=("states", "sub_items"))
        assert str(error.value) == ("Sub-items, relations and repeating work need the work items. Add those too.")

    def test_too_many(self, collect):
        with mock.patch.object(project_templates, "MAX_ITEMS", 3), pytest.raises(TemplateError) as error:
            collect()
        assert str(error.value) == (
            "This project has more than 3 work items. Archive the finished ones or leave work items out."
        )
        with mock.patch.object(project_templates, "MAX_ITEMS", 3):
            assert collect(parts=("states",))["work_items"] == []

    def test_registered_parts_are_asked(self, collect):
        with mock.patch.object(project_templates, "registered_parts", lambda: [NotesPart()]):
            assert collect(parts=(*PARTS, "notes"))["parts"] == {"notes": [{"day": 3}]}
            assert collect()["parts"] == {}

    def test_the_number_of_queries_stays_the_same(self, collect, riverside, django_assert_max_num_queries):
        for number in range(30):
            Issue.objects.create(project=riverside.project, name=f"Item {number}", parent=riverside.homepage)
        with django_assert_max_num_queries(20):
            collect()


class TestRunningProjects:
    """A project whose rule has made copies already."""

    @pytest.fixture
    def copied(self, riverside, make_person):
        """Copies on 31 January and 28 February, each with a sub-item. The next one is due in March."""
        rule, project, jo = riverside.rule, riverside.project, make_person("Jo Lind", riverside.project)
        for day in (date(2027, 1, 31), date(2027, 2, 28)):
            copy = Issue.objects.create(project=project, name="Homepage again", target_date=day)
            Issue.objects.create(project=project, name="Header again", parent=copy)
            IssueAssignee.objects.create(project=project, issue=copy, assignee=jo)
            RepeatedWorkItem.objects.create(rule=rule, date=day, issue=copy)
        IssueRelation.objects.create(
            project=project, issue=riverside.launch, related_issue=copy, relation_type="blocked_by"
        )
        RepeatRule.objects.update(next_date=date(2027, 3, 31))
        return rule

    def collect(self, riverside, parts=PARTS):
        return collect_content(riverside.project, parts=parts, start=START, roles=Roles({}))

    def test_a_rule_starts_where_it_started(self, copied, riverside):
        (row,) = self.collect(riverside)["repeating_work"]
        assert row["first"] == 27

    def test_a_new_rhythm_doesnt_move_the_start(self, copied, riverside):
        # Changing the rhythm counts from the next date on, but the work began in January
        RepeatRule.objects.update(starts_on=date(2027, 3, 31))
        assert self.collect(riverside)["repeating_work"][0]["first"] == 27

    def test_copies_come_back_by_themselves(self, copied, riverside):
        content = self.collect(riverside)
        assert set(_by_name(content["work_items"])) == {"Homepage", "Header", "Launch", "Orphan"}
        assert len(content["relations"]) == 1

    def test_without_the_rule_the_copies_are_work_like_any_other(self, copied, riverside):
        items = self.collect(riverside, [part for part in PARTS if part != "repeating_work"])["work_items"]
        assert [row["name"] for row in items].count("Homepage again") == 2
        # A rule that's over doesn't come along, so its copies do
        RepeatRule.objects.update(next_date=None)
        assert "Header again" in _by_name(self.collect(riverside)["work_items"])

    def test_a_copy_that_repeats_by_itself_stays(self, copied, riverside):
        copy = Issue.objects.filter(name="Homepage again").first()
        RepeatRule.objects.create(
            project=riverside.project, issue=copy, unit="day", starts_on=START, next_date=date(2027, 3, 31)
        )
        content = self.collect(riverside)
        assert [row["name"] for row in content["work_items"]].count("Homepage again") == 1
        assert len(content["repeating_work"]) == 2

    def test_the_counts_leave_the_copies_out(self, copied, riverside):
        data = describe_project(riverside.project)
        counts = {part["key"]: part["count"] for part in data["parts"]}
        assert (counts["work_items"], counts["sub_items"], counts["relations"]) == (3, 1, 1)
        # Someone who only has copies still gets a role, for when the rule stays behind
        assert "Jo Lind" in {row["name"] for row in data["people"]}


class TestArchivedProjects:
    def test_an_archived_project_keeps_its_work(self, riverside):
        before = describe_project(riverside.project)
        riverside.project.archived_at = timezone.now()
        riverside.project.save()
        assert describe_project(riverside.project) == before
        content = collect_content(riverside.project, parts=PARTS, start=START, roles=Roles({}))
        assert set(_by_name(content["work_items"])) == {"Homepage", "Header", "Launch", "Orphan"}
        assert content["repeating_work"] and content["relations"]


class TestDescribing:
    def test_what_there_is(self, riverside, django_assert_max_num_queries):
        with django_assert_max_num_queries(20):
            data = describe_project(riverside.project)
        assert (data["name"], data["start_date"]) == ("Riverside website", START)
        assert {part["key"]: part["count"] for part in data["parts"]} == {
            "states": 5, "labels": 3, "modules": 2, "work_items": 3, "sub_items": 1, "relations": 1,
            "pages": 1, "views": 1, "settings": 1, "repeating_work": 1, "milestones": 0,
        }  # fmt: skip
        assert [(row["name"], row["role"], row["work_items"]) for row in data["people"]] == [
            ("Maya Cole", "Designer", 2), ("Tess Hill", "", 0),
        ]  # fmt: skip

    def test_the_first_day(self, riverside, make_project):
        project = riverside.project
        project.start_date = None
        project.save()
        Issue.objects.filter(pk=riverside.header.id).update(target_date=date(2027, 1, 2))
        assert describe_project(project)["start_date"] == date(2027, 1, 2)
        empty = make_project("Empty", "EMP")
        assert describe_project(empty)["start_date"] == empty.created_at.date()

    def test_registered_parts_are_counted(self, riverside):
        with mock.patch.object(project_templates, "registered_parts", lambda: [NotesPart()]):
            assert {"key": "notes", "count": 1} in describe_project(riverside.project)["parts"]
