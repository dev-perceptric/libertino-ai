# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Expenses: everything the agency bought for its clients, with who pays for it."""

# Python imports
from decimal import Decimal

# Django imports
from django.db import transaction
from django.db.models import CharField, F, Q, Sum
from django.db.models.functions import Coalesce

# Third party imports
from rest_framework import serializers, status
from rest_framework.response import Response

# Module imports
from plane.app.permissions import allow_permission
from plane.app.views.budget.asked import read, texts
from plane.app.views.budget.base import TEAM, BudgetBaseView, amount_text, refuse
from plane.db.models import BudgetState, Expense, Payer, Workspace
from plane.utils.api import asked_page
from plane.utils.client_portal import person_name
from plane.utils.expenses import (
    GONE,
    IS_FINISHED,
    NOT_HERE,
    CantSave,
    ExpenseSaver,
    currency_of,
    expenses_for,
    sees_billing,
    with_all,
)
from plane.utils.invoiced import invoiced_expenses, knows_invoices

CENT = Decimal("0.01")
ABOVE_ZERO = "Type an amount above zero."
TOO_BIG = "This amount is too big. Check the number."
DECIMALS = "Use up to two decimals."
MARKUP = "Type a markup between 0 and 1,000 percent."
MAX_PLACED = 200
STATES = ("unplaced", "to_bill", "invoiced", "not_billed")


def amount_texts(message):
    return {
        **texts(message),
        **dict.fromkeys(("max_digits", "max_whole_digits", "max_string_length"), TOO_BIG),
        "max_decimal_places": DECIMALS,
    }


class ExpenseSerializer(serializers.Serializer):
    budget_id = serializers.UUIDField(allow_null=True, required=False, error_messages=texts(NOT_HERE))
    # Left out: the only line for costs, if there is one
    service_id = serializers.UUIDField(
        allow_null=True, required=False, error_messages=texts("Pick a line of this budget.")
    )
    client_id = serializers.UUIDField(allow_null=True, required=False, error_messages=texts(NOT_HERE))
    # Left out: yourself
    person_id = serializers.UUIDField(required=False, error_messages=texts("Pick someone from your team."))
    date = serializers.DateField(error_messages=texts("Pick the day it was bought."))
    vendor = serializers.CharField(
        max_length=255, allow_blank=True, required=False, error_messages=texts("Use up to 255 characters for the shop.")
    )
    text = serializers.CharField(
        max_length=500, error_messages={**texts("Say what it was."), "max_length": "Use up to 500 characters."}
    )
    payer = serializers.ChoiceField(choices=Payer.choices, error_messages=texts("Say who pays for it."))
    amount = serializers.DecimalField(
        max_digits=12, decimal_places=2, min_value=CENT, error_messages=amount_texts(ABOVE_ZERO)
    )
    tax = serializers.DecimalField(
        max_digits=12, decimal_places=2, min_value=0, required=False, error_messages=amount_texts("Type the tax, or 0.")
    )
    # Left out: the budget's, or the workspace's without a budget
    currency = serializers.RegexField(
        r"^[A-Z]{3}$", required=False, error_messages=texts("Pick a currency, such as USD.")
    )
    # Only read when the budget is in another currency
    net_amount = serializers.DecimalField(
        max_digits=12,
        decimal_places=2,
        min_value=CENT,
        allow_null=True,
        required=False,
        error_messages=amount_texts(ABOVE_ZERO),
    )
    markup = serializers.DecimalField(
        max_digits=6, decimal_places=2, min_value=0, max_value=1000, required=False, error_messages=texts(MARKUP)
    )
    show_client = serializers.BooleanField(required=False, error_messages=texts("Say yes or no."))

    def validate_date(self, value):
        if not 2000 <= value.year < 2100:
            raise serializers.ValidationError("Pick the day it was bought.")
        return value


class PlaceExpensesSerializer(serializers.Serializer):
    expense_ids = serializers.ListField(
        child=serializers.UUIDField(),
        min_length=1,
        max_length=MAX_PLACED,
        error_messages={
            **texts("Pick at least one expense."),
            **dict.fromkeys(("not_a_list", "empty", "min_length"), "Pick at least one expense."),
            "max_length": f"Pick up to {MAX_PLACED} expenses at a time.",
        },
    )
    budget_id = serializers.UUIDField(error_messages=texts(NOT_HERE))
    service_id = serializers.UUIDField(allow_null=True, required=False)


class ExpenseFilterSerializer(serializers.Serializer):
    budget = serializers.UUIDField(required=False)
    client = serializers.UUIDField(required=False)
    person = serializers.UUIDField(required=False)
    state = serializers.ChoiceField(choices=STATES, required=False)
    since = serializers.DateField(required=False)
    until = serializers.DateField(required=False)


def state_of(expense, invoiced) -> str:
    if expense.budget_id is None:
        return "unplaced"
    if expense.payer != Payer.CLIENT:
        return "not_billed"
    return "invoiced" if expense.id in invoiced else "to_bill"


def in_state(expenses, state, slug):
    """The same question for a whole list."""
    if state == "unplaced":
        return expenses.filter(budget__isnull=True)
    if state == "not_billed":
        return expenses.filter(budget__isnull=False).exclude(payer=Payer.CLIENT)
    billed = expenses.filter(budget__isnull=False, payer=Payer.CLIENT)
    if not knows_invoices(slug):
        return billed if state == "to_bill" else billed.none()
    invoiced = Q(id__in=invoiced_expenses(billed.order_by().values_list("id", flat=True)))
    return billed.filter(invoiced if state == "invoiced" else ~invoiced)


def expense_data(expense, money, invoiced, open_ids):
    """One expense. ``open_ids`` are the budgets this person can open."""
    budget, line = expense.budget, expense.service
    client = budget.client if budget else expense.client
    is_locked = expense.id in invoiced or bool(budget and budget.state != BudgetState.ACTIVE)
    currency = currency_of(expense)
    return {
        "id": str(expense.id),
        "number": expense.number,
        "date": expense.date,
        "vendor": expense.vendor,
        "text": expense.text,
        "payer": expense.payer,
        "state": state_of(expense, invoiced),
        "budget": budget
        and {
            "id": str(budget.id),
            "name": budget.name,
            "currency": budget.currency,
            "can_open": budget.id in open_ids,
        },
        "line": line and {"id": str(line.id), "name": line.name},
        "client": client and {"id": str(client.id), "name": client.name},
        "person": expense.person and {"id": str(expense.person.id), "name": person_name(expense.person)},
        "amount": amount_text(expense.amount, expense.currency),
        "tax": amount_text(expense.tax, expense.currency),
        "currency": expense.currency,
        # In the currency of the budget
        "net_amount": amount_text(expense.net_amount, currency),
        "has_receipt": expense.receipt_id is not None,
        "can_edit": not is_locked,
        **(
            {
                "markup": str(expense.markup),
                "billable_amount": amount_text(expense.billable_amount, currency),
                "show_client": expense.show_client,
            }
            if sees_billing(money, expense)
            else {}
        ),
    }


class ExpenseBaseView(BudgetBaseView):
    def initial(self, request, *args, **kwargs):
        super().initial(request, *args, **kwargs)
        self.saver = ExpenseSaver(self.money)

    def handle_exception(self, exc):
        if isinstance(exc, CantSave):
            answer = {"error": exc.text, **({"field": exc.field} if exc.field else {})}
            code = status.HTTP_403_FORBIDDEN if exc.is_denied else status.HTTP_400_BAD_REQUEST
            return Response(answer, status=status.HTTP_409_CONFLICT if exc.reason == "gone" else code)
        return super().handle_exception(exc)

    def expenses(self):
        return with_all(expenses_for(self.money))

    def get_expense(self, expense_id):
        return self.expenses().get(pk=expense_id)

    def data_of(self, expenses):
        expenses = list(expenses)
        invoiced = invoiced_expenses([expense.id for expense in expenses])
        budget_ids = {expense.budget_id for expense in expenses if expense.budget_id}
        open_ids = (
            set(self.money.budgets().filter(id__in=budget_ids).values_list("id", flat=True)) if budget_ids else ()
        )
        return [expense_data(expense, self.money, invoiced, open_ids) for expense in expenses]

    def answer(self, expense_id, code=status.HTTP_200_OK):
        expense = with_all(Expense.objects.filter(workspace__slug=self.money.slug)).get(pk=expense_id)
        return Response(self.data_of([expense])[0], status=code)


class ExpensesEndpoint(ExpenseBaseView):
    @allow_permission(TEAM, level="WORKSPACE")
    def get(self, request, slug):
        asked = ExpenseFilterSerializer(data=request.query_params)
        asked.is_valid(raise_exception=True)
        asked = asked.validated_data
        expenses = self.expenses()
        if "budget" in asked:
            expenses = expenses.filter(budget=asked["budget"])
        if "client" in asked:
            expenses = expenses.filter(Q(client=asked["client"]) | Q(budget__client=asked["client"]))
        if "person" in asked:
            expenses = expenses.filter(person=asked["person"])
        if "since" in asked:
            expenses = expenses.filter(date__gte=asked["since"])
        if "until" in asked:
            expenses = expenses.filter(date__lte=asked["until"])
        if "state" in asked:
            expenses = in_state(expenses, asked["state"], slug)
        page = expenses.order_by("-date", "-created_at", "id")[asked_page(request)]
        return Response(
            {
                "total": expenses.count(),
                **({"totals": self.totals(expenses)} if self.money.sees_all else {}),
                "results": self.data_of(page),
            }
        )

    @staticmethod
    def totals(expenses):
        """Of the whole list, not only this page. Each currency on its own."""
        rows = (
            expenses.order_by()
            .annotate(counted_in=Coalesce(F("budget__currency"), F("currency"), output_field=CharField()))
            .values("counted_in")
            .annotate(net=Sum("net_amount"), billed=Sum("billable_amount"))
            .order_by("counted_in")
        )
        return [
            {
                "currency": row["counted_in"],
                "net_amount": amount_text(row["net"], row["counted_in"]),
                "billable_amount": amount_text(row["billed"], row["counted_in"]),
            }
            for row in rows
        ]

    @allow_permission(TEAM, level="WORKSPACE")
    def post(self, request, slug):
        data = read(ExpenseSerializer, request.data)
        with transaction.atomic():
            expense = Expense(workspace=Workspace.objects.get(slug=slug))
            self.saver.save(expense, data)
        return self.answer(expense.id, status.HTTP_201_CREATED)


class ExpenseEndpoint(ExpenseBaseView):
    @allow_permission(TEAM, level="WORKSPACE")
    def get(self, request, slug, expense_id):
        return Response(self.data_of([self.get_expense(expense_id)])[0])

    @allow_permission(TEAM, level="WORKSPACE")
    def patch(self, request, slug, expense_id):
        expense = self.get_expense(expense_id)
        data = read(ExpenseSerializer, request.data, partial=True)
        with transaction.atomic():
            self.saver.save(expense, data)
        return self.answer(expense_id)

    @allow_permission(TEAM, level="WORKSPACE")
    def delete(self, request, slug, expense_id):
        expense = self.get_expense(expense_id)
        with transaction.atomic():
            self.saver.delete(expense)
        return Response(status=status.HTTP_204_NO_CONTENT)


class PlaceExpensesEndpoint(ExpenseBaseView):
    @allow_permission(TEAM, level="WORKSPACE")
    def post(self, request, slug):
        """Put many on a budget at once. Says which ones couldn't go and why."""
        data = read(PlaceExpensesSerializer, request.data)
        budget = self.budgets().filter(pk=data["budget_id"]).first()
        if budget is None:
            refuse(NOT_HERE, field="budget_id")
        if budget.state != BudgetState.ACTIVE:
            refuse(IS_FINISHED, field="budget_id")
        wanted = list(dict.fromkeys(data["expense_ids"]))
        found = {expense.id: expense for expense in self.expenses().filter(id__in=wanted)}
        placed, refused = self.saver.place(
            [found[expense_id] for expense_id in wanted if expense_id in found], budget.id, data.get("service_id")
        )
        gone = [
            {"id": str(expense_id), "reason": "gone", "error": GONE} for expense_id in wanted if expense_id not in found
        ]
        return Response({"placed": placed, "refused": refused + gone})
