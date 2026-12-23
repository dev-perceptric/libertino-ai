# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

# Fixtures come in by import and are used by name
# ruff: noqa: F401, F811

"""Building a project from a template: everything appears at once, or nothing does."""

import json
import time
from collections import Counter
from datetime import date, timedelta
from unittest import mock
from uuid import uuid4

import pytest
from django.utils import timezone

from plane.bgtasks import project_template_task
from plane.bgtasks.project_template_task import build_project_task, copy_files
from plane.db.models import (
    ClientCompany,
    ClientCompanyProject,
    ClientWorkItem,
    FileAsset,
    Intake,
    Issue,
    IssueRelation,
    IssueSubscriber,
    IssueView,
    Label,
    Module,
    ModuleIssue,
    Page,
    Project,
    ProjectMember,
    ProjectTemplate,
    RepeatRule,
    State,
)
from plane.tests.contract.app.project_template_fixtures import (
    START,
    make_person,
    make_project,
    other_ws,
    riverside,
    ws,
)
from plane.utils import project_template_build, project_template_jobs
from plane.utils.project_template_jobs import job_state, start_build
from plane.utils.project_templates import PARTS, Roles, TemplateError, TemplatePart, collect_content

pytestmark = [pytest.mark.contract, pytest.mark.django_db]

# A Monday, far enough away that no rule starts in the past
NEXT = date(2035, 1, 1)
COUNTED = (Project, Issue, State, Label, Module, Page, ProjectMember, FileAsset, ClientCompanyProject, RepeatRule)


@pytest.fixture(autouse=True)
def queue():
    """Nothing runs by itself: a test decides when the build does, and what comes after it is only noted."""
    after = ("copy_files", "announce_project")
    with mock.patch.object(build_project_task, "delay") as delay:
        with mock.patch.multiple(project_template_build, **{name: mock.DEFAULT for name in after}) as later:
            yield mock.Mock(build=delay, **later)


@pytest.fixture
def content(riverside):
    roles = Roles({riverside.maya.id: "Designer"})
    return collect_content(riverside.project, parts=PARTS, start=START, roles=roles)


@pytest.fixture
def start(ws, content):
    def start(name="Lakeside", **kwargs):
        kwargs = {"content": content, "workspace": ws, "user": ws.owner, "start": NEXT, "roles": {}, **kwargs}
        return start_build(name=name, **kwargs)

    return start


@pytest.fixture
def run(ws, django_capture_on_commit_callbacks):
    def run(job_id, user=None):
        with django_capture_on_commit_callbacks(execute=True):
            build_project_task(str(ws.id), str((user or ws.owner).id), job_id)
        return Project.objects.filter(pk=job_id).first()

    return run


@pytest.fixture
def build(start, run):
    def build(*args, user=None, **kwargs):
        project = run(start(*args, **({"user": user} if user else {}), **kwargs), user)
        assert project is not None
        return project

    return build


def _issue(project, name):
    return Issue.objects.get(project=project, name=name)


def _days(content, **days):
    for row in content["work_items"]:
        if row["name"] in days:
            row["due"] = days[row["name"]]
    return content


class TestBuilding:
    def test_everything_appears_with_real_dates_and_people(self, build, make_person, ws, content):
        jo = make_person("Jo Lind")
        project = build(roles={"r1": str(jo.id)})
        assert (project.name, project.identifier, project.created_by) == ("Lakeside", "LAKES", ws.owner)
        assert (project.start_date, project.target_date) == (NEXT, date(2035, 1, 31))
        assert project.description == "Their new website" and project.is_time_tracking_enabled
        assert project.guest_view_all_features is False and project.archive_in == 3

        item, sub = _issue(project, "Homepage"), _issue(project, "Header")
        assert (item.start_date, item.target_date) == (NEXT, date(2035, 1, 11))
        assert list(item.assignees.all()) == [jo] and item.priority == "high" and item.created_by == ws.owner
        assert item.description_html == "<p>Ask @Designer</p>" and item.description_stripped == "Ask @Designer"
        assert sub.parent == item and sorted(
            Issue.objects.filter(project=project).values_list("sequence_id", flat=True)
        ) == [1, 2, 3, 4]
        assert IssueRelation.objects.get(project=project).related_issue == item
        assert [label.name for label in item.labels.all()] == ["Copy"]
        assert Label.objects.get(project=project, name="Copy").parent == Label.objects.get(project=project, name="Web")
        assert item.issue_link.get().url == "https://example.com/board"
        assert item.estimate_point.value == "3" and project.estimate == item.estimate_point.estimate
        assert item.estimate_point.project_id == project.id

        design = Module.objects.get(project=project, name="Design")
        assert design.lead == jo and list(design.members.all()) == [jo]
        assert ModuleIssue.objects.get(module=design).issue == item
        assert list(Module.objects.filter(project=project).order_by("sort_order").values_list("name", flat=True)) == [
            row["name"] for row in content["modules"]
        ]
        page = Page.objects.get(projects=project)
        assert (page.name, page.owned_by, page.access) == ("Plan", ws.owner, 0)

        states = State.all_state_objects.filter(project=project)
        assert Counter(states.values_list("group", flat=True)) == {
            group: 1 for group in ("backlog", "unstarted", "started", "completed", "cancelled", "triage")
        }
        assert [state.name for state in states.filter(default=True)] == ["Todo"]
        view = IssueView.objects.get(project=project)
        todo, done = (states.get(name=name).id for name in ("Todo", "Done"))
        assert view.rich_filters["and"][0] == {"state_id__in": f"{todo},{done}"} and view.access == 1

        rule = RepeatRule.objects.get(project=project)
        assert (rule.issue, rule.starts_on, rule.next_date) == (item, date(2035, 1, 31), date(2035, 1, 31))
        assert (rule.copies, rule.due_after, rule.created_by) == (["text", "people"], 3, ws.owner)
        assert dict(ProjectMember.objects.filter(project=project).values_list("member", "role")) == {
            ws.owner.id: 20,
            jo.id: 15,
        }

    def test_an_empty_role_leaves_work_unassigned(self, build, ws):
        project = build(roles={"r1": None})
        assert project.default_assignee is None and _issue(project, "Homepage").assignees.count() == 0
        assert ProjectMember.objects.get(project=project).member == ws.owner

    def test_the_lead_runs_the_project(self, build, riverside, ws, make_person):
        roles = Roles({ws.owner.id: "Project lead"})
        content = collect_content(riverside.project, parts=PARTS, start=START, roles=roles)
        jo = make_person("Jo Lind")
        project = build(content=content, roles={"r1": str(jo.id)})
        assert project.project_lead == jo
        assert ProjectMember.objects.get(project=project, member=jo).role == 20

    def test_a_weekend_becomes_monday(self, build, content):
        _days(content, Homepage=5, Launch=6)
        project = build(content=content)
        assert _issue(project, "Homepage").target_date == _issue(project, "Launch").target_date == date(2035, 1, 8)

    def test_unless_the_template_says_no(self, build, content):
        project = build(content=_days(content, Homepage=5), moves_weekends=False)
        assert _issue(project, "Homepage").target_date == date(2035, 1, 6)

    def test_only_work_items(self, build, riverside):
        content = collect_content(riverside.project, parts=("work_items",), start=START, roles=Roles({}))
        project = build(content=content)
        states = State.objects.filter(project=project)
        assert states.count() == 5 and _issue(project, "Homepage").state == states.get(default=True)
        # Its own icon stayed behind with the settings
        assert project.logo_props["icon"]["name"] == "work"

    def test_what_a_part_needs_is_switched_on(self, build, riverside):
        content = collect_content(riverside.project, parts=("modules", "views"), start=START, roles=Roles({}))
        project = build(content=content)
        assert project.module_view and project.issue_views_view

    def test_intake_comes_ready(self, build, content):
        content["settings"]["intake_view"] = True
        project = build(content=content)
        assert project.intake_view and Intake.objects.filter(project=project, is_default=True).count() == 1

    def test_the_first_free_key(self, build, make_project):
        make_project("Lakes", "LAKES")
        assert build().identifier == "LAKES2"
        assert build(name="Åre 2").identifier == "ARE2" and build(name="東京").identifier == "PROJ"

    def test_rules_never_start_in_the_past(self, build, content):
        today = timezone.now().date()
        project = build(content=content, start=today - timedelta(days=400))
        rule = RepeatRule.objects.get(project=project)
        assert rule.starts_on < today <= rule.next_date

    def test_a_rule_that_is_over_stays_away(self, build, content):
        content["repeating_work"][0]["lasts"] = 60
        project = build(content=content, start=timezone.now().date() - timedelta(days=400))
        assert not RepeatRule.objects.filter(project=project).exists()

    def test_embedded_work_items_point_at_the_copies(self, build, riverside):
        # The first one shows the second, which is made later
        html = f'<issue-embed-component entity_identifier="{riverside.launch.id}"></issue-embed-component>'
        Issue.objects.filter(pk=riverside.homepage.id).update(description_html=html)
        content = collect_content(riverside.project, parts=PARTS, start=START, roles=Roles({}))
        project = build(content=content)
        assert f'"{_issue(project, "Launch").id}"' in _issue(project, "Homepage").description_html

    def test_registered_parts_are_made(self, build, content):
        made = mock.Mock()

        class Notes(TemplatePart):
            key = "notes"

            def create(self, project, items, ids, start, actor):
                made(project.name, items, len(ids), self.day(start, items[0]["day"]), actor)

        content["parts"] = {"notes": [{"day": 5}], "gone": [{"day": 1}]}
        with mock.patch.object(project_template_build, "registered_parts", lambda: [Notes()]):
            project = build(content=content)
        ((name, items, ids, day, actor), _) = made.call_args
        assert (name, items, day, actor) == ("Lakeside", [{"day": 5}], date(2035, 1, 8), project.created_by)
        assert ids > 4


class TestClients:
    @pytest.fixture
    def company(self, ws):
        return ClientCompany.objects.create(workspace=ws, name="Bakery", shares_new_work=True)

    def test_new_work_is_shared_like_any_other(self, build, company):
        project = build(client_id=company.id)
        assert ClientCompanyProject.objects.get(project=project).company == company
        shared = ClientWorkItem.objects.filter(project=project, is_shared=True)
        assert shared.count() == 4 and {row.company_id for row in shared} == {company.id}
        company.refresh_from_db()
        assert company.request_project == project and project.intake_view

    def test_a_client_who_sees_only_picked_work(self, build, company, make_project):
        company.shares_new_work, company.request_project = False, make_project("First", "FST")
        company.save()
        project = build(client_id=company.id)
        assert not ClientWorkItem.objects.filter(project=project).exists()
        company.refresh_from_db()
        assert company.request_project.name == "First"

    def test_the_first_client_never_comes_along(self, build, riverside):
        project = build()
        assert not ClientCompanyProject.objects.filter(project=project).exists()
        assert not ClientWorkItem.objects.filter(project=project).exists()

    def test_another_workspaces_client(self, start, other_ws):
        with pytest.raises(ClientCompany.DoesNotExist):
            start(client_id=other_ws.company.id)


class TestImages:
    def test_images_get_their_own_files(self, build, riverside, ws, queue, make_project):
        def asset(project):
            return FileAsset.objects.create(
                workspace=ws, project=project, asset=f"{ws.id}/x.png", size=1, is_uploaded=True,
                attributes={"name": "x.png"}, entity_type="ISSUE_DESCRIPTION",
            )  # fmt: skip

        ours, theirs = asset(riverside.project), asset(make_project("Secret", "SEC"))
        html = "".join(f'<image-component src="{row.id}"></image-component>' for row in (ours, theirs))
        Issue.objects.filter(pk=riverside.homepage.id).update(description_html=html)
        Page.objects.filter(name="Plan").update(description_html=html)
        content = collect_content(riverside.project, parts=PARTS, start=START, roles=Roles({}))
        project = build(content=content, project_id=riverside.project.id)

        item, page = _issue(project, "Homepage"), Page.objects.get(projects=project)
        on_item, on_page = FileAsset.objects.get(issue=item), FileAsset.objects.get(page=page)
        assert (on_item.entity_type, on_page.entity_type) == ("ISSUE_DESCRIPTION", "PAGE_DESCRIPTION")
        assert on_item.project_id == on_page.project_id == project.id and on_item.created_by == ws.owner
        assert str(on_item.id) in item.description_html and str(on_page.id) in page.description_html
        for text in (item.description_html, page.description_html):
            assert str(ours.id) not in text and str(theirs.id) not in text
        (pairs,) = queue.copy_files.delay.call_args.args
        assert sorted(pairs) == sorted((ours.asset.name, row.asset.name, str(row.id)) for row in (on_item, on_page))

    def test_a_template_brings_its_own(self, build, content, ws, queue):
        def asset(template):
            return FileAsset.objects.create(
                workspace=ws, asset=f"{ws.id}/y.png", size=1, attributes={"name": "y.png"},
                entity_type="PRIVATE_PROJECT_TEMPLATE", entity_identifier=str(template.id),
            )  # fmt: skip

        mine, other = (ProjectTemplate.objects.create(workspace=ws, name=name) for name in "ab")
        ours, theirs = asset(mine), asset(other)
        content["work_items"][0]["text"] = "".join(
            f'<image-component src="{row.id}"></image-component>' for row in (ours, theirs)
        )
        project = build(content=content, template_id=mine.id)
        copy = FileAsset.objects.get(project=project)
        assert copy.entity_type == "ISSUE_DESCRIPTION"
        assert queue.copy_files.delay.call_args.args == ([(ours.asset.name, copy.asset.name, str(copy.id))],)


class TestStarting:
    @pytest.mark.parametrize(
        "name, error",
        [
            ("  ", "Give the project a name."),
            ("Smith & Sons", "Project names can't have characters like & or %. Try it without them."),
            ("Riverside website", "There's already a project called Riverside website. Pick another name."),
            ("x" * 256, "Keep the name under 255 characters."),
        ],
    )
    def test_names(self, start, riverside, queue, name, error):
        with pytest.raises(TemplateError) as raised:
            start(name)
        assert raised.value.payload == {"error": error, "field": "name"} and not queue.build.called

    def test_a_name_from_another_workspace_is_free(self, build, other_ws):
        assert build("Theirs").name == "Theirs"

    def test_people_have_to_be_on_the_team(self, start, make_person, other_ws):
        guest, left = make_person("Gina Wolf", role=5), make_person("Lee Past", is_active=False)
        for user in (guest, left, other_ws.owner, mock.Mock(id=uuid4())):
            with pytest.raises(TemplateError) as raised:
                start(roles={"r1": str(user.id)})
            assert raised.value.payload == {
                "error": "Someone you picked isn't on the team anymore. Pick another person.",
                "field": "roles",
            }


class TestJobs:
    def test_a_job_from_start_to_end(self, start, run, ws, queue):
        job_id = start()
        queue.build.assert_called_once_with(str(ws.id), str(ws.owner.id), job_id)
        waiting = job_state(job_id, workspace=ws, user=ws.owner)
        assert (waiting["state"], waiting["done"], waiting["project_id"]) == ("waiting", 0, None)
        run(job_id)
        done = job_state(job_id, workspace=ws, user=ws.owner)
        assert done == {
            "id": job_id, "state": "done", "done": done["total"], "total": waiting["total"],
            "project_id": job_id, "error": None, "field": None,
        }  # fmt: skip

    def test_progress_goes_up(self, start, run, content, ws):
        for number in range(25):
            content["work_items"].append({**content["work_items"][0], "id": f"extra{number}", "name": f"{number}"})
        job_id, seen, write = start(), [], project_template_jobs.BuildJob.write

        def note(job, state, **fields):
            seen.append((state, fields.get("done")))
            return write(job, state, **fields)

        with mock.patch.object(project_template_jobs.BuildJob, "write", note):
            run(job_id)
        total = job_state(job_id, workspace=ws, user=ws.owner)["total"]
        steps = [done for state, done in seen if state == "working" and done]
        assert steps == sorted(steps) and len(steps) > 3 and steps[-1] <= total
        assert seen[-1] == ("done", total)

    def test_done_even_if_the_cache_forgot(self, build, ws):
        project = build()
        project_template_jobs.cache.clear()
        state = job_state(str(project.id), workspace=ws, user=ws.owner)
        assert (state["state"], state["project_id"]) == ("done", str(project.id))

    def test_someone_elses_job_is_not_found(self, start, run, ws, make_person, other_ws):
        omar, job_id = make_person(), start()
        for _ in range(2):
            assert job_state(job_id, workspace=ws, user=omar) is None
            assert job_state(job_id, workspace=other_ws.workspace, user=ws.owner) is None
            run(job_id)
        assert job_state(str(uuid4()), workspace=ws, user=ws.owner) is None

    def test_nothing_is_left_when_it_fails(self, start, run, content, ws, queue):
        class Broken(TemplatePart):
            key = "broken"

            def create(self, *args):
                raise ValueError("No")

        content["parts"] = {"broken": [{}]}
        before = {model: model.objects.count() for model in COUNTED}
        job_id = start(content=content)
        with mock.patch.object(project_template_build, "registered_parts", lambda: [Broken()]):
            assert run(job_id) is None
        assert {model: model.objects.count() for model in COUNTED} == before
        state = job_state(job_id, workspace=ws, user=ws.owner)
        assert state["state"] == "failed" and state["project_id"] is None
        assert state["error"] == "Something went wrong on our side. Try again in a moment."
        assert not queue.announce_project.delay.called and not queue.copy_files.delay.called

    def test_the_name_was_taken_meanwhile(self, start, run, ws, make_project):
        job_id = start()
        make_project("Lakeside", "LKS")
        assert run(job_id) is None
        state = job_state(job_id, workspace=ws, user=ws.owner)
        assert state["error"] == "There's already a project called Lakeside. Pick another name."
        assert state["field"] == "name"

    def test_the_client_was_removed_meanwhile(self, start, run, ws):
        company = ClientCompany.objects.create(workspace=ws, name="Bakery")
        job_id = start(client_id=str(company.id))
        company.delete()
        assert run(job_id) is None
        state = job_state(job_id, workspace=ws, user=ws.owner)
        assert state["error"] == "The client you picked isn't there anymore. Pick another one."
        assert state["field"] == "client_id"

    def test_running_twice_makes_one_project(self, start, run, ws):
        job_id = start()
        assert run(job_id) == run(job_id)
        assert Project.objects.filter(name="Lakeside").count() == 1
        assert job_state(job_id, workspace=ws, user=ws.owner)["state"] == "done"

    @pytest.mark.parametrize("seconds, state", [(599, "waiting"), (601, "failed")])
    def test_a_slow_queue(self, start, run, ws, seconds, state):
        job_id = start()
        with mock.patch.object(project_template_jobs, "now", lambda: time.time() + seconds):
            assert job_state(job_id, workspace=ws, user=ws.owner)["state"] == state
        # Once someone read that it failed, it never turns up
        assert (run(job_id) is None) == (state == "failed")

    @pytest.mark.parametrize("seconds, state", [(119, "working"), (121, "failed")])
    def test_a_stuck_job(self, start, run, ws, seconds, state):
        job_id = start()

        read = []

        def stall(*args):
            # The person's screen asks from outside, where the project isn't there yet
            with (
                mock.patch.object(project_template_jobs, "now", lambda: time.time() + seconds),
                mock.patch.object(project_template_jobs, "Project") as outside,
            ):
                outside.objects.filter.return_value.exists.return_value = False
                read.append(job_state(job_id, workspace=ws, user=ws.owner)["state"])

        with mock.patch.object(project_template_build, "_make_views", stall):
            assert (run(job_id) is None) == (state == "failed")
        assert read == [state]
        assert job_state(job_id, workspace=ws, user=ws.owner)["state"] == ("done" if state == "working" else "failed")

    def test_a_worker_that_died_while_saving(self, start, ws):
        job_id = start()
        job = project_template_jobs.BuildJob(ws.id, ws.owner.id, job_id)
        job.claim(), job.finish()
        assert job_state(job_id, workspace=ws, user=ws.owner)["state"] == "working"
        with mock.patch.object(project_template_jobs, "now", lambda: time.time() + 121):
            assert job_state(job_id, workspace=ws, user=ws.owner)["state"] == "failed"

    def test_two_hundred_in_under_ten_seconds(self, build, content, ws, make_person):
        designer = make_person("Jo Lind")
        base = {**content["work_items"][0], "roles": ["r1"]}
        items = [{**base, "id": f"i{n}", "name": f"Item {n}", "parent": None} for n in range(100)]
        items += [{**base, "id": f"s{n}", "name": f"Sub {n}", "parent": f"i{n}"} for n in range(100)]
        content.update(
            work_items=items,
            relations=[{"item": f"i{n}", "other": f"s{(n + 1) % 100}", "type": "blocked_by"} for n in range(100)],
            repeating_work=[],
        )
        company = ClientCompany.objects.create(workspace=ws, name="Bakery", shares_new_work=True)
        started = time.monotonic()
        project = build(content=content, roles={"r1": str(designer.id)}, client_id=company.id)
        seconds = time.monotonic() - started
        print(f"200 work items: {seconds:.1f} s")
        assert Issue.objects.filter(project=project, parent__isnull=False).count() == 100
        assert IssueRelation.objects.filter(project=project).count() == 100
        assert ClientWorkItem.objects.filter(project=project).count() == 200
        assert seconds < 10


class TestAfterwards:
    def test_one_message_per_person(self, build, ws, make_person, content):
        for row in content["work_items"]:
            row["roles"] = ["r1"]
        jo = make_person("Jo Lind")
        project = build(roles={"r1": str(jo.id)}, content=content)
        with (
            mock.patch.object(project_template_task, "notify") as notify,
            mock.patch.object(project_template_task, "issue_activity") as activity,
            mock.patch.object(project_template_task, "model_activity") as webhook,
        ):
            project_template_task.announce_project(str(project.id), str(ws.owner.id), "template")
        assert notify.call_count == 1
        assert notify.call_args.args == ([jo],)
        sent = notify.call_args.kwargs
        assert sent["text_key"] == "project_templates.notify.added"
        assert sent["params"] == {"project": "Lakeside", "count": 4} and sent["actor"] == ws.owner
        assert sent["url"] == f"/northside/projects/{project.id}/issues"
        calls = [call.kwargs for call in activity.delay.call_args_list]
        assert len(calls) == 4 and all(call["notification"] is False for call in calls)
        assert {json.loads(call["requested_data"])["_source"] for call in calls} == {"template"}
        assert Counter(call.kwargs["model_name"] for call in webhook.delay.call_args_list) == {"project": 1, "issue": 4}
        assert IssueSubscriber.objects.filter(project=project, subscriber=jo).count() == 4

    def test_your_own_work_is_no_news(self, build, ws):
        project = build(roles={"r1": str(ws.owner.id)})
        with mock.patch.object(project_template_task, "notify") as notify:
            project_template_task.announce_project(str(project.id), str(ws.owner.id), "template")
        assert not notify.called

    def test_files_that_arrive_late(self, ws):
        rows = [FileAsset.objects.create(workspace=ws, asset=f"new-{n}", size=1) for n in range(2)]
        pairs = [(f"old-{n}", row.asset.name, str(row.id)) for n, row in enumerate(rows)]
        tries = Counter()

        def copy(old, new):
            tries[old] += 1
            # One is there at once, the other the third time. The storage can also be away
            if old == "old-1" and tries[old] == 1:
                raise ConnectionError
            return {"ok": True} if old == "old-0" or tries[old] == 3 else None

        with mock.patch.object(project_template_task, "S3Storage") as storage:
            storage.return_value.copy_object.side_effect = copy
            copy_files.apply(args=[pairs])
        assert tries == {"old-0": 1, "old-1": 3}
        assert all(FileAsset.objects.filter(pk__in=[row.pk for row in rows]).values_list("is_uploaded", flat=True))

    def test_a_file_that_never_arrives(self, ws):
        row = FileAsset.objects.create(workspace=ws, asset="new", size=1)
        with mock.patch.object(project_template_task, "S3Storage") as storage:
            storage.return_value.copy_object.return_value = None
            copy_files.apply(args=[[("old", "new", str(row.id))]])
        assert storage.return_value.copy_object.call_count == 4
        row.refresh_from_db()
        assert row.is_uploaded is False
