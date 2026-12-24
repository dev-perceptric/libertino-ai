# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""What the billing endpoints share: who can open what, and how a refusal looks."""

# Python imports
from functools import cached_property

# Third party imports
from rest_framework import serializers, status
from rest_framework.exceptions import PermissionDenied
from rest_framework.response import Response

# Module imports
from plane.app.permissions import ROLE
from plane.app.views.base import BaseAPIView
from plane.app.views.billing.data import invoice_data, with_related
from plane.app.views.budget.base import ConflictError, refuse
from plane.app.views.plain_errors import PlainErrors
from plane.db.models import Budget, BudgetState, ClientCompany, Invoice, InvoiceState, Workspace
from plane.db.models.invoice import SENT_STAYS
from plane.utils.activity import record_activity
from plane.utils.budget_periods import day_name, today_in
from plane.utils.invoices import InvoiceConflict, Pick
from plane.utils.modules import NeedsModule
from plane.utils.money import Money

TEAM = [ROLE.ADMIN, ROLE.MEMBER]


class ReaderSerializer(serializers.Serializer):
    """The reader's own day."""

    today = serializers.DateField(required=False)


class VersionSerializer(serializers.Serializer):
    """The version of the draft someone was looking at."""

    version = serializers.IntegerField(min_value=1)


def _first(errors, field=None):
    """The first message, and the innermost field it's about."""
    while isinstance(errors, (list, dict)):
        if isinstance(errors, dict):
            name, errors = next(iter(errors.items()))
            # In a list it's the position, which says less than the name of the list
            field = field if name == "non_field_errors" or isinstance(name, int) else name
        else:
            errors = next(row for row in errors if row)
    return str(errors), field


def checked(serializer_class, data, **options) -> dict:
    """What was sent, or a 400 with the text and the field."""
    serializer = serializer_class(data=data, **options)
    if not serializer.is_valid():
        text, field = _first(serializer.errors)
        refuse(text, field=str(field) if field is not None else None)
    return serializer.validated_data


class BillingBaseView(PlainErrors, NeedsModule, BaseAPIView):
    module = "billing"

    def initial(self, request, *args, **kwargs):
        super().initial(request, *args, **kwargs)
        self.money = Money(request.user, kwargs["slug"])
        asked = checked(ReaderSerializer, request.query_params).get("today")
        there = today_in(self.workspace)
        # Their own day, as long as it can be today somewhere
        self.today = asked if asked and abs((asked - there).days) <= 1 else there

    def handle_exception(self, exc):
        if isinstance(exc, ConflictError):
            return Response(exc.payload, status=status.HTTP_409_CONFLICT)
        return super().handle_exception(exc)

    @cached_property
    def workspace(self):
        return Workspace.objects.get(slug=self.kwargs["slug"])

    def check_sees_some(self):
        if not self.money.sees_some:
            raise PermissionDenied("Ask an admin if you need to see invoices.")

    def check_sees_all(self, what="send and credit invoices"):
        if not self.money.sees_all:
            raise PermissionDenied(f"Only people who see all amounts can {what}.")

    def own_budgets(self):
        """Budgets this person can bill: all of them, or the ones they look after."""
        budgets = Budget.objects.filter(workspace=self.workspace).exclude(state=BudgetState.PROPOSED)
        budgets = budgets.select_related("client__workspace")
        return budgets if self.money.sees_all else budgets.filter(owner=self.request.user)

    def get_client(self, company_id, for_update=False):
        clients = ClientCompany.objects.filter(workspace=self.workspace)
        if for_update:
            clients = clients.select_for_update(no_key=True, of=("self",))
        client = clients.select_related("tax_rate").get(pk=company_id)
        client.workspace = self.workspace
        return client

    def picks(self, budgets) -> list[Pick]:
        """What was picked, of budgets this person can bill."""
        own = self.own_budgets().in_bulk([row["budget_id"] for row in budgets])
        if len(own) < len(budgets):
            raise Budget.DoesNotExist
        return [Pick(own[row["budget_id"]], row["choices"], row["group_by"]) for row in budgets]

    def invoices(self):
        """Invoices this person can open."""
        return Invoice.readable_by(self.request.user, self.kwargs["slug"])

    def get_invoice(self, invoice_id):
        return with_related(self.invoices()).get(pk=invoice_id)

    def answer(self, invoice_id, status_code=status.HTTP_200_OK):
        return Response(self.data_of(invoice_id), status=status_code)

    def data_of(self, invoice_id):
        return invoice_data(self.get_invoice(invoice_id), self.money, self.today)

    def draft_to_change(self, invoice_id, needs_version=True):
        """Hold a draft until this is saved, and see that they looked at the newest version of it."""
        invoices = Invoice.objects.filter(pk__in=self.invoices().filter(pk=invoice_id).values("pk"))
        draft = (
            invoices.select_for_update(no_key=True, of=("self",))
            .select_related("workspace", "client__workspace", "client__tax_rate", "owner", "credits")
            .get()
        )
        # Someone may have put another budget on it while this waited
        if not self.money.sees_all and not self.invoices().filter(pk=draft.pk).exists():
            raise Invoice.DoesNotExist
        if draft.sent_at:
            raise InvoiceConflict("sent", SENT_STAYS)
        if draft.state == InvoiceState.SCHEDULED:
            text = f"This goes out by itself on {day_name(draft.send_on)}. Make it a draft again to change it."
            raise InvoiceConflict("scheduled", text)
        if needs_version and checked(VersionSerializer, self.request.data)["version"] != draft.version:
            text = "Someone changed this draft while you were working. Here's the newest version."
            raise InvoiceConflict("changed", text, invoice=self.data_of(invoice_id))
        return draft

    def save_draft(self, draft, changes=()):
        draft.version += 1
        draft.save()
        record_activity(draft, "updated", actor=self.request.user, changes=changes)
