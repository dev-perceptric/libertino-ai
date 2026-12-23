# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

# Fixtures come in by import and are used by name
# ruff: noqa: F401, F811

"""The three templates every workspace starts with."""

from datetime import date
from pathlib import Path
from unittest import mock

import pytest
from django.utils import timezone

from plane.db.models import Issue, IssueRelation, Module, Project, ProjectTemplate, RepeatRule
from plane.tests.contract.app.project_template_fixtures import make_person, other_ws, ws
from plane.utils import project_template_build
from plane.utils.project_template_build import build_project
from plane.utils.project_template_starters import FOLDER, STARTERS, add_starters, starter_content, starter_text
from plane.utils.project_templates import collect_content

LOCALES = Path(__file__).parents[6] / "packages/i18n/src/locales"
LANGUAGES = sorted(
    row.name if row.is_dir() else row.stem for row in (LOCALES if LOCALES.exists() else FOLDER).iterdir()
)
COUNTS = {"website": 9, "monthly_content": 6, "brand_identity": 9}


def _texts(content):
    """Everything in a starter that someone reads."""
    rows = [*content["roles"], *content["modules"], *content["work_items"]]
    return [row["name"] for row in rows]


def _shape(content):
    """A starter without its texts."""
    return [
        [{key: value for key, value in row.items() if key not in ("name", "text")} for row in content[part]]
        for part in ("roles", "modules", "work_items", "relations", "repeating_work")
    ]


@pytest.mark.unit
class TestTexts:
    def test_there_are_22_languages(self):
        assert len(LANGUAGES) == 22

    @pytest.mark.parametrize("language", LANGUAGES)
    def test_every_language_has_every_text(self, language):
        for key in STARTERS:
            content, english = starter_content(key, language), starter_content(key, "en")
            assert _shape(content) == _shape(english)
            assert all(_texts(content)) and all(starter_text(key, language).values())
            if language != "en":
                assert _texts(content) != _texts(english)
                assert starter_text(key, language)["description"] != starter_text(key, "en")["description"]

    def test_an_unknown_language_is_english(self):
        assert starter_text("website", "../en")["name"] == starter_text("website", None)["name"] == "Website"

    def test_the_days_of_the_website(self):
        content = starter_content("website", "en")
        days = {row["name"]: (row["start"], row["due"]) for row in content["work_items"]}
        assert days["Kickoff call"] == (None, 0) and days["Sitemap"] == (2, 6) and days["Go live"] == (None, 44)
        assert [row["name"] for row in content["roles"]] == ["Project lead", "Designer", "Developer", "Copywriter"]
        launch = next(row for row in content["work_items"] if row["name"] == "Launch checklist")
        assert launch["text"].count('data-checked="false"') == 5 and "<p>Every link works</p>" in launch["text"]


@pytest.mark.contract
@pytest.mark.django_db
class TestStarting:
    @pytest.mark.parametrize("key", STARTERS)
    def test_a_starter_builds(self, key, ws):
        job = {
            "id": "7a4e3f0c-52f4-4c1f-a1cc-2f3a5d1c0001", "workspace_id": str(ws.id), "user_id": str(ws.owner.id),
            "name": "New one", "start": date(2035, 1, 1), "moves_weekends": True, "client_id": None, "team": {},
            "template_id": None, "project_id": None, "content": starter_content(key, "en"),
            "roles": {row["id"]: str(ws.owner.id) for row in starter_content(key, "en")["roles"]},
        }  # fmt: skip
        with (
            mock.patch.object(project_template_build, "announce_project"),
            mock.patch.object(project_template_build, "copy_files"),
        ):
            project = build_project(job, lambda done: None)
        top_level = Issue.objects.filter(project=project, parent__isnull=True)
        assert top_level.count() == COUNTS[key]
        assert Issue.objects.filter(project=project).exclude(assignees=ws.owner).count() == 0
        assert not Issue.objects.filter(project=project, target_date__week_day__in=[1, 7]).exists()
        assert project.project_lead == ws.owner and project.module_view
        # Every module has its span and its work
        for module in Module.objects.filter(project=project):
            assert module.start_date <= module.target_date and module.issue_module.exists()
        blocked = IssueRelation.objects.filter(project=project, relation_type="blocked_by")
        assert blocked.count() == (2 if key == "website" else 0)
        repeats = {rule.issue.name: rule.next_date for rule in RepeatRule.objects.filter(project=project)}
        assert repeats == (
            {"Content plan": date(2035, 2, 1), "Monthly report": date(2035, 2, 28)} if key == "monthly_content" else {}
        )

    def test_they_come_once(self, ws, other_ws, django_assert_num_queries):
        add_starters(ws)
        with django_assert_num_queries(1):
            add_starters(ws)
        rows = ProjectTemplate.objects.filter(workspace=ws)
        assert {row.starter for row in rows} == set(STARTERS) and rows.count() == 3
        assert all(row.content == {} and row.created_by is None and row.kind == "client" for row in rows)
        assert not ProjectTemplate.objects.filter(workspace=other_ws.workspace).exists()

    def test_an_archived_one_stays_away(self, ws):
        add_starters(ws)
        ProjectTemplate.objects.filter(starter="website").update(archived_at=timezone.now())
        add_starters(ws)
        assert ProjectTemplate.objects.filter(archived_at__isnull=True).count() == 2
        assert ProjectTemplate.objects.count() == 3
