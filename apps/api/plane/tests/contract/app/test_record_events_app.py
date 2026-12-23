# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Every change to what exists today is published once: work items, projects, updates, requests, reviews, contacts."""

import json

import pytest
from django.utils import timezone

from plane.bgtasks import issue_activities_task
from plane.bgtasks.issue_activities_task import issue_activity
from plane.db.models import (
    ClientCompany,
    ClientCompanyProject,
    ClientContact,
    ClientWorkItem,
    Cycle,
    Intake,
    Issue,
    Module,
    Project,
    ProjectUpdate,
    RecordActivity,
    ReviewRound,
    State,
)
from plane.tests.factories import ProjectFactory, ProjectMemberFactory, UserFactory
from plane.tests.team import BASE, client_for
from plane.utils.client_portal import claim_client_contacts

pytestmark = [pytest.mark.contract, pytest.mark.django_db]


@pytest.fixture(autouse=True)
def quiet(monkeypatch):
    """The older tasks have their own tests. Here only the new events count."""
    for task in (issue_activities_task.notifications, issue_activities_task.client_work_item_changed):
        monkeypatch.setattr(task, "delay", lambda *args, **kwargs: None)


@pytest.fixture
def states(ws, project):
    return {
        name: State.objects.create(name=name, group=group, project=project, workspace=ws, default=name == "Todo")
        for name, group in (("Todo", "unstarted"), ("Doing", "started"), ("Done", "completed"))
    }


@pytest.fixture
def issue(ws, project, states):
    return Issue.objects.create(name="Homepage", project=project, workspace=ws, state=states["Todo"])


@pytest.fixture
def happens(ws, project, issue, events):
    """Run issue_activity the way the views do, and get the events."""

    def run(kind, requested=None, current=None, issue_id=issue.id, **extra):
        return events(
            lambda: issue_activity(
                type=kind,
                requested_data=json.dumps(requested) if requested is not None else None,
                current_instance=json.dumps(current) if current is not None else None,
                issue_id=str(issue_id) if issue_id else None,
                actor_id=str(ws.owner_id),
                project_id=str(project.id),
                epoch=int(timezone.now().timestamp()),
                **extra,
            )
        )

    return run


class TestWorkItems:
    @pytest.mark.parametrize(
        "kind, requested, verb",
        [
            ("issue.activity.created", {"name": "Homepage"}, "created"),
            ("issue.activity.deleted", {}, "deleted"),
            ("comment.activity.created", {"comment_html": "<p>Private</p>"}, "commented"),
        ],
    )
    def test_made_deleted_and_commented(self, ws, project, issue, happens, kind, requested, verb):
        [event] = happens(kind, requested)
        assert (event["record_type"], event["record_id"], event["verb"]) == ("work_item", str(issue.id), verb)
        assert (event["workspace_id"], event["slug"]) == (str(ws.id), "northside")
        assert (event["project_id"], event["actor_id"]) == (str(project.id), str(ws.owner_id))
        # The text of a comment stays with the comment
        assert (event["changes"], event["source"], event["depth"]) == ([], "app", 0)

    def test_state_change_carries_id_and_name(self, states, happens):
        todo, doing = states["Todo"], states["Doing"]
        [event] = happens("issue.activity.updated", {"state_id": str(doing.id)}, {"state_id": str(todo.id)})
        assert event["verb"] == "updated"
        assert event["changes"] == [
            {
                "field": "state",
                "old": {"id": str(todo.id), "name": "Todo"},
                "new": {"id": str(doing.id), "name": "Doing"},
                "is_money": False,
            }
        ]

    def test_several_fields_are_one_event(self, happens):
        [event] = happens(
            "issue.activity.updated",
            {"name": "Home", "priority": "high", "target_date": "2027-01-10"},
            {"name": "Homepage", "priority": "none", "target_date": None},
        )
        assert [(row["field"], row["old"], row["new"]) for row in event["changes"]] == [
            ("name", "Homepage", "Home"),
            ("priority", "none", "high"),
            ("target_date", None, "2027-01-10"),
        ]

    def test_an_update_that_changes_nothing_is_no_event(self, happens):
        assert happens("issue.activity.updated", {"name": "Homepage"}, {"name": "Homepage"}) == []

    def test_five_items_added_to_a_cycle_are_five_events(self, ws, project, happens):
        cycle = Cycle.objects.create(name="Week 1", project=project, workspace=ws, owned_by=ws.owner)
        issues = [Issue.objects.create(name=f"Item {n}", project=project, workspace=ws) for n in range(5)]
        created = [{"fields": {"cycle": str(cycle.id), "issue": str(row.id)}} for row in issues]
        published = happens(
            "cycle.activity.created",
            {"cycles_list": []},
            {"updated_cycle_issues": [], "created_cycle_issues": json.dumps(created)},
            # As the view does: the items are in the data
            issue_id=None,
        )
        assert {event["record_id"] for event in published} == {str(row.id) for row in issues}
        assert len(published) == 5
        assert published[0]["changes"] == [
            {"field": "cycles", "old": None, "new": {"id": str(cycle.id), "name": "Week 1"}, "is_money": False}
        ]

    def test_module_and_link(self, ws, project, happens):
        module = Module.objects.create(name="Launch", project=project, workspace=ws)
        [event] = happens("module.activity.created", {"module_id": str(module.id)})
        assert event["changes"][0]["new"] == {"id": str(module.id), "name": "Launch"}
        [event] = happens("link.activity.created", {"url": "https://example.test"})
        assert (event["changes"][0]["field"], event["changes"][0]["new"]) == ("link", "https://example.test")
        [event] = happens("attachment.activity.created", None, {"id": None, "asset": "logo.png"})
        assert (event["verb"], event["changes"][0]["field"]) == ("updated", "attachment")

    @pytest.mark.parametrize("kind", ["created", "deleted"])
    def test_a_relation_is_an_event_for_both(self, ws, project, issue, happens, kind):
        """The other one can be in another project, and its event says so."""
        shop = ProjectFactory(workspace=ws, name="Shop", identifier="SHOP")
        other = Issue.objects.create(name="Basket", project=shop, workspace=ws)
        requested = {"issues": [str(other.id)], "related_issue": str(other.id), "relation_type": "blocked_by"}
        published = {event["record_id"]: event for event in happens(f"issue_relation.activity.{kind}", requested)}
        assert set(published) == {str(issue.id), str(other.id)}
        assert published[str(other.id)]["project_id"] == str(shop.id)
        side = "new" if kind == "created" else "old"
        mine, theirs = published[str(issue.id)]["changes"][0], published[str(other.id)]["changes"][0]
        assert (mine["field"], mine[side]) == ("blocked_by", {"id": str(other.id), "name": "SHOP-1"})
        assert (theirs["field"], theirs[side]) == ("blocking", {"id": str(issue.id), "name": "WEB-1"})
        assert mine["old" if side == "new" else "new"] is None

    @pytest.mark.parametrize(
        "kind",
        ["issue_reaction.activity.created", "issue_vote.activity.created", "comment.activity.deleted"],
    )
    def test_everything_else_is_no_event(self, happens, kind):
        assert happens(kind, {"reaction": "128077", "vote": 1, "comment_id": None}) == []

    def test_source_and_depth_pass_through(self, happens):
        [event] = happens("issue.activity.updated", {"name": "x", "_source": "rule", "_depth": 2}, {"name": "Homepage"})
        assert (event["source"], event["depth"]) == ("rule", 2)
        [event] = happens(
            "issue.activity.updated", {"name": "y", "_source": "nonsense", "_depth": "x"}, {"name": "Homepage"}
        )
        assert (event["source"], event["depth"]) == ("app", 0)

    def test_a_negative_depth_does_not_count(self, happens):
        """It would let a rule run more often than the limit."""
        requested = {"name": "x", "_source": "rule", "_depth": -5}
        [event] = happens("issue.activity.updated", requested, {"name": "Homepage"})
        assert (event["source"], event["depth"]) == ("rule", 0)

    @pytest.fixture
    def at_once(self, monkeypatch):
        """The views queue issue_activity. Here it runs right away."""
        monkeypatch.setattr(issue_activity, "delay", issue_activity)

    @pytest.mark.usefixtures("at_once")
    @pytest.mark.parametrize("format", ["json", "multipart"])
    def test_a_request_cannot_say_where_it_came_from(self, admin, project, states, events, format):
        url, claim = f"{BASE}/projects/{project.id}/issues/", {"_source": "rule", "_depth": -1000}
        made = events(lambda: admin.post(url, {"name": "x", **claim}, format=format))
        assert only(made, "work_item")["verb"] == "created"
        issue = Issue.objects.get(name="x")
        changed = events(
            lambda: admin.patch(f"{url}{issue.id}/", {"name": "y", "_source": "bulk", "_depth": 3}, format=format)
        )
        assert only(changed, "work_item")["verb"] == "updated"
        assert [(event["source"], event["depth"]) for event in (*made, *changed)] == [("app", 0)] * 2

    @pytest.mark.usefixtures("at_once")
    def test_neither_can_one_through_the_api(self, workspace, api_key_client, create_user, events):
        project = ProjectFactory(workspace=workspace, name="Shop", identifier="SHOP")
        ProjectMemberFactory(project=project, workspace=workspace, member=create_user, role=20)
        State.objects.create(name="Todo", group="unstarted", project=project, workspace=workspace, default=True)
        url = f"/api/v1/workspaces/{workspace.slug}/projects/{project.id}/issues/"
        claim = {"_source": "bulk", "_depth": 3}
        made = events(lambda: api_key_client.post(url, {"name": "x", **claim}, format="json"))
        issue = Issue.objects.get(name="x")
        changed = events(lambda: api_key_client.patch(f"{url}{issue.id}/", {"name": "y", **claim}, format="json"))
        found = [event for event in (*made, *changed) if event["record_type"] == "work_item"]
        assert [(event["verb"], event["source"], event["depth"]) for event in found] == [
            ("created", "app", 0),
            ("updated", "app", 0),
        ]

    @pytest.mark.usefixtures("at_once")
    def test_nor_one_inside_an_intake_request(self, ws, admin, project, states, events):
        Project.objects.filter(pk=project.pk).update(intake_view=True)
        Intake.objects.create(name="Intake", project=project, workspace=ws, is_default=True)
        State.all_state_objects.create(name="Triage", group="triage", project=project, workspace=ws)
        url = f"{BASE}/projects/{project.id}/inbox-issues/"
        made = admin.post(url, {"issue": {"name": "x"}}, format="json")
        assert made.status_code == 200, made.data
        issue = Issue.all_objects.get(name="x")
        published = events(
            lambda: admin.patch(
                f"{url}{issue.id}/", {"issue": {"name": "y", "_source": "bulk", "_depth": 3}}, format="json"
            )
        )
        assert [(event["source"], event["depth"]) for event in published if event["record_type"] == "work_item"] == [
            ("app", 0)
        ]

    def test_a_broken_event_never_stops_notifications(self, happens, monkeypatch):
        told = []
        monkeypatch.setattr(issue_activities_task.notifications, "delay", lambda **kwargs: told.append(kwargs["type"]))

        def broken(*args):
            raise ValueError("Broken")

        monkeypatch.setattr(issue_activities_task, "work_item_events", broken)
        assert happens("issue.activity.updated", {"name": "x"}, {"name": "Homepage"}, notification=True) == []
        assert told == ["issue.activity.updated"]


def only(published, record_type):
    rows = [event for event in published if event["record_type"] == record_type]
    assert len(rows) == 1, published
    return rows[0]


class TestProjects:
    def test_made_in_the_app(self, ws, admin, events):
        data = {"name": "Shop", "identifier": "SHOP", "network": 0}
        published = events(lambda: admin.post(f"{BASE}/projects/", data, format="json"))
        event = only(published, "project")
        project = ws.workspace_project.get(identifier="SHOP")
        assert (event["verb"], event["source"], event["actor_id"]) == ("created", "app", str(ws.owner_id))
        assert event["record_id"] == event["project_id"] == str(project.id)

    def test_made_with_a_client(self, admin, events):
        data = {"name": "Bakery", "email": "cleo@bakery.test"}
        published = events(lambda: admin.post(f"{BASE}/clients/", data, format="json"))
        assert only(published, "project")["verb"] == "created"

    def test_made_through_the_api(self, workspace, api_key_client, create_user, events):
        data = {"name": "Shop", "identifier": "SHOP"}
        url = f"/api/v1/workspaces/{workspace.slug}/projects/"
        event = only(events(lambda: api_key_client.post(url, data, format="json")), "project")
        assert (event["verb"], event["source"], event["actor_id"]) == ("created", "api", str(create_user.id))


class TestUpdates:
    def test_posted_changed_and_deleted(self, admin, ws, project, events):
        url = f"{BASE}/projects/{project.id}/updates/"
        [event] = events(lambda: admin.post(url, {"health": "on_track", "text": "Good"}, format="json"))
        update = ProjectUpdate.objects.get()
        assert (event["record_type"], event["record_id"]) == ("project_update", str(update.id))
        assert (event["verb"], event["project_id"]) == ("created", str(project.id))

        [event] = events(
            lambda: admin.patch(f"{url}{update.id}/", {"health": "at_risk", "text": "Good"}, format="json")
        )
        assert event["verb"] == "updated"
        assert event["changes"] == [{"field": "health", "old": "on_track", "new": "at_risk", "is_money": False}]
        assert events(lambda: admin.patch(f"{url}{update.id}/", {"text": "Good"}, format="json")) == []

        [event] = events(lambda: admin.delete(f"{url}{update.id}/"))
        assert (event["verb"], event["record_id"]) == ("deleted", str(update.id))

    def test_the_client_who_reads_it_is_named(self, admin, ws, project, bakery, events):
        url = f"{BASE}/projects/{project.id}/updates/"
        events(lambda: admin.post(url, {"health": "on_track", "text": "Good"}, format="json"))
        data = {"company_id": str(bakery.id)}
        [event] = events(lambda: admin.patch(f"{url}{ProjectUpdate.objects.get().id}/", data, format="json"))
        assert event["changes"][0]["new"] == {"id": str(bakery.id), "name": "Bakery"}


@pytest.fixture
def bakery(ws, project):
    company = ClientCompany.objects.create(workspace=ws, name="Bakery", request_project=project)
    ClientCompanyProject.objects.create(company=company, project=project)
    return company


@pytest.fixture
def cleo(bakery):
    user = UserFactory(first_name="Cleo", last_name="Park", email="cleo@bakery.test")
    ClientContact.objects.create(company=bakery, email=user.email, user=user, invited_at=timezone.now())
    return user


class TestClients:
    def test_request_in(self, ws, project, cleo, states, events):
        client = client_for(cleo)
        form = client.get(f"/api/portal/{ws.slug}/").data["companies"][0]["request_types"][0]
        answers = {row["id"]: "Soon" for row in form["questions"] if row["required"]}
        data = {"request_type_id": form["id"], "name": "New menu", "answers": answers}
        event = only(events(lambda: client.post(f"/api/portal/{ws.slug}/items/", data, format="json")), "request")
        assert event["record_id"] == str(ClientWorkItem.objects.get().id)
        assert (event["verb"], event["project_id"], event["actor_id"]) == ("created", str(project.id), str(cleo.id))

    def test_review_sent_and_answered(self, ws, project, admin, cleo, bakery, issue, events):
        item = ClientWorkItem.objects.create(project=project, issue=issue, company=bakery)
        url = f"{BASE}/projects/{project.id}/issues/{issue.id}/client/reviews/"
        event = only(events(lambda: admin.post(url, {"note": "Have a look"}, format="json")), "review")
        review = ReviewRound.objects.get()
        assert (event["verb"], event["record_id"], event["actor_id"]) == ("sent", str(review.id), str(ws.owner_id))
        assert "Have a look" not in json.dumps(event)

        client = client_for(cleo)
        url = f"/api/portal/{ws.slug}/items/{item.id}/reviews/{review.id}/"
        event = only(events(lambda: client.post(url, {"decision": "approved"}, format="json")), "review")
        assert (event["verb"], event["actor_id"]) == ("answered", str(cleo.id))
        assert event["changes"] == [{"field": "decision", "old": None, "new": "approved", "is_money": False}]
        # The first answer counts, a second one is no event
        assert events(lambda: client.post(url, {"decision": "changes", "comment": "No"}, format="json")) == []

    def test_opening_the_invitation_twice_is_one_event(self, ws, bakery, events):
        user = UserFactory(email="nina@bakery.test")
        contact = ClientContact.objects.create(company=bakery, email=user.email, invited_at=timezone.now())
        client = client_for(user)

        def join():
            data = {"token": contact.token}
            assert client.post(f"/api/portal/{ws.slug}/join/", data, format="json").status_code == 200

        [event] = events(join)
        assert (event["record_type"], event["record_id"]) == ("client_contact", str(contact.id))
        assert (event["verb"], event["actor_id"], event["project_id"]) == ("joined", str(user.id), None)
        assert events(join) == []
        assert RecordActivity.objects.filter(record_type="client_contact").count() == 1

    def test_joining_by_signing_in_is_one_event(self, ws, bakery, events):
        user = UserFactory(email="nina@bakery.test")
        invited = ClientContact.objects.create(company=bakery, email="Nina@bakery.test", invited_at=timezone.now())
        saved = ClientContact.objects.create(
            company=ClientCompany.objects.create(workspace=ws, name="Diner"), email=user.email
        )

        [event] = events(lambda: claim_client_contacts(user))
        assert (event["record_type"], event["record_id"]) == ("client_contact", str(invited.id))
        assert (event["verb"], event["actor_id"]) == ("joined", str(user.id))
        saved.refresh_from_db()
        assert saved.user_id is None
        assert events(lambda: claim_client_contacts(user)) == []
