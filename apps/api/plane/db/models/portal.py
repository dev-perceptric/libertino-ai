# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

# Python imports
import secrets

# Django imports
from django.conf import settings
from django.db import models
from django.db.models import Q

# Module imports
from .base import BaseModel
from .project import ProjectBaseModel


def get_contact_token():
    return secrets.token_urlsafe(32)


def _team_projects(user, slug):
    from plane.utils.time_tracking import team_project_ids

    return team_project_ids(user, slug)


class PortalSettings(BaseModel):
    """How the client portal of a workspace looks. The logo is the workspace logo."""

    workspace = models.ForeignKey("db.Workspace", on_delete=models.CASCADE, related_name="portal_settings")
    name = models.CharField(max_length=80, blank=True)
    accent_color = models.CharField(max_length=7, blank=True)
    welcome_message = models.CharField(max_length=500, blank=True)

    class Meta:
        constraints = [
            models.UniqueConstraint(
                fields=["workspace"],
                condition=Q(deleted_at__isnull=True),
                name="portal_settings_unique_workspace_when_deleted_at_null",
            )
        ]
        verbose_name = "Portal Settings"
        verbose_name_plural = "Portal Settings"
        db_table = "portal_settings"
        ordering = ("-created_at",)


class ClientStage(models.TextChoices):
    # Nobody said yes yet
    LEAD = "lead"
    CLIENT = "client"
    PAST = "past"


class ClientCompany(BaseModel):
    workspace = models.ForeignKey("db.Workspace", on_delete=models.CASCADE, related_name="client_companies")
    name = models.CharField(max_length=80)
    # Where this company's requests go, unless the request type names a project
    request_project = models.ForeignKey(
        "db.Project", on_delete=models.SET_NULL, related_name="request_client_companies", null=True, blank=True
    )
    # Whether the client sees the work the team adds to their projects from now on
    shares_new_work = models.BooleanField(default=False)
    # What this client pays in. Empty: the workspace's currency
    currency = models.CharField(max_length=3, blank=True)
    # What an hour costs this client. Only for people who may see money
    hourly_rate = models.DecimalField(max_digits=9, decimal_places=2, null=True, blank=True)
    # The hours this client pays for each month
    monthly_hours = models.PositiveIntegerField(null=True, blank=True)
    # Their people can't open the portal, and nothing new is shared with them. Hours keep their client
    archived_at = models.DateTimeField(null=True, blank=True)
    # A lead becomes a client when their first deal is won
    stage = models.CharField(max_length=10, choices=ClientStage.choices, default=ClientStage.CLIENT)
    website = models.CharField(max_length=255, blank=True)
    phone = models.CharField(max_length=40, blank=True)
    # Who on the team looks after them
    owner = models.ForeignKey(
        settings.AUTH_USER_MODEL, on_delete=models.SET_NULL, related_name="owned_clients", null=True, blank=True
    )
    # Only for people who may see money
    note = models.CharField(max_length=2000, blank=True)
    # What goes on their invoices. Without a legal name it's the name above
    legal_name = models.CharField(max_length=200, blank=True)
    tax_number = models.CharField(max_length=40, blank=True)
    company_number = models.CharField(max_length=40, blank=True)
    # {line1, line2, postal_code, city, region, country}
    billing_address = models.JSONField(default=dict, blank=True)
    # Empty: as in the billing settings of the workspace, and its default tax rate
    payment_days = models.PositiveSmallIntegerField(null=True, blank=True)
    tax_rate = models.ForeignKey(
        "db.TaxRate", on_delete=models.SET_NULL, related_name="client_companies", null=True, blank=True
    )
    # One invoice for each budget, in place of one for everything
    bills_per_budget = models.BooleanField(default=False)
    # What their documents are written in. Empty: as in the billing settings
    language = models.CharField(max_length=10, blank=True)
    # When they're reminded of an invoice. Empty: as everyone else
    reminder_plan = models.ForeignKey(
        "db.ReminderPlan", on_delete=models.SET_NULL, related_name="client_companies", null=True, blank=True
    )
    gets_reminders = models.BooleanField(default=True)
    # Reminders arrive in their morning. Empty: the timezone of the workspace
    timezone = models.CharField(max_length=64, blank=True)

    class Meta:
        constraints = [
            models.UniqueConstraint(
                fields=["workspace", "name"],
                condition=Q(deleted_at__isnull=True),
                name="client_company_unique_name_when_deleted_at_null",
            )
        ]
        verbose_name = "Client Company"
        verbose_name_plural = "Client Companies"
        db_table = "client_companies"
        ordering = ("name",)

    RECORD_TYPE = "client"
    RECORD_MODULE = "clients"
    WEBHOOK_FIELDS = ("name", "stage")

    @classmethod
    def readable_by(cls, user, slug):
        from plane.utils.clients import clients_for

        return clients_for(user, slug)

    def webhook_data(self):
        return {"name": self.name}

    def __str__(self):
        return self.name

    @property
    def pays_in(self):
        return self.currency or self.workspace.currency


class ClientCompanyProject(ProjectBaseModel):
    company = models.ForeignKey(ClientCompany, on_delete=models.CASCADE, related_name="company_projects")

    class Meta:
        constraints = [
            models.UniqueConstraint(
                fields=["company", "project"],
                condition=Q(deleted_at__isnull=True),
                name="client_company_project_unique_when_deleted_at_null",
            )
        ]
        verbose_name = "Client Company Project"
        verbose_name_plural = "Client Company Projects"
        db_table = "client_company_projects"
        ordering = ("created_at",)


class ClientContact(BaseModel):
    """A person at a client company or at none yet, invited to the portal or only saved.

    Without ``invited_at`` nothing of the portal opens, whoever signs in with this email.
    Without a ``user`` the invitation is still open. A contact is never a workspace or project
    member: that is what keeps every other endpoint closed to clients.
    """

    # Follows the company, see save(). ``bulk_create`` has to fill it in itself
    workspace = models.ForeignKey("db.Workspace", on_delete=models.CASCADE, related_name="client_contacts")
    # Empty: someone the agency knows who isn't at a client. They can't be invited
    company = models.ForeignKey(ClientCompany, on_delete=models.CASCADE, related_name="contacts", null=True, blank=True)
    name = models.CharField(max_length=255, blank=True)
    email = models.CharField(max_length=255)
    token = models.CharField(max_length=255, default=get_contact_token, unique=True)
    user = models.ForeignKey(
        settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="client_contacts", null=True, blank=True
    )
    joined_at = models.DateTimeField(null=True, blank=True)
    # Empty: saved, not invited. Only an invitation sets it, never save(), so a mistake keeps the portal closed
    invited_at = models.DateTimeField(null=True, blank=True)
    # Answers reviews, proposals and extra work
    can_approve = models.BooleanField(default=True)
    # Sees invoices and every other amount
    handles_invoices = models.BooleanField(default=False)
    job_title = models.CharField(max_length=120, blank=True)
    phone = models.CharField(max_length=40, blank=True)
    # Only for the team, and only for people who may see money
    note = models.CharField(max_length=2000, blank=True)

    class Meta:
        constraints = [
            models.UniqueConstraint(
                fields=["company", "email"],
                condition=Q(deleted_at__isnull=True),
                name="client_contact_unique_email_company_when_deleted_at_null",
            ),
            models.UniqueConstraint(
                fields=["workspace", "email"],
                condition=Q(deleted_at__isnull=True, company__isnull=True),
                name="client_contact_unique_email_no_company_when_deleted_at_null",
            ),
            # The portal shows what belongs to a company, so nobody gets in without one
            models.CheckConstraint(
                condition=Q(company__isnull=False) | Q(invited_at__isnull=True, user__isnull=True),
                name="client_contact_needs_company_for_portal",
            ),
        ]
        indexes = [models.Index(fields=["email"], name="client_contact_email_idx")]
        verbose_name = "Client Contact"
        verbose_name_plural = "Client Contacts"
        db_table = "client_contacts"
        ordering = ("created_at",)

    RECORD_TYPE = "client_contact"
    RECORD_MODULE = "clients"

    def save(self, *args, **kwargs):
        if self.company_id and self.workspace_id is None:
            self.workspace_id = self.company.workspace_id
            if kwargs.get("update_fields") is not None:
                kwargs["update_fields"] = {*kwargs["update_fields"], "workspace"}
        super().save(*args, **kwargs)

    @classmethod
    def readable_by(cls, user, slug):
        from plane.utils.clients import contacts_for

        return contacts_for(user, slug)

    def webhook_data(self):
        return {"name": self.name, "company_id": self.company_id, "joined_at": self.joined_at}


class RequestType(BaseModel):
    """A kind of request clients can send, with the questions its form asks."""

    workspace = models.ForeignKey("db.Workspace", on_delete=models.CASCADE, related_name="request_types")
    name = models.CharField(max_length=80)
    description = models.CharField(max_length=255, blank=True)
    # Empty: the request goes to the client's own project
    project = models.ForeignKey(
        "db.Project", on_delete=models.CASCADE, related_name="request_types", null=True, blank=True
    )
    # [{id, label, type, required, options}]
    questions = models.JSONField(default=list)

    class Meta:
        verbose_name = "Request Type"
        verbose_name_plural = "Request Types"
        db_table = "request_types"
        ordering = ("created_at",)


class ClientWorkItem(ProjectBaseModel):
    """Links a work item to the client company it is for."""

    issue = models.ForeignKey("db.Issue", on_delete=models.CASCADE, related_name="client_items")
    company = models.ForeignKey(ClientCompany, on_delete=models.CASCADE, related_name="client_items")
    is_shared = models.BooleanField(default=True)
    # Set when a client sent the request, empty for work the team created
    requested_by = models.ForeignKey(
        settings.AUTH_USER_MODEL, on_delete=models.SET_NULL, related_name="client_requests", null=True, blank=True
    )
    is_request = models.BooleanField(default=False)
    request_type_name = models.CharField(max_length=80, blank=True)
    # The questions as they were asked, with the answers: [{id, label, type, required, options, value}]
    answers = models.JSONField(default=list)
    # Ids of the files the client added
    client_files = models.JSONField(default=list)
    decline_reason = models.TextField(blank=True)
    # The last progress the client was emailed about: accepted, done or closed
    last_notified = models.CharField(max_length=20, blank=True)

    class Meta:
        constraints = [
            models.UniqueConstraint(
                fields=["issue"],
                condition=Q(deleted_at__isnull=True),
                name="client_work_item_unique_issue_when_deleted_at_null",
            )
        ]
        verbose_name = "Client Work Item"
        verbose_name_plural = "Client Work Items"
        db_table = "client_work_items"
        ordering = ("-created_at",)

    RECORD_TYPE = "request"
    RECORD_MODULE = "clients"

    @classmethod
    def readable_by(cls, user, slug):
        """What clients asked for, in the projects this person works in."""
        return cls.objects.filter(is_request=True, project_id__in=_team_projects(user, slug))

    def webhook_data(self):
        return {"issue_id": self.issue_id, "company_id": self.company_id}


def share_new_work(issue):
    """Show a work item that just joined a project to the project's client, if they see all new work.

    Only in a project with a single client. With two, one could see work meant for the other.
    A sub-item follows its parent, so hiding a work item also hides what the team adds under it.
    An archived client still counts, so their work never goes to the other one.
    """
    companies = ClientCompany.objects.filter(
        company_projects__project_id=issue.project_id, company_projects__deleted_at__isnull=True
    )[:2]
    if len(companies) != 1 or not companies[0].shares_new_work or companies[0].archived_at:
        return
    from plane.utils.modules import module_on

    # With Clients turned off, the team has no page that tells them who sees what
    if not module_on(issue.project.workspace.slug, "clients"):
        return
    company = companies[0]
    if (
        issue.parent_id
        and not ClientWorkItem.objects.filter(issue_id=issue.parent_id, company=company, is_shared=True).exists()
    ):
        return
    ClientWorkItem.objects.get_or_create(issue=issue, defaults={"project_id": issue.project_id, "company": company})


class ReviewDecision(models.TextChoices):
    APPROVED = "approved"
    CHANGES = "changes"


class ReviewRound(ProjectBaseModel):
    """One version of the work, sent to the client to approve."""

    client_item = models.ForeignKey(ClientWorkItem, on_delete=models.CASCADE, related_name="rounds")
    version = models.PositiveIntegerField(default=1)
    note = models.TextField(blank=True)
    # Ids of attachments of the work item
    files = models.JSONField(default=list)
    # [{title, url}]
    links = models.JSONField(default=list)
    sent_by = models.ForeignKey(
        settings.AUTH_USER_MODEL, on_delete=models.SET_NULL, related_name="sent_review_rounds", null=True
    )
    # Empty until a client decides. Written once.
    decision = models.CharField(max_length=20, choices=ReviewDecision.choices, blank=True)
    comment = models.TextField(blank=True)
    decided_by = models.ForeignKey(
        settings.AUTH_USER_MODEL, on_delete=models.SET_NULL, related_name="decided_review_rounds", null=True
    )
    decided_at = models.DateTimeField(null=True, blank=True)
    # When the client was last asked to answer
    reminded_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        constraints = [
            models.UniqueConstraint(
                fields=["client_item", "version"],
                condition=Q(deleted_at__isnull=True),
                name="review_round_unique_version_when_deleted_at_null",
            ),
            models.UniqueConstraint(
                fields=["client_item"],
                condition=Q(deleted_at__isnull=True, decision=""),
                name="review_round_one_open_when_deleted_at_null",
            ),
        ]
        verbose_name = "Review Round"
        verbose_name_plural = "Review Rounds"
        db_table = "review_rounds"
        ordering = ("version",)

    RECORD_TYPE = "review"
    RECORD_MODULE = "clients"
    WEBHOOK_FIELDS = ("decision",)

    @classmethod
    def readable_by(cls, user, slug):
        return cls.objects.filter(project_id__in=_team_projects(user, slug))

    def webhook_data(self):
        return {
            "issue_id": self.client_item.issue_id,
            "version": self.version,
            "decision": self.decision,
            "decided_at": self.decided_at,
        }
