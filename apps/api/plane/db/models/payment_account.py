# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""An agency's own Stripe account, the pages clients pay on, and what Stripe tells us."""

# Django imports
from django.conf import settings
from django.db import models
from django.db.models import Q

# Module imports
from .base import BaseModel
from .record_access import rows_for_admins


class AccountKeys(models.TextChoices):
    # Through the Stripe account of whoever runs this server
    CONNECT = "connect"
    # With the server's own Stripe keys, for one agency that runs it for itself
    OWN = "own"


class AccountState(models.TextChoices):
    # They still have to fill something in
    UNFINISHED = "unfinished"
    CHECKING = "checking"
    READY = "ready"
    RESTRICTED = "restricted"
    DISCONNECTED = "disconnected"


class PaymentAccount(BaseModel):
    """Where the money of online payments goes. A row stays after it's disconnected, so late refunds find it."""

    workspace = models.ForeignKey("db.Workspace", on_delete=models.CASCADE, related_name="payment_accounts")
    keys = models.CharField(max_length=10, choices=AccountKeys.choices, default=AccountKeys.CONNECT)
    # Empty with the server's own keys
    stripe_account = models.CharField(max_length=255, blank=True)
    state = models.CharField(max_length=20, choices=AccountState.choices, default=AccountState.UNFINISHED)
    # It worked once, so missing details mean something new is asked
    was_ready = models.BooleanField(default=False)
    # Such as ["card", "sepa_debit"]
    can_take = models.JSONField(default=list, blank=True)
    is_live = models.BooleanField(default=False)
    # Whether clients can pay a part of an invoice
    allows_part = models.BooleanField(default=False)
    connected_by = models.ForeignKey(
        settings.AUTH_USER_MODEL, on_delete=models.SET_NULL, related_name="payment_accounts", null=True, blank=True
    )
    connected_at = models.DateTimeField(null=True, blank=True)
    disconnected_at = models.DateTimeField(null=True, blank=True)
    # When we last asked Stripe
    looked_at = models.DateTimeField(null=True, blank=True)

    RECORD_TYPE = "payment_account"
    RECORD_MODULE = "billing"
    PUBLISHES_EVENTS = False

    class Meta:
        constraints = [
            models.UniqueConstraint(
                fields=["workspace"],
                condition=~Q(state="disconnected") & Q(deleted_at__isnull=True),
                name="payment_account_one_per_workspace",
            ),
            models.UniqueConstraint(
                fields=["stripe_account"], condition=~Q(stripe_account=""), name="payment_account_unique_stripe"
            ),
        ]
        verbose_name = "Payment Account"
        verbose_name_plural = "Payment Accounts"
        db_table = "payment_accounts"
        ordering = ("created_at",)

    @classmethod
    def readable_by(cls, user, slug):
        return rows_for_admins(cls, user, slug)


class PageState(models.TextChoices):
    # We're asking Stripe for it
    STARTING = "starting"
    OPEN = "open"
    COMPLETED = "completed"
    EXPIRED = "expired"
    # By us, because the invoice was paid another way or the amount changed
    CLOSED = "closed"


class PaymentPage(BaseModel):
    """One of Stripe's pages, for one amount of one invoice."""

    workspace = models.ForeignKey("db.Workspace", on_delete=models.CASCADE, related_name="payment_pages")
    invoice = models.ForeignKey("db.Invoice", on_delete=models.CASCADE, related_name="payment_pages")
    account = models.ForeignKey(PaymentAccount, on_delete=models.RESTRICT, related_name="pages")
    amount = models.DecimalField(max_digits=14, decimal_places=2)
    currency = models.CharField(max_length=3)
    state = models.CharField(max_length=20, choices=PageState.choices, default=PageState.STARTING)
    # Stripe's ids of the page and of the payment on it
    stripe_session = models.CharField(max_length=255, blank=True)
    stripe_payment = models.CharField(max_length=255, blank=True)
    url = models.TextField(blank=True)
    expires_at = models.DateTimeField(null=True, blank=True)
    # The path in the portal where people come back
    back_to = models.CharField(max_length=500, blank=True)
    # Empty: with the link from the email
    opened_by = models.ForeignKey(
        settings.AUTH_USER_MODEL, on_delete=models.SET_NULL, related_name="payment_pages", null=True, blank=True
    )
    # When a payment on its way was last asked for
    looked_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        constraints = [
            models.UniqueConstraint(
                fields=["invoice"],
                condition=Q(state__in=["starting", "open"], deleted_at__isnull=True),
                name="payment_page_one_open_per_invoice",
            ),
            models.UniqueConstraint(
                fields=["stripe_session"], condition=~Q(stripe_session=""), name="payment_page_unique_session"
            ),
            models.UniqueConstraint(
                fields=["stripe_payment"], condition=~Q(stripe_payment=""), name="payment_page_unique_payment"
            ),
        ]
        indexes = [models.Index(fields=["state", "expires_at"], name="payment_page_state_idx")]
        verbose_name = "Payment Page"
        verbose_name_plural = "Payment Pages"
        db_table = "payment_pages"
        ordering = ("created_at",)


class StripeMessage(BaseModel):
    """That Stripe told us something, so nothing is handled twice. What it said isn't kept: it has names in it."""

    event_id = models.CharField(max_length=255, unique=True)
    kind = models.CharField(max_length=100)
    # Empty: about the server's own Stripe account
    account = models.CharField(max_length=255, blank=True)
    object_id = models.CharField(max_length=255, blank=True)
    is_live = models.BooleanField(default=False)
    handled_at = models.DateTimeField(null=True, blank=True)
    tries = models.PositiveSmallIntegerField(default=0)
    error = models.CharField(max_length=500, blank=True)

    class Meta:
        indexes = [
            models.Index(fields=["created_at"], condition=Q(handled_at__isnull=True), name="stripe_message_waiting_idx")
        ]
        verbose_name = "Stripe Message"
        verbose_name_plural = "Stripe Messages"
        db_table = "stripe_messages"
        ordering = ("created_at",)
