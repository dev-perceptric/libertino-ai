# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""The team's side of the client portal: clients, request types, portal look, sharing and reviews."""

# Python imports
import re
import unicodedata
from collections import Counter
from datetime import timedelta

# Django imports
from django.core.exceptions import ValidationError
from django.core.validators import URLValidator
from django.db import IntegrityError, transaction
from django.db.models import Max, Q
from django.utils import timezone

# Third party imports
from rest_framework import serializers, status
from rest_framework.exceptions import PermissionDenied
from rest_framework.response import Response

# Module imports
from plane.app.permissions import ROLE, allow_permission
from plane.app.serializers import ProjectSerializer
from plane.app.views.base import BaseAPIView
from plane.app.views.deal.base import ChecksInput
from plane.app.views.portal.client import default_intake
from plane.app.views.project.base import set_up_project
from plane.bgtasks.client_portal_task import client_invitation_email, client_review_email, client_review_reminder_email
from plane.bgtasks.recent_visited_task import remember_visit_task
from plane.bgtasks.webhook_task import model_activity
from plane.db.models import (
    ClientCompany,
    ClientCompanyProject,
    ClientContact,
    ClientStage,
    ClientWorkItem,
    FileAsset,
    Issue,
    PortalSettings,
    Project,
    ProjectMember,
    RequestType,
    ReviewRound,
    Workspace,
    WorkspaceMember,
)
from plane.db.models.intake import IntakeIssueStatus
from plane.utils.activity import Change, record_activity
from plane.utils.ai.gate import keep_left_out
from plane.utils.api import person_data
from plane.utils.client_portal import (
    MAX_FILES,
    ClientStatus,
    PortalError,
    approvers,
    clean_links,
    clean_questions,
    client_items,
    client_status,
    companies_for_project,
    decided_by,
    file_rows,
    invite_contact,
    is_closed,
    is_waiting,
    person_name,
    portal_settings_data,
    requested_by,
)
from plane.utils.budget_repricing import reprice_client
from plane.utils.client_sharing import SharingRefused, close_comments, share_work_item, subscribe
from plane.utils.clients import (
    CONTACT_SWITCHES,
    cant_invite,
    change_client,
    clean_contact_email,
    client_facts,
    clients_for,
    delete_client,
    delete_contact,
    left_this_month,
    make_lead,
    send_invitation,
)
from plane.utils.closing import CantDelete, delete_record
from plane.utils.host import base_host
from plane.utils.modules import NeedsModule, module_is_off, module_on
from plane.utils.money import Money
from plane.utils.who_owes import unpaid_by

TEAM = [ROLE.ADMIN, ROLE.MEMBER]
# Older work the client can't see is listed so it can be shown, but a project can hold thousands
MAX_HIDDEN_ITEMS = 50
# A client hears about the same review once a day at most
REMINDER_PAUSE = timedelta(days=1)


def bad_request(message, **extra):
    return Response({"error": message, **extra}, status=status.HTTP_400_BAD_REQUEST)


def visible_project_ids(user, slug):
    return set(
        ProjectMember.objects.filter(member=user, workspace__slug=slug, is_active=True).values_list(
            "project_id", flat=True
        )
    )


def contact_data(contact, with_token=False):
    return {
        "id": str(contact.id),
        "name": person_name(contact.user) if contact.user else contact.name,
        "email": contact.email,
        "avatar_url": contact.user.avatar_url if contact.user else None,
        "joined_at": contact.joined_at,
        # Empty: on the list, but not invited to the portal
        "invited_at": contact.invited_at,
        "can_approve": contact.can_approve,
        "handles_invoices": contact.handles_invoices,
        # Lets an admin share the invitation by hand when email isn't set up
        **({"token": contact.token} if with_token and contact.invited_at and contact.user_id is None else {}),
    }


def company_data(company, is_admin=False, with_money=False, new_requests=None, with_note=False):
    return {
        "id": str(company.id),
        "name": company.name,
        "request_project_id": str(company.request_project_id) if company.request_project_id else None,
        "project_ids": [str(row.project_id) for row in company.company_projects.all()],
        "shares_new_work": company.shares_new_work,
        "monthly_hours": company.monthly_hours,
        "currency": company.pays_in,
        # Only for people who may see money
        **(
            {"hourly_rate": float(company.hourly_rate) if company.hourly_rate is not None else None}
            if with_money
            else {}
        ),
        "new_requests": (new_requests or {}).get(company.id, 0),
        "contacts": [contact_data(contact, with_token=is_admin) for contact in company.contacts.all()],
        "stage": company.stage,
        "website": company.website,
        "phone": company.phone,
        "owner": person_data(company.owner),
        **({"note": company.note} if with_note else {}),
        "created_at": company.created_at,
        "archived_at": company.archived_at,
    }


def set_rate(company, data):
    company.hourly_rate = data.get("hourly_rate", company.hourly_rate)
    company.currency = data.get("currency", company.currency)


class CompanySerializer(serializers.Serializer):
    name = serializers.CharField(max_length=80)
    project_ids = serializers.ListField(child=serializers.UUIDField(), max_length=100)
    request_project_id = serializers.UUIDField(required=False, allow_null=True)
    shares_new_work = serializers.BooleanField(required=False)
    hourly_rate = serializers.DecimalField(
        max_digits=9, decimal_places=2, min_value=0, required=False, allow_null=True, coerce_to_string=False
    )
    monthly_hours = serializers.IntegerField(min_value=1, max_value=10000, required=False, allow_null=True)
    # Empty: the workspace's currency
    currency = serializers.RegexField(r"^[A-Z]{3}$", required=False, allow_blank=True)
    # Yes to new amounts for hours that were worked already
    is_confirmed = serializers.BooleanField(required=False)


BAD_WEBSITE = "Enter a web address, such as example.com."


class DetailsSerializer(serializers.Serializer):
    """What anyone who sees all the money can change too. The rest is about the portal, and takes an admin."""

    stage = serializers.ChoiceField(
        choices=ClientStage.choices, required=False, error_messages={"invalid_choice": "Pick lead, client or past."}
    )
    website = serializers.CharField(max_length=247, required=False, allow_blank=True)
    phone = serializers.CharField(max_length=40, required=False, allow_blank=True)
    owner_id = serializers.UUIDField(
        required=False, allow_null=True, error_messages={"invalid": "Pick someone from the team."}
    )
    note = serializers.CharField(max_length=2000, required=False, allow_blank=True)

    def validate_website(self, value):
        # It's shown as a link, so nothing but a site gets through
        if not value:
            return ""
        address = value if "://" in value else f"https://{value}"
        try:
            URLValidator(schemes=["http", "https"])(address)
        except ValidationError:
            raise serializers.ValidationError(BAD_WEBSITE)
        return address


class LeadSerializer(serializers.Serializer):
    name = serializers.CharField(
        max_length=80, error_messages=dict.fromkeys(("required", "null", "blank"), "Give the client a name.")
    )


class NewClientSerializer(serializers.Serializer):
    name = serializers.CharField(max_length=80)
    email = serializers.CharField(allow_blank=True)
    # Empty: Libertino makes a project for the client
    project_id = serializers.UUIDField(required=False, allow_null=True)
    # Show the client the work that is already in the project too
    share_existing = serializers.BooleanField(required=False, default=False)


class RequestTypeSerializer(serializers.Serializer):
    name = serializers.CharField(max_length=80)
    description = serializers.CharField(max_length=255, allow_blank=True, required=False)
    project_id = serializers.UUIDField(required=False, allow_null=True)
    questions = serializers.JSONField(required=False)

    def validate_questions(self, value):
        try:
            return clean_questions(value)
        except PortalError as e:
            raise serializers.ValidationError(str(e))


class PortalSettingsSerializer(serializers.Serializer):
    name = serializers.CharField(max_length=80, allow_blank=True, required=False)
    accent_color = serializers.RegexField(r"^(#[0-9a-fA-F]{6})?$", allow_blank=True, required=False)
    welcome_message = serializers.CharField(max_length=500, allow_blank=True, required=False)


def create_client_project(user, slug, company_name):
    """A project named after the client, with the first free name and key."""
    workspace = Workspace.objects.get(slug=slug)
    # Project names allow fewer characters than company names, such as "Smith & Sons Ltd."
    name = re.sub(r"[^\w\s]", " ", company_name.replace("&", " and "))
    name = " ".join(name.split()) or "Client"
    names = Project.objects.filter(workspace=workspace, name__startswith=name).values_list("name", flat=True)
    return make_project(user, workspace, first_free(name, set(names), " "))


def make_project(user, workspace, name):
    """A project where requests of clients can arrive, with the first free key. The name has to be free."""
    latin = unicodedata.normalize("NFKD", name).encode("ascii", "ignore").decode()
    key = re.sub(r"[\W_]", "", latin).upper()[:5] or "CLNT"
    projects = Project.objects.filter(workspace=workspace, identifier__startswith=key)
    keys = set(projects.values_list("identifier", flat=True))
    serializer = ProjectSerializer(
        data={
            "name": name,
            "identifier": first_free(key, keys),
            "intake_view": True,
            "logo_props": {"in_use": "icon", "icon": {"name": "storefront", "color": "#6d7b8a"}},
        },
        context={"workspace_id": workspace.id},
    )
    serializer.is_valid(raise_exception=True)
    project = serializer.save()
    set_up_project(project, user)
    return project


def first_free(value, taken, separator=""):
    number, candidate = 2, value
    while candidate in taken:
        candidate = f"{value}{separator}{number}"
        number += 1
    return candidate


def share_existing_work(company, project):
    known = ClientWorkItem.objects.filter(project=project).values("issue_id")
    ClientWorkItem.objects.bulk_create(
        [
            ClientWorkItem(
                issue_id=issue_id,
                project=project,
                workspace_id=project.workspace_id,
                company=company,
                created_by_id=company.created_by_id,
            )
            for issue_id in Issue.issue_objects.filter(project=project)
            .exclude(id__in=known)
            .values_list("id", flat=True)
        ],
        batch_size=500,
        ignore_conflicts=True,
    )


class ClientsBaseView(ChecksInput, NeedsModule, BaseAPIView):
    module = "clients"

    def companies(self, slug):
        companies = clients_for(self.request.user, slug).select_related("workspace", "owner__avatar_asset")
        return companies.prefetch_related("company_projects", "contacts__user")

    def new_requests(self, slug):
        """How many requests of each client still wait for an answer, in projects the caller works in."""
        waiting = client_items().filter(
            workspace__slug=slug,
            is_request=True,
            intake_status=IntakeIssueStatus.PENDING,
            project_id__in=visible_project_ids(self.request.user, slug),
        )
        return Counter(waiting.values_list("company_id", flat=True))

    def company_response(self, slug, company_id, status_code=status.HTTP_200_OK):
        company, money = self.companies(slug).get(pk=company_id), Money(self.request.user, slug)
        data = company_data(company, money.is_admin, money.sees_all, self.new_requests(slug), money.sees_some)
        return Response(data, status=status_code)

    def save_company(self, slug, company, data):
        """Create or update a company and the projects its work lives in."""
        workspace = Workspace.objects.get(slug=slug)
        project_ids = data.get("project_ids")
        with transaction.atomic():
            company.workspace = workspace
            company.name = data.get("name", company.name)
            company.shares_new_work = data.get("shares_new_work", company.shares_new_work)
            company.monthly_hours = data.get("monthly_hours", company.monthly_hours)
            set_rate(company, data)
            if project_ids is not None:
                # An admin can only open projects they work in to a client
                allowed = visible_project_ids(self.request.user, slug)
                linked = set(company.company_projects.values_list("project_id", flat=True)) if company.pk else set()
                projects = {
                    project.id: project
                    for project in Project.objects.filter(
                        id__in=project_ids, workspace=workspace, archived_at__isnull=True
                    )
                    if project.id in allowed or project.id in linked
                }
                requested = data.get("request_project_id", company.request_project_id)
                kept = [project_id for project_id in project_ids if project_id in projects]
                company.request_project = projects.get(requested) or (projects[kept[0]] if kept else None)
                company.save()
                keep_left_out(company, linked - set(kept))
                ClientCompanyProject.objects.filter(company=company).exclude(project_id__in=kept).delete()
                for project_id in kept:
                    if project_id not in linked:
                        ClientCompanyProject.objects.create(company=company, project=projects[project_id])
                # Requests arrive in Intake
                if company.request_project:
                    default_intake(company.request_project)
            else:
                company.save()
        return company


class ClientsEndpoint(ClientsBaseView):
    @allow_permission(TEAM, level="WORKSPACE")
    def get(self, request, slug):
        money, new_requests = Money(request.user, slug), self.new_requests(slug)
        return Response(
            [
                company_data(company, money.is_admin, money.sees_all, new_requests, money.sees_some)
                for company in self.companies(slug)
            ]
        )

    @allow_permission([ROLE.ADMIN], level="WORKSPACE")
    def post(self, request, slug):
        """Everything a new client needs in one go: a project, access to it and the invitation."""
        serializer = NewClientSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        data = serializer.validated_data
        project_id, share_existing = data.get("project_id"), data["share_existing"]
        if ClientCompany.objects.filter(workspace__slug=slug, name=data["name"]).exists():
            return bad_request("You already have a client with this name.", field="name")
        try:
            email = clean_contact_email(slug, data["email"])
        except PortalError as e:
            return Response(e.payload, status=status.HTTP_400_BAD_REQUEST)
        if project_id:
            project = Project.objects.filter(
                id__in=visible_project_ids(request.user, slug) & {project_id}, archived_at__isnull=True
            ).first()
            if project is None:
                return bad_request("Pick a project you work in.", field="project_id")
        else:
            project = None
        # With two clients in a project, the team shares each work item with the right one
        is_only_client = project is None or not companies_for_project(project.id, with_archived=True).exists()
        if share_existing and not is_only_client:
            return bad_request("Another client uses this project, so share each work item yourself.")

        try:
            with transaction.atomic():
                new_project = None if project else create_client_project(request.user, slug, data["name"])
                project = project or new_project
                company = self.save_company(
                    slug,
                    ClientCompany(),
                    {"name": data["name"], "project_ids": [project.id], "shares_new_work": is_only_client},
                )
                if share_existing:
                    share_existing_work(company, project)
                contact = ClientContact.objects.create(company=company, email=email)
                invite_contact(contact)
                record_activity(company, "created", actor=request.user)
                record_activity(contact, "created", actor=request.user)
        except IntegrityError:
            return bad_request("You already have a client with this name.", field="name")
        if new_project:
            model_activity.delay(
                model_name="project",
                model_id=str(new_project.id),
                requested_data={"name": new_project.name, "identifier": new_project.identifier},
                current_instance=None,
                actor_id=request.user.id,
                slug=slug,
                origin=base_host(request=request, is_app=True),
            )
        client_invitation_email.delay(str(contact.id), str(request.user.id))
        return self.company_response(slug, company.id, status.HTTP_201_CREATED)


class ClientLeadsEndpoint(ClientsBaseView):
    @allow_permission(TEAM, level="WORKSPACE")
    def post(self, request, slug):
        """A company the agency may work for one day. It gets no project, and nobody is invited."""
        if not Money(request.user, slug).sees_all:
            # They couldn't open it afterwards. A deal with a new client works for them
            raise PermissionDenied("Ask an admin to add this client, or make a deal with them.")
        name = self.checked(LeadSerializer)["name"]
        try:
            lead = make_lead(Workspace.objects.get(slug=slug), name, by=request.user)
        except PortalError as e:
            raise PortalError(str(e), field="name")
        return self.company_response(slug, lead.id, status.HTTP_201_CREATED)


class ClientEndpoint(ClientsBaseView):
    @allow_permission(TEAM, level="WORKSPACE")
    def patch(self, request, slug, company_id):
        money = Money(request.user, slug)
        if not money.sees_all or (not money.is_admin and set(request.data) - set(DetailsSerializer().fields)):
            raise PermissionDenied("Ask an admin to change this.")
        details = self.checked(DetailsSerializer)
        serializer = CompanySerializer(data=request.data, partial=True)
        serializer.is_valid(raise_exception=True)
        data = serializer.validated_data
        try:
            with transaction.atomic():
                company = ClientCompany.objects.select_for_update().get(pk=company_id, workspace__slug=slug)
                before = client_facts(company)
                repricing = reprice_client(company, lambda: set_rate(company, data))
                if repricing.rows and not data.get("is_confirmed"):
                    return Response(repricing.question, status=status.HTTP_409_CONFLICT)
                self.save_company(slug, company, data)
                change_client(company, by=request.user, data=details, before=before)
                repricing.record(actor=request.user)
        except IntegrityError:
            return bad_request("You already have a client with this name.", field="name")
        return self.company_response(slug, company_id)

    @allow_permission([ROLE.ADMIN], level="WORKSPACE")
    def delete(self, request, slug, company_id):
        """Close the client's access. The work items stay with the team."""
        company = ClientCompany.objects.get(pk=company_id, workspace__slug=slug)
        try:
            delete_record(
                company,
                before=lambda: (keep_left_out(company), close_comments(company)),
                delete=lambda: delete_client(company, by=request.user),
            )
        except CantDelete as e:
            return Response(e.payload, status=status.HTTP_400_BAD_REQUEST)
        return Response(status=status.HTTP_204_NO_CONTENT)


class ClientContactsEndpoint(ClientsBaseView):
    @allow_permission([ROLE.ADMIN], level="WORKSPACE")
    def post(self, request, slug, company_id):
        """Add a person and invite them. With ``"invite": false`` they're only saved, and nothing is sent."""
        company = ClientCompany.objects.get(pk=company_id, workspace__slug=slug)
        invite = request.data.get("invite", True)
        if not isinstance(invite, bool):
            return bad_request("Choose if you want to invite this person now.", field="invite")
        if invite and (refusal := cant_invite(company)):
            return bad_request(refusal)
        name = str(request.data.get("name") or "").strip()[:255]
        try:
            email = clean_contact_email(slug, request.data.get("email"))
        except PortalError as e:
            return Response(e.payload, status=status.HTTP_400_BAD_REQUEST)
        try:
            with transaction.atomic():
                contact = ClientContact.objects.create(company=company, email=email, name=name)
                if invite:
                    invite_contact(contact)
                record_activity(contact, "created", actor=request.user)
        except IntegrityError:
            if ClientContact.objects.filter(company=company, email=email, invited_at__isnull=True).exists():
                return bad_request("This person is already on the list. Invite them from there.", field="email")
            return bad_request("You already invited this person.", field="email")
        if invite:
            client_invitation_email.delay(str(contact.id), str(request.user.id))
        return self.company_response(slug, company_id, status.HTTP_201_CREATED)


class ClientContactEndpoint(ClientsBaseView):
    def get_contact(self, slug, company_id, contact_id):
        return ClientContact.objects.get(pk=contact_id, company_id=company_id, company__workspace__slug=slug)

    @allow_permission([ROLE.ADMIN], level="WORKSPACE")
    def post(self, request, slug, company_id, contact_id):
        """Invite someone who was only saved, or send the invitation again with a new link."""
        contact = self.get_contact(slug, company_id, contact_id)
        try:
            send_invitation(contact, by=request.user)
        except PortalError as e:
            return Response(e.payload, status=status.HTTP_400_BAD_REQUEST)
        return self.company_response(slug, company_id)

    @allow_permission([ROLE.ADMIN], level="WORKSPACE")
    def patch(self, request, slug, company_id, contact_id):
        """Choose what this person may do. It works for saved people too, who may only get invoices by email."""
        contact = self.get_contact(slug, company_id, contact_id)
        before = {field: getattr(contact, field) for field in CONTACT_SWITCHES}
        changes = {field: request.data[field] for field in CONTACT_SWITCHES if field in request.data}
        for field, value in changes.items():
            if not isinstance(value, bool):
                return bad_request("Turn this on or off.", field=field)
            setattr(contact, field, value)
        if changes:
            with transaction.atomic():
                contact.save(update_fields=[*changes, "updated_at", "updated_by"])
                # Without values, as everywhere for people outside the team
                changed = [Change(field, None, None) for field, value in changes.items() if value != before[field]]
                record_activity(contact, "updated", actor=request.user, changes=changed)
        return self.company_response(slug, company_id)

    @allow_permission([ROLE.ADMIN], level="WORKSPACE")
    def delete(self, request, slug, company_id, contact_id):
        delete_contact(self.get_contact(slug, company_id, contact_id), by=request.user)
        return self.company_response(slug, company_id)


def team_item_data(item):
    return {
        "id": str(item.id),
        "issue_id": str(item.issue_id),
        "project_id": str(item.project_id),
        "key": f"{item.issue.project.identifier}-{item.issue.sequence_id}",
        "name": item.issue.name,
        "status": client_status(item),
        "company_id": str(item.company_id),
        "company_name": item.company.name,
        "is_request": item.is_request,
        "created_at": item.created_at,
    }


def team_files_data(asset_ids):
    assets = {
        str(asset.id): asset
        for asset in FileAsset.objects.filter(
            id__in=asset_ids or [], is_uploaded=True, is_deleted=False
        ).select_related("workspace")
    }
    return [
        {
            "id": asset_id,
            "name": assets[asset_id].attributes.get("name"),
            "size": assets[asset_id].size,
            "url": assets[asset_id].asset_url,
        }
        for asset_id in asset_ids or []
        if asset_id in assets
    ]


def team_request_data(item):
    return {
        "request_type": item.request_type_name,
        "requested_by": requested_by(item),
        "answers": [
            {**answer, "value": team_files_data(answer["value"]) if answer["type"] == "file" else answer["value"]}
            for answer in item.answers
        ],
        "is_waiting": is_waiting(item),
    }


class ClientPageBaseView(NeedsModule, BaseAPIView):
    """The client's page only shows work from projects the caller works in."""

    module = "clients"

    def shared_items(self, slug, company_id):
        return client_items().filter(
            workspace__slug=slug,
            company_id=company_id,
            is_shared=True,
            project_id__in=visible_project_ids(self.request.user, slug),
        )


class ClientSummaryEndpoint(ClientPageBaseView):
    @allow_permission(TEAM, level="WORKSPACE")
    def get(self, request, slug, company_id):
        """What matters now, on top of every tab of a client."""
        company = clients_for(request.user, slug).select_related("workspace").get(pk=company_id)
        items = self.shared_items(slug, company_id)
        waiting = [IntakeIssueStatus.PENDING, IntakeIssueStatus.SNOOZED]
        reviews = [
            item for item in items.filter(has_open_round=True) if client_status(item) == ClientStatus.NEEDS_REVIEW
        ]
        left = left_this_month(company, request.user) if module_on(slug, "budgets") else None
        unpaid = unpaid_by(company, request.user) if module_on(slug, "billing") else None
        return Response(
            {
                "open_requests": items.filter(is_request=True, intake_status__in=waiting).count(),
                "waiting_reviews": len(reviews),
                **({"left_this_month": left} if left else {}),
                **({"unpaid": unpaid} if unpaid else {}),
            }
        )


class ClientItemsEndpoint(ClientPageBaseView):
    @allow_permission(TEAM, level="WORKSPACE")
    def get(self, request, slug, company_id):
        """The client's new requests, the work they see, and the latest work they don't see."""
        company = clients_for(request.user, slug).get(pk=company_id)
        remember_visit_task.delay("client", str(company.id), str(request.user.id), slug)
        items = list(self.shared_items(slug, company_id))
        hidden = self.hidden_issues(slug, company)
        return Response(
            {
                "requests": [
                    {**team_item_data(item), **team_request_data(item), "can_answer": self.can_answer(slug, item)}
                    for item in items
                    if item.is_request and is_waiting(item)
                ],
                "shared": [team_item_data(item) for item in items if not (item.is_request and is_waiting(item))],
                "hidden": [
                    self.hidden_item_data(issue, company)
                    for issue in hidden.select_related("state", "project").order_by("-created_at")[:MAX_HIDDEN_ITEMS]
                ],
                "hidden_count": hidden.count(),
            }
        )

    def can_answer(self, slug, item):
        """Accepting or declining takes an admin, as it does in Intake."""
        if not hasattr(self, "admin_project_ids"):
            admin = {"member": self.request.user, "workspace__slug": slug, "role": ROLE.ADMIN.value, "is_active": True}
            self.is_workspace_admin = WorkspaceMember.objects.filter(**admin).exists()
            self.admin_project_ids = set(ProjectMember.objects.filter(**admin).values_list("project_id", flat=True))
        return self.is_workspace_admin or item.project_id in self.admin_project_ids

    def hidden_issues(self, slug, company):
        # Work in a project with more clients may be about one of the others
        project_ids = [
            project_id
            for project_id in company.company_projects.values_list("project_id", flat=True)
            if companies_for_project(project_id, with_archived=True).count() == 1
        ]
        return Issue.issue_objects.filter(
            project_id__in=visible_project_ids(self.request.user, slug) & set(project_ids)
        ).exclude(id__in=ClientWorkItem.objects.filter(project_id__in=project_ids, is_shared=True).values("issue_id"))

    @staticmethod
    def hidden_item_data(issue, company):
        item = ClientWorkItem(id=issue.id, issue=issue, project=issue.project, company=company)
        item.intake_status, item.has_open_round, item.created_at = None, False, issue.created_at
        return team_item_data(item)


class ClientFilesEndpoint(ClientPageBaseView):
    @allow_permission(TEAM, level="WORKSPACE")
    def get(self, request, slug, company_id):
        clients_for(request.user, slug).get(pk=company_id)
        return Response(file_rows(self.shared_items(slug, company_id), team_files_data))


class ProjectClientItemsEndpoint(NeedsModule, BaseAPIView):
    """The client behind each work item of a project, for Intake."""

    module = "clients"

    @allow_permission(TEAM)
    def get(self, request, slug, project_id):
        items = client_items().filter(workspace__slug=slug, project_id=project_id, is_shared=True)
        return Response([team_item_data(item) for item in items])


def request_type_data(request_type):
    return {
        "id": str(request_type.id),
        "name": request_type.name,
        "description": request_type.description,
        "project_id": str(request_type.project_id) if request_type.project_id else None,
        "questions": request_type.questions,
    }


class RequestTypesEndpoint(NeedsModule, BaseAPIView):
    module = "clients"

    @allow_permission([ROLE.ADMIN], level="WORKSPACE")
    def get(self, request, slug):
        return Response([request_type_data(row) for row in RequestType.objects.filter(workspace__slug=slug)])

    @allow_permission([ROLE.ADMIN], level="WORKSPACE")
    def post(self, request, slug):
        return save_request_type(request, slug, RequestType(workspace=Workspace.objects.get(slug=slug)))


class RequestTypeEndpoint(NeedsModule, BaseAPIView):
    module = "clients"

    @allow_permission([ROLE.ADMIN], level="WORKSPACE")
    def patch(self, request, slug, type_id):
        return save_request_type(request, slug, RequestType.objects.get(pk=type_id, workspace__slug=slug))

    @allow_permission([ROLE.ADMIN], level="WORKSPACE")
    def delete(self, request, slug, type_id):
        # Requests keep a copy of their questions, so old ones still read well
        RequestType.objects.get(pk=type_id, workspace__slug=slug).delete()
        return Response(status=status.HTTP_204_NO_CONTENT)


def save_request_type(request, slug, request_type):
    is_new = request_type._state.adding
    serializer = RequestTypeSerializer(data=request.data, partial=not is_new)
    if not serializer.is_valid():
        field, errors = next(iter(serializer.errors.items()))
        return bad_request(str(errors[0]), field=field)
    data = serializer.validated_data
    project_id = data.get("project_id")
    if project_id and project_id not in visible_project_ids(request.user, slug):
        return bad_request("Pick a project you work in.", field="project_id")
    for key, value in data.items():
        setattr(request_type, key, value)
    request_type.save()
    if project_id:
        default_intake(Project.objects.get(pk=project_id))
    return Response(request_type_data(request_type), status=status.HTTP_201_CREATED if is_new else status.HTTP_200_OK)


class PortalSettingsEndpoint(NeedsModule, BaseAPIView):
    module = "clients"

    @allow_permission([ROLE.ADMIN], level="WORKSPACE")
    def get(self, request, slug):
        return Response(portal_settings_data(Workspace.objects.get(slug=slug)))

    @allow_permission([ROLE.ADMIN], level="WORKSPACE")
    def patch(self, request, slug):
        serializer = PortalSettingsSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        workspace = Workspace.objects.get(slug=slug)
        PortalSettings.objects.update_or_create(workspace=workspace, defaults=serializer.validated_data)
        return Response(portal_settings_data(workspace))


class WorkItemClientEndpoint(BaseAPIView):
    """The "Client" section of a work item.

    With Clients turned off, the portal goes on. So the team still sees what a client sees, and can stop
    sharing it. Nothing new can be shared.
    """

    def get_item(self, slug, project_id, issue_id):
        return client_items().filter(issue_id=issue_id, project_id=project_id, workspace__slug=slug).first()

    def respond(self, slug, project_id, issue_id, status_code=status.HTTP_200_OK):
        item = self.get_item(slug, project_id, issue_id)
        companies = companies_for_project(project_id)
        data = {
            "companies": [{"id": str(company.id), "name": company.name} for company in companies],
            "is_shared": False,
            "item": None,
        }
        if item is None:
            return Response(data, status=status_code)
        data["is_shared"] = item.is_shared
        data["item"] = {
            **team_item_data(item),
            **team_request_data(item),
            "decline_reason": item.decline_reason,
            # Without anyone, a review reaches nobody
            "has_approver": approvers(item.company_id).exists(),
            "rounds": [
                {
                    "id": str(review.id),
                    "version": review.version,
                    "note": review.note,
                    "files": team_files_data(review.files),
                    "links": review.links,
                    "sent_by": person_name(review.sent_by),
                    "sent_at": review.created_at,
                    "decision": review.decision,
                    "comment": review.comment,
                    "decided_by": decided_by(review),
                    "decided_at": review.decided_at,
                }
                for review in item.rounds.all()
            ],
        }
        return Response(data, status=status_code)

    @allow_permission(TEAM)
    def get(self, request, slug, project_id, issue_id):
        Issue.objects.get(pk=issue_id, project_id=project_id, workspace__slug=slug)
        if not module_on(slug, "clients"):
            item = self.get_item(slug, project_id, issue_id)
            if item is None or not item.is_shared:
                raise module_is_off()
        return self.respond(slug, project_id, issue_id)

    @allow_permission(TEAM)
    def patch(self, request, slug, project_id, issue_id):
        """Share the work item with a client, or stop sharing it. Save why a request was declined."""
        issue = Issue.objects.get(pk=issue_id, project_id=project_id, workspace__slug=slug)
        item = self.get_item(slug, project_id, issue_id)
        if "decline_reason" in request.data:
            if item is None:
                return bad_request("This work item isn't shared with a client.")
            item.decline_reason = str(request.data["decline_reason"] or "").strip()[:2000]
            item.save(update_fields=["decline_reason"])
            return self.respond(slug, project_id, issue_id)

        is_shared = bool(request.data.get("is_shared"))
        # Sharing can always stop, also while the clients are turned off
        if is_shared and not module_on(slug, "clients"):
            raise module_is_off()
        try:
            share_work_item(issue, is_shared=is_shared, company_id=request.data.get("company_id"), user=request.user)
        except SharingRefused as e:
            return bad_request(str(e))
        return self.respond(slug, project_id, issue_id)


def cant_send(item):
    """Why the client can't be asked for an answer: they, or the project, are done for now."""
    if item.company.archived_at:
        return f"{item.company.name} is archived. Bring them back to send them something."
    if is_closed(item):
        return "This project is closed. Open it again to send your client something."
    return None


class WorkItemReviewsEndpoint(NeedsModule, WorkItemClientEndpoint):
    module = "clients"
    http_method_names = ["post", "options"]

    @allow_permission(TEAM)
    def post(self, request, slug, project_id, issue_id):
        """Send a version of the work to the client."""
        item = self.get_item(slug, project_id, issue_id)
        if item is None or not item.is_shared:
            return bad_request("Share this work item with a client first.")
        if refusal := cant_send(item):
            return bad_request(refusal)
        if is_waiting(item):
            return bad_request("Accept this request first, then send your work for review.")
        note = str(request.data.get("note") or "").strip()
        if len(note) > 10000:
            return bad_request("This note is too long.", field="note")
        file_ids = request.data.get("file_ids") or []
        if not isinstance(file_ids, list) or len(file_ids) > MAX_FILES:
            return bad_request(f"Add up to {MAX_FILES} files.")
        files = {
            str(asset_id)
            for asset_id in FileAsset.objects.filter(
                id__in=file_ids,
                issue_id=issue_id,
                is_uploaded=True,
                is_deleted=False,
                entity_type=FileAsset.EntityTypeContext.ISSUE_ATTACHMENT,
            ).values_list("id", flat=True)
        }
        try:
            links = clean_links(request.data.get("links") or [])
        except PortalError as e:
            return Response(e.payload, status=status.HTTP_400_BAD_REQUEST)
        if not (files or links or note):
            return bad_request("Add a file, a link or a note, so your client knows what to look at.")
        try:
            with transaction.atomic():
                last = ReviewRound.objects.filter(client_item_id=item.id).aggregate(last=Max("version"))["last"]
                review = ReviewRound.objects.create(
                    project_id=project_id,
                    client_item_id=item.id,
                    version=(last or 0) + 1,
                    note=note,
                    files=[value for value in dict.fromkeys(map(str, file_ids)) if value in files],
                    links=links,
                    sent_by=request.user,
                )
                record_activity(review, "sent", actor=request.user)
        except IntegrityError:
            return bad_request("A version is already waiting for your client's answer.")
        subscribe(item.issue, request.user)
        client_review_email.delay(str(review.id))
        return self.respond(slug, project_id, issue_id, status.HTTP_201_CREATED)


class WorkItemReviewEndpoint(WorkItemClientEndpoint):
    http_method_names = ["delete", "options"]

    @allow_permission(TEAM)
    def delete(self, request, slug, project_id, issue_id, round_id):
        """Take back a version the client hasn't answered yet."""
        item = self.get_item(slug, project_id, issue_id)
        taken_back = ReviewRound.objects.filter(
            pk=round_id, client_item_id=item.id if item else None, decision=""
        ).update(deleted_at=timezone.now())
        if not taken_back:
            return bad_request("Your client already answered this version.")
        return self.respond(slug, project_id, issue_id)


class WorkItemReviewReminderEndpoint(NeedsModule, WorkItemClientEndpoint):
    module = "clients"
    http_method_names = ["post", "options"]

    @allow_permission(TEAM)
    def post(self, request, slug, project_id, issue_id, round_id):
        """Email the client about a version they haven't answered yet."""
        item = self.get_item(slug, project_id, issue_id)
        if item is None or not item.is_shared:
            return bad_request("Share this work item with a client first.")
        if refusal := cant_send(item):
            return bad_request(refusal)
        if not approvers(item.company_id).exists():
            return bad_request(f"Nobody who can approve work at {item.company.name} has joined the portal yet.")
        now = timezone.now()
        # Of two people who remind at once, one gets to update the row and send
        reminded = (
            ReviewRound.objects.filter(pk=round_id, client_item_id=item.id, decision="")
            .filter(created_at__lte=now - REMINDER_PAUSE)
            .filter(Q(reminded_at__isnull=True) | Q(reminded_at__lte=now - REMINDER_PAUSE))
            .update(reminded_at=now)
        )
        if not reminded:
            return bad_request("Your client already answered, or they heard about this less than a day ago.")
        client_review_reminder_email.delay(str(round_id))
        return Response(status=status.HTTP_204_NO_CONTENT)
