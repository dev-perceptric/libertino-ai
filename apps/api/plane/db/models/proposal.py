# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Proposals: what a client reads and says yes to.

A deal has one proposal with versions. A draft follows the deal. Sending freezes a version: what the client reads is
in ``content`` and the services behind it are in ``snapshot``. What happens to them is in
``plane.utils.proposal_sending`` and ``plane.utils.proposal_answers``.
"""

# Django imports
from django.conf import settings
from django.db import models
from django.db.models import Q

# Module imports
from .base import BaseModel


class ProposalState(models.TextChoices):
    DRAFT = "draft"
    SENT = "sent"
    ACCEPTED = "accepted"
    DECLINED = "declined"
    # The client asked for changes
    CHANGES = "changes"
    # The deal was decided without an answer
    CLOSED = "closed"
    # A newer version went out
    REPLACED = "replaced"


class PriceShows(models.TextChoices):
    LINES = "lines"
    SECTIONS = "sections"
    TOTAL = "total"


class AnswerKind(models.TextChoices):
    ACCEPTED = "accepted"
    DECLINED = "declined"
    CHANGES = "changes"


class Proposal(BaseModel):
    """One version of the proposal of a deal."""

    RECORD_TYPE = "proposal"
    RECORD_MODULE = "sales"

    workspace = models.ForeignKey("db.Workspace", on_delete=models.CASCADE, related_name="proposals")
    deal = models.ForeignKey("db.Deal", on_delete=models.CASCADE, related_name="proposals")
    version = models.PositiveIntegerField()
    # Such as "PRO-0012". The first version takes it when it's sent, and later ones keep it
    number = models.CharField(max_length=40, blank=True)
    title = models.CharField(max_length=200, blank=True)
    # In their order: [{id, title, html, is_hidden}]
    parts = models.JSONField(default=list)
    price_shows = models.CharField(max_length=10, choices=PriceShows.choices, default=PriceShows.LINES)
    shows_hours = models.BooleanField(default=False)
    # Work that isn't billed, as "Included"
    shows_not_billed = models.BooleanField(default=False)
    language = models.CharField(max_length=10)
    # Goes along in the email
    message = models.TextField(blank=True)
    # When the work would start and end. The budget gets its own after the win
    starts_on = models.DateField(null=True, blank=True)
    ends_on = models.DateField(null=True, blank=True)
    # The last day to answer
    valid_until = models.DateField(null=True, blank=True)
    state = models.CharField(max_length=10, choices=ProposalState.choices, default=ProposalState.DRAFT)
    # What the client reads, and the services with their prices. Both from sending on
    content = models.JSONField(null=True, blank=True)
    snapshot = models.JSONField(null=True, blank=True)
    # Without tax. For a retainer it's what one month comes to
    subtotal = models.DecimalField(max_digits=14, decimal_places=2, null=True, blank=True)
    # Empty: the link was renewed on a newer version, so this one stays dead
    link_token = models.CharField(max_length=64, unique=True, null=True, blank=True)
    link_is_on = models.BooleanField(default=True)
    sent_at = models.DateTimeField(null=True, blank=True)
    sent_by = models.ForeignKey(
        settings.AUTH_USER_MODEL, on_delete=models.SET_NULL, related_name="sent_proposals", null=True, blank=True
    )
    # By someone who isn't on the team
    first_opened_at = models.DateTimeField(null=True, blank=True)
    reminded_at = models.DateTimeField(null=True, blank=True)
    # When the client last asked for a new one, after the last day
    asked_again_at = models.DateTimeField(null=True, blank=True)
    # Goes up with every save, so two people never overwrite each other
    revision = models.PositiveIntegerField(default=1)

    class Meta:
        constraints = [
            models.UniqueConstraint(
                fields=["deal", "version"],
                condition=Q(deleted_at__isnull=True),
                name="proposal_unique_deal_version_when_deleted_at_null",
            ),
            models.UniqueConstraint(
                fields=["deal"],
                condition=Q(deleted_at__isnull=True, state=ProposalState.DRAFT),
                name="proposal_one_draft_when_deleted_at_null",
            ),
            models.UniqueConstraint(
                fields=["deal"],
                condition=Q(deleted_at__isnull=True, state=ProposalState.SENT),
                name="proposal_one_sent_when_deleted_at_null",
            ),
        ]
        verbose_name = "Proposal"
        verbose_name_plural = "Proposals"
        db_table = "proposals"
        ordering = ("-version",)

    def __str__(self):
        return self.title

    @property
    def name(self):
        return self.title

    @property
    def owner_id(self):
        """Whoever looks after its deal."""
        return self.deal.owner_id

    @property
    def PUBLISHES_EVENTS(self):
        """Nobody outside hears about a draft. Its history is kept."""
        return self.state != ProposalState.DRAFT

    @classmethod
    def readable_by(cls, user, slug):
        from plane.utils.deals import deals_for

        return cls.objects.filter(deal__in=deals_for(user, slug))

    def shows_money_to(self, user):
        """Whoever can open the deal sees its prices."""
        return True

    def webhook_data(self):
        """No amounts, texts or names."""
        return {
            "deal_id": str(self.deal_id),
            "number": self.number,
            "version": self.version,
            "state": str(self.state),
        }


class ProposalRecipient(BaseModel):
    """Someone a version was sent to, with their name and address as they were."""

    proposal = models.ForeignKey(Proposal, on_delete=models.CASCADE, related_name="recipients")
    # Empty: the contact was deleted
    contact = models.ForeignKey(
        "db.ClientContact", on_delete=models.SET_NULL, related_name="proposal_recipients", null=True, blank=True
    )
    name = models.CharField(max_length=255, blank=True)
    email = models.CharField(max_length=255, blank=True)
    emailed_at = models.DateTimeField(null=True, blank=True)
    # When they got the email about the answer
    answer_emailed_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        constraints = [
            models.UniqueConstraint(
                fields=["proposal", "contact"],
                condition=Q(deleted_at__isnull=True),
                name="proposal_recipient_unique_when_deleted_at_null",
            )
        ]
        verbose_name = "Proposal Recipient"
        verbose_name_plural = "Proposal Recipients"
        db_table = "proposal_recipients"
        ordering = ("created_at",)

    def person_at(self, client_id):
        """The contact behind it, while they're at this client with the address it was sent to.

        Once the team corrects an address, whoever has the old one is a stranger.
        """
        contact = self.contact
        if contact is None or contact.deleted_at or contact.company_id != client_id:
            return None
        return contact if contact.email.strip().lower() == self.email else None


class ProposalAnswer(BaseModel):
    """What a client said to a version, with everything that shows who said it. The first answer is the only one."""

    proposal = models.ForeignKey(Proposal, on_delete=models.CASCADE, related_name="answers")
    answer = models.CharField(max_length=10, choices=AnswerKind.choices)
    contact = models.ForeignKey(
        "db.ClientContact", on_delete=models.SET_NULL, related_name="proposal_answers", null=True, blank=True
    )
    name = models.CharField(max_length=255, blank=True)
    email = models.CharField(max_length=255, blank=True)
    signature = models.CharField(max_length=255, blank=True)
    note = models.TextField(blank=True)
    ip_address = models.GenericIPAddressField(null=True, blank=True)
    browser = models.CharField(max_length=500, blank=True)
    answered_at = models.DateTimeField(null=True, blank=True)
    # Of the PDF as it was sent
    fingerprint = models.CharField(max_length=64, blank=True)
    # Someone on the team wrote down a yes from a call or on paper
    recorded_by = models.ForeignKey(
        settings.AUTH_USER_MODEL, on_delete=models.SET_NULL, related_name="recorded_answers", null=True, blank=True
    )
    file = models.ForeignKey("db.FileAsset", on_delete=models.SET_NULL, related_name="+", null=True, blank=True)
    # The PDF with a last page that says who accepted it
    signed_document = models.ForeignKey(
        "db.SentDocument", on_delete=models.SET_NULL, related_name="+", null=True, blank=True
    )
    # When the team got the email about it
    team_emailed_at = models.DateTimeField(null=True, blank=True)
    # When whoever said a recorded yes got theirs, if the proposal wasn't sent to them
    contact_emailed_at = models.DateTimeField(null=True, blank=True)
    # The services as they were before a yes put back the ones of the proposal. Empty: they were the same
    replaced_snapshot = models.JSONField(null=True, blank=True)

    class Meta:
        constraints = [
            models.UniqueConstraint(
                fields=["proposal"],
                condition=Q(deleted_at__isnull=True),
                name="proposal_answer_one_when_deleted_at_null",
            )
        ]
        verbose_name = "Proposal Answer"
        verbose_name_plural = "Proposal Answers"
        db_table = "proposal_answers"
        ordering = ("created_at",)
