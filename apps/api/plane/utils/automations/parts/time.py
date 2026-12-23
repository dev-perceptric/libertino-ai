# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Hours people log."""

# Python imports
from uuid import uuid4

# Django imports
from django.db import transaction
from django.utils import timezone

# Module imports
from plane.db.models import TimeEntry
from plane.utils.automations.dates import as_day
from plane.utils.automations.languages import short_date
from plane.utils.automations.parts.base import (
    About,
    Field,
    Recipe,
    Trigger,
    Word,
    all_of,
    client_name,
    for_client,
    issue_url,
    own_text,
)
from plane.utils.client_portal import person_name
from plane.utils.time_tracking import work_item_client, work_item_label


def time_logged(entry, actor):
    """Tell the rules that someone logged time. Hours keep no history of their own, so nothing else does."""
    from plane.bgtasks.automations_task import hear

    event = {
        "id": str(uuid4()),
        "workspace_id": str(entry.workspace_id),
        "slug": entry.workspace.slug,
        "project_id": str(entry.project_id),
        "record_type": "time_entry",
        "record_id": str(entry.id),
        "verb": "created",
        "changes": [],
        "actor_id": str(actor.id),
        "at": timezone.now().isoformat(),
        "source": "app",
        "depth": 0,
    }
    transaction.on_commit(lambda: hear.delay(event), robust=True)


def open_item(entry):
    """The work item, unless it was deleted. The hours stay either way."""
    return entry.issue if entry.issue and entry.issue.deleted_at is None else None


class TimeEntryAbout(About):
    key = "time_entry"
    module = "time"
    roles = ("person", "lead", "project_admins", "workspace_admins")
    actions = ("tell", "make_work_item", "ask_update")
    fields = [
        Field("person", "ids", "user_id", of="person", show=lambda entry, ctx: person_name(entry.user)),
        Field("project", "ids", "project_id", of="project", show=lambda entry, ctx: entry.project.name),
        Field(
            "client",
            "ids",
            match=for_client("issue_id"),
            of="client",
            show=lambda entry, ctx: getattr(TimeEntryAbout().client(entry, ctx), "name", ""),
        ),
        Field("minutes", "number", "minutes", show=lambda entry, ctx: str(entry.minutes)),
        Field("date", "date", "date", show=lambda entry, ctx: as_day(entry.date)),
        Field("is_billable", "yes_no", "is_billable"),
    ]

    def base(self, slug):
        return TimeEntry.objects.filter(
            workspace__slug=slug, project__deleted_at__isnull=True, project__archived_at__isnull=True
        ).select_related("user", "project__project_lead", "issue__project")

    def client(self, entry, ctx):
        if entry.issue:
            return work_item_client(entry.issue, ctx.clients)
        return ctx.clients.companies.get(ctx.clients.only_client.get(entry.project_id))

    def name(self, entry):
        item = open_item(entry)
        return work_item_label(item) if item else entry.work_item

    def url(self, entry, slug):
        item = open_item(entry)
        return issue_url(item, slug) if item else f"/{slug}/time/"

    def search(self, rows, text):
        return rows.filter(work_item__icontains=text)


TimeEntryAbout.words = [
    Word("name", lambda entry, ctx: TimeEntryAbout().name(entry)),
    Word("person", lambda entry, ctx: person_name(entry.user)),
    Word("minutes", lambda entry, ctx: str(entry.minutes)),
    Word("date", lambda entry, ctx: short_date(entry.date, ctx.language)),
    Word("client", client_name(TimeEntryAbout)),
    Word("project", lambda entry, ctx: entry.project.name),
    Word("lead", lambda entry, ctx: person_name(entry.project.project_lead)),
]

abouts = [TimeEntryAbout()]
triggers = [Trigger("time_entry.logged", "time_entry", listens=(("time_entry", "created"),))]
recipes = [
    Recipe(
        "long_entry",
        {"key": "time_entry.logged"},
        ({"do": "tell", "people": [{"role": "person"}], "text": own_text("long_entry"), "by_email": False},),
        conditions=all_of(("minutes", "more", 480)),
        blanks={"minutes": (("conditions", "items", 0, "value"),)},
    ),
]
