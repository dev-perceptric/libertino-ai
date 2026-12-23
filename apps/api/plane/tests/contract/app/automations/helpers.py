# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""What the tests of automations share: people, projects, clients, rules and events."""

# Python imports
import json
from contextlib import nullcontext
from importlib.util import find_spec
from unittest import mock
from uuid import uuid4

# Django imports
from django.utils import timezone

# Third party imports
from rest_framework.test import APIClient

# Module imports
from plane.bgtasks.issue_activities_task import issue_activity
from plane.db.models import (
    Automation,
    ClientCompany,
    ClientCompanyProject,
    ClientContact,
    ClientWorkItem,
    Intake,
    IntakeIssue,
    Issue,
    IssueActivity,
    IssueAssignee,
    ReviewRound,
    State,
)
from plane.tests.factories import ProjectFactory, ProjectMemberFactory, UserFactory, WorkspaceMemberFactory
from plane.utils import modules
from plane.utils.automations.engine import on_event
from plane.utils.time_tracking import team_project_ids

BASE = "/api/workspaces/northside"
GROUPS = {"Backlog": "backlog", "Todo": "unstarted", "Doing": "started", "Done": "completed", "Cancelled": "cancelled"}
NO_CONDITIONS = {"join": "all", "items": []}


def api(user):
    client = APIClient()
    client.force_authenticate(user=user)
    return client


def turn_on_modules(workspace):
    """Rules are off until a workspace turns them on. Without the switches, everything is on."""
    if hasattr(modules, "turn_on"):
        modules.turn_on(workspace, "automations")


def add_person(workspace, name, role=15, **projects):
    """Someone in the workspace. ``projects`` holds ``key=(project, role)``."""
    first, last = name.split(" ")
    user = UserFactory(first_name=first, last_name=last, display_name=first.lower())
    WorkspaceMemberFactory(workspace=workspace, member=user, role=role)
    for project, project_role in projects.values():
        ProjectMemberFactory(project=project, workspace=workspace, member=user, role=project_role)
    return user


def add_project(workspace, key, **fields):
    project = ProjectFactory(workspace=workspace, name=f"Project {key}", identifier=key, **fields)
    ProjectMemberFactory(project=project, workspace=workspace, member=workspace.owner, role=20)
    for name, group in GROUPS.items():
        State.objects.create(name=name, group=group, project=project, workspace=workspace, default=name == "Todo")
    return project


def add_client(workspace, name, *projects, contact=None):
    company = ClientCompany.objects.create(workspace=workspace, name=name)
    for project in projects:
        ClientCompanyProject.objects.create(company=company, project=project)
    if contact:
        first, last = contact.split(" ")
        user = UserFactory(first_name=first, last_name=last, display_name=first.lower())
        ClientContact.objects.create(
            company=company,
            invited_at=timezone.now(),
            email=user.email,
            user=user,
            name=contact,
            joined_at=timezone.now(),
        )
    return company


def state(project, name):
    return State.objects.get(project=project, name=name)


def add_item(project, name="Homepage", state_name="Todo", people=(), **fields):
    item = Issue.objects.create(
        name=name, project=project, workspace=project.workspace, state=state(project, state_name), **fields
    )
    for user in people:
        IssueAssignee.objects.create(issue=item, assignee=user, project=project)
    return item


def share(item, company, is_shared=True, **fields):
    return ClientWorkItem.objects.create(
        issue=item, project=item.project, company=company, is_shared=is_shared, **fields
    )


def add_request(project, company, name="Spring page", status=-2, **fields):
    """A request as the portal makes it: work in triage that waits in Intake."""
    triage, _ = State.all_state_objects.get_or_create(
        name="Triage", project=project, defaults={"group": "triage", "workspace": project.workspace, "color": "#000"}
    )
    item = Issue.objects.create(name=name, project=project, workspace=project.workspace, state=triage)
    intake, _ = Intake.objects.get_or_create(name="Intake", project=project, defaults={"is_default": True})
    IntakeIssue.objects.create(intake=intake, project=project, issue=item, status=status)
    contact = company.contacts.first()
    return share(item, company, is_request=True, requested_by=contact.user if contact else None, **fields)


def add_review(item, version=1, **fields):
    """A version of the work that waits for the client. ``created_at`` can be set too."""
    created_at = fields.pop("created_at", None)
    review = ReviewRound.objects.create(client_item=item, project=item.project, version=version, **fields)
    if created_at:
        ReviewRound.objects.filter(pk=review.pk).update(created_at=created_at)
    return review


def tell(*people, text="{name} needs you", **data):
    who = [{"role": person} if isinstance(person, str) else {"user": str(person.id)} for person in people]
    return {"do": "tell", "people": who, "text": text, "by_email": False, **data}


def change(**data):
    return {"do": "change", **data}


def only(*items, join="all"):
    return {"join": join, "items": list(items)}


def when(field, op, value=None):
    return {"field": field, "op": op, "value": value}


def content(trigger="work_item.created", actions=(), conditions=None, projects=(), name="Rule", **data):
    trigger = {"key": trigger} if isinstance(trigger, str) else trigger
    return {
        "name": name,
        "is_everywhere": not projects,
        "project_ids": [str(project.id) for project in projects],
        "trigger": trigger,
        "conditions": conditions or NO_CONDITIONS,
        "actions": list(actions),
        **data,
    }


def add_rule(owner, workspace, trigger="work_item.created", actions=(), state="on", **data):
    """A saved rule, on unless ``state`` says otherwise. It skips the checks of the API."""
    data = {**content(trigger, actions), **data}
    projects = data.pop("projects", ())
    if projects:
        data |= {"is_everywhere": False, "project_ids": [str(project.id) for project in projects]}
    # As if it was turned on before there was anything to see, so it starts for whatever a test adds
    data.setdefault("seen_projects", [str(pk) for pk in team_project_ids(owner, workspace.slug)])
    return Automation.objects.create(
        workspace=workspace, owner=owner, state=state, trigger_key=data["trigger"]["key"], **data
    )


def event(record_type, verb, record, *, changes=(), actor=None, source="app", depth=0, **extra):
    """An event as the workspace's history publishes it."""
    project = getattr(record, "project", None)
    workspace = record.company.workspace if record_type == "client_contact" else record.workspace
    return {
        "id": str(uuid4()),
        "workspace_id": str(workspace.id),
        "slug": workspace.slug,
        "project_id": str(project.id) if project else None,
        "record_type": record_type,
        "record_id": str(record.id),
        "verb": verb,
        "changes": [{"field": field, "old": old, "new": new, "is_money": False} for field, old, new in changes],
        "actor_id": str(actor.id) if actor else None,
        "at": timezone.now().isoformat(),
        "source": source,
        "depth": depth,
        **extra,
    }


def work_item_events(kind, rows, issue_id, actor_id, project, requested_data):
    """The events of one activity, as the history will send them. See the plan of the core track."""
    data = json.loads(requested_data) if requested_data else {}
    verb = {
        "issue.activity.created": "created",
        "issue.activity.deleted": "deleted",
        "comment.activity.created": "commented",
        "issue.activity.updated": "updated",
        "module.activity.created": "updated",
    }.get(kind)
    if not verb or (verb == "updated" and not rows):
        return []

    def value(text, identifier):
        return {"id": str(identifier), "name": text} if identifier else text

    changes = [
        {
            "field": row.field,
            "old": value(row.old_value, row.old_identifier),
            "new": value(row.new_value, row.new_identifier),
            "is_money": False,
        }
        for row in rows
        if verb in ("updated", "commented")
    ]
    return [
        {
            "id": str(uuid4()),
            "workspace_id": str(project.workspace_id),
            "slug": project.workspace.slug,
            "project_id": str(project.id),
            "record_type": "work_item",
            "record_id": str(issue_id),
            "verb": verb,
            "changes": changes,
            "actor_id": str(actor_id),
            "at": timezone.now().isoformat(),
            "source": data.get("_source", "app"),
            "depth": data.get("_depth", 0),
        }
    ]


def silent_history():
    """Keep the real history from publishing the same events too, where it's joined already."""
    if find_spec("plane.bgtasks.event_task"):
        return mock.patch("plane.bgtasks.issue_activities_task.publish_event")
    return nullcontext()


def publish_activity(keep_depth=True, **kwargs):
    """Do what the worker does with an activity on a work item, then send its events to the rules."""
    from plane.db.models import Project

    known = set(IssueActivity.objects.values_list("id", flat=True))
    with silent_history():
        issue_activity(**kwargs)
    rows = list(IssueActivity.objects.exclude(id__in=known).order_by("created_at"))
    project = Project.objects.select_related("workspace").get(pk=kwargs["project_id"])
    for sent in work_item_events(
        kwargs["type"], rows, kwargs["issue_id"], kwargs["actor_id"], project, kwargs["requested_data"]
    ):
        on_event(sent if keep_depth else {**sent, "depth": 0, "source": "app"})
