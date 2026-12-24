# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

# Django imports
from django.conf import settings
from django.db import models
from django.db.models import F, Q

# Module imports
from .base import BaseModel


class ClientReportState(models.TextChoices):
    DRAFT = "draft"
    PUBLISHED = "published"


class ClientReport(BaseModel):
    """What was done for a client in a period, with a few lines from the lead on top.

    A draft is worked out each time someone opens it. Publishing freezes it in two copies: one with amounts and
    invoices, and one without. A correction is a new version. Change it through ``plane.utils.client_reports``.
    """

    workspace = models.ForeignKey("db.Workspace", on_delete=models.CASCADE, related_name="client_reports")
    client = models.ForeignKey("db.ClientCompany", on_delete=models.CASCADE, related_name="reports")
    first_day = models.DateField()
    last_day = models.DateField()
    version = models.PositiveSmallIntegerField(default=1)
    replaces = models.ForeignKey("self", on_delete=models.SET_NULL, related_name="replaced_by", null=True, blank=True)
    # Everything of this client. Otherwise only the budgets below, and an empty list of those means nothing
    is_whole_client = models.BooleanField(default=False)
    budget_ids = models.JSONField(default=list, blank=True)
    text = models.TextField(blank=True)
    # [{"key", "is_hidden"}], in their order
    parts = models.JSONField(default=list, blank=True)
    # Things that are left out of a part, as "part:id"
    hidden = models.JSONField(default=list, blank=True)
    state = models.CharField(max_length=10, choices=ClientReportState.choices, default=ClientReportState.DRAFT)
    # One more with every change, so two people can't overwrite each other
    edit = models.PositiveIntegerField(default=1)
    owner = models.ForeignKey(
        settings.AUTH_USER_MODEL, on_delete=models.SET_NULL, related_name="owned_client_reports", null=True, blank=True
    )
    # Made on the first working day of the month, by nobody
    is_by_itself = models.BooleanField(default=False)
    # What went out: with amounts and invoices, and without them
    content = models.JSONField(null=True, blank=True)
    plain_content = models.JSONField(null=True, blank=True)
    published_at = models.DateTimeField(null=True, blank=True)
    published_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        related_name="published_client_reports",
        null=True,
        blank=True,
    )
    document = models.ForeignKey("db.SentDocument", on_delete=models.SET_NULL, related_name="+", null=True, blank=True)
    plain_document = models.ForeignKey(
        "db.SentDocument", on_delete=models.SET_NULL, related_name="+", null=True, blank=True
    )
    # The contacts who got the email, by id
    emailed = models.JSONField(default=list, blank=True)

    class Meta:
        constraints = [
            models.CheckConstraint(condition=Q(first_day__lte=F("last_day")), name="client_report_days_in_order"),
            models.CheckConstraint(
                condition=~Q(state="published")
                | Q(content__isnull=False, plain_content__isnull=False, published_at__isnull=False),
                name="client_report_published_has_its_copies",
            ),
        ]
        indexes = [models.Index(fields=["workspace", "client", "-first_day"], name="client_report_client_idx")]
        verbose_name = "Client Report"
        verbose_name_plural = "Client Reports"
        db_table = "client_reports"
        ordering = ("-first_day", "-created_at")

    RECORD_TYPE = "client_report"
    RECORD_MODULE = "reports"

    @classmethod
    def readable_by(cls, user, slug):
        """Admins open every report. A member opens the ones that are only about ``budgets_of`` them."""
        from plane.utils.money import Money

        money, reports = Money(user, slug), cls.objects.filter(workspace__slug=slug)
        if money.is_admin:
            return reports
        if not money.sees_some:
            return reports.none()
        ids = [str(budget_id) for budget_id in cls.budgets_of(user, slug).values_list("id", flat=True)]
        return reports.filter(is_whole_client=False, budget_ids__contained_by=ids).exclude(budget_ids=[])

    @staticmethod
    def budgets_of(user, slug):
        """What a member's report can be about: budgets they own. It has the work of those projects in it, so they
        have to be on the project too."""
        from plane.db.models import Budget, BudgetState
        from plane.utils.time_tracking import team_project_ids

        owned = Budget.objects.filter(workspace__slug=slug, owner=user).exclude(state=BudgetState.PROPOSED)
        return owned.filter(Q(project=None) | Q(project__in=team_project_ids(user, slug)))

    def webhook_data(self):
        """No text and no numbers."""
        return {
            "id": str(self.id),
            "client_id": str(self.client_id),
            "first_day": self.first_day,
            "last_day": self.last_day,
            "version": self.version,
            "state": str(self.state),
        }


class ClientReportSettings(BaseModel):
    """Whether a draft is made for this client each month, and who hears about it."""

    workspace = models.ForeignKey("db.Workspace", on_delete=models.CASCADE, related_name="client_report_settings")
    client = models.ForeignKey("db.ClientCompany", on_delete=models.CASCADE, related_name="report_settings")
    makes_drafts = models.BooleanField(default=False)
    # Empty, or gone: the first admin
    person = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        related_name="client_report_settings",
        null=True,
        blank=True,
    )

    class Meta:
        constraints = [
            models.UniqueConstraint(
                fields=["client"],
                condition=Q(deleted_at__isnull=True),
                name="client_report_settings_one_per_client_when_deleted_at_null",
            )
        ]
        verbose_name = "Client Report Settings"
        verbose_name_plural = "Client Report Settings"
        db_table = "client_report_settings"
        ordering = ("created_at",)
