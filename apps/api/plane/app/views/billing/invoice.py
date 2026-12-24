# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Making invoices, and changing them while they're drafts."""

# Django imports
from django.db import transaction
from django.db.models import Q

# Third party imports
from rest_framework import serializers, status
from rest_framework.response import Response

# Module imports
from plane.app.permissions import ROLE, allow_permission
from plane.app.views.billing.base import TEAM, BillingBaseView, VersionSerializer, checked, refuse
from plane.app.views.billing.data import rows_data, with_related
from plane.app.views.budget.base import amount_text
from plane.db.models import BudgetState, Invoice, InvoiceLine, InvoiceState, MoneyAccess, WorkspaceMember
from plane.utils.activity import Change, changes_between, record_activity
from plane.utils.api import asked_page, person_ref
from plane.utils.invoice_credits import pair_of
from plane.utils.invoice_files import files_of, remove_files
from plane.utils.invoice_sources import choices_of, work_of
from plane.utils.invoices import GROUPS, amount_of, make_draft, share_amounts
from plane.utils.who_owes import AGES, OPEN, OVERDUE, filter_invoices

AMOUNTS = {"amount", "over_amount", "agreed", "left", "fee", "extra_amount"}


class ChoicesSerializer(serializers.Serializer):
    client = serializers.UUIDField(required=False)
    budget = serializers.UUIDField(required=False)
    # Hours after this day stay on the budget. Left out: today
    until = serializers.DateField(required=False)

    def validate(self, data):
        if not data.keys() & {"client", "budget"}:
            raise serializers.ValidationError({"client": "Pick a client or a budget first."})
        return data


def choice_data(choice, currency):
    data = {key: amount_text(value, currency) if key in AMOUNTS else value for key, value in choice.items()}
    if "part_id" in data:
        data["part_id"] = str(data["part_id"])
    return {**data, "month": data["month"].isoformat()} if "month" in data else data


class InvoiceChoicesEndpoint(BillingBaseView):
    @allow_permission(TEAM, level="WORKSPACE")
    def get(self, request, slug):
        """What can be billed, with the amount of each choice."""
        self.check_sees_some()
        asked = checked(ChoicesSerializer, request.query_params)
        until = asked.get("until") or self.today
        budgets = self.own_budgets()
        if "budget" in asked:
            budgets = [budgets.get(pk=asked["budget"])]
            client = budgets[0].client
            if asked.get("client", client.id) != client.id:
                refuse("This budget is for another client.", field="budget")
        else:
            client = self.get_client(asked["client"])
            budgets = list(budgets.filter(client=client).order_by("created_at"))
        rows = []
        for work in work_of(budgets, self.today, until).values():
            choices, unpriced = choices_of(work), work.unpriced
            if choices or unpriced or "budget" in asked:
                rows.append(self.budget_data(work.budget, choices, unpriced))
        return Response(
            {
                "client_id": str(client.id),
                "currency": budgets[0].currency if "budget" in asked else client.pays_in,
                "until": until.isoformat(),
                "budgets": rows,
            }
        )

    @staticmethod
    def budget_data(budget, choices, unpriced):
        return {
            "id": str(budget.id),
            "name": budget.name,
            "number": budget.number,
            "currency": budget.currency,
            "is_finished": budget.state == BudgetState.FINISHED,
            "choices": [choice_data(choice, budget.currency) for choice in choices],
            "unpriced_lines": unpriced,
        }


class ChoiceSerializer(serializers.Serializer):
    key = serializers.ChoiceField(choices=["hours", "part", "rest", "month", "expenses", "plan_part"])
    until = serializers.DateField(required=False)
    percent = serializers.DecimalField(max_digits=5, decimal_places=2, required=False, max_value=100)
    amount = serializers.DecimalField(max_digits=14, decimal_places=2, required=False)
    # Of a payment plan
    part_id = serializers.UUIDField(required=False)
    # Of a retainer: the first day of the period, and what to bill of it
    month = serializers.DateField(required=False)
    parts = serializers.MultipleChoiceField(choices=["fee", "extra"], allow_empty=False, required=False)

    def validate(self, data):
        given = [data[name] for name in ("percent", "amount") if name in data]
        if data["key"] == "part" and len(given) != 1:
            raise serializers.ValidationError({"amount": "Say how much of it: a percentage or an amount."})
        if data["key"] == "month" and "month" not in data:
            raise serializers.ValidationError({"month": "Pick a month."})
        if data["key"] == "plan_part" and "part_id" not in data:
            raise serializers.ValidationError({"part_id": "Pick a part of the payment plan."})
        if any(value <= 0 for value in given):
            raise serializers.ValidationError({"amount": "Use a number above zero."})
        return data


class PickSerializer(serializers.Serializer):
    budget_id = serializers.UUIDField()
    group_by = serializers.ChoiceField(choices=GROUPS, default="line")
    choices = ChoiceSerializer(many=True, allow_empty=False)

    def validate_choices(self, choices):
        keys = [(choice["key"], choice.get("month"), choice.get("part_id")) for choice in choices]
        if len(set(keys)) != len(keys):
            raise serializers.ValidationError("Pick each of these once.")
        if any(key == "rest" for key, *_ in keys) and len(keys) > 1:
            raise serializers.ValidationError("The rest has everything already. Pick only that.")
        return choices


class NewInvoiceSerializer(serializers.Serializer):
    client_id = serializers.UUIDField()
    currency = serializers.RegexField(r"^[A-Z]{3}$", error_messages={"invalid": "Pick a currency from the list."})
    budgets = PickSerializer(many=True, required=False)
    is_confirmed = serializers.BooleanField(default=False)

    def validate_budgets(self, budgets):
        if len({row["budget_id"] for row in budgets}) != len(budgets):
            raise serializers.ValidationError("This budget is in here twice.")
        return budgets


class FiltersSerializer(serializers.Serializer):
    # One or more, with commas
    state = serializers.CharField(required=False)
    client = serializers.UUIDField(required=False)
    budget = serializers.UUIDField(required=False)
    search = serializers.CharField(required=False, max_length=100)
    # By how long ago it was due. Only what's unpaid has one
    age = serializers.ChoiceField(choices=AGES, required=False)

    def get_fields(self):
        # The first is a word of Python, so it can't be written as a field
        days = {name: serializers.DateField(required=False) for name in ("from", "to")}
        return {**super().get_fields(), **days}

    def validate_state(self, value):
        states = value.split(",")
        if set(states) - {*InvoiceState.values, OPEN, OVERDUE}:
            raise serializers.ValidationError("Pick a state from the list.")
        return states

    def validate(self, data):
        if "from" in data and "to" in data and data["to"] < data["from"]:
            raise serializers.ValidationError({"to": "Pick a last day that's after the first."})
        return data


def asked_filters(asked) -> dict:
    """What someone asked for, as ``filter_invoices`` wants it."""
    names = {"state": "states", "client": "client_id", "budget": "budget_id", "from": "first_day", "to": "last_day"}
    return {names.get(name, name): value for name, value in asked.items()}


class InvoicesEndpoint(BillingBaseView):
    @allow_permission(TEAM, level="WORKSPACE")
    def get(self, request, slug):
        self.check_sees_some()
        asked = asked_filters(checked(FiltersSerializer, request.query_params))
        invoices = filter_invoices(self.invoices(), today=self.today, **asked)
        page = with_related(invoices).order_by("-created_at", "id")[asked_page(request)]
        return Response({"results": rows_data(page, self.money, self.today), "total": invoices.count()})

    @allow_permission(TEAM, level="WORKSPACE")
    def post(self, request, slug):
        """Make a draft. Without budgets it's an empty one."""
        self.check_sees_some()
        data = checked(NewInvoiceSerializer, request.data)
        client = self.get_client(data["client_id"])
        if not data.get("budgets"):
            # They couldn't open it anymore
            self.check_sees_all("make an invoice without a budget")
        invoice = make_draft(
            client,
            data["currency"],
            self.picks(data.get("budgets", [])),
            by=request.user,
            until=self.today,
            is_confirmed=data["is_confirmed"],
        )
        return self.answer(invoice.id, status.HTTP_201_CREATED)


class DraftSerializer(VersionSerializer):
    owner_id = serializers.UUIDField(required=False)
    date = serializers.DateField(allow_null=True, required=False)
    due_date = serializers.DateField(allow_null=True, required=False)
    reference = serializers.CharField(max_length=100, allow_blank=True, required=False)
    po_number = serializers.CharField(max_length=100, allow_blank=True, required=False)
    note = serializers.CharField(max_length=2000, allow_blank=True, required=False)
    # Empty: as the budgets say
    shows_hours = serializers.BooleanField(allow_null=True, required=False)
    uses_credit = serializers.BooleanField(required=False)
    # Goes on every line, so the tax of each rate stays right
    discount = serializers.DecimalField(max_digits=5, decimal_places=2, min_value=0, max_value=100, required=False)


DETAILS = ("date", "due_date", "reference", "po_number", "note", "shows_hours", "uses_credit")


class InvoiceEndpoint(BillingBaseView):
    @allow_permission(TEAM, level="WORKSPACE")
    def get(self, request, slug, invoice_id):
        return self.answer(invoice_id)

    @allow_permission(TEAM, level="WORKSPACE")
    def patch(self, request, slug, invoice_id):
        with transaction.atomic():
            draft = self.draft_to_change(invoice_id)
            data = checked(DraftSerializer, request.data)
            changes = self.change_details(draft, data) + self.change_owner(draft, data)
            if "discount" in data:
                changes += self.change_discount(draft, data["discount"])
            self.save_draft(draft, changes)
        return self.answer(invoice_id)

    def change_details(self, draft, data):
        before = {name: getattr(draft, name) for name in DETAILS}
        after = {name: data[name] for name in DETAILS if name in data}
        for name, value in after.items():
            setattr(draft, name, value)
        if not after.keys() & {"date", "due_date"}:
            # A day that passed since doesn't stop a note. Sending looks at both again
            return changes_between(before, after)
        if draft.date and draft.date > self.today:
            refuse("The date can't be in the future.", field="date")
        if draft.due_date and draft.due_date < (draft.date or self.today):
            refuse("It can't be due before its own date.", field="due_date")
        return changes_between(before, after)

    def change_owner(self, draft, data):
        if "owner_id" not in data or data["owner_id"] == draft.owner_id:
            return []
        member = (
            WorkspaceMember.objects.filter(workspace=self.workspace, member=data["owner_id"], is_active=True)
            .filter(Q(role=ROLE.ADMIN.value) | Q(role=ROLE.MEMBER.value) & ~Q(money_access=MoneyAccess.NONE))
            .select_related("member")
            .first()
        )
        if member is None:
            refuse("Pick someone who can see invoices.", field="owner_id")
        change = Change("owner", person_ref(draft.owner), person_ref(member.member))
        draft.owner = member.member
        return [change]

    @staticmethod
    def change_discount(draft, discount):
        if draft.is_credit:
            refuse("A credit note has the discount of its invoice.", field="discount")
        lines, before = list(draft.lines.all()), set()
        for line in lines:
            before.add(line.discount)
            line.discount = discount
            line.amount = amount_of(line, line.minutes, line.usual, draft.currency)
        InvoiceLine.objects.bulk_update(lines, ["discount", "amount"])
        share_amounts(lines, draft.currency)
        if before == {discount} or not lines:
            return []
        return [Change("discount", before.pop() if len(before) == 1 else None, discount, is_money=True)]

    @allow_permission(TEAM, level="WORKSPACE")
    def delete(self, request, slug, invoice_id):
        """A draft goes for good, so it never holds on to its client. Its hours can be billed again."""
        with transaction.atomic():
            pair = pair_of(self.invoices().get(pk=invoice_id))
            if pair:
                # In the same order as sending them
                both = Invoice.objects.select_for_update(no_key=True, of=("self",)).filter(id__in=[invoice_id, pair.id])
                pair = next((row for row in both.order_by("id") if row.id == pair.id and not row.sent_at), None)
            draft = self.draft_to_change(invoice_id, needs_version=False)
            # The two drafts of a fix belong together
            for row in filter(None, (draft, pair)):
                record_activity(row, "deleted", actor=request.user)
                remove_files(files_of(row))
                row.delete(soft=False)
        return Response(status=status.HTTP_204_NO_CONTENT)
