# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

# Fixtures come in by import and are used by name
# ruff: noqa: F401, F811

"""Repeating work: what appears on its day, and the endpoints around it."""

import json
from contextlib import contextmanager
from datetime import (
    date,
    datetime,
    timedelta,
    timezone as tz,
)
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
    ClientContact,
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
from plane.tests.factories import UserFactory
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
    rule.save()
    RepeatRule.objects.update(created_by=riverside.project.project_lead)
    rule.refresh_from_db()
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
    """A copy shows to a client only if they see the original."""

    @pytest.fixture
    def share(self, riverside):
        """Note what a client may see of the originals. Work that was there before the client has no note."""

        def share(issue, company=None, is_shared=True):
            ClientWorkItem.objects.update_or_create(
                issue=issue,
                defaults={
                    "project": riverside.project, "company": company or riverside.company, "is_shared": is_shared,
                },
            )  # fmt: skip

        return share

    @pytest.fixture
    def seen(self, run, rule, riverside):
        """What the client sees in the portal after the rule ran."""

        def seen(user=None):
            assert run(2027, 1, 4, 9) == 1
            rows = client_for(user or riverside.contact).get("/api/portal/northside/items/").data
            rows = rows["results"] if isinstance(rows, dict) else rows
            # Told apart from the originals by their number
            first = copies(rule)[0].sequence_id
            return sorted(
                name
                for name, number in Issue.objects.filter(client_items__in=[row["id"] for row in rows]).values_list(
                    "name", "sequence_id"
                )
                if number >= first
            )

        return seen

    def test_a_client_who_sees_the_work_sees_the_copy(self, seen, share, riverside):
        share(riverside.homepage), share(riverside.header)
        assert seen() == ["Header", "Homepage"]

    def test_a_hidden_one_stays_hidden(self, seen, share, riverside):
        share(riverside.homepage, is_shared=False), share(riverside.header, is_shared=False)
        assert seen() == []

    def test_work_from_before_the_client_stays_hidden(self, seen, riverside):
        assert not ClientWorkItem.objects.filter(issue=riverside.homepage).exists()
        assert seen() == [] and not ClientWorkItem.objects.filter(is_shared=True).exists()

    def test_a_sub_item_nobody_shared(self, seen, share, riverside):
        share(riverside.homepage)
        assert seen() == ["Homepage"]

    def test_the_next_client_doesnt_see_the_last_ones_work(self, seen, share, riverside, ws):
        share(riverside.homepage), share(riverside.header)
        ClientCompanyProject.objects.filter(project=riverside.project).delete()
        bakery = ClientCompany.objects.create(workspace=ws, name="Bakery", shares_new_work=True)
        ClientCompanyProject.objects.create(company=bakery, project=riverside.project)
        contact = UserFactory(first_name="Bo", last_name="Baker")
        ClientContact.objects.create(company=bakery, email=contact.email, user=contact, invited_at=timezone.now())
        assert seen(contact) == [] and not ClientWorkItem.objects.filter(company=bakery, is_shared=True).exists()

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
        (check,) = [row() for row in load(CLOSE_CHECKS) if row.key == "repeating_work"]
        assert check.blocks_delete is False
        assert check.count(riverside.project, ws.owner) == 1
        assert check.count(other_ws.project, ws.owner) == 0 and check.count(riverside.company, ws.owner) == 0
        assert check.url(riverside.project) == f"/northside/projects/{riverside.project.id}/overview"
        check.resolve(riverside.project, ws.owner)
        rule.refresh_from_db()
        assert rule.paused_at and check.count(riverside.project, ws.owner) == 0


class TestRestoring:
    """An archived project makes nothing, and what passed meanwhile is skipped."""

    @pytest.fixture(params=["app", "public"])
    def path(self, request, riverside):
        base = {"app": "/api/workspaces", "public": "/api/v1/workspaces"}[request.param]
        return f"{base}/northside/projects/{riverside.project.id}/archive/"

    @pytest.fixture
    def archived(self, path, riverside, ws):
        """Archive the project on 6 January and restore it on 5 April."""

        def archived():
            client = client_for(ws.owner)
            with at(2027, 1, 6, 12):
                assert client.post(path).status_code in (200, 204)
            with at(2027, 4, 5, 12):
                assert client.delete(path).status_code == 204
            rows = RepeatRule.objects.filter(project=riverside.project)
            return {row.issue.name: row.next_date for row in rows}

        return archived

    def test_what_passed_is_skipped(self, archived, run, rule):
        RepeatRule.objects.update(unit="day", weekdays=[])
        assert run(2027, 1, 6, 9) == 3
        assert archived() == {"Homepage": date(2027, 4, 5)}
        assert run(2027, 4, 5, 13) == 1 and run(2027, 4, 5, 14) == 0

    def test_the_rhythm_goes_on(self, archived, run, rule):
        RepeatRule.objects.update(every=2)
        assert run(2027, 1, 6, 9) == 1
        # Every other Monday from 4 January
        assert archived() == {"Homepage": date(2027, 4, 12)}
        rule.refresh_from_db()
        assert rule.starts_on == date(2027, 1, 4)

    def test_a_paused_rule_stays_as_it_is(self, archived, rule):
        RepeatRule.objects.update(paused_at=timezone.now())
        assert archived() == {"Homepage": date(2027, 1, 4)}

    def test_what_was_waiting_still_waits(self, archived, run, rule, riverside):
        RepeatRule.objects.update(waits_for_last=True)
        assert run(2027, 1, 6, 9) == 0
        assert archived() == {"Homepage": date(2027, 1, 4)}
        assert run(2027, 4, 5, 13) == 0
        finish(riverside.homepage)
        assert run(2027, 4, 5, 14) == 1 and dates(rule) == [date(2027, 4, 5)]

    def test_a_rule_that_ended_meanwhile(self, archived, rule):
        RepeatRule.objects.update(ends_on=date(2027, 2, 1))
        assert archived() == {"Homepage": None}

    def test_restoring_twice_skips_nothing(self, path, run, rule, ws):
        with at(2027, 1, 12, 12):
            assert client_for(ws.owner).delete(path).status_code == 204
        assert run(2027, 1, 12, 13) == 2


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


BASE = "/api/workspaces/northside/projects"
ELSEWHERE = "/api/workspaces/elsewhere/projects"
WRONG = "Something in this rule isn't right. Check it and try again."


class TestEndpoints:
    @pytest.fixture(autouse=True)
    def now(self):
        """A Sunday, the day before the project starts."""
        with at(2027, 1, 3, 12):
            yield

    @pytest.fixture
    def url(self, riverside):
        return f"{BASE}/{riverside.project.id}/repeat-rules/"

    @pytest.fixture
    def admin(self, ws):
        return client_for(ws.owner)

    @pytest.fixture
    def add(self, admin, url, riverside):
        def add(client=None, **body):
            body = {"work_item": str(riverside.launch.id), "unit": "day", "next_date": "2027-01-04", **body}
            return (client or admin).post(url, body, format="json")

        return add

    def test_the_list(self, admin, url, rule, riverside, run, django_assert_max_num_queries):
        run(2027, 1, 4, 9)
        with django_assert_max_num_queries(12):
            data = admin.get(url).data
        (copy,) = copies(rule)
        assert data == {
            "total": 1,
            "results": [
                {
                    "id": str(rule.id),
                    "name": "Homepage",
                    "work_item": {
                        "id": str(riverside.homepage.id),
                        "name": "Homepage",
                        "sequence_id": riverside.homepage.sequence_id,
                        "archived": False,
                    },
                    "unit": "week",
                    "every": 1,
                    "weekdays": [0],
                    "month_day": None,
                    "next_date": date(2027, 1, 11),
                    "ends_on": None,
                    "state": "running",
                    "waits_for_last": False,
                    "copies": list(COPIES),
                    "due_after": 3,
                    "last": {"id": str(copy.id), "date": date(2027, 1, 4), "sequence_id": copy.sequence_id},
                    "created_by": "Tess Hill",
                }
            ],
        }

    def test_order_states_and_pages(self, admin, url, rule, riverside, run):
        def more(name, **fields):
            issue = Issue.objects.create(project=riverside.project, name=name)
            fields = {"unit": "day", "starts_on": date(2027, 1, 4), "next_date": date(2027, 1, 4), **fields}
            return RepeatRule.objects.create(project=riverside.project, issue=issue, **fields)

        run(2027, 1, 4, 9)
        more("Paused", paused_at=timezone.now()), more("Ended", next_date=None), more("Later", next_date="2027-03-01")
        gone = more("Gone")
        # Its last copy still tells what it was
        RepeatedWorkItem.objects.create(rule=gone, date=date(2027, 1, 3), issue=copies(rule)[0])
        gone.issue.delete()
        rows = admin.get(url).data["results"]
        assert [(row["name"], row["state"]) for row in rows] == [
            ("Homepage", "running"), ("Later", "running"), ("Paused", "paused"), ("Homepage", "stopped"),
            ("Ended", "ended"),
        ]  # fmt: skip
        assert rows[3]["work_item"] is None
        pages = [admin.get(url, {"limit": 2, "offset": offset}).data for offset in (0, 2, 4)]
        assert [row["id"] for page in pages for row in page["results"]] == [row["id"] for row in rows]
        assert {page["total"] for page in pages} == {5} and admin.get(url, {"limit": 500}).status_code == 400

    def test_one_work_item(self, admin, url, rule, riverside, other_ws):
        assert admin.get(url, {"work_item": str(riverside.homepage.id)}).data["total"] == 1
        assert admin.get(url, {"work_item": str(riverside.launch.id)}).data["total"] == 0
        assert admin.get(url, {"work_item": str(other_ws.issue.id)}).data["total"] == 0
        assert admin.get(url, {"work_item": "x"}).status_code == 400

    def test_a_copy_knows_its_original(self, admin, url, rule, riverside, run, other_ws):
        run(2027, 1, 4, 9)
        (copy,) = copies(rule)
        homepage = riverside.homepage
        original = {"id": str(homepage.id), "name": "Homepage", "sequence_id": homepage.sequence_id}
        assert admin.get(url, {"work_item": str(copy.id)}).data == {"results": [], "total": 0, "made_from": original}
        for issue in (homepage, riverside.launch, other_ws.issue):
            assert admin.get(url, {"work_item": str(issue.id)}).data["made_from"] is None
        homepage.delete()
        assert admin.get(url, {"work_item": str(copy.id)}).data["made_from"] is None

    def test_adding(self, add, ws, riverside):
        with mock.patch("plane.utils.repeating_rules.record_activity") as record:
            response = add(unit="week", every=2, weekdays=[3, 0, 3], copies=["text"], due_after=2, waits_for_last=True)
        assert response.status_code == 201, response.data
        rule = RepeatRule.objects.get(pk=response.data["id"])
        assert (rule.issue, rule.project, rule.workspace) == (riverside.launch, riverside.project, ws)
        assert (rule.weekdays, rule.every, rule.copies, rule.due_after) == ([0, 3], 2, ["text"], 2)
        assert rule.waits_for_last and rule.created_by == ws.owner and response.data["last"] is None
        assert record.call_args.args == (rule, "created")

    @pytest.mark.parametrize(
        "body, starts",
        [
            # Tuesday, but it repeats on Mondays
            ({"unit": "week", "every": 2, "weekdays": [0], "next_date": "2027-01-05"}, date(2027, 1, 11)),
            # The last day of the month
            ({"unit": "month", "month_day": 31, "next_date": "2027-01-15"}, date(2027, 1, 31)),
            ({"unit": "month", "month_day": 31, "next_date": "2027-02-01"}, date(2027, 2, 28)),
            ({"unit": "day", "every": 3, "next_date": "2027-01-05"}, date(2027, 1, 5)),
            # Today counts
            ({"unit": "day", "next_date": "2027-01-03"}, date(2027, 1, 3)),
        ],
    )
    def test_a_wished_day(self, add, body, starts):
        rule = RepeatRule.objects.get(pk=add(**body).data["id"])
        assert rule.starts_on == rule.next_date == starts

    @pytest.mark.parametrize(
        "body, error",
        [
            ({"every": 0}, "Pick a number from 1 to 99."),
            ({"every": 100}, "Pick a number from 1 to 99."),
            ({"every": "x"}, "Pick a number from 1 to 99."),
            ({"unit": "week"}, "Pick at least one day."),
            ({"unit": "week", "weekdays": []}, "Pick at least one day."),
            ({"unit": "week", "weekdays": [7]}, WRONG),
            ({"unit": "month"}, WRONG),
            ({"unit": "month", "month_day": 32}, WRONG),
            ({"unit": "hour"}, WRONG),
            ({"next_date": "2027-01-02"}, "Pick today or a later day."),
            ({"next_date": None}, "Pick today or a later day."),
            ({"ends_on": "2027-01-03"}, "The end has to be after the next date."),
            ({"unit": "month", "month_day": 31, "ends_on": "2027-01-30"}, "The end has to be after the next date."),
            ({"copies": ["text", "hours"]}, WRONG),
            ({"due_after": -1}, WRONG),
            ({"due_after": 1000}, WRONG),
            ({"waits_for_last": "maybe"}, WRONG),
            ({"work_item": "x"}, WRONG),
        ],
    )
    def test_errors(self, add, body, error):
        response = add(**body)
        assert response.status_code == 400 and response.data["error"] == error
        assert RepeatRule.objects.count() == 1

    def test_work_that_cant_repeat(self, add, riverside):
        error = {"error": "This work item can't repeat. Pick one that's open."}
        draft = Issue.objects.get(name="Request in triage")
        archived = Issue.objects.get(name="Archived item")
        state = State.all_state_objects.get(project=riverside.project, group="triage")
        triage = Issue.objects.create(project=riverside.project, name="Asked", state=state)
        for issue in (draft, archived, triage):
            response = add(work_item=str(issue.id))
            assert response.status_code == 400 and response.data == error

    def test_a_second_rule(self, add, riverside):
        error = {"error": "This work item already repeats. Change that rule instead."}
        response = add(work_item=str(riverside.homepage.id))
        assert response.status_code == 409 and response.data == error
        # Two people add one at the same moment, and neither saw the other's
        assert add().status_code == 201
        with mock.patch("plane.utils.repeating_rules.already_repeats", return_value=False):
            response = add()
        assert response.status_code == 409 and response.data == error
        # Someone removed the first one
        RepeatRule.objects.all().delete()
        assert add().status_code == 201

    def test_changing(self, admin, url, rule):
        response = admin.patch(f"{url}{rule.id}/", {"waits_for_last": True, "due_after": None}, format="json")
        assert response.status_code == 200 and response.data["waits_for_last"] and response.data["due_after"] is None
        rule.refresh_from_db()
        assert (rule.next_date, rule.starts_on) == (date(2027, 1, 4), date(2027, 1, 4))

    def test_a_new_rhythm_counts_from_the_next_date(self, admin, url, rule, run):
        run(2027, 1, 4, 9)
        admin.patch(f"{url}{rule.id}/", {"weekdays": [4]}, format="json")
        rule.refresh_from_db()
        assert rule.starts_on == rule.next_date == date(2027, 1, 15)
        admin.patch(f"{url}{rule.id}/", {"unit": "month", "month_day": 31, "next_date": "2027-02-02"}, format="json")
        rule.refresh_from_db()
        assert rule.starts_on == rule.next_date == date(2027, 2, 28) and rule.weekdays == []

    def test_a_colleagues_change_keeps_the_maker(self, url, rule, riverside, make_person, ws):
        client = client_for(make_person("Jo Lind", riverside.project))
        assert client.patch(f"{url}{rule.id}/", {"every": 2}, format="json").data["created_by"] == "Tess Hill"

    def test_moving_the_end(self, admin, url, rule):
        path = f"{url}{rule.id}/"
        response = admin.patch(path, {"ends_on": "2027-01-04"}, format="json")
        assert response.status_code == 200 and response.data["ends_on"] == date(2027, 1, 4)
        # It ended, and someone moves the end
        RepeatRule.objects.update(next_date=None)
        response = admin.patch(path, {"ends_on": "2027-02-01"}, format="json")
        assert response.data["state"] == "running" and response.data["next_date"] == date(2027, 1, 4)
        assert admin.patch(path, {"ends_on": "2027-01-02"}, format="json").data == {
            "error": "The end has to be after the next date.", "field": "ends_on",
        }  # fmt: skip

    @pytest.mark.parametrize(
        "body, error",
        [
            ({"every": 0}, "Pick a number from 1 to 99."),
            ({"weekdays": []}, "Pick at least one day."),
            ({"unit": "year"}, WRONG),
            ({"next_date": "2027-01-01"}, "Pick today or a later day."),
            ({"paused": "maybe"}, WRONG),
        ],
    )
    def test_errors_while_changing(self, admin, url, rule, body, error):
        response = admin.patch(f"{url}{rule.id}/", body, format="json")
        assert response.status_code == 400 and response.data["error"] == error

    def test_the_work_item_of_a_rule_stays(self, admin, url, rule, riverside, other_ws):
        for issue in (riverside.launch, other_ws.issue):
            admin.patch(f"{url}{rule.id}/", {"work_item": str(issue.id)}, format="json")
        rule.refresh_from_db()
        assert rule.issue == riverside.homepage

    def test_a_pause_skips_what_passed(self, admin, url, rule):
        path = f"{url}{rule.id}/"
        assert admin.patch(path, {"paused": True}, format="json").data["state"] == "paused"
        with at(2027, 2, 2, 12):
            assert admin.patch(path, {"waits_for_last": True}, format="json").data["next_date"] == date(2027, 1, 4)
            row = admin.patch(path, {"paused": False}, format="json").data
        assert row["state"] == "running" and row["next_date"] == date(2027, 2, 8)
        rule.refresh_from_db()
        # The rhythm goes on as it was
        assert rule.starts_on == date(2027, 1, 4) and dates(rule) == []

    def test_a_pause_that_outlived_the_end(self, admin, url, rule):
        RepeatRule.objects.update(paused_at=timezone.now(), ends_on=date(2027, 1, 20))
        with at(2027, 2, 2, 12):
            row = admin.patch(f"{url}{rule.id}/", {"paused": False}, format="json").data
        assert row["state"] == "ended" and row["next_date"] is None

    def test_removing_keeps_the_copies(self, admin, url, rule, run):
        run(2027, 1, 4, 9)
        (copy,) = copies(rule)
        assert admin.delete(f"{url}{rule.id}/").status_code == 204
        assert admin.get(url).data["total"] == 0 and Issue.objects.filter(pk=copy.pk).exists()
        assert run(2027, 1, 11, 9) == 0

    def test_the_next_dates(self, admin, url):
        query = {"unit": "month", "month_day": 31, "next_date": "2027-01-15"}
        assert admin.get(f"{url}dates/", query).data == {
            "dates": [date(2027, 1, 31), date(2027, 2, 28), date(2027, 3, 31)]
        }
        query = {"unit": "week", "every": 2, "weekdays": [0, 3], "next_date": "2027-01-05", "ends_on": "2027-01-18"}
        assert admin.get(f"{url}dates/", query).data == {"dates": [date(2027, 1, 7), date(2027, 1, 18)]}
        response = admin.get(f"{url}dates/", {"unit": "week", "next_date": "2027-01-15"})
        assert response.status_code == 400 and response.data["error"] == "Pick at least one day."

    def test_the_next_dates_of_a_rule_that_is_late(self, admin, url, rule):
        """The preview shows what saving would do, also for a date that passed long ago."""
        RepeatRule.objects.update(waits_for_last=True, every=2)
        query = {"rule": str(rule.id), "unit": "week", "every": 2, "weekdays": [0]}
        with at(2027, 1, 20, 12):
            # Nothing changed, so it's still every other Monday from the 4th
            data = admin.get(f"{url}dates/", query).data
            assert data == {"dates": [date(2027, 2, 1), date(2027, 2, 15), date(2027, 3, 1)]}
            data = admin.get(f"{url}dates/", {**query, "ends_on": "2027-02-10"}).data
            assert data == {"dates": [date(2027, 2, 1)]}
            # A new rhythm counts from today
            query = {**query, "every": 3}
            data = admin.get(f"{url}dates/", query).data
            assert data == {"dates": [date(2027, 1, 25), date(2027, 2, 15), date(2027, 3, 8)]}
            assert admin.patch(f"{url}{rule.id}/", query, format="json").data["next_date"] == data["dates"][0]
        rule.refresh_from_db()
        assert rule.every == 3

    def test_a_yearly_rule_stays_in_its_month(self, admin, url, rule):
        RepeatRule.objects.update(
            unit="year", weekdays=[], month_day=8, starts_on=date(2027, 3, 8), next_date=date(2027, 3, 8),
            paused_at=timezone.now(),
        )  # fmt: skip
        with at(2027, 10, 20, 12):
            query = {"rule": str(rule.id), "unit": "year", "every": 2, "month_day": 10}
            assert admin.get(f"{url}dates/", query).data["dates"][:2] == [date(2028, 3, 10), date(2030, 3, 10)]

    def test_the_next_dates_change_nothing(self, admin, url, rule):
        admin.get(f"{url}dates/", {"rule": str(rule.id), "unit": "day", "every": 5, "ends_on": "2028-01-01"})
        rule.refresh_from_db()
        assert (rule.unit, rule.every, rule.ends_on) == ("week", 1, None)

    def test_the_next_dates_of_a_new_rule_need_a_day(self, admin, url):
        response = admin.get(f"{url}dates/", {"unit": "day"})
        assert response.status_code == 400 and response.data["field"] == "next_date"

    def test_the_next_dates_of_someone_elses_rule(self, admin, url, rule, make_project, other_ws):
        theirs = RepeatRule.objects.create(
            project=other_ws.project, issue=other_ws.issue, unit="day", starts_on=date(2027, 1, 4),
            next_date=date(2027, 1, 4),
        )  # fmt: skip
        query = {"unit": "day", "rule": str(theirs.id)}
        assert admin.get(f"{url}dates/", query).status_code == 404
        second = f"{BASE}/{make_project('Second', 'SEC').id}/repeat-rules/dates/"
        assert admin.get(second, {**query, "rule": str(rule.id)}).status_code == 404

    def _answers(self, user, base, project_id, rule_id, issue_id):
        client, url = client_for(user), f"{base}/{project_id}/repeat-rules/"
        body = {"work_item": str(issue_id), "unit": "day", "next_date": "2027-01-04"}
        return {
            "list": client.get(url).status_code,
            "dates": client.get(f"{url}dates/", {"unit": "day", "next_date": "2027-01-04"}).status_code,
            "add": client.post(url, body, format="json").status_code,
            "change": client.patch(f"{url}{rule_id}/", {"every": 2}, format="json").status_code,
            "delete": client.delete(f"{url}{rule_id}/").status_code,
        }

    def test_each_role(self, rule, riverside, make_person):
        ids = (BASE, riverside.project.id, rule.id, riverside.launch.id)
        for user in (
            make_person(),
            make_person("Ada Fox", role=20),
            make_person("Gina Wolf", riverside.project, role=5),
            make_person("Lee Past", riverside.project, role=5, is_active=False),
            riverside.contact,
        ):
            assert set(self._answers(user, *ids).values()) == {403}
        allowed = {"list": 200, "dates": 200, "add": 201, "change": 200, "delete": 204}
        assert self._answers(make_person("Jo Lind", riverside.project), *ids) == allowed

    def test_two_workspaces(self, rule, riverside, other_ws, ws, admin, url):
        mixed = {"list": 200, "dates": 200, "add": 404, "change": 404, "delete": 404}
        theirs, ours = other_ws.project.id, riverside.project.id
        assert set(self._answers(other_ws.owner, BASE, ours, rule.id, riverside.launch.id).values()) == {403}
        assert set(self._answers(other_ws.owner, ELSEWHERE, ours, rule.id, riverside.launch.id).values()) == {403}
        # Their own project with our ids, and the other way around
        assert self._answers(other_ws.owner, ELSEWHERE, theirs, rule.id, riverside.launch.id) == mixed
        # Someone in both still can't mix them
        WorkspaceMember.objects.create(workspace=ws, member=other_ws.owner, role=20)
        ProjectMember.objects.create(project=riverside.project, member=other_ws.owner, role=20)
        assert self._answers(other_ws.owner, ELSEWHERE, theirs, rule.id, riverside.launch.id) == mixed
        assert set(self._answers(other_ws.owner, ELSEWHERE, ours, rule.id, riverside.launch.id).values()) == {403}

    def test_two_projects(self, rule, riverside, make_project, admin):
        second = make_project("Second", "SEC")
        assert self._answers(admin.handler._force_user, BASE, second.id, rule.id, riverside.launch.id) == {
            "list": 200, "dates": 200, "add": 404, "change": 404, "delete": 404,
        }  # fmt: skip
        assert admin.get(f"{BASE}/{second.id}/repeat-rules/").data["total"] == 0
        rule.refresh_from_db()
        assert rule.every == 1

    def test_an_unknown_work_item(self, add, other_ws):
        assert add(work_item=str(uuid4())).status_code == 404
        assert add(work_item=str(other_ws.issue.id)).status_code == 404
