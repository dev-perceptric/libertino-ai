# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Which clients and contacts someone on the team can open, and how they get there."""

# Django imports
from django.core.exceptions import ValidationError
from django.core.validators import validate_email
from django.db import IntegrityError, transaction
from django.db.models import Q, Sum

# Module imports
from plane.app.permissions import ROLE
from plane.bgtasks.client_portal_task import client_invitation_email
from plane.db.models import (
    Budget,
    BudgetKind,
    BudgetState,
    ClientCompany,
    ClientCompanyProject,
    ClientContact,
    ClientStage,
    Deal,
    MoneyAccess,
    ProjectMember,
    WorkspaceMember,
)
from plane.utils.activity import Change, changes_between, record_activity
from plane.utils.api import person_ref
from plane.utils.budget_periods import retainer_periods, today_in
from plane.utils.client_portal import PortalError, invite_contact, person_name
from plane.utils.deal_rules import team_of
from plane.utils.deleted import put_away
from plane.utils.money import Money
from plane.utils.time_tracking import (
    ProjectClients,
    entries_with_client,
    is_workspace_admin,
    team_project_ids,
)

# What a contact may do in the portal
CONTACT_SWITCHES = ("can_approve", "handles_invoices")


def clients_for(user, slug):
    """Everyone sees the clients they work for: through a project, or a deal or budget they own."""
    money = Money(user, slug)
    clients = ClientCompany.objects.filter(workspace__slug=slug)
    if money.sees_all:
        return clients
    links = ClientCompanyProject.objects.filter(project_id__in=team_project_ids(user, slug))
    found = Q(pk__in=links.values("company_id"))
    if money.sees_some:
        for model in (Deal, Budget):
            found |= Q(pk__in=model.objects.filter(owner=user, workspace__slug=slug).values("client_id"))
    return clients.filter(found)


def readers_of(company, user_ids) -> set:
    """Which of these people see this client. The same answer as ``clients_for``, for many people at once."""
    team = WorkspaceMember.objects.filter(
        workspace_id=company.workspace_id, member_id__in=user_ids, role__gte=ROLE.MEMBER.value, is_active=True
    )
    access = {
        user_id: MoneyAccess.ALL if role == ROLE.ADMIN.value else money
        for user_id, role, money in team.values_list("member_id", "role", "money_access")
    }
    found = {user_id for user_id, money in access.items() if money == MoneyAccess.ALL}
    links = ClientCompanyProject.objects.filter(company=company)
    members = ProjectMember.objects.filter(
        project__in=links.values("project_id"), member_id__in=access, role__gte=ROLE.MEMBER.value, is_active=True
    )
    found.update(members.values_list("member_id", flat=True))
    owners = {user_id for user_id, money in access.items() if money != MoneyAccess.NONE} - found
    for model in (Deal, Budget):
        found.update(model.objects.filter(client=company, owner__in=owners).values_list("owner_id", flat=True))
    return found


def contacts_for(user, slug):
    """The people at the clients someone sees. With access to money, also the ones they added who are at no client."""
    money = Money(user, slug)
    contacts = ClientContact.objects.filter(workspace__slug=slug)
    if money.sees_all:
        return contacts.filter(Q(company__isnull=True) | Q(company__deleted_at__isnull=True))
    found = Q(company__in=clients_for(user, slug))
    if money.sees_some:
        # At a client they go with the client, so someone who stops working there loses them too
        found |= Q(created_by=user, company__isnull=True)
    return contacts.filter(found)


def clean_contact_email(slug, email):
    email = str(email or "").strip().lower()
    try:
        validate_email(email)
    except ValidationError:
        raise PortalError("Enter a valid email address.", field="email")
    if len(email) > 255:
        raise PortalError("Enter a valid email address.", field="email")
    if WorkspaceMember.objects.filter(workspace__slug=slug, member__email=email, is_active=True).exists():
        raise PortalError(
            "This person is already in your workspace, so they'd see more than a client should. "
            "Remove them from Members first.",
            field="email",
        )
    return email


def cant_invite(company):
    """The link in the email wouldn't open anything."""
    return f"{company.name} is archived. Bring them back to invite people." if company.archived_at else None


def send_invitation(contact, *, by):
    """Let a contact into the portal, or send the invitation again with a new link."""
    if contact.company is None:
        raise PortalError("Add a company first. The portal shows what belongs to it.")
    if contact.user_id:
        raise PortalError("This person already joined.")
    if refusal := cant_invite(contact.company):
        raise PortalError(refusal)
    # They may have joined the team since they were added
    clean_contact_email(contact.workspace.slug, contact.email)
    invite_contact(contact)
    client_invitation_email.delay(str(contact.id), str(by.id))


def add_contact(*, by, workspace, data) -> ClientContact:
    """Save someone the agency knows. Nothing is sent."""
    contact = ClientContact(workspace=workspace)
    contact.company = _company_for(by, workspace, data.get("company_id"))
    contact.email = clean_contact_email(workspace.slug, data["email"])
    for field in ("job_title", "phone", "note"):
        setattr(contact, field, data.get(field, ""))
    contact.name = " ".join(data["name"].split())
    with transaction.atomic():
        _save_contact(contact)
        record_activity(contact, "created", actor=by)
    return contact


def change_contact(contact, *, by, data) -> None:
    """The history says which fields changed, never to what: people can ask to be forgotten, and it can't change."""
    with transaction.atomic():
        contact = ClientContact.objects.select_for_update(of=("self",)).get(pk=contact.pk)
        before = {field: getattr(contact, field) for field in CONTACT_FIELDS}
        if "company_id" in data and data["company_id"] != contact.company_id:
            if contact.invited_at:
                raise PortalError(
                    f"{_known_as(contact)} was invited to the portal of {contact.company.name}, so they stay there. "
                    "Add them at the other client too.",
                    field="company_id",
                )
            contact.company = _company_for(by, contact.workspace, data["company_id"])
            _leave_deals(contact)
        # The form sends the address along, also when it stays
        if "email" in data and data["email"].strip().lower() != contact.email.lower():
            email = clean_contact_email(contact.workspace.slug, data["email"])
            if contact.invited_at:
                raise PortalError(
                    f"{_known_as(contact)} was invited at {contact.email}, so the address stays. "
                    "Add them again with the new one.",
                    field="email",
                )
            contact.email = email
        if "name" in data:
            contact.name = " ".join(data["name"].split())
        for field in ("job_title", "phone", "note", *CONTACT_SWITCHES):
            setattr(contact, field, data.get(field, getattr(contact, field)))
        _save_contact(contact)
        changed = [field for field in CONTACT_FIELDS if getattr(contact, field) != before[field]]
        record_activity(contact, "updated", actor=by, changes=[Change(field, None, None) for field in changed])


def delete_contact(contact, *, by) -> None:
    """Closes the portal for them. What they wrote stays."""
    with transaction.atomic():
        _leave_deals(contact)
        record_activity(contact, "deleted", actor=by)
        put_away(contact, by=by)


def delete_client(company, *, by) -> None:
    """With their people, so the portal closes in the same moment. ``delete_record`` checks that nothing has to stay."""
    record_activity(company, "deleted", actor=by)
    put_away(company, by=by)


CONTACT_FIELDS = ("name", "email", "company_id", "job_title", "phone", "note", *CONTACT_SWITCHES)


def _known_as(contact):
    return person_name(contact.user) if contact.user else contact.name or contact.email


def _company_for(user, workspace, company_id):
    if company_id is None:
        return None
    company = clients_for(user, workspace.slug).filter(pk=company_id).first()
    if company is None:
        raise PortalError("Pick a client you work for.", field="company_id")
    return company


def _leave_deals(contact):
    """The main contact of a deal works at its client."""
    for deal in Deal.objects.filter(main_contact=contact):
        deal.main_contact = None
        deal.save(update_fields=["main_contact", "updated_at", "updated_by"])


def _save_contact(contact):
    try:
        with transaction.atomic():
            contact.save()
    except IntegrityError:
        place = f" at {contact.company.name}" if contact.company else ""
        raise PortalError(f"{contact.email} is already a contact{place}.", field="email")


def change_client(company, *, by, data, before=None) -> None:
    """The details of a client that aren't about their portal. Call it in a transaction.

    ``before`` are the ``client_facts`` from before anything else was changed, to have it all in one event.
    """
    before = before or client_facts(company)
    if "owner_id" in data:
        company.owner = None
        if data["owner_id"]:
            member = team_of(company.workspace).filter(member_id=data["owner_id"]).select_related("member").first()
            if member is None:
                raise PortalError("Pick someone from the team.", field="owner_id")
            company.owner = member.member
    for field in ("stage", "website", "phone", "note"):
        setattr(company, field, data.get(field, getattr(company, field)))
    company.save()
    after = client_facts(company)
    changes = changes_between(before, after)
    record_activity(
        company,
        "updated",
        actor=by,
        changes=[_without_value(row) for row in changes],
    )


def _without_value(change):
    """Everyone who sees the client reads its history. So a note, which is for people who may see money, and the names
    of its projects stay out."""
    if change.field in ("note", "projects"):
        return Change(change.field, None, None, is_money=change.field == "note")
    return change


def client_facts(company) -> dict:
    """The values its history is about."""
    projects = ClientCompanyProject.objects.filter(company=company).values_list("project_id", flat=True)
    return {
        "name": company.name,
        "projects": sorted(map(str, projects)),
        "shares_new_work": company.shares_new_work,
        "monthly_hours": company.monthly_hours,
        "stage": str(company.stage),
        "website": company.website,
        "phone": company.phone,
        "owner": person_ref(company.owner),
        "note": company.note,
    }


def left_this_month(company, user) -> dict | None:
    """The hours a client still has: of the retainers this person can open, or else of their hours a month.

    One retainer doesn't make up for another, so what's left and what's over are added up apart.
    """
    slug, today = company.workspace.slug, today_in(company.workspace)
    retainers = Money(user, slug).budgets().filter(client=company, kind=BudgetKind.RETAINER, state=BudgetState.ACTIVE)
    left = [
        month.left_minutes
        for months in retainer_periods(list(retainers.select_related("workspace")), today).values()
        for month in months
        if month.period.starts_on <= today <= month.period.ends_on and month.left_minutes is not None
    ]
    if not left and company.monthly_hours:
        clients = ProjectClients(slug)
        # Someone who sees only part of a client's work would read this wrong
        if is_workspace_admin(user, slug) or clients.projects_of[company.id] <= team_project_ids(user, slug):
            month = entries_with_client(slug).filter(date__gte=today.replace(day=1), date__lte=today)
            worked = clients.filter(month, company.id).aggregate(minutes=Sum("minutes"))["minutes"] or 0
            left = [company.monthly_hours * 60 - worked]
    if not left:
        return None
    return {
        "left_minutes": sum(max(0, minutes) for minutes in left),
        "over_minutes": sum(max(0, -minutes) for minutes in left),
    }


def make_lead(workspace, name, *, by):
    """A company nobody works for yet. It gets no project, and nobody there is invited."""
    name = " ".join(name.split())
    companies = ClientCompany.objects.filter(workspace=workspace, name__iexact=name)
    try:
        with transaction.atomic():
            if taken := companies.first():
                raise PortalError(_name_taken(taken, by, workspace), field="client_name")
            client = ClientCompany.objects.create(workspace=workspace, name=name, stage=ClientStage.LEAD)
    except IntegrityError:
        raise PortalError(_name_taken(companies.first(), by, workspace), field="client_name")
    record_activity(client, "created", actor=by)
    return client


def _name_taken(client, by, workspace):
    if client and not clients_for(by, workspace.slug).filter(pk=client.pk).exists():
        return "There's already a client with this name. Ask an admin to open it to you."
    return "You already have a client with this name. Pick them from the list."
