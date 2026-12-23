# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Clients and the people who work there."""

# Django imports
from django.db.models import Exists, OuterRef

# Module imports
from plane.db.models import ClientCompany, ClientCompanyProject, ClientContact, ClientStage, RecordActivity
from plane.utils.automations.parts.base import (
    About,
    Field,
    Recipe,
    Trigger,
    Word,
    all_of,
    linked,
    on_team,
    on_the_clock,
    open_to_all,
    own_text,
)
from plane.utils.client_portal import person_name
from plane.utils.clients import clients_for, readers_of


def project_names(company, ctx, readers):
    """The client's projects that everyone who reads it is on."""
    rows = ClientCompanyProject.objects.filter(company=company, project__deleted_at__isnull=True)
    projects = dict(rows.order_by("created_at").values_list("project_id", "project__name"))
    open_ids = open_to_all(projects, readers, ctx.slug)
    return ", ".join(name for project_id, name in projects.items() if project_id in open_ids)


def contact_name(contact):
    return contact.name or (person_name(contact.user) if contact.user else "") or contact.email


class TeamWideAbout(About):
    """Records without a project. Everyone on the team can open the ones of the clients they work for."""

    company_path = "pk"
    has_project = False

    def rows(self, user, slug):
        rows = self.base(slug).filter(Exists(on_team(slug).filter(member=user)))
        return rows.filter(**{f"{self.company_path}__in": clients_for(user, slug)})

    def readers(self, record, user_ids, slug):
        return super().readers(record, user_ids, slug) & readers_of(self.company(record), user_ids)

    def company(self, record):
        raise NotImplementedError

    def project(self, record):
        return None

    def project_ids(self, record):
        ids = ClientCompanyProject.objects.filter(company=self.company(record)).values_list("project_id", flat=True)
        return {str(project_id) for project_id in ids}

    def client(self, record, ctx):
        return self.company(record)

    def url(self, record, slug):
        return f"/{slug}/clients/{self.company(record).id}/"


class ClientAbout(TeamWideAbout):
    key = "client"
    module = "clients"
    can_list = True
    roles = ("made_by", "lead", "workspace_admins")
    actions = ("tell", "email_client", "make_work_item")
    fields = [
        Field("name", "text", "name", show=lambda company, ctx: company.name),
        Field("client", "ids", "id", of="client", show=lambda company, ctx: company.name),
        # Not shown: everyone on the team reads why a rule was skipped, and a client can have private projects
        Field("project", "ids", match=linked("pk", "company_id", "project_id"), of="project"),
        Field("created_at", "date", "created_at", is_moment=True),
    ]
    words = [
        Word("name", lambda company, ctx: company.name, for_client=True),
        Word("client", lambda company, ctx: company.name, for_client=True),
        Word("project", project_names, by_reader=True),
        Word("made_by", lambda company, ctx: person_name(company.created_by)),
    ]

    def base(self, slug):
        return ClientCompany.objects.filter(workspace__slug=slug).select_related("created_by")

    def in_projects(self, rows, project_ids):
        return rows.filter(
            Exists(ClientCompanyProject.objects.filter(company_id=OuterRef("pk"), project_id__in=project_ids))
        )

    def company(self, company):
        return company


class ContactAbout(TeamWideAbout):
    company_path = "company_id"
    key = "client_contact"
    module = "clients"
    roles = ("made_by", "lead", "workspace_admins")
    actions = ("tell", "email_client", "make_work_item")
    fields = [
        Field("name", "text", "name", show=lambda contact, ctx: contact_name(contact)),
        Field("client", "ids", "company_id", of="client", show=lambda contact, ctx: contact.company.name),
        Field("project", "ids", match=linked("company_id", "company_id", "project_id"), of="project"),
        Field("created_at", "date", "created_at", is_moment=True),
    ]
    words = [
        Word("name", lambda contact, ctx: contact_name(contact), for_client=True),
        Word("client", lambda contact, ctx: contact.company.name, for_client=True),
        Word("project", lambda contact, ctx, readers: project_names(contact.company, ctx, readers), by_reader=True),
        Word("made_by", lambda contact, ctx: person_name(contact.created_by)),
    ]

    def base(self, slug):
        return ClientContact.objects.filter(
            company__workspace__slug=slug, company__deleted_at__isnull=True
        ).select_related("company", "user", "created_by")

    def in_projects(self, rows, project_ids):
        return rows.filter(
            Exists(ClientCompanyProject.objects.filter(company_id=OuterRef("company_id"), project_id__in=project_ids))
        )

    def company(self, contact):
        return contact.company

    def name(self, contact):
        return contact_name(contact)


def new_client(event, changes, ctx):
    """A lead counts from the moment they become a client, and only once."""
    client_id = event["record_id"]
    if event["verb"] == "updated":
        stages = [(change["old"], change["new"]) for change in changes if change["field"] == "stage"]
        return (client_id, changes) if (ClientStage.LEAD, ClientStage.CLIENT) in stages else None
    was_lead = RecordActivity.objects.filter(
        record_type=ClientCompany.RECORD_TYPE, record_id=client_id, field="stage", old_value=ClientStage.LEAD
    )
    is_lead = ClientCompany.objects.filter(pk=client_id, stage=ClientStage.LEAD)
    return None if is_lead.exists() or was_lead.exists() else (client_id, changes)


abouts = [ClientAbout(), ContactAbout()]
triggers = [
    Trigger("client.created", "client", listens=(("client", "created"), ("client", "updated")), find=new_client),
    Trigger("client.contact_joined", "client_contact", listens=(("client_contact", "joined"),)),
]
recipes = [
    Recipe(
        "client_new",
        {"key": "client.created"},
        ({"do": "make_work_item", "project": None, "name": own_text("client_new", "name"), "people": []},),
        blanks={"project": (("actions", 0, "project"),), "person": (("actions", 0, "people"),)},
    ),
    Recipe(
        "contact_joined",
        {"key": "client.contact_joined"},
        ({"do": "tell", "people": [], "text": own_text("contact_joined"), "by_email": False},),
        blanks={"people": (("actions", 0, "people"),)},
    ),
    Recipe(
        "monthly_report",
        on_the_clock("month", "client", all_of(("project", "not_empty", None))),
        (
            {
                "do": "make_work_item",
                "project": {"same": True},
                "name": own_text("monthly_report", "name"),
                "people": [],
            },
        ),
        blanks={"person": (("actions", 0, "people"),), "clock": (("trigger", "clock"),)},
    ),
]
