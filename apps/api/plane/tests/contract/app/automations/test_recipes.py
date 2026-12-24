# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Ready-made rules: eighteen sentences with a few blanks, each a rule like any other once it's saved."""

from copy import deepcopy
from datetime import timedelta
from unittest import mock

import pytest
from django.utils import timezone

from plane.db.models import (
    Automation,
    AutomationMark,
    AutomationRun,
    Budget,
    ClientContact,
    Deal,
    Issue,
    IssueAssignee,
    PersonCost,
    ProjectUpdate,
    ReviewRound,
    TimeEntry,
    WorkspaceMember,
)
from plane.utils.automations import clock
from plane.utils.automations.parts import recipes
from plane.utils.modules import turn_on

from .helpers import BASE, add_item, add_request, add_review, add_rule, api, event, share, tell

pytestmark = [pytest.mark.contract, pytest.mark.django_db]

KEYS = [
    "review_waits",
    "request_new",
    "request_finished",
    "work_late",
    "work_urgent",
    "ask_updates",
    "review_changes",
    "review_approved",
    "health_drops",
    "client_new",
    "contact_joined",
    "late_list",
    "monthly_report",
    "due_date",
    "long_entry",
    "deal_won",
    "budget_margin",
    "budget_past_end",
]


@pytest.fixture(autouse=True)
def sales(ws):
    turn_on(ws, "sales")


def recipes_for(user, **params):
    return api(user).get(f"{BASE}/automation-recipes/", params)


def fill(value, key):
    """The texts in someone's language, as the web app fills them in."""
    if isinstance(value, dict):
        if set(value) == {"key"} and str(value["key"]).startswith("automation_rules.recipes."):
            return "Late:{list}" if key == "late_list" else f"{key} for {{name}}"
        return {name: fill(item, key) for name, item in value.items()}
    return [fill(item, key) for item in value] if isinstance(value, list) else value


def filled(recipe, values):
    """The recipe with its texts and blanks filled in, ready to save."""
    data = fill(deepcopy({name: recipe[name] for name in ("trigger", "conditions", "actions")}), recipe["key"])
    for blank in recipe["blanks"]:
        if blank["key"] not in values:
            continue
        for path in blank["paths"]:
            part = data
            for step in path[:-1]:
                part = part[step]
            part[path[-1]] = values[blank["key"]]
    return data


def all_recipes(user):
    return {recipe["key"]: recipe for recipe in recipes_for(user).json()["recipes"]}


@pytest.fixture
def scene(ws, tess, omar, web, acme):
    """One of everything a ready-made rule waits for: ``{key: what happens}``."""
    web.project_lead = tess
    web.save()
    now = timezone.now()
    today = now.date()
    late = add_item(web, "Late", people=[omar], target_date=today - timedelta(days=9))
    urgent = add_item(web, "Urgent", priority="urgent")
    request = add_request(web, acme)
    asked = share(add_item(web, "Asked", state_name="Done"), acme, is_request=True)
    review = add_review(share(add_item(web, "Page", people=[omar]), acme), created_at=now - timedelta(days=9))
    update = ProjectUpdate.objects.create(project=web, workspace=ws, health="at_risk", text="Slow", author=tess)
    entry = TimeEntry.objects.create(issue=urgent, project=web, work_item="Urgent", user=omar, date=today, minutes=600)
    contact = ClientContact.objects.get(company=acme)

    WorkspaceMember.objects.filter(workspace=ws, member=omar).update(money_access="own")
    made = api(tess).post(
        f"{BASE}/deals/", {"name": "Shop", "client_id": str(acme.id), "owner_id": str(omar.id)}, format="json"
    )
    deal = Deal.objects.get(pk=made.data["id"])

    # It ended yesterday, and ten hours at 100 by someone who costs 85 leave 15 percent
    line = {"name": "Design", "quantity": "40", "price": "100"}
    budget = {"name": "Shop", "project_id": str(web.id), "ends_on": str(today - timedelta(days=1)), "lines": [line]}
    made = api(tess).post(f"{BASE}/budgets/", budget, format="json")
    service = Budget.objects.get(pk=made.data["id"]).services.get()
    hours = {"minutes": 600, "billable_minutes": 600, "service": service}
    TimeEntry.objects.create(issue=urgent, project=web, work_item="Urgent", user=omar, date=today, **hours)
    PersonCost.objects.create(workspace=ws, person=omar, amount=85, currency="USD")

    def answer(decision):
        ReviewRound.objects.filter(pk=review.pk).update(decision=decision)
        return event("review", "answered", review, changes=[("decision", "", decision)])

    def finish():
        states = {state.name: str(state.id) for state in web.project_state.all()}
        return event("work_item", "updated", asked.issue, changes=[("state", states["Doing"], states["Done"])])

    update_event = event("project_update", "created", update)
    return {
        "review_waits": None,
        "request_new": lambda: event("request", "created", request),
        "request_finished": finish,
        "work_late": None,
        "work_urgent": lambda: event("work_item", "created", urgent),
        "ask_updates": None,
        "review_changes": lambda: answer("changes"),
        "review_approved": lambda: answer("approved"),
        "health_drops": lambda: update_event,
        "client_new": lambda: event("client", "created", acme),
        "contact_joined": lambda: event("client_contact", "joined", contact),
        "late_list": None,
        "monthly_report": None,
        "due_date": lambda: event("work_item", "created", urgent),
        "long_entry": lambda: event("time_entry", "created", entry),
        "deal_won": lambda: event("deal", "won", deal),
        "budget_margin": None,
        "budget_past_end": None,
        "late": late,
    }


def test_all_eighteen(tess, ws):
    assert sorted(recipe["key"] for recipe in recipes_for(tess).json()["recipes"]) == sorted(KEYS)
    # The ones about invoices are only there with Billing on
    keys = [recipe.key for recipe in recipes()]
    assert set(keys) == {*KEYS, "invoice_opened", "invoice_late"} and len(keys) == len(KEYS) + 2


@pytest.mark.parametrize("key", KEYS)
def test_every_recipe_becomes_a_working_rule(
    key, ws, tess, omar, web, scene, fire, told, mailbox, history, django_capture_on_commit_callbacks
):
    history.side_effect = None
    recipe = all_recipes(tess)[key]
    person = [{"user": str(omar.id)}]
    data = filled(recipe, {"person": person, "people": person, "project": {"id": str(web.id)}})
    answer = api(tess).post(
        f"{BASE}/automations/",
        {**data, "name": key, "is_everywhere": True, "recipe": key, "state": "on"},
        format="json",
    )
    assert answer.status_code == 201, answer.data
    assert answer.data["missing"] == [] and answer.data["warnings"] == [] and answer.data["state"] == "on"
    if scene[key]:
        fire(scene[key]())
    else:
        # What was over the line already is left alone, so look as if it just went over
        AutomationMark.all_objects.all().delete()
        Automation.objects.update(clock_done_on=None)
        with (
            mock.patch("plane.utils.automations.clock.TOO_LATE", timedelta(days=99)),
            django_capture_on_commit_callbacks(execute=True),
        ):
            clock.tick(timezone.now().replace(hour=12))
    states = {(run.state, run.reason.get("code", "")) for run in AutomationRun.objects.all()}
    assert states == {("done", "")}, [run.steps for run in AutomationRun.objects.all()]
    steps = [step for run in AutomationRun.objects.all() for step in run.steps]
    assert steps and {step["state"] for step in steps} == {"done"}, steps


class TestWhatTheySay:
    """The parts that are easy to get subtly wrong."""

    def make(self, user, key, **values):
        data = filled(all_recipes(user)[key], values)
        answer = api(user).post(
            f"{BASE}/automations/",
            {**data, "name": key, "is_everywhere": True, "recipe": key, "state": "on"},
            format="json",
        )
        assert answer.status_code == 201, answer.data

    def test_a_request_goes_to_one_person_who_hears_about_it(self, tess, omar, scene, fire, told, history):
        self.make(tess, "request_new", person=[{"user": str(omar.id)}])
        fire(scene["request_new"]())
        issue = Issue.objects.get(name="Spring page")
        assert list(IssueAssignee.objects.filter(issue=issue).values_list("assignee", flat=True)) == [omar.id]
        assert told.names == ["Omar"]

    def test_raising_the_priority_never_lowers_it(self, tess, web, acme, scene, fire, told, history):
        self.make(tess, "review_changes")
        review = add_review(share(add_item(web, "Hot", priority="urgent"), acme), decision="changes")
        fire(event("review", "answered", review, changes=[("decision", "", "changes")]))
        assert Issue.objects.get(name="Hot").priority == "urgent"

    def test_a_due_date_someone_set_stays(self, tess, web, scene, fire, history):
        self.make(tess, "due_date")
        due = timezone.now().date() + timedelta(days=30)
        item = add_item(web, "Planned", target_date=due)
        fire(event("work_item", "created", item))
        item.refresh_from_db()
        assert item.target_date == due

    def test_eight_hours_is_fine(self, ws, tess, web, omar, scene, fire, told):
        self.make(tess, "long_entry")
        for minutes in (480, 481):
            entry = TimeEntry.objects.create(
                issue=scene["late"],
                project=web,
                work_item="Late",
                user=omar,
                date=timezone.now().date(),
                minutes=minutes,
            )
            fire(event("time_entry", "created", entry))
        assert told.names == ["Omar"]

    def test_good_news_does_not_alarm_anyone(self, ws, tess, web, scene, fire, told):
        self.make(tess, "health_drops")
        update = ProjectUpdate.objects.create(project=web, workspace=ws, health="on_track", text="Fine", author=tess)
        fire(event("project_update", "created", update))
        assert told.messages == []


class TestList:
    def test_blanks_left_open_make_a_draft(self, tess, ws):
        """Everything still open is missing, and nothing else is."""
        open_blanks = {
            "request_new": ["nothing_to_change", "person"],
            "work_urgent": ["person"],
            "client_new": ["project"],
            "monthly_report": [],
            "work_late": [],
        }
        for key, missing in open_blanks.items():
            data = filled(all_recipes(tess)[key], {})
            answer = api(tess).post(
                f"{BASE}/automations/", {**data, "name": key, "is_everywhere": True, "recipe": key}, format="json"
            )
            assert answer.status_code == 201, answer.data
            assert [part["code"] for part in answer.data["missing"]] == missing, key

    def test_blanks_point_at_their_place(self, tess, ws):
        for recipe in recipes_for(tess).json()["recipes"]:
            for blank in recipe["blanks"]:
                assert blank["paths"]
                for path in blank["paths"]:
                    part = recipe
                    for step in path:
                        part = part[step]

    def test_which_ones_are_used(self, ws, tess, lena, web, shop):
        add_rule(tess, ws, actions=[tell(tess)], recipe="work_late")
        add_rule(tess, ws, actions=[tell(tess)], recipe="work_urgent", projects=[web], state="off")
        add_rule(tess, ws, actions=[tell(tess)], recipe="due_date", projects=[shop])

        def used(user, **params):
            found = recipes_for(user, **params).json()["recipes"]
            return {recipe["key"] for recipe in found if recipe["is_used"]}

        assert used(tess) == {"work_late", "work_urgent", "due_date"}
        assert used(lena, project=str(web.id)) == {"work_late", "work_urgent"}

    def test_a_project_admin_gets_recipes_for_one_project(self, ws, tess, lena, omar, gina, web, shop, other):
        # All but the one about a margin
        assert len(recipes_for(lena, project=str(web.id)).json()["recipes"]) == 17
        assert recipes_for(lena).status_code == 200
        assert recipes_for(lena, project=str(shop.id)).status_code == 404
        assert recipes_for(omar, project=str(web.id)).status_code == 403
        assert recipes_for(omar).status_code == 403 and recipes_for(gina).status_code == 403
        assert recipes_for(tess, project=str(other.project.id)).status_code == 404
        assert recipes_for(tess, project="x").status_code == 400

    def test_recipes_follow_modules(self, tess, ws, monkeypatch):
        def shown(*modules):
            for place in ("plane.utils.automations.parts.modules_on", "plane.utils.modules.modules_on"):
                monkeypatch.setattr(place, lambda slug: {"automations", *modules})
            return {recipe["key"] for recipe in recipes_for(tess).json()["recipes"]}

        assert shown("projects") == {"work_late", "work_urgent", "health_drops", "late_list", "due_date"}
        assert shown("projects", "time") - shown("projects") == {"long_entry"}
        assert len(shown("projects", "clients")) == 14 and shown() == set()

    def test_an_unknown_recipe(self, tess, ws):
        body = {"name": "Rule", "is_everywhere": True, "trigger": {}, "actions": []}
        for recipe in ("nothing", 5, ["work_late"]):
            answer = api(tess).post(f"{BASE}/automations/", {**body, "recipe": recipe}, format="json")
            assert answer.status_code == 400 and answer.data["error"]
        for recipe in ("", None):
            assert api(tess).post(f"{BASE}/automations/", {**body, "recipe": recipe}, format="json").status_code == 201


def test_rules_never_write_to_clients_while_clients_are_off(ws, tess, web, acme, fire, mailbox, monkeypatch):
    """Their portal is closed too, so a link would lead nowhere."""
    item = add_item(web)
    share(item, acme)
    for action in (
        {"do": "email_client", "subject": "Hi", "text": "Hi"},
        {"do": "comment", "text": "Hi", "for_client": True},
    ):
        rule = add_rule(tess, ws, actions=[action])
        monkeypatch.setattr("plane.utils.automations.parts.modules_on", lambda slug: {"projects", "automations"})
        fire(event("work_item", "created", item))
        rule.refresh_from_db()
        assert (rule.state, rule.pause_reason) == ("paused", "missing")
    options = api(tess).get(f"{BASE}/automations/options/").data["triggers"][0]
    assert "email_client" not in options["actions"] and "comment" in options["actions"]
    assert mailbox.outbox == []
