# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""What Stripe tells us, closing pages, receipts for clients, and finding what got lost on the way.

They import the sums inside, because those reach this file.
"""

# Python imports
import logging
from datetime import timedelta

# Third party imports
from celery import shared_task

# Django imports
from django.db.models import F
from django.utils import timezone

# Module imports
from plane.bgtasks.client_portal_task import _send
from plane.bgtasks.invoice_task import link_path
from plane.db.models import (
    AccountState,
    PageState,
    Payment,
    PaymentAccount,
    PaymentPage,
    PaymentState,
    StripeMessage,
)
from plane.utils.exception_logger import log_exception

logger = logging.getLogger("plane.worker")

MOST_TRIES = 10
KEPT_DAYS = 60


@shared_task
def handle_message(message_id):
    """Look at what a message is about. What's in the message itself is never used."""
    from plane.utils.stripe_gate import AccountGone, GateError

    message = StripeMessage.objects.filter(pk=message_id, handled_at__isnull=True).first()
    if message is None:
        return
    StripeMessage.objects.filter(pk=message.pk).update(tries=F("tries") + 1)
    problem = ""
    try:
        _look(message)
    except AccountGone:
        _stop(message.account)
    except GateError as error:
        problem = str(error)
    except Exception as error:
        log_exception(error)
        problem = type(error).__name__
    done = None if problem else timezone.now()
    StripeMessage.objects.filter(pk=message.pk).update(handled_at=done, error=problem[:500], updated_at=timezone.now())


def _look(message):
    from plane.utils.online_payments import apply_dispute, apply_refund, look_at_account, refresh_page

    kind, about = message.kind, message.object_id
    if kind.startswith("checkout.session."):
        pages = PaymentPage.objects.filter(stripe_session=about, account__stripe_account=message.account)
        for page in pages.exclude(stripe_session="").select_related("account", "invoice"):
            refresh_page(page)
    elif kind.startswith("refund."):
        apply_refund(message.account, about)
    elif kind.startswith("charge.dispute."):
        apply_dispute(message.account, about)
    elif kind == "account.application.deauthorized":
        _stop(message.account)
    elif kind == "account.updated":
        for account in _accounts(message.account):
            look_at_account(account)


def _accounts(stripe_account):
    accounts = PaymentAccount.objects.filter(stripe_account=stripe_account).exclude(state=AccountState.DISCONNECTED)
    return accounts.exclude(stripe_account="").select_related("workspace")


def _stop(stripe_account):
    from plane.utils.online_payments import stopped_at_stripe

    for account in _accounts(stripe_account):
        stopped_at_stripe(account)


@shared_task
def close_page(page_id):
    from plane.utils.online_payments import close_at_stripe
    from plane.utils.stripe_gate import GateError

    page = PaymentPage.objects.select_related("account", "invoice").filter(pk=page_id).first()
    if page:
        try:
            close_at_stripe(page)
        except GateError as error:
            # It closes by itself within the hour, and ``look_after_payments`` sees if someone paid
            logger.warning("Page %s stayed open: %s", page_id, error)


@shared_task
def look_after_payments():
    """Whatever a message should have told us, but didn't. Also with Billing off: clients still pay."""
    from plane.utils import stripe_gate
    from plane.utils.online_payments import (
        STARTING_TAKES,
        accounts_to_look_at,
        forget_page,
        look_at_account,
        look_at_page,
        pages_to_look_at,
        stopped_at_stripe,
    )

    now = timezone.now()
    StripeMessage.objects.filter(created_at__lt=now - timedelta(days=KEPT_DAYS)).delete(soft=False)
    # Whoever was opening these is gone, and nobody has their address
    stuck = PaymentPage.objects.filter(state=PageState.STARTING, created_at__lt=now - STARTING_TAKES)
    stuck.update(state=PageState.CLOSED, updated_at=now)
    if stripe_gate.gate() is None:
        return
    waiting = StripeMessage.objects.filter(
        handled_at__isnull=True, tries__lt=MOST_TRIES, created_at__lt=now - timedelta(minutes=5)
    )
    for message_id in list(waiting.order_by("created_at").values_list("id", flat=True)[:200]):
        handle_message(str(message_id))
    for page in pages_to_look_at(now):
        try:
            look_at_page(page)
        except stripe_gate.AccountGone:
            stopped_at_stripe(page.account)
            forget_page(page)
        except Exception as error:
            log_exception(error)
    for account in accounts_to_look_at(now):
        try:
            look_at_account(account)
        except Exception as error:
            log_exception(error)


# Emails to the client


def _tell_client(payment_id, state, words):
    """Goes to everyone at the client who handles invoices, also with Billing off: they paid."""
    from plane.utils.billing import invoice_contacts, reply_address

    payments = Payment.objects.select_related("invoice__workspace", "invoice__client", "invoice__owner")
    payment = payments.select_related("invoice__sent_by").filter(pk=payment_id, state=state).first()
    if payment is None:
        return
    invoice = payment.invoice
    subject, heading, body = words(payment, invoice)
    for email in sorted(set(invoice_contacts(invoice.client).values_list("email", flat=True))):
        try:
            _send(
                [email],
                invoice.workspace,
                path=link_path(invoice),
                subject=subject,
                heading=heading,
                body=body,
                button="See the invoice",
                reply_to=reply_address(invoice),
            )
        except Exception as error:
            log_exception(error)


@shared_task
def send_receipt(payment_id):
    from plane.utils.invoices import money_words
    from plane.utils.payments import left_to_pay

    def words(payment, invoice):
        subject = f"We received {money_words(payment.amount, invoice.currency)} for {invoice.number}"
        left = left_to_pay(invoice)
        rest = f"{money_words(left, invoice.currency)} is still open." if left else "That's all of it."
        return subject, subject, f"Thank you. {rest}"

    _tell_client(payment_id, PaymentState.DONE, words)


@shared_task
def send_failure(payment_id):
    from plane.utils.invoices import money_words

    def words(payment, invoice):
        subject = f"The bank payment for {invoice.number} didn't go through"
        amount = money_words(payment.amount, invoice.currency)
        body = f"Your bank didn't complete the payment of {amount}. You can try again or pay another way."
        return subject, subject, body

    _tell_client(payment_id, PaymentState.FAILED, words)
