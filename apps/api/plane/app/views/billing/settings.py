# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Our own details, tax rates, and what goes on a client's invoices."""

# Django imports
from django.db import transaction
from django.db.models import Exists, OuterRef
from django.utils import timezone

# Third party imports
from rest_framework import serializers, status
from rest_framework.response import Response

# Module imports
from plane.app.permissions import ROLE, allow_permission
from plane.app.views.billing.base import TEAM, BillingBaseView, checked, refuse
from plane.db.models import InvoiceLine, TaxRate, Workspace
from plane.utils.activity import changes_between, record_activity
from plane.utils.billing import (
    BANK,
    LANGUAGES,
    address_line,
    bank_changes,
    billing_settings,
    check_iban,
    client_missing,
    contact_ref,
    full_address,
    invoice_contacts,
    knows_tax,
    our_missing,
    rate_for,
    tell_admins_about_bank,
)
from plane.utils.documents import document_style
from plane.utils.payments import client_credit
from plane.utils.portal_invoices import page_style

OURS = (
    *("legal_name", "tax_number", "company_number", "payment_days", "answered_tax", "language", "names_people"),
    *("note", "email_text"),
)
CLIENTS = ("legal_name", "tax_number", "company_number", "payment_days", "bills_per_budget", "language")
RATE_STAYS = "This rate is on an invoice, so its percentage stays. Add a new rate instead."


class AddressSerializer(serializers.Serializer):
    line1 = serializers.CharField(max_length=200, allow_blank=True, required=False)
    line2 = serializers.CharField(max_length=200, allow_blank=True, required=False)
    postal_code = serializers.CharField(max_length=20, allow_blank=True, required=False)
    city = serializers.CharField(max_length=100, allow_blank=True, required=False)
    region = serializers.CharField(max_length=100, allow_blank=True, required=False)
    country = serializers.RegexField(
        r"^[A-Z]{2}$", allow_blank=True, required=False, error_messages={"invalid": "Pick a country from the list."}
    )


class BankSerializer(serializers.Serializer):
    holder = serializers.CharField(max_length=200, allow_blank=True, required=False)
    bank_name = serializers.CharField(max_length=200, allow_blank=True, required=False)
    iban = serializers.CharField(max_length=50, allow_blank=True, required=False)
    bic = serializers.CharField(max_length=20, allow_blank=True, required=False)
    account_number = serializers.CharField(max_length=50, allow_blank=True, required=False)
    # A sort code, routing number and so on
    bank_code = serializers.CharField(max_length=50, allow_blank=True, required=False)
    note = serializers.CharField(max_length=500, allow_blank=True, required=False)

    def validate_iban(self, value):
        try:
            return check_iban(value) if value else ""
        except ValueError as error:
            raise serializers.ValidationError(str(error))


class DetailsSerializer(serializers.Serializer):
    """What our own details and a client's have in common."""

    legal_name = serializers.CharField(max_length=200, allow_blank=True, required=False)
    tax_number = serializers.CharField(max_length=40, allow_blank=True, required=False)
    company_number = serializers.CharField(max_length=40, allow_blank=True, required=False)
    address = AddressSerializer(required=False)
    payment_days = serializers.IntegerField(min_value=0, max_value=365, allow_null=True, required=False)


class BillingSettingsSerializer(DetailsSerializer):
    bank = BankSerializer(required=False)
    # Whether they add tax. The rates say how much
    answered_tax = serializers.BooleanField(required=False)
    language = serializers.ChoiceField(choices=LANGUAGES, required=False)
    names_people = serializers.BooleanField(required=False)
    note = serializers.CharField(max_length=2000, allow_blank=True, required=False)
    email_text = serializers.CharField(max_length=2000, allow_blank=True, required=False)


class ClientBillingSerializer(DetailsSerializer):
    # Empty: the default rate
    tax_rate_id = serializers.UUIDField(allow_null=True, required=False)
    bills_per_budget = serializers.BooleanField(required=False)
    # Empty: ours
    language = serializers.ChoiceField(choices=LANGUAGES, allow_blank=True, required=False)


class TaxRateSerializer(serializers.Serializer):
    name = serializers.CharField(max_length=60)
    percent = serializers.DecimalField(max_digits=6, decimal_places=3, min_value=0, max_value=100)
    note = serializers.CharField(max_length=200, allow_blank=True, required=False)
    is_default = serializers.BooleanField(required=False)
    is_archived = serializers.BooleanField(required=False)


def filled_in(values):
    return {name: value for name, value in values.items() if value}


def percent_text(percent):
    return f"{percent.normalize():f}"


class BillingSettingsEndpoint(BillingBaseView):
    def answer(self, settings):
        has_rates = self.workspace.tax_rates.filter(archived_at__isnull=True).exists()
        return Response(
            {
                **{name: getattr(settings, name) for name in OURS},
                "address": full_address(settings.address),
                # Whoever makes invoices sees the account on them once they're sent
                **({"bank": settings.bank} if self.money.is_admin else {}),
                "answered_tax": knows_tax(settings),
                "missing": our_missing(settings, has_rates),
                "can_edit": self.money.is_admin,
                "is_set_up": not settings._state.adding,
                # Whose history to ask for
                "id": None if settings._state.adding else str(settings.id),
                # For the sample
                "style": page_style(document_style(self.workspace)),
            }
        )

    @allow_permission(TEAM, level="WORKSPACE")
    def get(self, request, slug):
        self.check_sees_some()
        return self.answer(billing_settings(self.workspace))

    @allow_permission([ROLE.ADMIN], level="WORKSPACE")
    def patch(self, request, slug):
        data = checked(BillingSettingsSerializer, request.data, partial=True)
        with transaction.atomic():
            # Two people who fill it in for the first time take turns
            Workspace.objects.select_for_update(no_key=True, of=("self",)).get(pk=self.workspace.pk)
            settings = billing_settings(self.workspace)
            before = self.facts(settings)
            bank = settings.bank
            for name in OURS:
                setattr(settings, name, data.get(name, getattr(settings, name)))
            if "address" in data:
                settings.address = filled_in(data["address"])
            if "bank" in data:
                settings.bank = {name: data["bank"][name] for name in BANK if data["bank"].get(name)}
            settings.save()
            changes = changes_between(before, self.facts(settings))
            if settings.bank != bank:
                changes += bank_changes(bank, settings.bank)
                tell_admins_about_bank(settings, bank, request.user)
            record_activity(settings, "updated", actor=request.user, changes=changes)
        return self.answer(settings)

    @staticmethod
    def facts(settings):
        return {**{name: getattr(settings, name) for name in OURS}, "address": address_line(settings.address)}


class TaxRatesBaseView(BillingBaseView):
    def rates(self):
        """Those of this workspace. ``is_used``: an invoice went out with it. ``is_on_invoice``: or a draft has it."""
        lines = InvoiceLine.objects.filter(tax_rate=OuterRef("pk"))
        return TaxRate.objects.filter(workspace=self.workspace).annotate(
            is_used=Exists(lines.filter(invoice__sent_at__isnull=False)), is_on_invoice=Exists(lines)
        )

    @staticmethod
    def rate_data(rate):
        return {
            "id": str(rate.id),
            "name": rate.name,
            "percent": percent_text(rate.percent),
            "note": rate.note,
            "is_default": rate.is_default,
            "is_archived": rate.archived_at is not None,
            "is_used": rate.is_used,
        }

    def save(self, rate, data):
        """Call it in a transaction."""
        for name in ("name", "percent", "note", "is_default"):
            setattr(rate, name, data.get(name, getattr(rate, name)))
        if "is_archived" in data:
            rate.archived_at = (rate.archived_at or timezone.now()) if data["is_archived"] else None
            rate.is_default = rate.is_default and not rate.archived_at
        if rate.is_default:
            Workspace.objects.select_for_update(no_key=True, of=("self",)).get(pk=self.workspace.pk)
            self.workspace.tax_rates.filter(is_default=True).exclude(pk=rate.pk).update(is_default=False)
        rate.save()

    @staticmethod
    def check_no_client_has_it(rate):
        client = rate.client_companies.first()
        if client:
            refuse(f"{client.name} has this rate. Pick another one there first.")


class TaxRatesEndpoint(TaxRatesBaseView):
    @allow_permission(TEAM, level="WORKSPACE")
    def get(self, request, slug):
        self.check_sees_some()
        return Response([self.rate_data(rate) for rate in self.rates()])

    @allow_permission([ROLE.ADMIN], level="WORKSPACE")
    def post(self, request, slug):
        data = checked(TaxRateSerializer, request.data)
        rate = TaxRate(workspace=self.workspace)
        with transaction.atomic():
            self.save(rate, data)
        return Response(self.rate_data(self.rates().get(pk=rate.pk)), status=status.HTTP_201_CREATED)


class TaxRateEndpoint(TaxRatesBaseView):
    def rate_to_change(self, rate_id):
        # The lock first, so what's read about it afterwards is still so when it's saved
        TaxRate.objects.select_for_update().get(pk=rate_id, workspace=self.workspace)
        return self.rates().get(pk=rate_id)

    @allow_permission([ROLE.ADMIN], level="WORKSPACE")
    def patch(self, request, slug, rate_id):
        data = checked(TaxRateSerializer, request.data, partial=True)
        with transaction.atomic():
            rate = self.rate_to_change(rate_id)
            if rate.is_used:
                for name in ("percent", "note"):
                    if data.get(name, getattr(rate, name)) != getattr(rate, name):
                        refuse(RATE_STAYS, field=name)
            is_archived = data.get("is_archived", rate.archived_at is not None)
            if is_archived and data.get("is_default"):
                refuse("This rate is archived. Bring it back before you make it the default.", field="is_default")
            if is_archived and not rate.archived_at:
                self.check_no_client_has_it(rate)
            self.save(rate, data)
        return Response(self.rate_data(rate))

    @allow_permission([ROLE.ADMIN], level="WORKSPACE")
    def delete(self, request, slug, rate_id):
        with transaction.atomic():
            rate = self.rate_to_change(rate_id)
            if rate.is_on_invoice:
                refuse("This rate is on an invoice. Archive it instead.")
            self.check_no_client_has_it(rate)
            rate.delete()
        return Response(status=status.HTTP_204_NO_CONTENT)


class ClientBillingEndpoint(BillingBaseView):
    def answer(self, client):
        contacts = list(invoice_contacts(client))
        missing = client_missing(client, [rate_for(client)])
        credit = client_credit([client.id]) if self.money.sees_all else {}
        return Response(
            {
                **{name: getattr(client, name) for name in CLIENTS},
                "address": full_address(client.billing_address),
                "tax_rate_id": str(client.tax_rate_id) if client.tax_rate_id else None,
                "recipients": [contact_ref(contact) for contact in contacts],
                "missing": missing if contacts else [*missing, "recipient"],
                "can_edit": self.money.sees_all,
                # Comes from all their invoices, so only for whoever sees those
                **(
                    {
                        "credit": [
                            {"currency": currency, "amount": str(amount)}
                            for (_, currency), amount in sorted(credit.items(), key=lambda row: row[0][1])
                        ]
                    }
                    if self.money.sees_all
                    else {}
                ),
            }
        )

    @allow_permission(TEAM, level="WORKSPACE")
    def get(self, request, slug, company_id):
        self.check_sees_some()
        return self.answer(self.get_client(company_id))

    @allow_permission(TEAM, level="WORKSPACE")
    def patch(self, request, slug, company_id):
        self.check_sees_all("change what goes on a client's invoices")
        data = checked(ClientBillingSerializer, request.data, partial=True)
        with transaction.atomic():
            client = self.get_client(company_id, for_update=True)
            before = self.facts(client)
            for name in CLIENTS:
                setattr(client, name, data.get(name, getattr(client, name)))
            if "address" in data:
                client.billing_address = filled_in(data["address"])
            if "tax_rate_id" in data:
                client.tax_rate = self.pick_rate(client, data["tax_rate_id"])
            client.save(update_fields=[*CLIENTS, "billing_address", "tax_rate", "updated_at", "updated_by"])
            after = self.facts(client)
            # Everyone on the team can read about a client, and this is for people who see money
            changes = changes_between(before, after, money=after)
            record_activity(client, "updated", actor=request.user, changes=changes)
        return self.answer(client)

    def pick_rate(self, client, rate_id):
        if rate_id is None or rate_id == client.tax_rate_id:
            return client.tax_rate if rate_id else None
        # Locked, so nobody archives it meanwhile
        rates = self.workspace.tax_rates.select_for_update().filter(archived_at__isnull=True)
        return rates.filter(pk=rate_id).first() or refuse("Pick a rate from your list.", field="tax_rate_id")

    @staticmethod
    def facts(client):
        rate = client.tax_rate
        return {
            **{name: getattr(client, name) for name in CLIENTS},
            "billing_address": address_line(client.billing_address),
            "tax_rate": {"id": str(rate.id), "name": rate.name} if rate else None,
        }
