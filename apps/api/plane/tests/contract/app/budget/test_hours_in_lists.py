# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Planned and worked hours in the lists of work items: per row, per group, in total, and as an order."""

import pytest
from django.test.utils import CaptureQueriesContext
from django.db import connection
from rest_framework.test import APIClient

from plane.db.models import (
    Cycle,
    CycleIssue,
    DeployBoard,
    Issue,
    IssueAssignee,
    IssueLabel,
    Label,
    Module,
    ModuleIssue,
    ProjectMember,
    State,
    WorkItemService,
)
from plane.tests.contract.app.budget.conftest import HOUR
from plane.utils.modules import turn_off

pytestmark = [pytest.mark.contract, pytest.mark.django_db]

WITH = "with_hours=true"


@pytest.fixture
def states(ws, web):
    return {
        name: State.objects.create(name=name, project=web, workspace=ws, group=group)
        for name, group in (("Todo", "unstarted"), ("In progress", "started"))
    }


@pytest.fixture
def plan():
    def plan(item, hours, line_id=None):
        fields = {"project": item.project, "service_id": line_id, "planned_minutes": hours and hours * HOUR}
        return WorkItemService.objects.create(issue=item, **fields)

    return plan


@pytest.fixture
def homepage(admin, web, item, make_item, states, plan, worked):
    """4 hours of its own in progress, and two sub-items of 3 and 5 hours to do. 1 and 2 hours were worked."""
    Issue.objects.filter(pk=item.pk).update(state=states["In progress"])
    item.parts = [make_item(web, parent=item, state=states["Todo"], name=name) for name in ("Header", "Footer")]
    for one, hours in zip((item, *item.parts), (4, 3, 5)):
        plan(one, hours)
    worked(None, 1, admin)
    worked(None, 2, admin, issue=item.parts[0])
    return item


def _list(someone, path, **params):
    query = "&".join([WITH, *(f"{name}={value}" for name, value in params.items())])
    return someone.ok("get", f"{path}?{query}")


def _web(web):
    return f"projects/{web.id}/issues/"


def _names(answer):
    return [row["name"] for row in answer["results"]]


class TestEveryList:
    @pytest.fixture
    def lists(self, ws, web, admin, homepage):
        """Homepage is in each of them."""
        fields = {"project": web, "workspace": ws}
        cycle = Cycle.objects.create(name="Sprint", owned_by=admin.user, **fields)
        CycleIssue.objects.create(cycle=cycle, issue=homepage, **fields)
        module = Module.objects.create(name="Launch", **fields)
        ModuleIssue.objects.create(module=module, issue=homepage, **fields)
        IssueAssignee.objects.create(issue=homepage, assignee=admin.user, **fields)
        base = f"projects/{web.id}/"
        return {
            "project": f"{base}issues/",
            "timeline": f"{base}issues-detail/",
            "cycle": f"{base}cycles/{cycle.id}/cycle-issues/",
            "module": f"{base}modules/{module.id}/issues/",
            "workspace": "issues/",
            "profile": f"user-issues/{admin.user.id}/",
        }

    @pytest.mark.parametrize("name", ["project", "timeline", "cycle", "module", "workspace", "profile"])
    def test_with_and_without(self, admin, lists, homepage, name):
        assert "hours" not in admin.ok("get", lists[name])
        answer = _list(admin, lists[name])
        assert answer["hours"]["items"][str(homepage.id)] == [720, 180]
        assert answer["hours"]["total"] == [720, 180]

    def test_the_archive(self, admin, web, homepage):
        Issue.objects.filter(pk=homepage.pk).update(archived_at="2026-12-10")
        hours = _list(admin, f"projects/{web.id}/archived-issues/")["hours"]
        assert hours == {"items": {str(homepage.id): [720, 180]}, "groups": {}, "total": [720, 180]}

    def test_the_sub_items(self, admin, web, homepage):
        path = f"projects/{web.id}/issues/{homepage.id}/sub-issues/"
        header, footer = homepage.parts
        assert "hours" not in admin.ok("get", path)
        answer = _list(admin, path, order_by="-planned_minutes")
        assert [row["name"] for row in answer["sub_issues"]] == ["Footer", "Header"]
        assert answer["hours"]["items"] == {str(header.id): [180, 120], str(footer.id): [300, 0]}
        assert answer["hours"]["total"] == [480, 120]


class TestGroups:
    def test_each_hour_counts_once(self, admin, web, homepage, states):
        hours = _list(admin, _web(web), group_by="state_id")["hours"]
        todo, doing = str(states["Todo"].id), str(states["In progress"].id)
        assert (hours["groups"], hours["total"]) == ({doing: [240, 60], todo: [480, 120]}, [720, 180])
        assert hours["items"][str(homepage.id)] == [720, 180]

    def test_without_the_sub_items(self, admin, web, homepage, states):
        hours = _list(admin, _web(web), group_by="state_id", parent="None", sub_issue="false")["hours"]
        assert hours["groups"] == {str(states["In progress"].id): [720, 180]}
        assert hours["total"] == [720, 180]

    def test_a_sub_item_that_a_filter_hides(self, admin, web, homepage, states):
        """Its hours are in the group of its parent, which shows them too."""
        Issue.objects.filter(pk=homepage.parts[1].pk).update(priority="urgent")
        hours = _list(admin, _web(web), group_by="state_id", priority="none")["hours"]
        assert hours["groups"] == {str(states["In progress"].id): [540, 60], str(states["Todo"].id): [180, 120]}
        assert hours["total"] == [720, 180]

    def test_groups_in_groups(self, admin, web, homepage, states):
        hours = _list(admin, _web(web), group_by="state_id", sub_group_by="priority")["hours"]
        assert hours["groups"][f"{states['Todo'].id}_none"] == [480, 120]

    def test_two_labels(self, admin, ws, web, item, make_item, plan):
        plan(item, 2)
        plan(make_item(web), 1)
        labels = [Label.objects.create(name=name, project=web, workspace=ws) for name in "ABC"]
        rows = [IssueLabel.objects.create(issue=item, label=label, project=web, workspace=ws) for label in labels]
        rows[2].delete()
        hours = _list(admin, _web(web), group_by="labels__id")["hours"]
        assert hours["groups"] == {str(labels[0].id): [120, 0], str(labels[1].id): [120, 0], "None": [60, 0]}
        assert hours["total"] == [180, 0]

    def test_the_second_page_has_only_its_items(self, admin, web, homepage):
        first = _list(admin, _web(web), per_page=2, order_by="-planned_minutes")
        assert first["hours"]["total"] == [720, 180]
        second = _list(admin, _web(web), per_page=2, order_by="-planned_minutes", cursor=first["next_cursor"])
        assert second["hours"] == {"items": {str(homepage.parts[0].id): [180, 120]}}


class TestTheOrder:
    @pytest.fixture
    def others(self, homepage, make_item, web, plan):
        small, bare = make_item(web, name="Small"), make_item(web, name="Bare")
        plan(small, 2)
        return small, bare

    @pytest.mark.parametrize(
        ("order", "names"),
        [
            ("-planned_minutes", ["Homepage", "Footer", "Header", "Small", "Bare"]),
            ("planned_minutes", ["Small", "Header", "Footer", "Homepage", "Bare"]),
            ("-worked_minutes", ["Homepage", "Header", "Bare", "Small", "Footer"]),
        ],
    )
    def test_the_ones_without_come_last(self, admin, web, others, order, names):
        assert _names(_list(admin, _web(web), order_by=order)) == names

    def test_in_groups(self, admin, web, others, states):
        groups = _list(admin, _web(web), order_by="planned_minutes", group_by="state_id")["results"]
        rows = groups[str(states["Todo"].id)]["results"]
        assert [row["name"] for row in rows if row["name"] in ("Header", "Footer")] == ["Header", "Footer"]

    def test_by_line(self, admin, web, bakery, make_item, plan):
        lines = [{"name": name, "quantity": "1", "price": "1"} for name in ("Design", "Building")]
        budget = admin.make_budget(lines, project_id=str(web.id))
        ids = {line["name"]: line["id"] for line in budget["lines"]}
        for name in ("Design", "None", "Building"):
            plan(make_item(web, name=name), None if name != "None" else 1, ids.get(name))
        assert _names(_list(admin, _web(web), order_by="budget_line")) == ["Building", "Design", "None"]
        assert _names(_list(admin, _web(web), order_by="-budget_line")) == ["Design", "Building", "None"]


class TestTheLines:
    @pytest.fixture
    def design(self, admin, web, bakery):
        budget = admin.make_budget([{"name": "Design", "quantity": "1", "price": "1"}], project_id=str(web.id))
        return budget["lines"][0]["id"]

    def test_its_own_or_the_one_of_its_closest_parent(self, admin, web, homepage, design, make_item, plan):
        WorkItemService.objects.filter(issue=homepage).update(service=design)
        header, footer = homepage.parts
        logo = make_item(web, parent=footer, name="Logo")
        loose = make_item(web, name="Loose")
        items = admin.ok("get", f"{_web(web)}?with_hours=line")["hours"]["items"]
        assert items == {
            str(homepage.id): [720, 180, "Design"],
            str(header.id): [180, 120, "Design"],
            str(footer.id): [300, 0, "Design"],
            str(logo.id): [0, 0, "Design"],
        }
        assert str(loose.id) not in items
        names = _names(_list(admin, _web(web), order_by="budget_line"))
        assert names[-1] == "Loose" and set(names[:4]) == {"Homepage", "Header", "Footer", "Logo"}

    def test_not_for_a_guest(self, person, web, homepage, design):
        web.guest_view_all_features = True
        web.save()
        guest = person(projects=[web], project_role=5)
        assert "Design" not in str(guest.ok("get", f"{_web(web)}?with_hours=line"))


class TestWhoSeesThem:
    def _usual(self, someone, path):
        """The same as a list nobody asked anything of."""
        answer = _list(someone, path, order_by="planned_minutes")
        assert "hours" not in answer
        assert _names(answer) == _names(someone.ok("get", path))

    def test_a_guest(self, person, web, homepage, plan):
        web.guest_view_all_features = True
        web.save()
        self._usual(person(role=5, projects=[web]), _web(web))
        self._usual(person(projects=[web], project_role=5), _web(web))

    def test_without_budgets(self, admin, ws, web, homepage):
        turn_off(ws, "budgets")
        self._usual(admin, _web(web))

    def test_the_public_board(self, ws, web, homepage):
        fields = {"workspace": ws, "project": web, "entity_name": "project", "entity_identifier": web.id}
        board = DeployBoard.objects.create(**fields)
        path = f"/api/public/anchor/{board.anchor}/issues/"
        plain = APIClient().get(path)
        asked = APIClient().get(f"{path}?{WITH}&order_by=planned_minutes")
        assert (plain.status_code, asked.status_code) == (200, 200)
        assert "hours" not in asked.data
        assert _names(asked.data) == _names(plain.data)

    def test_projects_where_someone_is_a_guest(self, person, web, homepage, make_project, make_item, plan):
        ops = make_project("OPS")
        ops.guest_view_all_features = True
        ops.save()
        theirs = make_item(ops, name="Server")
        plan(theirs, 100)
        omar = person(projects=[web])
        ProjectMember.objects.create(project=ops, workspace=ops.workspace, member=omar.user, role=5)
        answer = _list(omar, "issues/", order_by="-planned_minutes")
        assert _names(answer)[0] == "Homepage" and _names(answer)[-1] == "Server"
        assert str(theirs.id) not in answer["hours"]["items"]
        assert answer["hours"]["total"] == [720, 180]


def test_as_many_queries_for_more_items(admin, web, item, make_item, plan):
    plan(item, 1)

    def count():
        with CaptureQueriesContext(
            connection,
        ) as queries:
            answer = _list(admin, _web(web), group_by="state_id", order_by="-planned_minutes")
        return len(queries), answer["hours"]["total"][0] // HOUR

    count()
    few, _ = count()
    for _ in range(40):
        plan(make_item(web, parent=item), 1)
    assert count() == (few, 41)
