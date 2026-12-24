# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

# Django imports
from django.conf import settings
from django.core.validators import MaxValueValidator, MinValueValidator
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
    # Offered in a deal nobody agreed to yet. It shows nowhere but on that deal
    PROPOSED = "proposed"
    ACTIVE = "active"
    # No new time, and its lines are locked
    FINISHED = "finished"


class BudgetKind(models.TextChoices):
    ONE_OFF = "one_off"
    # The same fee every month, or another period, for an agreed number of hours
    RETAINER = "retainer"


class PeriodLength(models.TextChoices):
    WEEK = "week"
    MONTH = "month"
    QUARTER = "quarter"
    YEAR = "year"


class ClientSees(models.TextChoices):
    NOTHING = "nothing"
    HOURS = "hours"
    # Amounts only show to contacts who handle invoices
    MONEY = "money"


class BillsAt(models.TextChoices):
    START = "start"
    END = "end"


class BillsAs(models.TextChoices):
    DRAFT = "draft"
    SEND = "send"


class Budget(BaseModel):
    """What was agreed with a client: for how much, and when."""

    RECORD_TYPE = "budget"
    RECORD_MODULE = "budgets"
    WEBHOOK_FIELDS = ("name", "state", "client", "project", "starts_on", "ends_on")

    workspace = models.ForeignKey("db.Workspace", on_delete=models.CASCADE, related_name="budgets")
    client = models.ForeignKey("db.ClientCompany", on_delete=models.CASCADE, related_name="budgets")
    # Empty: work that isn't in a project
    project = models.ForeignKey("db.Project", on_delete=models.SET_NULL, related_name="budgets", null=True, blank=True)
    name = models.CharField(max_length=120)
    # Counts up per workspace, and is never used twice
    # Such as BUD-0042, see plane.utils.numbers
    number = models.CharField(max_length=40)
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
    # A budget stays what it was made as
    kind = models.CharField(max_length=20, choices=BudgetKind.choices, default=BudgetKind.ONE_OFF)
    # How often a retainer starts over. Empty for a one-off budget
    every = models.CharField(max_length=10, choices=PeriodLength.choices, blank=True)
    # Whether a retainer that starts halfway a period only counts the days that are left of it
    is_first_by_day = models.BooleanField(default=False)
    # The first day of the first period that's left out, and the last day of the last one. Empty: until it's resumed
    paused_from = models.DateField(null=True, blank=True)
    paused_until = models.DateField(null=True, blank=True)
    # How long after its last day a period still takes time
    closes_after_days = models.PositiveSmallIntegerField(default=10, validators=[MaxValueValidator(60)])
    # When the owner hears about a line, in percent of its hours
    warn_first = models.PositiveSmallIntegerField(default=80, validators=[MinValueValidator(1)])
    warn_second = models.PositiveSmallIntegerField(default=100, validators=[MinValueValidator(1)])
    client_sees = models.CharField(max_length=10, choices=ClientSees.choices, default=ClientSees.NOTHING)
    # Whether the client reads who did the work
    client_sees_names = models.BooleanField(default=False)
    # The client reads notes on time that was logged after this. Empty: none
    notes_shared_since = models.DateTimeField(null=True, blank=True)
    # Whether the client gets an email at the same two percentages
    tells_client = models.BooleanField(default=False)
    # Whether the client reads how many hours are planned for the work that's shared with them
    client_sees_planned_hours = models.BooleanField(default=False)
    # The day the rest of a fixed price was earned. Empty: not finished, or finished before this was kept
    finished_on = models.DateField(null=True, blank=True)
    # Work stopped early, or a small leftover: the budget comes to what was invoiced
    nothing_more_on = models.DateField(null=True, blank=True)
    nothing_more_note = models.TextField(blank=True)
    # When a retainer makes its invoices by itself. Empty: someone does it by hand
    bills_at = models.CharField(max_length=10, choices=BillsAt.choices, blank=True)
    bills_as = models.CharField(max_length=10, choices=BillsAs.choices, default=BillsAs.DRAFT)
    # The first day of the first period that's billed by itself
    bills_from = models.DateField(null=True, blank=True)
    # The last day it made one. Someone who deletes that gets another one the next morning, and not right away
    billed_on = models.DateField(null=True, blank=True)
    # How long an invoice with extra hours waits until they're approved
    approval_wait_days = models.PositiveSmallIntegerField(default=5, validators=[MaxValueValidator(30)])

    class Meta:
        constraints = [
            # Also counts deleted ones, so a number never comes back
            models.UniqueConstraint(fields=["workspace", "number"], name="budget_unique_number_per_workspace")
        ]
        indexes = [models.Index(fields=["project", "client", "state"], name="budget_project_client_idx")]
        verbose_name = "Budget"
        verbose_name_plural = "Budgets"
        db_table = "budgets"
        ordering = ("-created_at",)

    def __str__(self):
        return self.name

    def save(self, *args, **kwargs):
        if self.hours_per_day is None:
            self.hours_per_day = self.workspace.hours_per_day
        super().save(*args, **kwargs)

    @classmethod
    def readable_by(cls, user, slug):
        from plane.utils.money import Money

        money = Money(user, slug)
        found = Q(pk__in=money.budgets().values("pk")) | Q(pk__in=money.proposed_budgets().values("pk"))
        return cls.objects.filter(found).select_related("workspace")

    @property
    def has_months(self):
        """A retainer that was agreed. One in an open deal is only what a month would be."""
        return self.kind == BudgetKind.RETAINER and self.state != BudgetState.PROPOSED

    @property
    def PUBLISHES_EVENTS(self):
        """Nobody outside hears about a budget that's only offered. Its history is kept."""
        return self.state != BudgetState.PROPOSED

    def shows_money_to(self, user):
        from plane.utils.money import Money

        return Money(user, self.workspace.slug).sees(self)

    def webhook_data(self):
        """No amounts, hours or notes."""
        return {
            "id": str(self.id),
            "number": self.number,
            "name": self.name,
            "kind": str(self.kind),
            "state": str(self.state),
            "client_id": str(self.client_id),
            "project_id": str(self.project_id) if self.project_id else None,
            "starts_on": self.starts_on,
            "ends_on": self.ends_on,
        }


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


class UnusedHours(models.TextChoices):
    # Each period starts fresh
    END = "end"
    ROLL_OVER = "roll_over"
    # They last one, two or three periods
    ROLL_OVER_FOR = "roll_over_for"


class ExtraHours(models.TextChoices):
    """What happens with hours over the limit. One of the three, so no hour is charged twice."""

    GIVEN_AWAY = "given_away"
    BILLED = "billed"
    # They're taken off the next period
    FROM_NEXT = "from_next"


class WhenUsedUp(models.TextChoices):
    # Work goes on, and the owner gets a message
    TELL = "tell"
    # People see it, and can still save
    ASK = "ask"
    # New time is refused. It can always be saved without a line
    STOP = "stop"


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
    when_used_up = models.CharField(max_length=10, choices=WhenUsedUp.choices, default=WhenUsedUp.TELL)
    # In a retainer, these and the price, quantity and discount are what the next period starts with. The ones
    # that opened already have their own in ServicePeriod
    unused = models.CharField(max_length=20, choices=UnusedHours.choices, default=UnusedHours.END)
    # How many periods unused hours last, when they roll over for a while
    unused_lasts = models.PositiveSmallIntegerField(null=True, blank=True)
    extra = models.CharField(max_length=20, choices=ExtraHours.choices, default=ExtraHours.GIVEN_AWAY)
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
    """The line a work item belongs to, and the hours that are planned for it. It has at least one of the two.

    Its sub-items follow the line, unless they have their own.
    """

    issue = models.ForeignKey("db.Issue", on_delete=models.CASCADE, related_name="budget_lines")
    service = models.ForeignKey(Service, on_delete=models.CASCADE, related_name="work_items", null=True, blank=True)
    # For the work item itself. Those of its sub-items come on top
    planned_minutes = models.PositiveIntegerField(null=True, blank=True)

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
