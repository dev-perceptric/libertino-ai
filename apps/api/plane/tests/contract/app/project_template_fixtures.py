# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""A workspace with a full project, for the tests of project templates and repeating work."""

from datetime import date
from types import SimpleNamespace

import pytest
from django.utils import timezone
from rest_framework.test import APIClient

from plane.db.models import (
    ClientCompany,
    ClientCompanyProject,
    ClientContact,
    Estimate,
    EstimatePoint,
    FileAsset,
    Issue,
    IssueAssignee,
    IssueComment,
    IssueLabel,
    IssueLink,
    IssueRelation,
    IssueView,
    Label,
    Module,
    ModuleIssue,
    ModuleMember,
    Page,
    ProjectPage,
    RepeatRule,
    State,
    TimeEntry,
)
from plane.db.models.state import DEFAULT_STATES
from plane.tests.factories import (
    ProjectFactory,
    ProjectMemberFactory,
    UserFactory,
    WorkspaceFactory,
    WorkspaceMemberFactory,
)

# A Monday
START = date(2027, 1, 4)


def client_for(user):
    client = APIClient()
    client.force_authenticate(user=user)
    return client


@pytest.fixture
def ws(db):
    owner = UserFactory(first_name="Tess", last_name="Hill")
    workspace = WorkspaceFactory(name="Northside", slug="northside", owner=owner)
    WorkspaceMemberFactory(workspace=workspace, member=owner, role=20)
    return workspace


@pytest.fixture
def make_person(ws):
    """Someone in the workspace, and in the given projects."""

    def make(name="Omar Reyes", *projects, role=15, project_role=None, **kwargs):
        first_name, last_name = name.split(" ")
        user = UserFactory(first_name=first_name, last_name=last_name)
        WorkspaceMemberFactory(workspace=ws, member=user, role=role, **kwargs)
        for project in projects:
            ProjectMemberFactory(project=project, workspace=ws, member=user, role=project_role or role)
        return user

    return make


def add_states(project):
    for state in DEFAULT_STATES:
        State.objects.create(project=project, workspace=project.workspace, **{**state, "default": False})
    State.objects.filter(project=project, name="Todo").update(default=True)


@pytest.fixture
def make_project(ws):
    def make(name, key, **kwargs):
        project = ProjectFactory(workspace=ws, name=name, identifier=key, **kwargs)
        ProjectMemberFactory(project=project, workspace=ws, member=ws.owner, role=20)
        add_states(project)
        return project

    return make


@pytest.fixture
def other_ws(db):
    """A second workspace, with a project and people of its own."""
    owner = UserFactory(first_name="Ivo", last_name="Lund")
    workspace = WorkspaceFactory(name="Elsewhere", slug="elsewhere", owner=owner)
    WorkspaceMemberFactory(workspace=workspace, member=owner, role=20)
    project = ProjectFactory(workspace=workspace, name="Theirs", identifier="THR")
    ProjectMemberFactory(project=project, workspace=workspace, member=owner, role=20)
    add_states(project)
    issue = Issue.objects.create(project=project, name="Their work")
    company = ClientCompany.objects.create(workspace=workspace, name="Their client")
    return SimpleNamespace(workspace=workspace, owner=owner, project=project, issue=issue, company=company)


@pytest.fixture
def riverside(ws, make_project, make_person):
    """A project with a bit of everything, and the things that must never leave it."""
    project = make_project(
        "Riverside website",
        "RIV",
        start_date=START,
        target_date=date(2027, 2, 3),
        description="Their new website",
        module_view=True,
        issue_views_view=True,
        is_time_tracking_enabled=True,
        guest_view_all_features=True,
        archive_in=3,
    )
    maya = make_person("Maya Cole", project, company_role="Designer")
    project.project_lead = ws.owner
    project.default_assignee = maya
    estimate = Estimate.objects.create(project=project, name="Points", type="points", last_used=True)
    point = EstimatePoint.objects.create(project=project, estimate=estimate, key=0, value="3")
    project.estimate = estimate
    project.save()

    def state(name):
        return State.objects.get(project=project, name=name)

    def issue(name, state_name="Todo", **kwargs):
        return Issue.objects.create(project=project, name=name, state=state(state_name), **kwargs)

    build = Module.objects.create(project=project, name="Build", start_date=START, target_date=date(2027, 1, 20))
    design = Module.objects.create(project=project, name="Design", lead=maya)
    ModuleMember.objects.create(project=project, module=design, member=maya)
    web = Label.objects.create(project=project, workspace=ws, name="Web", color="#111111")
    copy = Label.objects.create(project=project, workspace=ws, name="Copy", color="#222222", parent=web)
    Label.objects.create(project=project, workspace=ws, name="Unused", color="#333333")

    homepage = issue(
        "Homepage",
        start_date=START,
        target_date=date(2027, 1, 14),
        priority="high",
        estimate_point=point,
        description_html=f'<p>Ask <mention-component entity_name="user_mention" entity_identifier="{maya.id}">'
        "</mention-component></p>",
    )
    IssueAssignee.objects.create(project=project, issue=homepage, assignee=maya)
    IssueLabel.objects.create(project=project, issue=homepage, label=copy)
    ModuleIssue.objects.create(project=project, issue=homepage, module=design)
    IssueLink.objects.create(project=project, issue=homepage, title="Board", url="https://example.com/board")
    header = issue("Header", parent=homepage, target_date=date(2027, 1, 9))
    launch = issue("Launch", "Done", target_date=date(2027, 1, 21))
    IssueAssignee.objects.create(project=project, issue=launch, assignee=maya)
    IssueRelation.objects.create(project=project, issue=launch, related_issue=homepage, relation_type="blocked_by")

    archived = issue("Archived item", archived_at=START)
    orphan = issue("Orphan", "In Progress", parent=archived)
    issue("Request in triage", is_draft=True)
    IssueComment.objects.create(project=project, issue=homepage, comment_html="<p>Internal comment</p>", actor=ws.owner)
    TimeEntry.objects.create(
        project=project, user=maya, issue=homepage, work_item="x", minutes=60, date=START, note="Hour note"
    )
    FileAsset.objects.create(
        workspace=ws,
        project=project,
        issue=homepage,
        asset=f"{ws.id}/brief.pdf",
        attributes={"name": "brief.pdf", "type": "application/pdf", "size": 9},
        size=9,
        entity_type="ISSUE_ATTACHMENT",
        is_uploaded=True,
    )

    for name, access in (("Plan", 0), ("My private page", 1)):
        page = Page.objects.create(workspace=ws, name=name, access=access, owned_by=maya, description_html="<p>Hi</p>")
        ProjectPage.objects.create(workspace=ws, project=project, page=page)
    IssueView.objects.create(
        project=project,
        workspace=ws,
        owned_by=maya,
        name="Open design",
        access=1,
        filters={},
        rich_filters={
            "and": [
                {"state_id__in": f"{state('Todo').id},{state('Done').id}"},
                {"assignee_id__in": str(maya.id)},
                {"label_id__in": [str(copy.id)]},
                {"priority__in": "high"},
            ]
        },
    )
    IssueView.objects.create(project=project, workspace=ws, owned_by=maya, name="My private view", access=0)
    rule = RepeatRule.objects.create(
        project=project,
        issue=homepage,
        unit="month",
        month_day=31,
        starts_on=date(2027, 1, 31),
        next_date=date(2027, 1, 31),
        due_after=3,
        copies=["text", "people"],
    )

    company = ClientCompany.objects.create(workspace=ws, name="Lumen", shares_new_work=True)
    ClientCompanyProject.objects.create(company=company, project=project)
    contact = UserFactory(first_name="Dana", last_name="Lee")
    ClientContact.objects.create(company=company, email=contact.email, user=contact, invited_at=timezone.now())
    return SimpleNamespace(
        project=project,
        maya=maya,
        homepage=homepage,
        header=header,
        launch=launch,
        orphan=orphan,
        rule=rule,
        company=company,
        contact=contact,
        design=design,
        build=build,
        labels={"web": web, "copy": copy},
        point=point,
    )
