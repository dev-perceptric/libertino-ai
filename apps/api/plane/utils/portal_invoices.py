# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""What a client gets of their invoices, named field by field. Only what was sent, and never a cost or a budget."""

# Python imports
from uuid import UUID

# Django imports
from django.db import transaction
from django.db.models import Prefetch, Q
from django.utils import timezone

# Module imports
from plane.app.permissions import ROLE
from plane.db.models import (
    Invoice,
    InvoiceKind,
    InvoiceQuestion,
    InvoiceState,
    MoneyAccess,
    SentDocument,
    WorkspaceMember,
)
from plane.utils.activity import record_activity
from plane.utils.budget import round_money
from plane.utils.client_portal import person_name
from plane.utils.documents import document_style
from plane.utils.modules import module_on
from plane.utils.notify import notify

TO_PAY = (InvoiceState.SENT, InvoiceState.PARTLY_PAID)


def readable_companies(view) -> set[UUID]:
    """The clients whose invoices this reader of the portal gets. A preview shows what someone who handles them sees."""
    return {
        company.id for company in view.companies if view.is_preview or view.has_switch(company.id, "handles_invoices")
    }


def client_invoices(company_ids):
    """What went out to these clients. A draft or a scheduled one isn't theirs yet."""
    return _with_related(Invoice.objects.filter(client__in=company_ids, sent_at__isnull=False))


def linked_invoice(slug, token) -> Invoice | None:
    """The one invoice that a link opens, without signing in."""
    if not token or not token.isascii() or "\x00" in token:
        return None
    invoices = Invoice.objects.filter(
        workspace__slug=slug, workspace__deleted_at__isnull=True, link_token=token, sent_at__isnull=False
    )
    return _with_related(invoices).first()


def _with_related(invoices):
    notes = Invoice.objects.filter(sent_at__isnull=False).order_by("sent_at")
    return invoices.select_related("workspace", "client", "owner", "credits").prefetch_related(
        Prefetch("credit_notes", queryset=notes)
    )


def still_due(invoices):
    """The ones with something left to pay."""
    return invoices.filter(kind=InvoiceKind.INVOICE, state__in=TO_PAY)


def _money(amount, currency) -> str:
    return str(round_money(amount, currency))


def client_row(invoice, settled, today) -> dict:
    """``settled`` is None for a credit note: there's nothing to pay on it."""
    currency, state = invoice.currency, settled and settled.state
    return {
        "id": str(invoice.id),
        "kind": str(invoice.kind),
        "number": invoice.number,
        "date": invoice.date.isoformat(),
        "due_date": invoice.due_date.isoformat() if invoice.due_date else None,
        "currency": currency,
        "total": _money(invoice.total, currency),
        "still_to_pay": _money(settled.still_to_pay, currency) if settled else None,
        "state": "to_pay" if state == InvoiceState.SENT else state,
        "is_overdue": bool(settled and settled.still_to_pay and invoice.due_date and invoice.due_date < today),
        "company_name": invoice.client.name,
        "corrects_number": invoice.credits.number if invoice.credits else None,
    }


def client_invoice_data(invoice, settled, today, *, with_related: bool, can_ask=True) -> dict:
    """The page of one invoice. Through the link nothing names another record, so ``with_related`` is off."""
    row = client_row(invoice, settled, today)
    notes = [
        {
            **({"id": str(note.id)} if with_related else {}),
            "number": note.number,
            "date": note.date.isoformat(),
            "total": _money(note.total, invoice.currency),
        }
        for note in invoice.credit_notes.all()
    ]
    if not with_related:
        del row["id"]
    return {
        **row,
        "content": invoice.content,
        "style": _style(invoice),
        "credit_notes": notes,
        # With Billing off nobody would hear about it
        "can_ask": can_ask and module_on(invoice.workspace.slug, "billing"),
    }


def _style(invoice) -> dict:
    """The look of the day it was sent, as in its PDF."""
    documents = SentDocument.objects.filter(record_type=Invoice.RECORD_TYPE, record_id=invoice.id)
    look = documents.order_by("version").values_list("style", flat=True).first() or document_style(invoice.workspace)
    return {
        "name": look["name"],
        "logo": look.get("logo") or look.get("logo_url") or "",
        **{key: look[key] for key in ("accent_color", "font", "footer")},
    }


def mark_opened(invoice, user) -> None:
    """The first time the client looked at it. Someone of the team who follows the link doesn't count."""
    if user.is_authenticated:
        members = WorkspaceMember.objects.filter(workspace=invoice.workspace_id, member=user, is_active=True)
        if members.exists():
            return
    if invoice.first_opened_at:
        return
    with transaction.atomic():
        held = Invoice.objects.select_for_update(no_key=True, of=("self",)).select_related("workspace")
        invoice = held.get(pk=invoice.pk)
        if invoice.first_opened_at:
            return
        invoice.first_opened_at = timezone.now()
        invoice.save(update_fields=["first_opened_at", "updated_at"])
        record_activity(invoice, "opened", actor=user if user.is_authenticated else None, source="portal")


def ask(invoice, text, *, contact=None, name="", email="") -> InvoiceQuestion:
    """Keep a question, and tell whoever has to answer it."""
    if contact:
        name, email = person_name(contact.user) or contact.name, contact.email
    asker = name or email
    with transaction.atomic():
        question = InvoiceQuestion.objects.create(invoice=invoice, contact=contact, name=name, email=email, text=text)
        notify(
            [invoice.owner] if _is_there(invoice) else _everyone_with_money(invoice.workspace_id),
            workspace=invoice.workspace,
            module="billing",
            record=invoice,
            text_key="billing.notify.question",
            params={"number": invoice.number, "name": asker},
            url=f"/{invoice.workspace.slug}/billing/{invoice.id}/",
            email={
                "subject": f"{asker} has a question about {invoice.number}",
                "heading": f"{asker} has a question about {invoice.number}",
                "body": f"Answer at {email}. They ask: {text}",
                "button": "Open the invoice",
            },
        )
    return question


def _team(workspace_id):
    return WorkspaceMember.objects.filter(workspace=workspace_id, is_active=True, role__gte=ROLE.MEMBER.value)


def _is_there(invoice) -> bool:
    """Whether the owner still works here."""
    return bool(invoice.owner_id) and _team(invoice.workspace_id).filter(member=invoice.owner_id).exists()


def _everyone_with_money(workspace_id) -> list[UUID]:
    sees_all = Q(role=ROLE.ADMIN.value) | Q(money_access=MoneyAccess.ALL)
    return list(_team(workspace_id).filter(sees_all).values_list("member_id", flat=True))


def question_data(question) -> dict:
    """For the team."""
    return {
        "id": str(question.id),
        "name": question.name,
        "email": question.email,
        "text": question.text,
        "created_at": question.created_at,
    }


def invoices_section(companies, contacts) -> str | None:
    """The portal's menu has Invoices once there's one to read. What was sent stays, also with Billing off."""
    if contacts:
        companies = [contact.company_id for contact in contacts if contact.handles_invoices]
    return "invoices" if Invoice.objects.filter(client__in=companies, sent_at__isnull=False).exists() else None
