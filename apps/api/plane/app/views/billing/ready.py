# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Everything that can be billed today, for all clients at once, and making their drafts."""

# Django imports
from django.db import transaction

# Third party imports
from rest_framework import serializers
from rest_framework.response import Response

# Module imports
from plane.app.permissions import allow_permission
from plane.app.views.billing.base import TEAM, BillingBaseView, checked, refuse
from plane.app.views.billing.invoice import choice_data
from plane.app.views.budget.base import amount_text
from plane.db.models import Budget, ClientCompany, ClientContact
from plane.utils.billing import has_address
from plane.utils.exception_logger import log_exception
from plane.utils.invoice_sources import (
    choice_amount,
    choice_minutes,
    ready_budgets,
    ready_to_invoice,
    unplaced_hours,
)
from plane.utils.invoices import NOTHING_TO_BILL, ONE_CLIENT, InvoiceRefusal, Pick, make_draft

FAILED = "We couldn't make this one. Open the client and try it from there."
MOST_CLIENTS = 200


class UntilSerializer(serializers.Serializer):
    until = serializers.DateField(required=False)


class ReadyEndpoint(BillingBaseView):
    @allow_permission(TEAM, level="WORKSPACE")
    def get(self, request, slug):
        """What this person can bill, by client and currency."""
        self.check_sees_some()
        until = checked(UntilSerializer, request.query_params).get("until") or self.today
        rows = ready_to_invoice(self.money, until, self.today)
        clients = {row.budget.client_id: row.budget.client for row in rows}
        contacts = ClientContact.objects.filter(company__in=clients, handles_invoices=True)
        with_contact = set(contacts.values_list("company_id", flat=True))
        by_client = {}
        for row in rows:
            by_client.setdefault((row.budget.client_id, row.budget.currency), []).append(row)
        return Response(
            {
                "until": until.isoformat(),
                # Hours without a budget are for people who see everything
                "can_place": self.money.sees_all,
                "clients": [
                    self.client_data(clients[client_id], currency, found, client_id in with_contact)
                    for (client_id, currency), found in by_client.items()
                ],
                "unplaced": [self.unplaced_data(row) for row in unplaced_hours(slug, until)]
                if self.money.sees_all
                else [],
            }
        )

    @staticmethod
    def client_data(client, currency, rows, has_contact):
        problem = None if has_contact else "recipient"
        return {
            "client_id": str(client.id),
            "client_name": client.name,
            "currency": currency,
            "amount": amount_text(sum(row.amount for row in rows), currency),
            "minutes": sum(row.minutes for row in rows),
            "waiting_minutes": sum(row.waiting_minutes for row in rows),
            "problem": problem if has_address(client.billing_address) else "address",
            "budgets": [
                {
                    "id": str(row.budget.id),
                    "name": row.budget.name,
                    "amount": amount_text(row.amount, currency),
                    "choices": [ready_choice_data(choice, currency) for choice in row.choices],
                }
                for row in rows
            ],
        }

    @staticmethod
    def unplaced_data(row):
        currency = row.client.pays_in
        return {
            "client_id": str(row.client.id),
            "client_name": row.client.name,
            "minutes": row.minutes,
            "currency": currency,
            "amount": amount_text(row.amount, currency),
            "budget_ids": [str(budget_id) for budget_id in row.budget_ids],
        }


def ready_choice_data(choice, currency):
    data = choice_data(choice, currency)
    return {
        "key": choice["key"],
        **{name: data[name] for name in ("month", "part_id", "text") if name in data},
        "amount": amount_text(choice_amount(choice), currency),
        "minutes": choice_minutes(choice),
    }


class DraftForSerializer(serializers.Serializer):
    client_id = serializers.UUIDField()
    currency = serializers.RegexField(r"^[A-Z]{3}$", error_messages={"invalid": "Pick a currency from the list."})
    budget_ids = serializers.ListField(child=serializers.UUIDField(), allow_empty=False)


class DraftsSerializer(UntilSerializer):
    clients = DraftForSerializer(many=True, allow_empty=False)

    def validate_clients(self, rows):
        if len(rows) > MOST_CLIENTS:
            raise serializers.ValidationError(f"Pick {MOST_CLIENTS} clients at most, and do the rest after that.")
        if len({(row["client_id"], row["currency"]) for row in rows}) != len(rows):
            raise serializers.ValidationError("This client is in here twice.")
        return rows


class ReadyDraftsEndpoint(BillingBaseView):
    @allow_permission(TEAM, level="WORKSPACE")
    def post(self, request, slug):
        """A draft for each client that was picked. One with a problem doesn't stop the others."""
        self.check_sees_some()
        data = checked(DraftsSerializer, request.data)
        until, asked = data.get("until") or self.today, data["clients"]
        clients = ClientCompany.objects.filter(workspace=self.workspace).in_bulk([row["client_id"] for row in asked])
        budget_ids = {budget_id for row in asked for budget_id in row["budget_ids"]}
        budgets = self.own_budgets().in_bulk(budget_ids)
        for row in asked:
            if row["client_id"] not in clients:
                raise ClientCompany.DoesNotExist
            if any(budget_id not in budgets for budget_id in row["budget_ids"]):
                raise Budget.DoesNotExist
            own = {(budgets[budget_id].client_id, budgets[budget_id].currency) for budget_id in row["budget_ids"]}
            if own != {(row["client_id"], row["currency"])}:
                refuse(ONE_CLIENT, field="budget_ids")
        ready = {row.budget.id: row for row in ready_budgets(budgets.values(), until, self.today)}
        return Response(
            {"results": [self.make_for(clients[row["client_id"]], row, ready, until) for row in asked]},
        )

    def make_for(self, client, asked, ready, until):
        picks = [
            Pick(ready[budget_id].budget, [picked(choice) for choice in ready[budget_id].choices], "line")
            # In the same order for everyone, so two people never wait for each other
            for budget_id in sorted(set(asked["budget_ids"]))
            if budget_id in ready
        ]
        invoice_ids, error = [], None if picks else NOTHING_TO_BILL
        groups = [[pick] for pick in picks] if client.bills_per_budget else [picks] if picks else []
        try:
            # On its own: around all of them it would hold everyone's budgets
            with transaction.atomic():
                for group in groups:
                    draft = make_draft(client, asked["currency"], group, by=self.request.user, until=until)
                    invoice_ids.append(str(draft.id))
        except InvoiceRefusal as refusal:
            invoice_ids, error = [], refusal.detail["error"]
        except Exception as exc:
            log_exception(exc)
            invoice_ids, error = [], FAILED
        return {
            "client_id": str(client.id),
            "currency": asked["currency"],
            "invoice_ids": invoice_ids,
            "error": error,
        }


def picked(choice) -> dict:
    """What someone would send to pick this choice."""
    return {name: choice[name] for name in ("key", "month", "part_id") if name in choice}
