# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Deals: work an agency offers and nobody agreed to yet.

A deal holds no prices. They're in its budget, which stays ``proposed`` until the deal is won. What happens to
a deal is in ``plane.utils.deals``.
"""

# Django imports
from django.conf import settings
from django.contrib.postgres.fields import ArrayField
from django.core.validators import MaxValueValidator, MinValueValidator
from django.db import models
from django.db.models import Q

# Module imports
from .base import BaseModel


class StageKind(models.TextChoices):
    OPEN = "open"
    WON = "won"
    LOST = "lost"


class DealStage(BaseModel):
    """A step on the way to a yes. Won and Lost always exist, once each."""

    workspace = models.ForeignKey("db.Workspace", on_delete=models.CASCADE, related_name="deal_stages")
    # Which standard stage it is, for its name in every language. Empty for the ones people add
    key = models.CharField(max_length=10, blank=True)
    # Empty: nobody renamed it
    name = models.CharField(max_length=60, blank=True)
    color = models.CharField(max_length=7, blank=True)
    sort_order = models.PositiveIntegerField(default=0)
    # In percent. A deal follows it, unless it has its own
    chance = models.PositiveSmallIntegerField(default=0, validators=[MaxValueValidator(100)])
    kind = models.CharField(max_length=10, choices=StageKind.choices, default=StageKind.OPEN)
    # A deal goes here when its proposal is sent
    takes_sent = models.BooleanField(default=False)

    class Meta:
        constraints = [
            models.UniqueConstraint(
                fields=["workspace"],
                condition=Q(deleted_at__isnull=True, kind=StageKind.WON),
                name="deal_stage_one_won_when_deleted_at_null",
            ),
            models.UniqueConstraint(
                fields=["workspace"],
                condition=Q(deleted_at__isnull=True, kind=StageKind.LOST),
                name="deal_stage_one_lost_when_deleted_at_null",
            ),
            models.UniqueConstraint(
                fields=["workspace"],
                condition=Q(deleted_at__isnull=True, takes_sent=True),
                name="deal_stage_one_takes_sent_when_deleted_at_null",
            ),
            models.CheckConstraint(condition=Q(chance__lte=100), name="deal_stage_chance_is_a_percentage"),
        ]
        verbose_name = "Deal Stage"
        verbose_name_plural = "Deal Stages"
        db_table = "deal_stages"
        ordering = ("sort_order", "created_at")

    def __str__(self):
        return self.name or self.key


class LostReason(BaseModel):
    """Why a deal ended."""

    workspace = models.ForeignKey("db.Workspace", on_delete=models.CASCADE, related_name="lost_reasons")
    # The same two as on a stage
    key = models.CharField(max_length=12, blank=True)
    name = models.CharField(max_length=80, blank=True)
    sort_order = models.PositiveIntegerField(default=0)
    # Can't be picked anymore. Deals that have it keep it
    archived_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        verbose_name = "Lost Reason"
        verbose_name_plural = "Lost Reasons"
        db_table = "lost_reasons"
        ordering = ("sort_order", "created_at")

    def __str__(self):
        return self.name or self.key


class Deal(BaseModel):
    RECORD_TYPE = "deal"
    RECORD_MODULE = "sales"
    WEBHOOK_FIELDS = ("name", "client", "stage", "expected_close")

    workspace = models.ForeignKey("db.Workspace", on_delete=models.CASCADE, related_name="deals")
    client = models.ForeignKey("db.ClientCompany", on_delete=models.CASCADE, related_name="deals")
    # Its services and prices. The same record goes on when the deal is won
    budget = models.OneToOneField("db.Budget", on_delete=models.CASCADE, related_name="deal")
    name = models.CharField(max_length=120)
    owner = models.ForeignKey(
        settings.AUTH_USER_MODEL, on_delete=models.SET_NULL, related_name="owned_deals", null=True, blank=True
    )
    # Every deal has one, so a stage only goes when its deals went somewhere else
    stage = models.ForeignKey(DealStage, on_delete=models.RESTRICT, related_name="deals")
    # In percent. Empty: the one of the stage
    chance = models.PositiveSmallIntegerField(null=True, blank=True, validators=[MaxValueValidator(100)])
    # Counts until a service has a price. For a retainer it's what one month comes to
    rough_value = models.DecimalField(max_digits=14, decimal_places=2, null=True, blank=True)
    # How long a retainer runs. Empty: an open end
    months = models.PositiveSmallIntegerField(
        null=True, blank=True, validators=[MinValueValidator(1), MaxValueValidator(120)]
    )
    expected_close = models.DateField(null=True, blank=True)
    # Where it came from, such as "Referral"
    source = models.CharField(max_length=80, blank=True)
    main_contact = models.ForeignKey(
        "db.ClientContact", on_delete=models.SET_NULL, related_name="deals", null=True, blank=True
    )
    opened_on = models.DateField()
    # When it was won or lost
    closed_at = models.DateTimeField(null=True, blank=True)
    # When its work was set up, after a win
    started_at = models.DateTimeField(null=True, blank=True)
    lost_reason = models.ForeignKey(LostReason, on_delete=models.SET_NULL, related_name="deals", null=True, blank=True)
    lost_note = models.CharField(max_length=1000, blank=True)

    class Meta:
        indexes = [
            models.Index(fields=["workspace", "stage"], name="deal_workspace_stage_idx"),
            models.Index(fields=["workspace", "owner"], name="deal_workspace_owner_idx"),
        ]
        verbose_name = "Deal"
        verbose_name_plural = "Deals"
        db_table = "deals"
        ordering = ("-created_at",)

    def __str__(self):
        return self.name

    @classmethod
    def readable_by(cls, user, slug):
        from plane.utils.deals import deals_for

        return deals_for(user, slug)

    def shows_money_to(self, user):
        """Whoever can open a deal sees its prices."""
        return True

    def webhook_data(self):
        """No amounts, notes or reasons."""
        return {
            "name": self.name,
            "client_id": str(self.client_id),
            "owner_id": str(self.owner_id) if self.owner_id else None,
            "stage": self.stage.name or self.stage.key,
            "state": str(self.stage.kind),
            "expected_close": self.expected_close,
        }


class DealMember(BaseModel):
    """Someone who can open a deal besides its owner and the admins. They also need access to money."""

    deal = models.ForeignKey(Deal, on_delete=models.CASCADE, related_name="members")
    user = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="deal_members")

    class Meta:
        constraints = [
            models.UniqueConstraint(
                fields=["deal", "user"],
                condition=Q(deleted_at__isnull=True),
                name="deal_member_unique_when_deleted_at_null",
            )
        ]
        verbose_name = "Deal Member"
        verbose_name_plural = "Deal Members"
        db_table = "deal_members"
        ordering = ("created_at",)


class DealMove(BaseModel):
    """A deal went to another stage. Written once, so reports can count the days in each."""

    deal = models.ForeignKey(Deal, on_delete=models.CASCADE, related_name="moves")
    # Empty: the deal was new, or the stage is gone. The names stay
    from_stage = models.ForeignKey(DealStage, on_delete=models.SET_NULL, related_name="+", null=True, blank=True)
    to_stage = models.ForeignKey(DealStage, on_delete=models.SET_NULL, related_name="+", null=True, blank=True)
    from_name = models.CharField(max_length=60, blank=True)
    to_name = models.CharField(max_length=60)
    to_kind = models.CharField(max_length=10, choices=StageKind.choices)
    # Empty: nobody on the team, such as a client who said yes
    moved_by = models.ForeignKey(
        settings.AUTH_USER_MODEL, on_delete=models.SET_NULL, related_name="deal_moves", null=True, blank=True
    )
    moved_at = models.DateTimeField()

    class Meta:
        indexes = [models.Index(fields=["deal", "-moved_at"], name="deal_move_deal_moved_idx")]
        verbose_name = "Deal Move"
        verbose_name_plural = "Deal Moves"
        db_table = "deal_moves"
        ordering = ("-moved_at",)


# The step that waits after a win: set up the project
START_WORK = "start_work"


class DealStep(BaseModel):
    """What has to happen next on a deal. Only the team sees it."""

    deal = models.ForeignKey(Deal, on_delete=models.CASCADE, related_name="steps")
    text = models.CharField(max_length=300)
    person = models.ForeignKey(
        settings.AUTH_USER_MODEL, on_delete=models.SET_NULL, related_name="deal_steps", null=True, blank=True
    )
    due_on = models.DateField(null=True, blank=True)
    done_at = models.DateTimeField(null=True, blank=True)
    done_by = models.ForeignKey(
        settings.AUTH_USER_MODEL, on_delete=models.SET_NULL, related_name="done_deal_steps", null=True, blank=True
    )
    # ``start_work`` for the one the app adds itself. The web app translates its text
    kind = models.CharField(max_length=12, blank=True)
    # When everyone it's for had an email about it, and who had one so far. Only a step for the admins has more than
    # one of them, and their mornings come at different hours
    reminded_at = models.DateTimeField(null=True, blank=True)
    reminded = ArrayField(models.UUIDField(), blank=True, default=list)

    class Meta:
        indexes = [models.Index(fields=["person", "done_at", "due_on"], name="deal_step_person_due_idx")]
        verbose_name = "Deal Step"
        verbose_name_plural = "Deal Steps"
        db_table = "deal_steps"
        ordering = ("created_at",)


class DealLayout(models.TextChoices):
    BOARD = "board"
    LIST = "list"


class DealView(BaseModel):
    """Filters for deals that someone saved under a name."""

    workspace = models.ForeignKey("db.Workspace", on_delete=models.CASCADE, related_name="deal_views")
    name = models.CharField(max_length=80)
    filters = models.JSONField(default=dict)
    layout = models.CharField(max_length=10, choices=DealLayout.choices, default=DealLayout.BOARD)
    sort = models.CharField(max_length=20, blank=True)
    # Everyone who can open deals sees it
    is_shared = models.BooleanField(default=False)
    owner = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="deal_views")

    class Meta:
        verbose_name = "Deal View"
        verbose_name_plural = "Deal Views"
        db_table = "deal_views"
        ordering = ("created_at",)
