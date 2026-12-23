# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Projects, and how they're going."""

# Django imports
from django.db.models import OuterRef, Subquery

# Module imports
from plane.db.models import Project, ProjectHealth, ProjectUpdate
from plane.utils.automations.dates import as_day
from plane.utils.automations.languages import choice_name, short_date
from plane.utils.automations.parts.base import (
    About,
    Field,
    Recipe,
    Trigger,
    Word,
    all_of,
    linked,
    on_the_clock,
    own_text,
)
from plane.utils.client_portal import companies_for_project, person_name


def new_health(event, changes, ctx):
    """The project of a new update that says something else than the one before."""
    update = ProjectUpdate.objects.filter(pk=event["record_id"], workspace_id=event["workspace_id"]).first()
    if update is None:
        return None
    before = (
        ProjectUpdate.objects.filter(project_id=update.project_id, created_at__lt=update.created_at)
        .order_by("-created_at")
        .values_list("health", flat=True)
        .first()
    )
    if before == update.health:
        return None
    return str(update.project_id), [{"field": "health", "old": before, "new": update.health}]


def client_names(project, ctx):
    return ", ".join(companies_for_project(project.id).values_list("name", flat=True))


class ProjectAbout(About):
    key = "project"
    module = "projects"
    can_list = True
    project_path = "id"
    roles = ("lead", "author", "made_by", "project_admins", "workspace_admins")
    actions = ("tell", "email_client", "make_work_item", "ask_update")
    fields = [
        Field("name", "text", "name", show=lambda project, ctx: project.name),
        Field("client", "ids", match=linked("pk", "project_id", "company_id"), of="client", show=client_names),
        Field(
            "lead",
            "ids",
            "project_lead_id",
            of="person",
            show=lambda project, ctx: person_name(project.project_lead),
        ),
        Field(
            "health",
            "choice",
            "health",
            choices=tuple(ProjectHealth.values),
            can_change=True,
            show=lambda project, ctx: project.health or "",
        ),
        Field("last_update", "date", "last_update", is_moment=True),
        Field("start_date", "date", "start_date", show=lambda project, ctx: as_day(project.start_date)),
        Field("due_date", "date", "target_date", show=lambda project, ctx: as_day(project.target_date)),
        Field("created_at", "date", "created_at", is_moment=True),
    ]
    words = [
        Word("name", lambda project, ctx: project.name, for_client=True),
        Word("client", client_names, for_client=True),
        Word("project", lambda project, ctx: project.name),
        Word("lead", lambda project, ctx: person_name(project.project_lead)),
        Word("health", lambda project, ctx: choice_name(project.health, ctx.language)),
        Word("due_date", lambda project, ctx: short_date(project.target_date, ctx.language)),
        Word("made_by", lambda project, ctx: person_name(project.created_by)),
    ]

    def base(self, slug):
        newest = ProjectUpdate.objects.filter(project_id=OuterRef("pk")).order_by("-created_at")
        return (
            Project.objects.filter(workspace__slug=slug, archived_at__isnull=True)
            .select_related("project_lead", "created_by")
            .annotate(
                health=Subquery(newest.values("health")[:1]), last_update=Subquery(newest.values("created_at")[:1])
            )
        )

    def project(self, project):
        return project

    def client(self, project, ctx):
        companies = list(companies_for_project(project.id)[:2])
        return companies[0] if len(companies) == 1 else None

    def url(self, project, slug):
        return f"/{slug}/projects/{project.id}/overview/"


abouts = [ProjectAbout()]
triggers = [
    Trigger("project.created", "project", listens=(("project", "created"),)),
    Trigger("project.health_changed", "project", listens=(("project_update", "created"),), find=new_health),
]
recipes = [
    Recipe(
        "ask_updates",
        on_the_clock("week", "project", all_of(("client", "not_empty", None)), weekday=4),
        ({"do": "ask_update"},),
        blanks={"clock": (("trigger", "clock"),)},
        modules=("clients",),
    ),
    Recipe(
        "health_drops",
        {"key": "project.health_changed"},
        (
            {
                "do": "tell",
                "people": [{"role": "workspace_admins"}],
                "text": own_text("health_drops"),
                "by_email": False,
            },
        ),
        conditions=all_of(("health", "is", ["at_risk", "off_track"])),
    ),
]
