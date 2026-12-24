# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Invoices and credit notes. A rule hears about them, and none ever sends one."""

# Django imports
from django.db.models import Exists, OuterRef, Q

# Module imports
from plane.app.permissions import ROLE
from plane.db.models import Invoice, InvoiceKind, InvoiceLine, InvoiceState, MoneyAccess
from plane.utils.automations.dates import as_day
from plane.utils.automations.languages import short_date
from plane.utils.automations.parts.base import About, Field, Recipe, Trigger, Word, on_team, own_text
from plane.utils.invoices import follow_one, money_words

# A draft has no total until it's sent
WITH_TOTAL = ("invoice.sent", "invoice.opened")


def total(invoice, ctx):
    amount = follow_one(invoice).total if invoice.total is None else invoice.total
    return money_words(amount, invoice.currency)


class InvoiceAbout(About):
    key = "invoice"
    module = "billing"
    roles = ("invoice_owner", "made_by", "lead", "workspace_admins")
    actions = ("tell", "make_work_item")
    fields = [
        Field("client", "ids", "client_id", of="client", show=lambda invoice, ctx: invoice.client.name),
        Field(
            *("invoice_kind", "choice", "kind"),
            choices=tuple(InvoiceKind.values),
            show=lambda invoice, ctx: str(invoice.kind),
        ),
        Field(
            *("invoice_state", "choice", "state"),
            choices=tuple(InvoiceState.values),
            show=lambda invoice, ctx: str(invoice.state),
        ),
        Field("date", "date", "date", show=lambda invoice, ctx: as_day(invoice.date)),
        Field("due_date", "date", "due_date", show=lambda invoice, ctx: as_day(invoice.due_date)),
        Field("total", "number", "total", is_money=True, triggers=WITH_TOTAL),
    ]
    words = [
        Word("number", lambda invoice, ctx: invoice.number),
        Word("client", lambda invoice, ctx: invoice.client.name),
        Word("due_date", lambda invoice, ctx: short_date(invoice.due_date, ctx.language)),
        Word("total", total, is_money=True),
    ]

    def base(self, slug):
        return Invoice.objects.filter(workspace__slug=slug).select_related("workspace", "client__workspace", "owner")

    def rows(self, user, slug):
        return Invoice.readable_by(user, slug).select_related("workspace", "client__workspace", "owner")

    def in_projects(self, rows, project_ids):
        lines = InvoiceLine.objects.filter(invoice=OuterRef("pk"), budget__project_id__in=project_ids)
        return rows.filter(Exists(lines))

    def project(self, invoice):
        return None

    def project_ids(self, invoice):
        lines = InvoiceLine.objects.filter(invoice=invoice, budget__project_id__isnull=False)
        return {str(project_id) for project_id in lines.order_by().values_list("budget__project_id", flat=True)}

    def client(self, invoice, ctx):
        return invoice.client

    def name(self, invoice):
        return invoice.number or invoice.client.name

    def url(self, invoice, slug):
        return f"/{slug}/invoices/{invoice.id}/"

    def search(self, rows, text):
        return rows.filter(Q(number__icontains=text) | Q(client__name__icontains=text))

    def readers(self, invoice, user_ids, slug):
        """As ``Invoice.readable_by``: whoever sees all money, and the owner of every budget on it."""
        if invoice.workspace.slug != slug:
            return set()
        members = on_team(slug).filter(member_id__in=user_ids).values_list("member_id", "role", "money_access")
        owners = set(
            InvoiceLine.objects.filter(invoice=invoice, budget__isnull=False)
            .order_by()
            .values_list("budget__owner_id", flat=True)
        )
        return {
            user_id
            for user_id, role, access in members
            if role == ROLE.ADMIN.value
            or access == MoneyAccess.ALL
            or (access != MoneyAccess.NONE and owners == {user_id})
        }


abouts = [InvoiceAbout()]
triggers = [
    Trigger(f"invoice.{verb}", "invoice", listens=(("invoice", verb),)) for verb in ("created", "sent", "opened")
]
recipes = [
    Recipe(
        "invoice_opened",
        {"key": "invoice.opened"},
        ({"do": "tell", "people": [{"role": "invoice_owner"}], "text": own_text("invoice_opened"), "by_email": False},),
    ),
]
