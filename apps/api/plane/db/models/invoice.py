# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Invoices and credit notes, what's on them, and the money that came in.

Once an invoice went out, nothing on it changes anymore. The models refuse it, whoever asks.
"""

# Django imports
from django.conf import settings
from django.db import models
from django.db.models import Exists, OuterRef, Q

# Module imports
from ..mixins import SoftDeletionQuerySet
from .base import BaseModel

SENT_STAYS = "This invoice went out, so it stays as it is. Credit it to put something right."


class SentInvoiceError(ValueError):
    def __init__(self):
        super().__init__(SENT_STAYS)


class InvoiceKind(models.TextChoices):
    INVOICE = "invoice"
    CREDIT_NOTE = "credit_note"


class InvoiceState(models.TextChoices):
    # Changes freely, and has no number
    DRAFT = "draft"
    # A draft that goes out by itself on ``send_on``
    SCHEDULED = "scheduled"
    SENT = "sent"
    PARTLY_PAID = "partly_paid"
    PAID = "paid"
    # A credit note covers all of it
    CREDITED = "credited"


UNSENT = (InvoiceState.DRAFT, InvoiceState.SCHEDULED)


class RemindersPaused(models.TextChoices):
    PERSON = "person"
    # Until someone says what the refund was for
    REFUND = "refund"
    DISPUTE = "dispute"


def _empties_only(model, values):
    """Whether this only lets go of records that are gone, which the database does by itself too."""
    names = {
        name
        for field in model._meta.concrete_fields
        if field.is_relation and field.remote_field.on_delete is models.SET_NULL
        for name in (field.name, field.attname)
    }
    return all(value is None and name in names for name, value in values.items())


class GuardedQuerySet(SoftDeletionQuerySet):
    """Refuses to change or delete what was sent. ``all_objects`` is for the cleanup after a workspace is deleted."""

    # Where the moment of sending is, seen from this table
    sent_path = "invoice__sent_at"

    def _refuse_if_sent(self, rows=None):
        rows = self if rows is None else rows
        if rows.filter(**{f"{self.sent_path}__isnull": False}).exists():
            raise SentInvoiceError()

    def _is_free(self, values):
        return not set(values) - self.model.MAY_CHANGE or _empties_only(
            self.model, {name: value for name, value in values.items() if name not in self.model.MAY_CHANGE}
        )

    def update(self, **values):
        if not self._is_free(values):
            self._refuse_if_sent()
        return super().update(**values)

    def delete(self, soft=True):
        self._refuse_if_sent()
        return super().delete(soft=soft)

    def bulk_create(self, objs, *args, **kwargs):
        objs = list(objs)
        self.model.check_new(objs)
        return super().bulk_create(objs, *args, **kwargs)


class InvoiceQuerySet(GuardedQuerySet):
    sent_path = "sent_at"


class InvoiceTimeQuerySet(GuardedQuerySet):
    sent_path = "line__invoice__sent_at"


def _manager(queryset):
    class Guarded(models.Manager.from_queryset(queryset)):
        use_in_migrations = False

        def get_queryset(self):
            return super().get_queryset().filter(deleted_at__isnull=True)

    return Guarded()


class GuardedModel(BaseModel):
    # What still changes after sending. The rest is frozen, except that the database can empty a link
    MAY_CHANGE = frozenset({"deleted_at", "updated_at", "updated_by", "updated_by_id", "created_by", "created_by_id"})

    class Meta:
        abstract = True

    @classmethod
    def check_new(cls, rows):
        """Nothing is added to an invoice that was sent."""

    def is_frozen(self):
        """Whether the invoice this belongs to was sent, as the database has it now."""
        raise NotImplementedError

    def save(self, *args, **kwargs):
        if self._state.adding:
            type(self).check_new([self])
        elif self.is_frozen():
            stored = type(self).all_objects.filter(pk=self.pk).values().get()
            changed = {name: getattr(self, name) for name, value in stored.items() if getattr(self, name) != value}
            changed = {name: value for name, value in changed.items() if name not in self.MAY_CHANGE}
            if not _empties_only(type(self), changed):
                raise SentInvoiceError()
        super().save(*args, **kwargs)

    def delete(self, *args, **kwargs):
        if self.is_frozen():
            raise SentInvoiceError()
        return super().delete(*args, **kwargs)


class Invoice(GuardedModel):
    MAY_CHANGE = GuardedModel.MAY_CHANGE | {
        *("state", "link_token", "first_opened_at", "owner", "owner_id", "version"),
        *("paid_on", "reminders_paused"),
    }

    RECORD_TYPE = "invoice"
    RECORD_MODULE = "billing"
    WEBHOOK_FIELDS = ("state", "date", "due_date")

    workspace = models.ForeignKey("db.Workspace", on_delete=models.CASCADE, related_name="invoices")
    kind = models.CharField(max_length=20, choices=InvoiceKind.choices, default=InvoiceKind.INVOICE)
    # Given when it's sent, see plane.utils.numbers. A draft has none
    number = models.CharField(max_length=40, blank=True)
    client = models.ForeignKey("db.ClientCompany", on_delete=models.RESTRICT, related_name="invoices")
    state = models.CharField(max_length=20, choices=InvoiceState.choices, default=InvoiceState.DRAFT)
    # Hears about questions and emails that didn't arrive
    owner = models.ForeignKey(
        settings.AUTH_USER_MODEL, on_delete=models.SET_NULL, related_name="owned_invoices", null=True, blank=True
    )
    send_on = models.DateField(null=True, blank=True)
    # Of a scheduled one: who gets it, the message, and what the sender saw
    send_plan = models.JSONField(default=dict, blank=True)
    date = models.DateField(null=True, blank=True)
    due_date = models.DateField(null=True, blank=True)
    currency = models.CharField(max_length=3)
    reference = models.CharField(max_length=100, blank=True)
    po_number = models.CharField(max_length=100, blank=True)
    note = models.TextField(blank=True)
    # Whether the list of hours is with it. Empty: as the budgets say
    shows_hours = models.BooleanField(null=True, blank=True)
    # Without and with tax. A draft is worked out each time it's read, so it has none
    subtotal = models.DecimalField(max_digits=14, decimal_places=2, null=True, blank=True)
    tax = models.DecimalField(max_digits=14, decimal_places=2, null=True, blank=True)
    total = models.DecimalField(max_digits=14, decimal_places=2, null=True, blank=True)
    # The document as it was sent. The page and the PDF are both made from it
    content = models.JSONField(default=dict, blank=True)
    # Opens this one invoice without signing in
    link_token = models.CharField(max_length=64, null=True, blank=True, unique=True)
    sent_at = models.DateTimeField(null=True, blank=True)
    first_opened_at = models.DateTimeField(null=True, blank=True)
    # Empty: it went out by itself
    sent_by = models.ForeignKey(
        settings.AUTH_USER_MODEL, on_delete=models.SET_NULL, related_name="sent_invoices", null=True, blank=True
    )
    # Of a credit note: the invoice it's about
    credits = models.ForeignKey("self", on_delete=models.RESTRICT, related_name="credit_notes", null=True, blank=True)
    # The invoice this one takes the place of. Both this and the credit note go out together
    replaces = models.ForeignKey("self", on_delete=models.SET_NULL, related_name="replaced_by", null=True, blank=True)
    # Goes up with every change, so nobody overwrites a change they haven't seen
    version = models.PositiveIntegerField(default=1)
    # Whether the client's credit comes off when it's sent
    uses_credit = models.BooleanField(default=True)
    # The day of the last payment, while nothing is left to pay
    paid_on = models.DateField(null=True, blank=True)
    # Why no reminder goes out for it. Empty: they do
    reminders_paused = models.CharField(max_length=10, choices=RemindersPaused.choices, blank=True)

    objects = _manager(InvoiceQuerySet)

    class Meta:
        constraints = [
            models.UniqueConstraint(
                fields=["workspace", "number"], condition=~Q(number=""), name="invoice_unique_number_per_workspace"
            )
        ]
        indexes = [
            models.Index(fields=["workspace", "state", "date"], name="invoice_state_date_idx"),
            models.Index(fields=["client", "state"], name="invoice_client_state_idx"),
        ]
        verbose_name = "Invoice"
        verbose_name_plural = "Invoices"
        db_table = "invoices"
        ordering = ("-created_at",)

    def __str__(self):
        return self.number or str(self.id)

    @property
    def is_credit(self):
        return self.kind == InvoiceKind.CREDIT_NOTE

    def is_frozen(self):
        return type(self).all_objects.filter(pk=self.pk, sent_at__isnull=False).exists()

    @classmethod
    def readable_by(cls, user, slug):
        """All of them for people who see all money. Someone with their own budgets opens an invoice when every
        budget on it is theirs, and there's at least one."""
        from plane.utils.money import Money

        money = Money(user, slug)
        invoices = cls.objects.filter(workspace__slug=slug)
        if money.sees_all:
            return invoices
        if not money.sees_some:
            return invoices.none()
        lines = InvoiceLine.objects.filter(invoice=OuterRef("pk"), budget__isnull=False)
        theirs = Q(budget__owner=user)
        return invoices.filter(Exists(lines.filter(theirs)), ~Exists(lines.exclude(theirs)))

    def shows_money_to(self, user):
        """Whoever opens an invoice reads what's on it."""
        return True

    def webhook_data(self):
        """No amounts."""
        return {
            "id": str(self.id),
            "number": self.number,
            "kind": str(self.kind),
            "state": str(self.state),
            "client_id": str(self.client_id),
            "date": self.date,
            "due_date": self.due_date,
        }


class InvoiceLine(GuardedModel):
    invoice = models.ForeignKey(Invoice, on_delete=models.CASCADE, related_name="lines")
    budget = models.ForeignKey(
        "db.Budget", on_delete=models.SET_NULL, related_name="invoice_lines", null=True, blank=True
    )
    # Empty: hours of more than one budget line, or typed by hand
    service = models.ForeignKey(
        "db.Service", on_delete=models.SET_NULL, related_name="invoice_lines", null=True, blank=True
    )
    # The first day of the period of a retainer
    month = models.DateField(null=True, blank=True)
    text = models.TextField(blank=True)
    # Someone typed the text. If not, it follows what the client may read
    is_text_typed = models.BooleanField(default=False)
    minutes = models.IntegerField(default=0)
    quantity = models.DecimalField(max_digits=14, decimal_places=4, null=True, blank=True)
    unit = models.CharField(max_length=8, blank=True)
    price = models.DecimalField(max_digits=14, decimal_places=2, null=True, blank=True)
    # In percent
    discount = models.DecimalField(max_digits=5, decimal_places=2, default=0)
    # Empty: no tax
    tax_rate = models.ForeignKey(
        "db.TaxRate", on_delete=models.SET_NULL, related_name="invoice_lines", null=True, blank=True
    )
    # What it would come to without a discount or a typed amount
    usual = models.DecimalField(max_digits=14, decimal_places=2, default=0)
    amount = models.DecimalField(max_digits=14, decimal_places=2, default=0)
    # Someone typed the amount
    is_custom = models.BooleanField(default=False)
    # Hours past the ceiling that someone chose to bill anyway
    is_over = models.BooleanField(default=False)
    # line, work_item, person, week, total. Empty for what isn't hours
    group_by = models.CharField(max_length=10, blank=True)
    # On a credit note: the line it's about, and whether that gets billed again
    credits_line = models.ForeignKey(
        "self", on_delete=models.SET_NULL, related_name="credited_by", null=True, blank=True
    )
    bill_again = models.BooleanField(null=True, blank=True)
    sort_order = models.FloatField(default=0)

    objects = _manager(GuardedQuerySet)

    class Meta:
        verbose_name = "Invoice Line"
        verbose_name_plural = "Invoice Lines"
        db_table = "invoice_lines"
        ordering = ("sort_order", "created_at")

    @classmethod
    def check_new(cls, rows):
        invoice_ids = {row.invoice_id for row in rows}
        if Invoice.all_objects.filter(id__in=invoice_ids, sent_at__isnull=False).exists():
            raise SentInvoiceError()

    def is_frozen(self):
        return type(self).all_objects.filter(pk=self.pk, invoice__sent_at__isnull=False).exists()


class InvoiceTime(GuardedModel):
    """What a line takes from a line of a budget. Budgets read what's invoiced here, and nowhere else.

    A fixed price and a fee have a row without an entry, and so do hours that were deleted since. An expense that
    isn't on a line of its budget has one without a ``service``. A credit note has rows with everything below zero.
    """

    line = models.ForeignKey(InvoiceLine, on_delete=models.CASCADE, related_name="times")
    service = models.ForeignKey(
        "db.Service", on_delete=models.SET_NULL, related_name="invoice_times", null=True, blank=True
    )
    entry = models.ForeignKey(
        "db.TimeEntry", on_delete=models.SET_NULL, related_name="invoice_times", null=True, blank=True
    )
    expense = models.ForeignKey(
        "db.Expense", on_delete=models.SET_NULL, related_name="invoice_times", null=True, blank=True
    )
    minutes = models.IntegerField(default=0)
    # For one unit, after the discount of the budget line. Empty on a draft: today's
    price = models.DecimalField(max_digits=16, decimal_places=6, null=True, blank=True)
    usual = models.DecimalField(max_digits=14, decimal_places=2, default=0)
    amount = models.DecimalField(max_digits=14, decimal_places=2, default=0)

    objects = _manager(InvoiceTimeQuerySet)

    class Meta:
        constraints = [
            models.UniqueConstraint(
                fields=["line", "entry"],
                condition=Q(deleted_at__isnull=True),
                name="invoice_time_unique_entry_per_line",
            )
        ]
        verbose_name = "Invoice Time"
        verbose_name_plural = "Invoice Times"
        db_table = "invoice_times"
        ordering = ("created_at",)

    @classmethod
    def check_new(cls, rows):
        line_ids = {row.line_id for row in rows}
        if InvoiceLine.all_objects.filter(id__in=line_ids, invoice__sent_at__isnull=False).exists():
            raise SentInvoiceError()

    def is_frozen(self):
        return type(self).all_objects.filter(pk=self.pk, line__invoice__sent_at__isnull=False).exists()


class PaymentHow(models.TextChoices):
    CARD = "card"
    BANK_DEBIT = "bank_debit"
    TRANSFER = "transfer"
    CASH = "cash"
    OTHER = "other"


class PaymentKind(models.TextChoices):
    PAYMENT = "payment"
    REFUND = "refund"
    WRITTEN_OFF = "written_off"
    MOVED_TO_CREDIT = "moved_to_credit"
    CREDIT_USED = "credit_used"


class PaymentState(models.TextChoices):
    # Only these count
    DONE = "done"
    WAITING = "waiting"
    FAILED = "failed"


class RefundAnswer(models.TextChoices):
    """What a refund was: money back for a credit, or an invoice that's to pay again."""

    CREDIT = "credit"
    TO_PAY = "to_pay"


class Payment(BaseModel):
    """Money in or out for an invoice. Amounts are above zero, and the kind says which way it went."""

    # Without its own way to the workspace, deleting one would stop here
    workspace = models.ForeignKey("db.Workspace", on_delete=models.CASCADE, related_name="payments")
    invoice = models.ForeignKey(Invoice, on_delete=models.RESTRICT, related_name="payments")
    amount = models.DecimalField(max_digits=14, decimal_places=2)
    date = models.DateField()
    how = models.CharField(max_length=20, choices=PaymentHow.choices, blank=True)
    kind = models.CharField(max_length=20, choices=PaymentKind.choices, default=PaymentKind.PAYMENT)
    state = models.CharField(max_length=20, choices=PaymentState.choices, default=PaymentState.DONE)
    note = models.CharField(max_length=500, blank=True)
    # Of a payment, refund or dispute in Stripe. Nobody typed those, and nobody changes them
    stripe_id = models.CharField(max_length=255, blank=True)
    # The page it was paid on
    page = models.ForeignKey(
        "db.PaymentPage", on_delete=models.SET_NULL, related_name="payments", null=True, blank=True
    )
    # Of a refund: what it was for. Empty: nobody said yet
    answer = models.CharField(max_length=10, choices=RefundAnswer.choices, blank=True)
    answered_by = models.ForeignKey(
        settings.AUTH_USER_MODEL, on_delete=models.SET_NULL, related_name="answered_refunds", null=True, blank=True
    )
    answered_at = models.DateTimeField(null=True, blank=True)
    # Of credit that was used up because it went back to the client: that refund
    refund = models.ForeignKey("self", on_delete=models.SET_NULL, related_name="credit_rows", null=True, blank=True)
    # The line of a bank statement it came from, so the same line isn't recorded twice
    bank_line = models.CharField(max_length=64, blank=True)

    class Meta:
        constraints = [
            models.CheckConstraint(condition=Q(amount__gt=0), name="payment_amount_above_zero"),
            # Also counts deleted ones
            models.UniqueConstraint(fields=["stripe_id"], condition=~Q(stripe_id=""), name="payment_unique_stripe_id"),
        ]
        indexes = [
            models.Index(fields=["workspace", "date"], name="payment_workspace_date_idx"),
            models.Index(fields=["workspace", "bank_line"], condition=~Q(bank_line=""), name="payment_bank_line_idx"),
        ]
        verbose_name = "Payment"
        verbose_name_plural = "Payments"
        db_table = "payments"
        ordering = ("date", "created_at")


class EmailState(models.TextChoices):
    WAITING = "waiting"
    SENDING = "sending"
    SENT = "sent"
    FAILED = "failed"


class InvoiceEmail(BaseModel):
    """One address an invoice goes to, so nobody gets it twice and trying again only reaches who missed it."""

    invoice = models.ForeignKey(Invoice, on_delete=models.CASCADE, related_name="emails")
    email = models.CharField(max_length=255)
    name = models.CharField(max_length=255, blank=True)
    message = models.TextField(blank=True)
    state = models.CharField(max_length=10, choices=EmailState.choices, default=EmailState.WAITING)
    problem = models.CharField(max_length=255, blank=True)
    attempts = models.PositiveSmallIntegerField(default=0)
    sent_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        indexes = [models.Index(fields=["state", "updated_at"], name="invoice_email_state_idx")]
        verbose_name = "Invoice Email"
        verbose_name_plural = "Invoice Emails"
        db_table = "invoice_emails"
        ordering = ("created_at",)


class InvoiceQuestion(BaseModel):
    """Something the client asked about an invoice. The answer goes by normal email."""

    invoice = models.ForeignKey(Invoice, on_delete=models.CASCADE, related_name="questions")
    # Empty: they opened the link in the email
    contact = models.ForeignKey(
        "db.ClientContact", on_delete=models.SET_NULL, related_name="invoice_questions", null=True, blank=True
    )
    name = models.CharField(max_length=255, blank=True)
    email = models.CharField(max_length=255, blank=True)
    text = models.TextField()

    class Meta:
        verbose_name = "Invoice Question"
        verbose_name_plural = "Invoice Questions"
        db_table = "invoice_questions"
        ordering = ("created_at",)
