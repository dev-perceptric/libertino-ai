# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

# Fixtures come in by import and are used by name
# ruff: noqa: F401, F811

"""Repeating work: what appears on its day, and the endpoints around it."""

import json
from contextlib import contextmanager
from datetime import date, datetime, timedelta, timezone as tz
from threading import Barrier, Thread
from unittest import mock
from uuid import uuid4

import pytest
from django.db import connection
from django.utils import timezone


from plane.bgtasks.repeating_work_task import make_repeating_work
from plane.db.models import (
    ClientCompany,
    ClientCompanyProject,
    ClientWorkItem,
    FileAsset,
    Issue,
    IssueAssignee,
    IssueComment,
    IssueRelation,
    ProjectMember,
    RepeatedWorkItem,
    RepeatRule,
    State,
    TimeEntry,
    WorkspaceMember,
)
from plane.db.models.repeating_work import COPIES
from plane.tests.contract.app.project_template_fixtures import (
    client_for,
    make_person,
    make_project,
    other_ws,
    riverside,
    ws,
)
from plane.utils import repeating_work
from plane.utils.registry import CLOSE_CHECKS, load
from plane.utils.repeating_work import make_copy, run_rule

pytestmark = [pytest.mark.contract, pytest.mark.django_db]

CHECKLIST = (
    '<ul data-type="taskList"><li data-type="taskItem" data-checked="true"><label><input type="checkbox" checked>'
    "<span></span></label><div><p>Numbers</p></div></li></ul>"
)


@contextmanager
def at(*moment):
    """The clock at this moment, in UTC."""
    with mock.patch.object(timezone, "now", lambda: datetime(*moment, tzinfo=tz.utc)):
        yield


@pytest.fixture(autouse=True)
def told():
    """What people and other programs hear. Nothing is sent."""
    names = ("notify", "issue_activity", "model_activity", "copy_files")
    with mock.patch.multiple(repeating_work, **{name: mock.DEFAULT for name in names}) as mocks:
        yield mock.Mock(**mocks)


@pytest.fixture
def rule(riverside):
    """Every Monday, starting 4 January 2027."""
    rule = riverside.rule
    rule.unit, rule.weekdays, rule.month_day, rule.copies = "week", [0], None, list(COPIES)
    rule.starts_on = rule.next_date = date(2027, 1, 4)
    rule.created_by = riverside.project.project_lead
    rule.save()
    return rule


@pytest.fixture
def run(rule, django_capture_on_commit_callbacks):
    def run(*moment):
        with at(*moment), django_capture_on_commit_callbacks(execute=True):
            return run_rule(rule.id)

    return run


def dates(rule):
    return list(RepeatedWorkItem.objects.filter(rule=rule).order_by("date").values_list("date", flat=True))


def copies(rule):
    return [row.issue for row in RepeatedWorkItem.objects.filter(rule=rule).order_by("date")]


def finish(issue):
    Issue.objects.filter(pk=issue.pk).update(state=State.objects.get(project=issue.project, name="Done"))


class TestAppearing:
    def test_what_a_copy_looks_like(self, run, rule, riverside, ws):
        assert run(2027, 1, 11, 9) == 2
        item, original = copies(rule)[1], riverside.homepage
        assert (item.name, item.priority, item.estimate_point) == ("Homepage", "high", riverside.point)
        assert (item.start_date, item.target_date) == (date(2027, 1, 11), date(2027, 1, 14))
        assert item.state.name == "Todo" and item.sequence_id > original.sequence_id
        assert list(item.assignees.all()) == [riverside.maya]
        assert [label.name for label in item.labels.all()] == ["Copy"]
        assert item.issue_module.get().module == riverside.design
        assert item.created_by == ws.owner
        # A mention stays, because it's the same project
        assert str(riverside.maya.id) in item.description_html
        # Moved by a week too, and still under it
        sub = Issue.objects.get(parent=item)
        assert (sub.name, sub.start_date, sub.target_date) == ("Header", None, date(2027, 1, 16))
        for model in (IssueComment, TimeEntry, IssueRelation):
            assert not model.objects.filter(issue=item).exists()
        assert not IssueRelation.objects.filter(related_issue=item).exists() and item.issue_link.count() == 0

    def test_only_on_its_day_and_once(self, run, rule):
        assert run(2027, 1, 3, 12) == 0
        assert run(2027, 1, 4, 0, 5) == 1 and run(2027, 1, 4, 1, 5) == 0
        assert dates(rule) == [date(2027, 1, 4)]
        rule.refresh_from_db()
        assert rule.next_date == date(2027, 1, 11)

    def test_appears_although_the_last_one_is_open(self, run, rule):
        assert run(2027, 1, 4, 9) == 1 and run(2027, 1, 11, 9) == 1

    def test_waits_for_the_last_one_if_asked(self, run, rule, riverside):
        RepeatRule.objects.update(waits_for_last=True)
        assert run(2027, 1, 4, 9) == 0
        finish(riverside.homepage)
        assert run(2027, 1, 5, 9) == 1 and run(2027, 1, 11, 9) == 0
        assert dates(rule) == [date(2027, 1, 4)]
        finish(copies(rule)[0])
        assert run(2027, 1, 12, 9) == 1

    def test_a_late_finish_gives_one_copy(self, run, rule, riverside):
        RepeatRule.objects.update(waits_for_last=True)
        assert run(2027, 1, 20, 9) == 0
        finish(riverside.homepage)
        assert run(2027, 1, 20, 9) == 1
        rule.refresh_from_db()
        assert dates(rule) == [date(2027, 1, 18)] and rule.next_date == date(2027, 1, 25)

    def test_a_deleted_copy_doesnt_hold_up_the_next(self, run, rule, riverside):
        RepeatRule.objects.update(waits_for_last=True)
        finish(riverside.homepage)
        run(2027, 1, 4, 9)
        Issue.objects.filter(pk=copies(rule)[0].pk).delete()
        assert run(2027, 1, 11, 9) == 1

    def test_after_downtime_each_missed_one_appears_once(self, run, rule):
        assert run(2027, 1, 20, 9) == 3 and run(2027, 1, 20, 10) == 0
        assert dates(rule) == [date(2027, 1, 4), date(2027, 1, 11), date(2027, 1, 18)]

    def test_a_date_that_was_made_already(self, run, rule):
        RepeatedWorkItem.objects.create(rule=rule, date=date(2027, 1, 4))
        before = Issue.objects.count()
        assert make_copy(rule, date(2027, 1, 4)) is None
        assert run(2027, 1, 4, 9) == 0 and Issue.objects.count() == before
        rule.refresh_from_db()
        assert rule.next_date == date(2027, 1, 11)

    @pytest.mark.parametrize("zone, made", [("Pacific/Auckland", 1), ("America/New_York", 0), ("UTC", 0)])
    def test_the_projects_timezone_decides(self, rule, riverside, zone, made):
        riverside.project.timezone = zone
        riverside.project.save()
        # Monday in Auckland already, still Sunday in New York
        with at(2027, 1, 3, 11, 30):
            make_repeating_work()
        assert len(dates(rule)) == made

    def test_the_end_date(self, run, rule):
        RepeatRule.objects.update(ends_on=date(2027, 1, 12))
        assert run(2027, 2, 1, 9) == 2
        rule.refresh_from_db()
        assert rule.next_date is None and run(2027, 3, 1, 9) == 0


class TestCopying:
    @pytest.fixture
    def full(self, rule, riverside, ws):
        """The original with a checklist, an image and a file."""
        image = FileAsset.objects.create(
            workspace=ws, project=riverside.project, issue=riverside.homepage, asset=f"{ws.id}/x.png", size=1,
            is_uploaded=True, attributes={"name": "x.png"}, entity_type="ISSUE_DESCRIPTION",
        )  # fmt: skip
        html = f'<p>Read this</p><image-component src="{image.id}"></image-component>{CHECKLIST}'
        Issue.objects.filter(pk=riverside.homepage.id).update(description_html=html)
        return image

    def copy(self, run, rule, without=None):
        RepeatRule.objects.update(copies=[key for key in COPIES if key != without])
        run(2027, 1, 4, 9)
        return copies(rule)[0]

    def test_everything(self, run, rule, full, told):
        item = self.copy(run, rule)
        image = FileAsset.objects.get(issue=item, entity_type="ISSUE_DESCRIPTION")
        file = FileAsset.objects.get(issue=item, entity_type="ISSUE_ATTACHMENT")
        assert "Read this" in item.description_html and str(image.id) in item.description_html
        assert str(full.id) not in item.description_html and file.attributes["name"] == "brief.pdf"
        assert 'data-checked="false"' in item.description_html and "true" not in item.description_html
        (pairs,) = told.copy_files.delay.call_args.args
        assert {pair[2] for pair in pairs} == {str(image.id), str(file.id)}

    @pytest.mark.parametrize("key", COPIES)
    def test_each_switch(self, run, rule, full, key):
        item = self.copy(run, rule, without=key)
        assert {
            "text": "Read this" in item.description_html,
            "people": item.assignees.exists(),
            "sub_items": Issue.objects.filter(parent=item).exists(),
            "checklists": "Numbers" in item.description_html,
            "files": FileAsset.objects.filter(issue=item, entity_type="ISSUE_ATTACHMENT").exists(),
            "labels": item.labels.exists(),
        } == {row: row != key for row in COPIES}

    def test_sub_items_at_every_level(self, run, rule, riverside):
        Issue.objects.create(
            project=riverside.project, name="Logo", parent=riverside.header, start_date=date(2027, 1, 5)
        )
        item = self.copy(run, rule)
        header = Issue.objects.get(parent=item)
        logo = Issue.objects.get(parent=header)
        # The original started on the 4th, so nothing moves the first time
        assert (header.target_date, logo.name, logo.start_date) == (date(2027, 1, 9), "Logo", date(2027, 1, 5))

    def test_without_dates_nothing_gets_one(self, run, rule, riverside):
        Issue.objects.filter(pk=riverside.homepage.id).update(start_date=None, target_date=None)
        RepeatRule.objects.update(due_after=None)
        item = self.copy(run, rule)
        assert item.start_date is None and item.target_date is None

    def test_a_parent_and_a_module_that_are_gone(self, run, rule, riverside):
        parent = Issue.objects.create(project=riverside.project, name="Parent")
        Issue.objects.filter(pk=riverside.homepage.id).update(parent=parent)
        run(2027, 1, 4, 9)
        assert copies(rule)[0].parent == parent
        Issue.objects.filter(pk=parent.id).delete()
        riverside.design.archived_at = timezone.now()
        riverside.design.save()
        run(2027, 1, 11, 9)
        assert copies(rule)[1].parent is None and copies(rule)[1].issue_module.count() == 0


class TestPeople:
    def test_someone_who_left_is_dropped_and_the_lead_hears(self, run, rule, riverside, make_person, ws, told):
        jo = make_person("Jo Lind", riverside.project)
        IssueAssignee.objects.create(project=riverside.project, issue=riverside.homepage, assignee=jo)
        ProjectMember.objects.filter(member=riverside.maya).update(is_active=False)
        run(2027, 1, 4, 9)
        item = copies(rule)[0]
        assert list(item.assignees.all()) == [jo]
        assert told.notify.call_count == 1 and told.notify.call_args.args == ([ws.owner],)
        sent = told.notify.call_args.kwargs
        assert sent["text_key"] == "repeating_work.notify.left"
        assert sent["params"] == {"person": "Maya Cole", "work_item": "Homepage"}
        assert sent["url"] == f"/northside/browse/RIV-{item.sequence_id}/"

    def test_without_a_lead_the_projects_admins_hear(self, run, rule, riverside, make_person, ws, told):
        kim = make_person("Kim Moe", riverside.project, project_role=20)
        riverside.project.project_lead = None
        riverside.project.save()
        ProjectMember.objects.filter(member=riverside.maya).update(role=5)
        run(2027, 1, 4, 9)
        assert set(told.notify.call_args.args[0]) == {ws.owner, kim}

    def test_nobody_hears_when_everyone_is_there(self, run, told):
        run(2027, 1, 4, 9)
        assert not told.notify.called

    def test_assignees_hear_about_the_copy(self, run, rule, riverside, ws, told):
        run(2027, 1, 4, 9)
        item = copies(rule)[0]
        call = next(
            row.kwargs for row in told.issue_activity.delay.call_args_list if row.kwargs["issue_id"] == str(item.id)
        )
        assert json.loads(call["requested_data"]) == {
            "name": "Homepage", "assignee_ids": [str(riverside.maya.id)], "_source": "rule",
        }  # fmt: skip
        assert call["notification"] is True and call["actor_id"] == str(ws.owner.id)
        assert told.issue_activity.delay.call_count == told.model_activity.delay.call_count == 2

    def test_who_makes_it(self, run, rule, riverside, make_person, ws):
        jo = make_person("Jo Lind", riverside.project)
        RepeatRule.objects.update(created_by=jo)
        run(2027, 1, 4, 9)
        assert copies(rule)[0].created_by == jo
        # Gone: the lead. No lead: an admin of the project
        ProjectMember.objects.filter(member=jo).update(is_active=False)
        riverside.project.project_lead = riverside.maya
        riverside.project.save()
        run(2027, 1, 11, 9)
        assert copies(rule)[1].created_by == riverside.maya
        riverside.project.project_lead = None
        riverside.project.save()
        run(2027, 1, 18, 9)
        assert copies(rule)[2].created_by == ws.owner


class TestSharing:
    def test_a_client_who_sees_new_work_sees_the_copy(self, run, rule, riverside):
        run(2027, 1, 4, 9)
        item = copies(rule)[0]
        shared = ClientWorkItem.objects.filter(issue__in=[item, *Issue.objects.filter(parent=item)], is_shared=True)
        assert {row.company for row in shared} == {riverside.company} and shared.count() == 2

    def test_a_hidden_one_stays_hidden(self, run, rule, riverside):
        ClientWorkItem.objects.filter(issue=riverside.homepage).delete()
        ClientWorkItem.objects.create(
            issue=riverside.homepage, project=riverside.project, company=riverside.company, is_shared=False
        )
        run(2027, 1, 4, 9)
        item = copies(rule)[0]
        assert not ClientWorkItem.objects.filter(
            issue__in=[item, *Issue.objects.filter(parent=item)], is_shared=True
        ).exists()

    def test_with_two_clients_nobody_sees_it(self, run, rule, riverside, ws):
        second = ClientCompany.objects.create(workspace=ws, name="Bakery", shares_new_work=True)
        ClientCompanyProject.objects.create(company=second, project=riverside.project)
        run(2027, 1, 4, 9)
        assert not ClientWorkItem.objects.filter(issue=copies(rule)[0]).exists()


class TestStopping:
    def test_an_archived_original_keeps_repeating(self, run, rule, riverside):
        Issue.objects.filter(pk=riverside.homepage.id).update(archived_at=timezone.now())
        assert run(2027, 1, 4, 9) == 1
        assert copies(rule)[0].archived_at is None

    def test_a_deleted_original_stops(self, run, rule, riverside):
        riverside.homepage.delete()
        assert run(2027, 1, 4, 9) == 0
        with at(2027, 1, 4, 9):
            make_repeating_work()
        assert dates(rule) == []

    @pytest.mark.parametrize("field", ["archived_at", "deleted_at"])
    def test_a_closed_project_doesnt_repeat(self, run, rule, riverside, field):
        type(riverside.project).objects.filter(pk=riverside.project.pk).update(**{field: timezone.now()})
        assert run(2027, 1, 4, 9) == 0

    def test_a_paused_rule(self, run, rule):
        RepeatRule.objects.update(paused_at=timezone.now())
        assert run(2027, 1, 4, 9) == 0

    def test_one_broken_rule_doesnt_stop_the_others(self, rule, riverside):
        second = RepeatRule.objects.create(
            project=riverside.project, issue=riverside.launch, unit="day", starts_on=date(2027, 1, 4),
            next_date=date(2027, 1, 4),
        )  # fmt: skip
        real, before = make_copy, Issue.objects.count()

        def broken(row, day):
            copy = real(row, day)
            if row.id == rule.id:
                raise ValueError("No")
            return copy

        with at(2027, 1, 4, 9), mock.patch.object(repeating_work, "make_copy", broken):
            make_repeating_work()
        # The broken one left nothing, and is tried again
        assert dates(rule) == [] and dates(second) == [date(2027, 1, 4)] and Issue.objects.count() == before + 1
        with at(2027, 1, 4, 10):
            make_repeating_work()
        assert dates(rule) == [date(2027, 1, 4)]

    def test_closing_pauses(self, rule, riverside, ws, other_ws):
        (check,) = [row() for row in load(CLOSE_CHECKS)]
        assert check.key == "repeating_work" and check.blocks_delete is False
        assert check.count(riverside.project, ws.owner) == 1
        assert check.count(other_ws.project, ws.owner) == 0 and check.count(riverside.company, ws.owner) == 0
        assert check.url(riverside.project) == f"/northside/projects/{riverside.project.id}/overview"
        check.resolve(riverside.project, ws.owner)
        rule.refresh_from_db()
        assert rule.paused_at and check.count(riverside.project, ws.owner) == 0


@pytest.mark.django_db(transaction=True)
def test_two_workers_at_once_make_one_copy(rule):
    """Two workers with connections of their own, starting together."""
    start, made = Barrier(2), []

    def work():
        try:
            start.wait()
            made.append(run_rule(rule.id))
        finally:
            connection.close()

    with at(2027, 1, 4, 9):
        workers = [Thread(target=work) for _ in range(2)]
        [worker.start() for worker in workers]
        [worker.join() for worker in workers]
    assert sum(made) == 1 and len(made) == 2
    assert Issue.objects.filter(name="Homepage").count() == 2
