# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Makes the PDF of what was sent and mails it, and sends the invoices that were planned for today."""

# Python imports
import logging
import smtplib
import time
from datetime import timedelta
from decimal import Decimal
from zoneinfo import ZoneInfo

# Third party imports
from celery import shared_task

# Django imports
from django.db.models import F
from django.utils import timezone

# Module imports
from plane.bgtasks.client_portal_task import _send
from plane.db.models import EmailState, Invoice, InvoiceEmail, InvoiceState, SentDocument
from plane.utils.client_portal import portal_settings_data
from plane.utils.documents import DocumentError, UnsupportedLetters, document_bytes, store_document
from plane.utils.exception_logger import log_exception
from plane.utils.modules import module_on
from plane.utils.notify import notify

logger = logging.getLogger("plane.worker")

TEMPLATE = "invoice"
TRIES = 3
SECONDS_BETWEEN = 2
# They go out at eight in the morning, in the timezone of the workspace
MORNING = 8
NO_PDF = "We couldn't make the PDF. Try again in a minute."
REFUSED = "Refused by their mail server."
NOT_SENT = "Our mail server didn't take it. Try again in a minute."
UNKNOWN = "We don't know if this one arrived."


def document_of(invoice) -> SentDocument:
    """The PDF everyone gets, always the first that was made. Two workers may both make one."""
    documents = SentDocument.objects.filter(record_type=Invoice.RECORD_TYPE, record_id=invoice.id)
    document = documents.select_related("file").order_by("version").first()
    if document:
        return document
    store_document(
        invoice,
        template=TEMPLATE,
        data=invoice.content,
        filename=f"{invoice.number}.pdf",
        sent_by=invoice.sent_by,
        language=invoice.content["language"],
    )
    return documents.select_related("file").order_by("version").first()


def _pdf_of(invoice) -> tuple[str, bytes]:
    for left in reversed(range(TRIES)):
        try:
            document = document_of(invoice)
            return document.filename, document_bytes(document)
        except UnsupportedLetters:
            raise
        except DocumentError:
            if not left:
                raise
            time.sleep(SECONDS_BETWEEN)


@shared_task
def deliver_invoice(invoice_id):
    """Make the PDF once, and mail it to every address that's still waiting."""
    try:
        invoice = (
            Invoice.objects.select_related("workspace", "client", "owner", "sent_by", "credits", "replaces")
            .filter(pk=invoice_id, sent_at__isnull=False)
            .first()
        )
        if invoice:
            _deliver(invoice)
    except Exception as error:
        log_exception(error)


def _deliver(invoice):
    documents = [invoice]
    if invoice.replaces:
        # What it puts right goes along in the same email
        documents = [*invoice.replaces.credit_notes.filter(sent_at__isnull=False).order_by("sent_at"), invoice]
    waiting = InvoiceEmail.objects.filter(invoice=invoice, state=EmailState.WAITING)
    try:
        attachments = [_pdf_of(document) for document in documents]
    except DocumentError as error:
        log_exception(error)
        problem = str(error) if isinstance(error, UnsupportedLetters) else NO_PDF
        _tell(invoice, _fail(waiting, problem))
        return
    failed = []
    for email in list(waiting):
        # Whoever changes the row sends it, so two workers never both do
        mine = InvoiceEmail.objects.filter(pk=email.pk, state=EmailState.WAITING).update(
            state=EmailState.SENDING, attempts=F("attempts") + 1, problem="", updated_at=timezone.now()
        )
        if not mine:
            continue
        try:
            _mail(invoice, email, attachments)
        except Exception as error:
            log_exception(error)
            refused = isinstance(error, (smtplib.SMTPRecipientsRefused, smtplib.SMTPDataError))
            failed += _fail(InvoiceEmail.objects.filter(pk=email.pk), REFUSED if refused else NOT_SENT)
        else:
            now = timezone.now()
            InvoiceEmail.objects.filter(pk=email.pk).update(state=EmailState.SENT, sent_at=now, updated_at=now)
    _tell(invoice, failed)


def _fail(emails, problem) -> list[str]:
    """Returns the addresses."""
    rows = list(emails)
    for row in rows:
        InvoiceEmail.objects.filter(pk=row.pk).update(
            state=EmailState.FAILED, problem=problem[:255], updated_at=timezone.now()
        )
    return [row.email for row in rows]


def _mail(invoice, email, attachments):
    """No bank details in here: they're on the invoice, so a fake email stands out."""
    # They build on the sums, which reach this file when an invoice is sent
    from plane.utils.billing import reply_address
    from plane.utils.budget_periods import day_name
    from plane.utils.invoices import money_words

    workspace, us = invoice.workspace, portal_settings_data(invoice.workspace)["name"]
    # Credit came off already, and what was paid on an invoice this one replaces
    to_pay = Decimal(invoice.content.get("to_pay") or invoice.total)
    amount = money_words(abs(to_pay), invoice.currency)
    if invoice.is_credit:
        subject = f"Credit note {invoice.number} for invoice {invoice.credits.number}"
        heading, button = f"A credit note from {us}", "See the credit note"
        body = f"{amount} comes off invoice {invoice.credits.number}."
    else:
        subject = f"Invoice {invoice.number} from {us}"
        heading, button = f"Your invoice from {us}", "See the invoice"
        due = invoice.due_date
        body = f"{amount}, to pay by {day_name(due)}, {due.year}." if to_pay else f"{amount}, nothing to pay."
        if invoice.total and not to_pay:
            how = "already paid" if invoice.replaces else "paid with your credit"
            body = f"{money_words(invoice.total, invoice.currency)}, {how}. There's nothing to pay."
        if invoice.replaces:
            body += f" It takes the place of invoice {invoice.replaces.number}, which is credited."
    _send(
        [email.email],
        workspace,
        path=link_path(invoice),
        subject=subject,
        heading=heading,
        body=body,
        button=button,
        quote=email.message,
        reply_to=reply_address(invoice),
        attachments=[(name, pdf, "application/pdf") for name, pdf in attachments],
    )


def link_path(invoice) -> str:
    """Opens this one invoice without signing in."""
    return f"/portal/{invoice.workspace.slug}/invoice/{invoice.link_token}"


def _tell(invoice, addresses):
    if not addresses:
        return
    from plane.utils.billing import who_answers_for

    others = f" and {len(addresses) - 1} more" if len(addresses) > 1 else ""
    text = f"{invoice.number} didn't reach {addresses[0]}{others}"
    notify(
        [*who_answers_for(invoice), invoice.sent_by],
        workspace=invoice.workspace,
        module="billing",
        record=invoice,
        text_key="invoices.notify.not_delivered",
        params={"number": invoice.number, "email": addresses[0], "more": len(addresses) - 1},
        url=f"/{invoice.workspace.slug}/invoices/{invoice.id}/",
        email={
            "subject": text,
            "heading": text,
            "body": "The invoice itself is sent, and has its number. Check the address, and try again.",
            "button": "Open the invoice",
        },
    )


@shared_task
def send_scheduled_invoices():
    """Each invoice is on its own. One that breaks is tried again an hour later."""
    # It needs the sums, which reach this file
    from plane.utils.budget_periods import today_in
    from plane.utils.invoice_sending import send_planned

    planned = Invoice.objects.filter(state=InvoiceState.SCHEDULED, workspace__deleted_at__isnull=True)
    is_on = {}
    for invoice in list(planned.select_related("workspace").order_by("send_on", "created_at")):
        workspace = invoice.workspace
        if timezone.now().astimezone(ZoneInfo(workspace.timezone)).hour < MORNING:
            continue
        if invoice.send_on > today_in(workspace):
            continue
        if is_on.setdefault(workspace.slug, module_on(workspace.slug, "billing")):
            try:
                stayed = send_planned(invoice.id)
                if stayed:
                    _tell_it_stayed(*stayed)
            except Exception as error:
                log_exception(error)


def _tell_it_stayed(draft, reason):
    from plane.utils.billing import who_answers_for

    client = draft.client.name
    notify(
        who_answers_for(draft),
        workspace=draft.workspace,
        module="billing",
        record=draft,
        text_key="invoices.notify.not_sent",
        params={"client": client},
        url=f"/{draft.workspace.slug}/invoices/{draft.id}/",
        email={
            "subject": f"The invoice for {client} didn't go out",
            "heading": f"The invoice for {client} didn't go out",
            "body": f"{reason}, so it didn't go out this morning. It's a draft again. Check it, and send it.",
            "button": "Open the draft",
        },
    )


@shared_task
def finish_deliveries():
    """Pick up what a worker left behind when it stopped halfway."""
    now = timezone.now()
    lost = InvoiceEmail.objects.filter(state=EmailState.SENDING, updated_at__lt=now - timedelta(minutes=30))
    # It may have arrived, so it's never sent again by itself
    for email in list(lost.select_related("invoice__workspace", "invoice__owner", "invoice__sent_by")):
        _tell(email.invoice, _fail(lost.filter(pk=email.pk), UNKNOWN))
    late = InvoiceEmail.objects.filter(state=EmailState.WAITING, updated_at__lt=now - timedelta(minutes=10))
    for invoice_id in late.order_by().values_list("invoice_id", flat=True).distinct():
        deliver_invoice.delay(str(invoice_id))
