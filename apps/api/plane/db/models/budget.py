# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

# Django imports
from django.conf import settings
from django.db import models
from django.db.models import Q
from django.db.models.functions import Lower

# Module imports
from .base import BaseModel
from .project import ProjectBaseModel


class KindOfWork(BaseModel):
    """What a line of a budget is about, such as design. Reports group by it."""

    workspace = models.ForeignKey("db.Workspace", on_delete=models.CASCADE, related_name="kinds_of_work")
    name = models.CharField(max_length=80)
    # The usual price of an hour, in the workspace's currency
    price = models.DecimalField(max_digits=14, decimal_places=2, null=True, blank=True)
    # Can't be picked anymore. Budgets that use it keep it
    archived_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        constraints = [
            models.UniqueConstraint(
                "workspace",
                Lower("name"),
                condition=Q(deleted_at__isnull=True),
                name="kind_of_work_unique_name_when_deleted_at_null",
            )
        ]
        verbose_name = "Kind of Work"
        verbose_name_plural = "Kinds of Work"
        db_table = "kinds_of_work"
        ordering = ("created_at",)

    def __str__(self):
        return self.name


class BudgetState(models.TextChoices):
    ACTIVE = "active"
    # No new time, and its lines are locked
    FINISHED = "finished"


class Budget(BaseModel):
    """What was agreed with a client: for how much, and when."""

    workspace = models.ForeignKey("db.Workspace", on_delete=models.CASCADE, related_name="budgets")
    client = models.ForeignKey("db.ClientCompany", on_delete=models.CASCADE, related_name="budgets")
    # Empty: work that isn't in a project
    project = models.ForeignKey("db.Project", on_delete=models.SET_NULL, related_name="budgets", null=True, blank=True)
    name = models.CharField(max_length=120)
    # Counts up per workspace, and is never used twice
    number = models.PositiveIntegerField()
    state = models.CharField(max_length=20, choices=BudgetState.choices, default=BudgetState.ACTIVE)
    # Copied from the client. It can't change once there's a line
    currency = models.CharField(max_length=3)
    # How long a day is, for prices per day. Copied from the workspace, so what was agreed stays
    hours_per_day = models.DecimalField(max_digits=4, decimal_places=2)
    # Both days are included. Empty: open on that side
    starts_on = models.DateField(null=True, blank=True)
    ends_on = models.DateField(null=True, blank=True)
    # Looks after the budget. With Money "Their budgets", this person sees its amounts
    owner = models.ForeignKey(
        settings.AUTH_USER_MODEL, on_delete=models.SET_NULL, related_name="owned_budgets", null=True, blank=True
    )
    po_number = models.CharField(max_length=60, blank=True)
    note = models.CharField(max_length=2000, blank=True)

    class Meta:
        constraints = [
            # Also counts deleted ones, so a number never comes back
            models.UniqueConstraint(fields=["workspace", "number"], name="budget_unique_number_per_workspace")
        ]
        indexes = [models.Index(fields=["project", "client", "state"], name="budget_project_client_idx")]
        verbose_name = "Budget"
        verbose_name_plural = "Budgets"
        db_table = "budgets"
        ordering = ("-number",)

    def __str__(self):
        return self.name

    def save(self, *args, **kwargs):
        if self.hours_per_day is None:
            self.hours_per_day = self.workspace.hours_per_day
        super().save(*args, **kwargs)


class BudgetCounter(BaseModel):
    """The last number a budget got. Budgets that were deleted are gone after a while, and their number stays used."""

    workspace = models.OneToOneField("db.Workspace", on_delete=models.CASCADE, related_name="budget_counter")
    last = models.PositiveIntegerField(default=0)

    class Meta:
        verbose_name = "Budget Counter"
        verbose_name_plural = "Budget Counters"
        db_table = "budget_counters"
        ordering = ("created_at",)


class BudgetSection(BaseModel):
    """A heading over a group of lines."""

    budget = models.ForeignKey(Budget, on_delete=models.CASCADE, related_name="sections")
    name = models.CharField(max_length=120)
    text = models.CharField(max_length=2000, blank=True)
    sort_order = models.PositiveIntegerField(default=0)

    class Meta:
        verbose_name = "Budget Section"
        verbose_name_plural = "Budget Sections"
        db_table = "budget_sections"
        ordering = ("sort_order", "created_at")


class Billing(models.TextChoices):
    # What's worked
    HOURS = "hours"
    # The agreed amount
    FIXED = "fixed"
    # Something bought for the client
    COST = "cost"
    # Work that's included
    NOT_BILLED = "not_billed"


class PriceUnit(models.TextChoices):
    HOUR = "hour"
    DAY = "day"
    PIECE = "piece"


class Service(BaseModel):
    """One line of a budget. In the app it's called a line."""

    budget = models.ForeignKey(Budget, on_delete=models.CASCADE, related_name="services")
    section = models.ForeignKey(
        BudgetSection, on_delete=models.SET_NULL, related_name="services", null=True, blank=True
    )
    name = models.CharField(max_length=200)
    text = models.CharField(max_length=2000, blank=True)
    kind = models.ForeignKey(KindOfWork, on_delete=models.SET_NULL, related_name="services", null=True, blank=True)
    billing = models.CharField(max_length=20, choices=Billing.choices, default=Billing.HOURS)
    # Work can go on, and billing stops at the agreed amount. Only for hours
    has_ceiling = models.BooleanField(default=False)
    # Empty: as many hours as it takes
    quantity = models.DecimalField(max_digits=10, decimal_places=2, null=True, blank=True)
    unit = models.CharField(max_length=20, choices=PriceUnit.choices, default=PriceUnit.HOUR)
    # For one unit, before the discount. Empty: what the client usually pays, see plane.utils.budget
    price = models.DecimalField(max_digits=14, decimal_places=2, null=True, blank=True)
    # In percent
    discount = models.DecimalField(max_digits=5, decimal_places=2, default=0)
    # Typed in for pieces. Hours and days follow the quantity
    planned_minutes = models.PositiveIntegerField(null=True, blank=True)
    # Takes no new time
    closed_at = models.DateTimeField(null=True, blank=True)
    sort_order = models.PositiveIntegerField(default=0)
    # Goes up with every change, so nobody overwrites a change they haven't seen
    version = models.PositiveIntegerField(default=1)

    class Meta:
        verbose_name = "Budget Line"
        verbose_name_plural = "Budget Lines"
        db_table = "budget_services"
        ordering = ("sort_order", "created_at")

    def __str__(self):
        return self.name


class WorkItemService(ProjectBaseModel):
    """The line a work item belongs to. Its sub-items follow it, unless they have their own."""

    issue = models.ForeignKey("db.Issue", on_delete=models.CASCADE, related_name="budget_lines")
    service = models.ForeignKey(Service, on_delete=models.CASCADE, related_name="work_items")

    class Meta:
        constraints = [
            models.UniqueConstraint(
                fields=["issue"],
                condition=Q(deleted_at__isnull=True),
                name="work_item_service_unique_issue_when_deleted_at_null",
            )
        ]
        verbose_name = "Work Item Budget Line"
        verbose_name_plural = "Work Item Budget Lines"
        db_table = "work_item_services"
        ordering = ("created_at",)


class RateCard(BaseModel):
    """Prices to start a budget from. The workspace has one, and a client can have their own.

    A budget copies the price, so changing a card never changes what was agreed. The first price
    of a client is their hourly rate, which is kept in ``ClientCompany.hourly_rate``.
    """

    workspace = models.ForeignKey("db.Workspace", on_delete=models.CASCADE, related_name="rate_cards")
    # Empty: the card of the workspace
    client = models.ForeignKey(
        "db.ClientCompany", on_delete=models.CASCADE, related_name="rate_cards", null=True, blank=True
    )

    class Meta:
        constraints = [
            models.UniqueConstraint(
                fields=["workspace", "client"],
                condition=Q(deleted_at__isnull=True, client__isnull=False),
                name="rate_card_unique_client_when_deleted_at_null",
            ),
            models.UniqueConstraint(
                fields=["workspace"],
                condition=Q(deleted_at__isnull=True, client__isnull=True),
                name="rate_card_one_for_workspace_when_deleted_at_null",
            ),
        ]
        verbose_name = "Rate Card"
        verbose_name_plural = "Rate Cards"
        db_table = "rate_cards"
        ordering = ("created_at",)


class RateLine(BaseModel):
    card = models.ForeignKey(RateCard, on_delete=models.CASCADE, related_name="lines")
    name = models.CharField(max_length=200)
    kind = models.ForeignKey(KindOfWork, on_delete=models.SET_NULL, related_name="rate_lines", null=True, blank=True)
    unit = models.CharField(max_length=20, choices=PriceUnit.choices, default=PriceUnit.HOUR)
    price = models.DecimalField(max_digits=14, decimal_places=2)
    sort_order = models.PositiveIntegerField(default=0)

    class Meta:
        verbose_name = "Rate Line"
        verbose_name_plural = "Rate Lines"
        db_table = "rate_lines"
        ordering = ("sort_order", "created_at")
