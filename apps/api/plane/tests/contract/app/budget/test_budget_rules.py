# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Rules about budgets: what starts them, who hears about it, and what a rule can do with one."""

from unittest import mock

import pytest
from django.db import connection
from django.test.utils import CaptureQueriesContext
from django.utils import timezone

from plane.bgtasks.budget_task import run_retainers
from plane.celery import app as celery_app
from plane.db.models import (
    ApprovalSetting,
    Automation,
    AutomationRun,
    Budget,
    Invoice,
    Issue,
    PersonCost,
    RecordActivity,
    TimeEntry,
    Timer,
    Workspace,
    WorkspaceMember,
)
from plane.tests.contract.app.automations.helpers import add_rule, event, only, tell, when
from plane.tests.contract.app.automations.test_recipes import filled
from plane.tests.contract.app.budget.conftest import HOUR, Person
from plane.tests.northside import at_once
from plane.utils import registry
from plane.utils.automations import parts
from plane.utils.automations.clock import tick
from plane.utils.automations.engine import on_event
from plane.utils.automations.runs import execute
from plane.utils.budget import budget_sums
from plane.utils.finishing import FinishCheck
from plane.utils.modules import turn_off, turn_on

pytestmark = [pytest.mark.contract, pytest.mark.django_db]

DESIGN = {"name": "Design", "quantity": "40", "price": "100"}


@pytest.fixture(autouse=True)
def _rules_on(ws, monkeypatch, clock):
    turn_on(ws, "automations")
    monkeypatch.setattr(celery_app.conf, "task_always_eager", True)
    clock("2026-12-15T10:00")


@pytest.fixture
def told(monkeypatch):
    """Everyone a rule told something, and what."""
    messages = []

    def notify(receivers, *, params, **_):
        messages.extend((user.id, params.get("text")) for user in receivers)

    monkeypatch.setattr("plane.utils.automations.notices.notify", notify)
    return messages


@pytest.fixture
def live_events(django_capture_on_commit_callbacks):
    return lambda: django_capture_on_commit_callbacks(execute=True)


@pytest.fixture
def later(clock, live_events):
    """The round of rules that wait, at this moment."""

    def go(moment):
        clock(moment)
        with live_events():
            tick()

    return go


@pytest.fixture
def website(admin, web, bakery):
    return admin.make_budget([DESIGN], project_id=str(web.id), ends_on="2026-12-15")


@pytest.fixture
def finish(live_events):
    def go(someone, budget):
        with live_events():
            return someone.ok("post", f"budgets/{budget['id']}/finish/", {})

    return go


@pytest.fixture
def reopen(live_events):
    def go(someone, budget):
        with live_events():
            return someone.ok("patch", f"budgets/{budget['id']}/", {"state": "active"})

    return go


def about_budgets(slug="northside"):
    return parts.abouts(slug)["budget"]


def row_of(budget):
    return Budget.objects.select_related("workspace").get(pk=budget["id"])


class TestFinishedAndPastItsEnd:
    def test_a_finished_budget_starts_it_once(self, admin, ws, website, told, finish, live_events):
        add_rule(admin.user, ws, "budget.finished", [tell("budget_owner", text="{name} for {client}")])
        finish(admin, website)
        assert told == [(admin.user.id, "Website for Bakery")]
        closed = RecordActivity.objects.filter(record_type="budget", verb="closed").first()
        with live_events():
            on_event(event("budget", "closed", row_of(website), id=str(closed.event_id)))
        assert len(told) == 1

    def test_the_day_after_its_end_date(self, admin, ws, website, told, later):
        add_rule(admin.user, ws, "budget.past_end", [tell("budget_owner", text="{name}, {ends_on}")])
        later("2026-12-15T10:00")
        later("2026-12-16T07:00")
        assert told == []
        later("2026-12-16T08:00")
        assert told == [(admin.user.id, "Website, 15 Dec 2026")]
        later("2026-12-17T10:00")
        assert len(told) == 1

    def test_a_later_end_date_starts_over(self, admin, ws, website, told, later):
        add_rule(admin.user, ws, "budget.past_end", [tell("budget_owner")])
        later("2026-12-16T10:00")
        admin.ok("patch", f"budgets/{website['id']}/", {"ends_on": "2026-12-20"})
        later("2026-12-16T10:10")
        assert len(told) == 1
        later("2026-12-21T10:00")
        assert len(told) == 2

    def test_finishing_after_its_end_date_is_not_going_back(self, admin, ws, website, told, later, finish, reopen):
        add_rule(admin.user, ws, "budget.past_end", [tell("budget_owner")])
        later("2026-12-16T10:00")
        finish(admin, website)
        later("2026-12-16T10:10")
        reopen(admin, website)
        later("2026-12-16T10:20")
        assert len(told) == 1

    def test_a_client_who_was_archived(self, admin, ws, website, bakery, told, later):
        add_rule(admin.user, ws, "budget.past_end", [tell("budget_owner")])
        bakery.archived_at = "2026-12-15T12:00Z"
        bakery.save()
        later("2026-12-16T10:00")
        assert told == []


class TestWhoAndWhere:
    def test_who_can_open_it(self, admin, person, web, make_project, website):
        own = person(money="own")
        Budget.objects.filter(pk=website["id"]).update(owner=own.user)
        can = {
            "admin": (admin, True),
            "everything": (person(money="all"), True),
            "owner": (own, True),
            "own, of someone else": (person(money="own"), False),
            "in the project": (person(projects=[web]), True),
            "elsewhere": (person(projects=[make_project("CARE")]), False),
            "guest": (person(role=5, projects=[web]), False),
            "a guest who was made its owner": (person(role=5), False),
        }
        about, budget = about_budgets(), row_of(website)
        for name, (someone, expected) in can.items():
            assert about.rows(someone.user, "northside").exists() is expected, name
            assert (about.readers(budget, [someone.user.id], "northside") == {someone.user.id}) is expected, name
        everyone = [someone.user.id for someone, _ in can.values()]
        opens = {someone.user.id for someone, expected in can.values() if expected}
        assert about.readers(budget, everyone, "northside") == opens

    def test_an_owner_who_is_a_guest_now(self, person, web, website):
        guest = person(role=5, projects=[web])
        Budget.objects.filter(pk=website["id"]).update(owner=guest.user)
        assert not about_budgets().rows(guest.user, "northside").exists()
        assert about_budgets().readers(row_of(website), [guest.user.id], "northside") == set()

    def test_a_proposed_budget_is_not_there(self, admin, website):
        Budget.objects.filter(pk=website["id"]).update(state="proposed")
        assert not about_budgets().base("northside").exists()
        assert about_budgets().readers(row_of(website), [admin.user.id], "northside") == set()

    def test_rules_of_one_project(self, admin, ws, web, make_project, bakery, website, told, finish):
        care = make_project("CARE")
        loose = admin.make_budget([DESIGN], client_id=str(bakery.id), name="Loose")
        assert row_of(loose).project_id is None
        add_rule(admin.user, ws, "budget.finished", [tell("budget_owner", text="web {name}")], projects=[web])
        add_rule(admin.user, ws, "budget.finished", [tell("budget_owner", text="care {name}")], projects=[care])
        finish(admin, website)
        finish(admin, loose)
        assert [text for _, text in told] == ["web Website", "web Loose"]
        about = about_budgets()
        for project, found in ((web, 2), (care, 0)):
            assert about.in_projects(about.base("northside"), [project.id]).count() == found

    def test_what_it_can_look_at(
        self, admin, person, ws, web, make_project, make_client, bakery, website, told, finish
    ):
        other_client, other_project = make_client("Lumen"), make_project("CARE")
        other = person(name="Ada")
        rules = [
            (("client", "is", [str(bakery.id)]), True),
            (("client", "is", [str(other_client.id)]), False),
            (("project", "is", [str(web.id)]), True),
            (("project", "is", [str(other_project.id)]), False),
            (("owner", "is", [str(admin.user.id)]), True),
            (("owner", "is", [str(other.user.id)]), False),
            (("name", "contains", "web"), True),
            (("name", "is", "Care"), False),
            (("budget_kind", "is", ["one_off"]), True),
            (("budget_kind", "is", ["retainer"]), False),
            (("ends_on", "less", "2026-12-16"), True),
            (("ends_on", "empty", None), False),
            (("created_at", "less", "2027-01-01"), True),
            (("created_at", "more", "2027-01-01"), False),
        ]
        for number, (condition, _) in enumerate(rules):
            rule = {"conditions": only(when(*condition)), "name": str(number)}
            add_rule(admin.user, ws, "budget.finished", [tell("budget_owner", text=str(number))], **rule)
        finish(admin, website)
        assert {int(text) for _, text in told} == {number for number, (_, runs) in enumerate(rules) if runs}

    def test_work_in_another_project_does_not_name_it(self, admin, person, ws, web, make_project, website, finish):
        care = make_project("CARE")
        person(projects=[care], name="Ada")
        words = "Look at {name} {client} {project} {budget_owner} {ends_on}"
        for project in (care, web):
            step = {"do": "make_work_item", "project": {"id": str(project.id)}, "name": words, "people": []}
            add_rule(admin.user, ws, "budget.finished", [step])
        finish(admin, website)
        assert Issue.objects.get(project=care).name == "Look at"
        assert Issue.objects.get(project=web).name == "Look at Website Bakery Project WEB Tess Hill 15 Dec 2026"

    def test_a_client_does_not_read_it_in_new_work(self, admin, ws, web, bakery, website, finish):
        bakery.shares_new_work = True
        bakery.save()
        step = {"do": "make_work_item", "project": {"same": True}, "name": "Look at {name} {ends_on}", "people": []}
        add_rule(admin.user, ws, "budget.finished", [step])
        finish(admin, website)
        assert Issue.objects.get(project=web).name == "Look at"

    def test_another_workspace(self, admin, ws, southside, website, told, finish):
        turn_on(southside.client.workspace, "automations")
        add_rule(southside.user, southside.client.workspace, "budget.finished", [tell("budget_owner", text="theirs")])
        finish(admin, website)
        assert told == []
        about = about_budgets("southside")
        assert [str(row.id) for row in about.rows(southside.user, "southside")] == [southside.plan["id"]]
        assert not about.rows(southside.user, "northside").exists()
        assert about.readers(row_of(website), [southside.user.id, admin.user.id], "southside") == set()

    def test_nothing_with_budgets_off(self, admin, ws, website, told, later):
        add_rule(admin.user, ws, "budget.past_end", [tell("budget_owner")])
        turn_off(ws, "budgets")
        later("2026-12-16T10:00")
        assert told == [] and not AutomationRun.objects.exists()
        offered = admin.ok("get", "automations/options/")
        assert not [trigger for trigger in offered["triggers"] if trigger["about"] == "budget"]

    def test_who_reads_what_it_did(self, admin, person, ws, web, website, finish):
        """Whoever can open the budget, also when they aren't on its project."""
        rule = add_rule(admin.user, ws, "budget.finished", [tell("budget_owner")])
        own, inside, outside = person(money="own"), person(projects=[web]), person()
        everything, boss = person(money="all"), person(role=20)
        Budget.objects.filter(pk=website["id"]).update(owner=own.user)
        finish(admin, website)
        for someone, runs in ((admin, 1), (own, 1), (inside, 1), (everything, 1), (boss, 1), (outside, 0)):
            assert someone.ok("get", f"automations/{rule.id}/runs/")["total"] == runs

    def test_clients_and_guests_make_no_rules(self, person, web, website):
        body = {"name": "x", "is_everywhere": True, "trigger": {"key": "budget.finished"}, "actions": []}
        assert person(role=5, projects=[web]).refused_code("post", "automations/", body) == 403
        assert person(projects=[web]).refused_code("post", "automations/", body) == 403


NEARLY = {"key": "budget.percent", "percent": 80}


def body_of(trigger, actions, project=None, **data):
    where = {"is_everywhere": not project, "project_ids": [str(project.id)] if project else []}
    return {"name": "Rule", **where, "trigger": trigger, "actions": actions, **data}


def refused_part(someone, body):
    answer = someone.call("post", "automations/", body)
    assert answer.status_code == 400, answer.data
    return answer.data["part"], answer.data["index"]


def line_of(budget, index=0):
    return budget["lines"][index]["id"]


def set_hours(entry, hours):
    TimeEntry.objects.filter(pk=entry.pk).update(minutes=hours * HOUR, billable_minutes=hours * HOUR)


class TestAPercentage:
    @pytest.fixture
    def nearly(self, admin, ws, website):
        return add_rule(admin.user, ws, NEARLY, [tell("budget_owner", text="{percent}, {hours_left}")])

    def test_a_percentage_is_reached(self, admin, website, nearly, worked, told, later):
        entry = worked(line_of(website), 31.9, admin)
        later("2026-12-15T10:00")
        assert told == []
        set_hours(entry, 32)
        for minute in (5, 10, 15):
            later(f"2026-12-15T10:{minute:02}")
        assert told == [(admin.user.id, "80, 8h")]

    def test_it_is_rounded_down_and_never_below_nothing(self, admin, website, nearly, worked, told, later):
        entry = worked(line_of(website), 39.9, admin)
        later("2026-12-15T10:00")
        set_hours(entry, 1)
        later("2026-12-15T10:05")
        set_hours(entry, 45)
        later("2026-12-15T10:10")
        assert [text for _, text in told] == ["99, 6m", "112, 0h"]

    def test_it_fires_again_after_it_went_back(self, admin, website, nearly, worked, told, later):
        entry = worked(line_of(website), 32, admin)
        later("2026-12-15T10:00")
        set_hours(entry, 10)
        later("2026-12-15T10:05")
        set_hours(entry, 33)
        later("2026-12-15T10:10")
        assert len(told) == 2

    def test_turning_it_on_leaves_old_ones_alone(self, admin, ws, web, worked, told, later):
        for name in ("One", "Two"):
            worked(line_of(admin.make_budget([DESIGN], project_id=str(web.id), name=name)), 36, admin)
        saved = admin.ok("post", "automations/", body_of(NEARLY, [tell("budget_owner")], state="on"))
        assert (saved["state"], saved["left_alone"]) == ("on", 2)
        later("2026-12-15T10:05")
        assert told == []

    def test_finishing_and_reopening_is_not_going_back(
        self, admin, website, nearly, worked, told, later, finish, reopen
    ):
        worked(line_of(website), 36, admin)
        later("2026-12-15T10:00")
        finish(admin, website)
        later("2026-12-15T10:05")
        reopen(admin, website)
        later("2026-12-15T10:10")
        assert len(told) == 1

    def test_without_planned_hours_there_is_no_percentage(self, admin, ws, web, bakery, nearly, worked, told, later):
        building = {"name": "Building", "billing": "fixed", "price": "6000"}
        worked(line_of(admin.make_budget([building], project_id=str(web.id))), 100, admin)
        later("2026-12-15T10:00")
        assert told == []

    def test_a_new_month_can_reach_it_again(self, admin, web, bakery, nearly, worked, told, later, clock):
        clock("2026-07-20T10:00")
        care = admin.make_retainer(project_id=str(web.id), starts_on="2026-07-01")
        worked(line_of(care), 35, admin, date="2026-07-15")
        later("2026-07-20T10:05")
        assert [text for _, text in told] == ["87, 5h"]
        clock("2026-08-01T10:00")
        run_retainers()
        later("2026-08-01T10:05")
        assert len(told) == 1
        worked(line_of(care), 35, admin, date="2026-08-01")
        later("2026-08-01T10:10")
        assert len(told) == 2

    def test_two_lines_count_together(self, admin, web, bakery, nearly, worked, told, later):
        two = admin.make_budget([DESIGN, {**DESIGN, "quantity": "10"}], project_id=str(web.id))
        entry = worked(line_of(two), 39, admin)
        later("2026-12-15T10:00")
        assert told == []
        set_hours(entry, 40)
        later("2026-12-15T10:05")
        assert [text for _, text in told] == ["80, 10h"]

    def test_a_member_without_money_hears_it(self, admin, person, ws, web, website, worked, told, later):
        marco, elsewhere = person(projects=[web], name="Marco"), person(name="Ada")
        text = "{percent} percent, {margin}, {name}"
        add_rule(admin.user, ws, NEARLY, [tell(marco.user, elsewhere.user, text=text)])
        worked(line_of(website), 32, marco)
        later("2026-12-15T10:00")
        assert told == [(marco.user.id, "80 percent, , Website")]
        [note] = AutomationRun.objects.get().steps[0]["notes"]
        assert note == {"code": "cannot_open", "params": {"names": ["Ada Diaz"]}}

    @pytest.mark.parametrize("number", [0, 1001, -5, "80", True, 80.5])
    def test_the_number_it_needs(self, admin, website, number):
        body = body_of({"key": "budget.percent", "percent": number}, [tell("budget_owner")])
        assert refused_part(admin, body) == ("when", None)

    def test_without_a_number_it_can_wait(self, admin, website):
        body = body_of({"key": "budget.percent"}, [tell("budget_owner")])
        saved = admin.ok("post", "automations/", body)
        assert saved["missing"] == [{"part": "when", "index": None, "code": "percent"}]
        assert (saved["trigger"], saved["state"]) == ({"key": "budget.percent", "percent": None}, "off")
        assert admin.refused_code("post", "automations/", {**body, "state": "on"}) == 400

    def test_queries_stay_flat(self, admin, web, bakery, website, nearly, worked):
        def count():
            with CaptureQueriesContext(connection) as queries:
                tick()
            return len(queries)

        admin.make_retainer(project_id=str(web.id))
        one = count()
        for _ in range(5):
            worked(line_of(admin.make_budget([DESIGN], project_id=str(web.id))), 1, admin)
            admin.make_retainer(project_id=str(web.id))
        assert count() == one


LOW = {"key": "budget.margin", "margin": 20}


class TestMargin:
    @pytest.fixture
    def marco(self, person, web, costs):
        someone = person(projects=[web], name="Marco")
        costs(someone, 85)
        return someone

    @pytest.fixture
    def low(self, website, marco, worked):
        """Ten hours at 100, by someone who costs 85: a margin of 15.0."""
        worked(line_of(website), 10, marco)
        return website

    def cost(self, amount):
        PersonCost.objects.update(amount=amount)

    def test_margin_drops_below(self, admin, ws, low, told, later):
        add_rule(admin.user, ws, LOW, [tell("workspace_admins", text="{margin}")])
        self.cost(45)
        later("2026-12-15T10:00")
        assert told == []
        self.cost(85)
        later("2026-12-15T10:05")
        later("2026-12-15T10:10")
        assert told == [(admin.user.id, "15.0")]
        self.cost(45)
        later("2026-12-15T10:15")
        self.cost(90)
        later("2026-12-15T10:20")
        assert [text for _, text in told] == ["15.0", "10.0"]

    def test_exactly_the_number_is_not_below(self, admin, ws, low, told, later):
        add_rule(admin.user, ws, LOW, [tell("workspace_admins")])
        self.cost(80)
        later("2026-12-15T10:00")
        assert told == []

    @pytest.mark.parametrize("number, fires", [(0, True), (-10, False)])
    def test_zero_and_below(self, admin, ws, low, told, later, number, fires):
        self.cost(105)
        body = body_of({"key": "budget.margin", "margin": number}, [tell("workspace_admins", text="{margin}")])
        self.cost(45)
        saved = admin.ok("post", "automations/", {**body, "state": "on"})
        assert (saved["missing"], saved["trigger"]["margin"]) == ([], number)
        self.cost(105)
        later("2026-12-15T10:05")
        assert [text for _, text in told] == (["-5.0"] if fires else [])

    def test_no_margin_is_not_a_low_one(self, admin, ws, web, low, marco, person, costs, worked, told, later):
        euros = person(projects=[web], name="Ines")
        costs(euros, 50, "EUR")
        free = admin.make_budget([{"name": "Own work", "billing": "not_billed"}], project_id=str(web.id))
        worked(line_of(free), 10, marco)
        add_rule(admin.user, ws, LOW, [tell("workspace_admins", text="{name}")])
        later("2026-12-15T10:00")
        assert [text for _, text in told] == ["Website"]
        entry = worked(line_of(low), 1, euros)
        later("2026-12-15T10:05")
        entry.delete()
        later("2026-12-15T10:10")
        assert len(told) == 1

    def test_a_retainer_is_not_judged_in_its_first_days(
        self, admin, ws, web, bakery, marco, worked, told, later, clock
    ):
        clock("2026-07-20T10:00")
        care = admin.make_retainer(project_id=str(web.id), starts_on="2026-07-01")
        clock("2026-08-01T10:00")
        run_retainers()
        worked(line_of(care), 20, marco, date="2026-08-01")
        add_rule(admin.user, ws, LOW, [tell("workspace_admins", text="{margin}")])
        later("2026-08-07T10:00")
        assert told == []
        later("2026-08-08T10:00")
        assert told == [(admin.user.id, "-64.7")]

    def test_only_people_who_see_everything_are_told(self, admin, person, ws, web, low, told, later):
        everything, ada = person(money="all"), person(money="own", projects=[web], name="Ada")
        Budget.objects.filter(pk=low["id"]).update(owner=ada.user)
        people = tell("budget_owner", admin.user, everything.user, text="It's low")
        add_rule(admin.user, ws, LOW, [people])
        add_rule(admin.user, ws, LOW, [tell("budget_owner", text="It's low")], name="Only her")
        later("2026-12-15T10:00")
        assert {user_id for user_id, _ in told} == {admin.user.id, everything.user.id}
        left = {"code": "no_money", "params": {"names": ["Ada Diaz"]}}
        both, hers = [AutomationRun.objects.get(automation__name=name).steps[0] for name in ("Rule", "Only her")]
        assert (both["state"], both["notes"]) == ("done", [left])
        assert (hers["state"], hers["code"], hers["params"]) == ("skipped", "no_money", left["params"])

    def test_who_is_picked_by_name_and_wont_be_told(self, admin, person, web, low):
        ada, everything = person(money="own", projects=[web]), person(money="all")
        body = body_of(LOW, [tell(admin.user, ada.user, everything.user)])
        warning = {"code": "no_money", "index": 0, "user_id": str(ada.user.id)}
        assert admin.ok("post", "automations/", body)["warnings"] == [warning]
        assert admin.ok("post", "automations/", {**body, "trigger": NEARLY})["warnings"] == []

    def test_who_can_make_it(self, person, web, low):
        def offered(someone):
            options = someone.ok("get", "automations/options/")
            recipes = someone.ok("get", f"automation-recipes/?project={web.id}")["recipes"]
            triggers = {row["key"]: row for row in options["triggers"]}
            return "budget.margin" in triggers, "margin" in str(triggers), "budget_margin" in str(recipes)

        body = body_of(LOW, [tell("workspace_admins")], web)
        for money in ("own", "none"):
            lead = person(money=money, projects=[web], project_role=20)
            assert refused_part(lead, body) == ("when", None)
            assert offered(lead) == (False, False, False)
        assert person(money="all", projects=[web], project_role=20).ok("post", "automations/", body)["id"]
        assert person(money="all", projects=[web]).refused_code("post", "automations/", body) == 403

    def test_members_do_not_see_the_rule(self, admin, person, ws, web, low, told, later):
        rule = add_rule(admin.user, ws, LOW, [tell("workspace_admins")])
        other = add_rule(admin.user, ws, NEARLY, [tell("workspace_admins")])
        later("2026-12-15T10:00")
        member, lead = person(projects=[web]), person(money="own", projects=[web], project_role=20)
        for someone in (member, lead):
            rows = someone.ok("get", "automations/")["automations"]
            assert [row["id"] for row in rows] == [str(other.id)]
            run = AutomationRun.objects.get(automation=rule)
            for method, path in (
                ("get", f"automations/{rule.id}/"),
                ("get", f"automations/{rule.id}/runs/"),
                ("get", f"automations/{rule.id}/test/"),
                ("patch", f"automations/{rule.id}/"),
                ("delete", f"automations/{rule.id}/"),
                ("post", f"automation-runs/{run.id}/retry/"),
                ("get", f"activity/automation/{rule.id}/"),
            ):
                assert someone.call(method, path, {}).status_code == 404, path
        for someone in (admin, person(money="all"), person(money="all", projects=[web])):
            assert len(someone.ok("get", "automations/")["automations"]) == 2
            assert someone.ok("get", f"automations/{rule.id}/runs/")["total"] == 1

    @pytest.mark.parametrize("is_deleted", [False, True])
    def test_the_budget_does_not_name_the_rule(self, admin, person, ws, web, low, told, later, is_deleted):
        rule = add_rule(admin.user, ws, LOW, [tell("workspace_admins")], name="Margin below 20")
        later("2026-12-15T10:00")
        if is_deleted:
            admin.ok("delete", f"automations/{rule.id}/")
        path = f"automation-runs/?record_type=budget&record_id={low['id']}"
        assert [row["name"] for row in admin.ok("get", path)["results"]] == ["Margin below 20"]
        for someone in (person(projects=[web]), person(money="own", projects=[web], project_role=20)):
            assert someone.ok("get", path)["results"] == []

    def test_an_owner_who_lost_everything(self, person, ws, web, low, told, later):
        lead = person(money="all", projects=[web], project_role=20)
        rule = add_rule(lead.user, ws, LOW, [tell(lead.user, text="{margin}")], projects=[web])
        WorkspaceMember.objects.filter(member=lead.user).update(money_access="own")
        later("2026-12-15T10:00")
        rule.refresh_from_db()
        assert (rule.state, rule.pause_reason) == ("paused", "owner_lost_access")
        assert "15.0" not in str(told) and not AutomationRun.objects.exists()

    def test_no_work_item_from_a_margin_rule(self, admin, web, low):
        step = {"do": "make_work_item", "project": {"id": str(web.id)}, "name": "Look", "people": []}
        assert refused_part(admin, body_of(LOW, [step])) == ("then", 0)
        assert admin.ok("post", "automations/", body_of(NEARLY, [step]))["missing"] == []

    @pytest.mark.parametrize("number", [101, -101, "20", False, 19.5])
    def test_the_number_it_needs(self, admin, low, number):
        body = body_of({"key": "budget.margin", "margin": number}, [tell("workspace_admins")])
        assert refused_part(admin, body) == ("when", None)

    def test_trying_it_out(self, admin, ws, low):
        rule = add_rule(admin.user, ws, LOW, [tell("workspace_admins", text="{name}: {margin}")])
        [step] = admin.ok("post", f"automations/{rule.id}/test/", {"record_id": low["id"]})["steps"]
        assert (step["state"], step["messages"][0]["text"]) == ("would", "Website: 15.0")


FINISH = {"do": "finish_budget"}


class Bookings(FinishCheck):
    """Something that finishing can take care of, once someone says so."""

    key = "bookings"
    taken_off = []

    def count(self, budget, on):
        return 2

    def resolve(self, budget, on, actor):
        self.taken_off.append(budget.name)


class TestFinishingOne:
    @pytest.fixture
    def rule(self, admin, ws, website):
        return add_rule(admin.user, ws, "budget.past_end", [FINISH])

    @pytest.fixture
    def step(self, later):
        """What the rule did the day after the end date."""

        def go():
            later("2026-12-16T10:00")
            return AutomationRun.objects.latest("created_at").steps[0]

        return go

    def test_a_rule_finishes_it(self, admin, rule, website, step):
        assert step()["state"] == "done"
        budget = row_of(website)
        assert (budget.state, str(budget.finished_on), budget.nothing_more_on) == ("finished", "2026-12-16", None)
        row = RecordActivity.objects.filter(record_type="budget", record_id=budget.id, verb="closed").first()
        assert (row.source, row.actor_id) == ("rule", admin.user.id)

    def test_it_is_the_day_of_the_workspace(self, ws, rule, website, later):
        Workspace.objects.filter(pk=ws.pk).update(timezone="Pacific/Auckland")
        later("2026-12-15T20:00")
        assert row_of(website).finished_on.isoformat() == "2026-12-16"

    def test_a_running_timer_keeps_it_open(self, admin, ws, item, website, worked, later, live_events):
        """Before its end date, as no more time goes on it after that day."""
        add_rule(admin.user, ws, NEARLY, [FINISH])
        worked(line_of(website), 36, admin)
        fields = {"workspace": item.workspace, "project": item.project, "issue": item}
        timer = Timer.objects.create(user=admin.user, running_since=timezone.now(), **fields)
        later("2026-12-15T10:00")
        run = AutomationRun.objects.get()
        failed = run.steps[0]
        assert (failed["state"], failed["code"], failed["params"]) == ("failed", "still_open", {"count": 1})
        assert (run.state, row_of(website).state) == ("failed", "active")
        timer.delete()
        with live_events():
            admin.ok("post", f"automation-runs/{run.id}/retry/")
        run.refresh_from_db()
        assert (run.state, row_of(website).state) == ("done", "finished")

    def test_hours_to_approve_keep_it_open(self, admin, ws, rule, website, worked, step):
        for day in (1, 2):
            worked(line_of(website), 1, admin, date=f"2026-12-0{day}")
        ApprovalSetting.objects.create(workspace=ws, kind="time", is_on=True)
        failed = step()
        assert (failed["code"], failed["params"]) == ("still_open", {"count": 2})
        assert row_of(website).state == "active"

    def test_money_left_to_invoice_does_not_stop_it(self, admin, ws, rule, website, worked, step):
        turn_on(ws, "billing")
        worked(line_of(website), 10, admin)
        assert step()["state"] == "done"
        assert row_of(website).state == "finished" and not Invoice.objects.exists()

    def test_a_check_about_bookings_asks_a_person(self, monkeypatch, rule, website, step):
        path = f"{Bookings.__module__}.Bookings"
        monkeypatch.setattr(registry, "FINISH_CHECKS", [path])
        monkeypatch.setattr(Bookings, "taken_off", [])
        failed = step()
        assert (failed["state"], failed["code"]) == ("failed", "bookings_open")
        assert row_of(website).state == "active" and Bookings.taken_off == []

    def test_someone_elses_budget(self, person, ws, web, website, step):
        lead = person(money="own", projects=[web], project_role=20)
        rule = add_rule(lead.user, ws, "budget.past_end", [FINISH], projects=[web])
        failed = step()
        assert (failed["state"], failed["code"]) == ("failed", "not_allowed")
        assert row_of(website).state == "active"
        Budget.objects.filter(pk=website["id"]).update(owner=lead.user)
        [tried] = lead.ok("post", f"automations/{rule.id}/test/", {"record_id": website["id"]})["steps"]
        assert tried["state"] == "would"

    def test_already_finished(self, admin, rule, website, step):
        Budget.objects.filter(pk=website["id"]).update(state="finished", finished_on="2026-12-10")
        answer = admin.ok("post", f"automations/{rule.id}/test/", {"record_id": website["id"]})
        assert (answer["steps"][0]["state"], answer["steps"][0]["code"]) == ("skipped", "already_finished")

    def test_twice_in_one_rule(self, admin, ws, website, later):
        add_rule(admin.user, ws, "budget.past_end", [FINISH, FINISH, tell("budget_owner")])
        later("2026-12-16T10:00")
        steps = AutomationRun.objects.get().steps
        assert [(step["state"], step["code"]) for step in steps] == [
            *(("done", ""), ("skipped", "already_finished"), ("done", "")),
        ]

    def test_trying_it_out_changes_nothing(self, admin, rule, website, live_events):
        before = RecordActivity.objects.count()
        with mock.patch("plane.bgtasks.budget_task.check_budget.delay") as checked, live_events():
            [step] = admin.ok("post", f"automations/{rule.id}/test/", {"record_id": website["id"]})["steps"]
        assert step["state"] == "would"
        assert step["changes"] == [{"field": "budget_state", "old": "active", "new": "finished"}]
        assert row_of(website).state == "active" and row_of(website).finished_on is None
        assert RecordActivity.objects.count() == before and not checked.called

    def test_it_starts_another_rule(self, admin, ws, rule, website, step, told):
        other = add_rule(admin.user, ws, "budget.finished", [tell("budget_owner", text="Done")])
        step()
        assert told == [(admin.user.id, "Done")]
        assert AutomationRun.objects.get(automation=other).depth == 1

    def test_not_offered_for_a_finished_budget(self, admin, website):
        assert refused_part(admin, body_of({"key": "budget.finished"}, [FINISH])) == ("then", 0)
        offered = {row["key"]: row for row in admin.ok("get", "automations/options/")["triggers"]}
        assert offered["budget.finished"]["actions"] == ["tell", "make_work_item"]
        assert offered["budget.margin"]["actions"] == ["tell", "finish_budget"]
        assert offered["budget.percent"]["actions"] == ["tell", "make_work_item", "finish_budget"]
        assert offered["budget.margin"]["needs"] == ["margin"]
        can_finish = {key for key, row in offered.items() if "finish_budget" in row["actions"]}
        assert can_finish == {"budget.margin", "budget.percent", "budget.past_end"}

    def test_without_money_access(self, person, ws, web, website, later):
        body = body_of({"key": "budget.past_end"}, [FINISH], web, state="on")
        assert refused_part(person(projects=[web], project_role=20), body) == ("then", 0)
        lead = person(money="own", projects=[web], project_role=20)
        saved = lead.ok("post", "automations/", body)
        assert (saved["state"], saved["actions"]) == ("on", [FINISH])
        WorkspaceMember.objects.filter(member=lead.user).update(money_access="none")
        later("2026-12-16T10:00")
        rule = Automation.objects.get()
        assert (rule.state, rule.pause_reason) == ("paused", "owner_lost_access")
        assert row_of(website).state == "active"

    def test_someone_without_money_changes_it(self, admin, person, ws, web, website):
        """The rule would be theirs from then on, and they can't finish a budget."""
        rule = add_rule(admin.user, ws, "budget.past_end", [FINISH], projects=[web], state="off")
        lead = person(projects=[web], project_role=20)
        answer = lead.call("patch", f"automations/{rule.id}/", {"version": 1, "trigger": NEARLY})
        assert (answer.status_code, answer.data["part"], answer.data["index"]) == (400, "then", 0)

    def test_a_budget_of_another_workspace(self, admin, rule, southside):
        path = f"automations/{rule.id}/test/"
        assert admin.call("post", path, {"record_id": southside.plan["id"]}).status_code == 404
        assert admin.call("post", path, {"record_id": "nonsense"}).status_code == 404
        turn_on(southside.client.workspace, "automations")
        assert southside.call("post", path, {"record_id": southside.plan["id"]}).status_code == 404
        assert Budget.objects.get(pk=southside.plan["id"]).state == "active"


@pytest.mark.django_db(transaction=True)
class TestAtTheSameMoment:
    def test_two_rounds(self, admin, ws, website, worked, told):
        add_rule(admin.user, ws, NEARLY, [tell("budget_owner")])
        worked(line_of(website), 36, admin)
        at_once(tick, tick, tick)
        assert len(told) == 1 and AutomationRun.objects.count() == 1

    def test_two_rules_finish_it(self, admin, ws, website, worked):
        worked(line_of(website), 36, admin)
        for name in ("One", "Two"):
            add_rule(admin.user, ws, NEARLY, [FINISH], name=name)
        with mock.patch("plane.bgtasks.automations_task.run_automation.delay") as queued:
            tick()
        at_once(*[lambda call=call: execute(call.args[0]) for call in queued.call_args_list])
        states = sorted((run.steps[0]["state"], run.steps[0]["code"]) for run in AutomationRun.objects.all())
        assert states == [("done", ""), ("skipped", "already_finished")]
        assert row_of(website).state == "finished"
        assert RecordActivity.objects.filter(verb="closed").values("event_id").distinct().count() == 1

    def test_a_person_and_a_rule(self, admin, ws, website, worked):
        worked(line_of(website), 36, admin)
        add_rule(admin.user, ws, NEARLY, [FINISH])
        with mock.patch("plane.bgtasks.automations_task.run_automation.delay") as queued:
            tick()
        [call] = queued.call_args_list
        path = f"{admin.base}/budgets/{website['id']}/finish/"
        done, _ = at_once(lambda: Person(admin.user).post(path, {}, format="json"), lambda: execute(call.args[0]))
        step = AutomationRun.objects.get().steps[0]
        assert (done.status_code, step["state"], step["code"]) in (
            (200, "skipped", "already_finished"),
            (409, "done", ""),
        )
        assert RecordActivity.objects.filter(verb="closed").values("event_id").distinct().count() == 1


class TestEveryOneOfThem:
    CLOCK = {"every": "week", "weekday": 0, "day": 1, "time": "09:00"}

    @pytest.fixture
    def three(self, admin, web, bakery, worked):
        """Nine hours left, ten, and five over."""
        budgets = [admin.make_budget([DESIGN], project_id=str(web.id), name=name) for name in ("Nine", "Ten", "Over")]
        for budget, hours in zip(budgets, (31, 30, 45), strict=True):
            worked(line_of(budget), hours, admin)
        return budgets

    def weekly(self, *conditions):
        return {"key": "clock", "clock": self.CLOCK, "each": self.each(*conditions)}

    def each(self, *conditions):
        return {"about": "budget", "conditions": only(*conditions), "as": "each"}

    def names(self, admin, *conditions):
        answer = admin.ok("post", "automations/matches/", self.each(*conditions) | {"is_everywhere": True})
        assert answer["total"] == len(answer["first"])
        return answer["first"]

    def test_every_monday_each_budget_with_few_hours_left(self, admin, ws, three, told, later):
        trigger = self.weekly(when("left_minutes", "less", 600))
        add_rule(admin.user, ws, trigger, [tell("budget_owner", text="{name}, {hours_left}")])
        later("2026-12-21T09:00")
        assert sorted(text for _, text in told) == ["Nine, 9h", "Over, 0h"]

    def test_finished_ones_are_not_in_it(self, admin, ws, three, told, later, finish):
        finish(admin, three[0])
        trigger = self.weekly(when("left_minutes", "less", 600))
        add_rule(admin.user, ws, trigger, [tell("budget_owner", text="{name}")])
        later("2026-12-21T09:00")
        assert [text for _, text in told] == ["Over"]

    def test_how_many_match_now(self, admin, person, web, make_project, make_client, three, worked):
        few = when("left_minutes", "less", 600)
        assert self.names(admin, few) == ["Nine", "Over"]
        care = make_project("CARE")
        make_client("Lumen", care)
        worked(line_of(admin.make_budget([DESIGN], project_id=str(care.id))), 39, admin)
        assert self.names(admin, few) == ["Nine", "Over", "Website"]
        lead = person(projects=[web], project_role=20)
        body = self.each(few) | {"is_everywhere": False, "project_ids": [str(web.id)]}
        assert lead.ok("post", "automations/matches/", body)["first"] == ["Nine", "Over"]
        assert person(projects=[web]).refused_code("post", "automations/matches/", body) == 403

    def test_each_way_to_compare(self, admin, web, three, finish):
        building = {"name": "Building", "billing": "fixed", "price": "6000"}
        admin.make_budget([building], project_id=str(web.id), name="Open")
        assert self.names(admin, when("left_minutes", "empty")) == ["Open"]
        assert self.names(admin, when("left_minutes", "not_empty")) == ["Nine", "Ten", "Over"]
        assert self.names(admin, when("left_minutes", "is", 600)) == ["Ten"]
        assert self.names(admin, when("left_minutes", "is_not", 600)) == ["Nine", "Over", "Open"]
        assert self.names(admin, when("left_minutes", "more", 540)) == ["Ten"]
        assert self.names(admin, when("left_minutes", "less", 0)) == ["Over"]
        finish(admin, three[1])
        assert self.names(admin, when("budget_state", "is", ["finished"])) == ["Ten"]
        assert self.names(admin, when("left_minutes", "empty")) == ["Ten", "Open"]

    def test_each_run_looks_at_one_budget(self, admin, ws, three, told, later):
        """500 budgets are 500 runs, so a run never adds up all of them."""
        trigger = self.weekly(when("left_minutes", "less", 600))
        add_rule(admin.user, ws, trigger, [tell("budget_owner")])
        real, sizes = budget_sums, []

        def counted(budgets, *args, **kwargs):
            sizes.append(len(budgets))
            return real(budgets, *args, **kwargs)

        with mock.patch("plane.utils.automations.parts.budgets.budget_sums", counted):
            later("2026-12-21T09:00")
        assert len(told) == 2 and sizes == [3, 1, 1]


class TestReadyMade:
    def turn_on(self, admin, key, text):
        [recipe] = [row for row in admin.ok("get", "automation-recipes/")["recipes"] if row["key"] == key]
        rule = filled(recipe, {})
        rule["actions"][0]["text"] = text
        body = {**rule, "name": key, "is_everywhere": True, "recipe": key, "state": "on"}
        saved = admin.ok("post", "automations/", body)
        assert (saved["missing"], saved["warnings"], saved["state"]) == ([], [], "on")
        return recipe

    def test_for_a_low_margin(self, admin, person, web, website, costs, worked, told, later):
        marco = person(projects=[web])
        costs(marco, 85)
        recipe = self.turn_on(admin, "budget_margin", "{name} for {client}: {margin}")
        assert recipe["trigger"] == LOW
        assert [blank["key"] for blank in recipe["blanks"]] == ["margin"]
        worked(line_of(website), 10, marco)
        later("2026-12-15T10:05")
        assert told == [(admin.user.id, "Website for Bakery: 15.0")]

    def test_for_the_end_date(self, admin, person, web, website, told, later):
        ada = person(projects=[web])
        Budget.objects.filter(pk=website["id"]).update(owner=ada.user)
        recipe = self.turn_on(admin, "budget_past_end", "{name} ended on {ends_on}")
        assert (recipe["trigger"], recipe["blanks"]) == ({"key": "budget.past_end"}, [])
        later("2026-12-16T10:00")
        assert told == [(ada.user.id, "Website ended on 15 Dec 2026")]
