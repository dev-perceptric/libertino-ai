# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Expenses: who may open and change which, what they come to, and which line they're on.

Money that was put into a budget is worked out here and nowhere else. ``plane.utils.expense_sums`` adds it up.
"""

# Python imports
from datetime import date

# Django imports
from django.db import transaction
from django.db.models import Q
from django.utils import timezone

# Module imports
from plane.app.permissions import ROLE
from plane.db.models import (
    Billing,
    Budget,
    BudgetKind,
    BudgetPeriod,
    BudgetState,
    ClientCompany,
    Expense,
    FileAsset,
    Payer,
    Service,
    User,
    WorkspaceMember,
)
from plane.utils.activity import Change, changes_between, record_activity
from plane.utils.api import person_ref
from plane.utils.budget import decimals, round_money
from plane.utils.budget_lines import states, takes
from plane.utils.budget_periods import day_name, open_for, today_in
from plane.utils.expense_sums import billed_of, net_of
from plane.utils.invoiced import draft_with, invoiced_expenses
from plane.utils.numbers import next_number
from plane.utils.time_tracking import ProjectClients, team_project_ids

NOT_HERE = "Pick a client or a budget from this workspace."
IS_FINISHED = "This budget is finished. Reopen it, or pick another one."
ON_AN_INVOICE = "This expense is on an invoice, so it can't change anymore."
NEEDS_COST_LINE = "Pick a line for costs. Hours and fixed prices can't take this expense."
GONE = "This expense isn't here anymore. Load the page again."
# What decides how much an expense counts for, and where. Other changes only change words
COUNTS = ("budget_id", "service_id", "date", "payer", "amount", "tax", "currency", "net_amount", "markup")
MONEY_FACTS = {"amount", "tax", "net_amount", "markup", "billable_amount"}
# What stays between the people who see the money of the budget
BILLING_FACTS = ("markup", "billable_amount", "show_client")


def on_a_draft(draft) -> str:
    return f"This expense is on a draft invoice for {draft.client.name}. Take it off the draft first."


class CantSave(Exception):
    """Why an expense stays as it is. ``reason`` is one word for screens, and ``is_denied`` makes it a 403."""

    def __init__(self, text, field=None, reason="", is_denied=False):
        super().__init__(text)
        self.text = text
        self.field = field
        self.reason = reason or field or ""
        self.is_denied = is_denied


def is_own(expense, user) -> bool:
    """Whoever bought it or typed it in."""
    return user.id in (expense.person_id, expense.created_by_id)


def expenses_for(money):
    """What this person may open: everything, or their own and those on budgets whose money they see."""
    expenses = Expense.objects.filter(workspace__slug=money.slug)
    if money.sees_all:
        return expenses
    theirs = Q(person=money.user) | Q(created_by=money.user)
    if money.sees_some:
        theirs |= Q(budget__owner=money.user)
    # Someone who isn't on the team anymore, or a guest, opens none
    if not team_members(money.slug).filter(member=money.user).exists():
        return expenses.none()
    return expenses.filter(theirs)


def team_members(slug):
    return WorkspaceMember.objects.filter(workspace__slug=slug, is_active=True, role__gte=ROLE.MEMBER.value)


def sees_billing(money, expense) -> bool:
    """Who reads and sets what the client pays for it: the markup, the amount and whether they see the receipt."""
    if expense.budget_id:
        return money.sees(expense.budget)
    return money.sees_all or (money.sees_some and is_own(expense, money.user))


def expense_facts(expense) -> dict:
    """The values its history is about."""
    budget, line, client = expense.budget, expense.service, expense.client
    return {
        "date": expense.date,
        "vendor": expense.vendor,
        "text": expense.text,
        "payer": str(expense.payer),
        "budget": {"id": str(budget.id), "name": budget.name} if budget else None,
        "line": {"id": str(line.id), "name": line.name} if line else None,
        "client": {"id": str(client.id), "name": client.name} if client else None,
        "person": person_ref(expense.person),
        "currency": expense.currency,
        "amount": str(round_money(expense.amount, expense.currency)),
        "tax": str(round_money(expense.tax, expense.currency)),
        "net_amount": str(round_money(expense.net_amount, currency_of(expense))),
        "markup": str(round_money(expense.markup, "USD")),
        "billable_amount": str(round_money(expense.billable_amount, currency_of(expense))),
        "show_client": expense.show_client,
    }


def currency_of(expense) -> str:
    """The currency of everything that's worked out: the budget's, or the receipt's as long as there's none."""
    return expense.budget.currency if expense.budget else expense.currency


def with_all(expenses):
    return expenses.select_related("workspace", "budget__client", "service", "client", "person", "created_by")


def hold_budgets(budget_ids) -> dict:
    """Make others who change what's on these budgets wait, always in the same order. By id."""
    budgets = Budget.objects.select_for_update(of=("self",)).select_related("workspace", "client__workspace")
    return {budget.id: budget for budget in budgets.filter(id__in={*budget_ids} - {None}).order_by("id")}


class ExpenseHistory:
    """For someone who doesn't see all money. What a client paid while an expense was on a budget of someone else stays
    out of it, also after it left that budget."""

    def __init__(self, money, expense):
        self.money, self.expense = money, expense

    def visible(self, rows):
        return rows.exclude(Q(field__in=BILLING_FACTS) & ~Q(event_id__in=self.readable(rows)))

    def readable(self, rows) -> list:
        """The changes during which it was on no budget, or on their own ones, before as well as after."""
        if not self.money.sees_some:
            return []
        # For each change the budget before and after it, as far as the change says so itself
        places = {}
        for event_id, field, old, new in rows.order_by("created_at").values_list(
            "event_id", "field", "old_value", "new_value"
        ):
            places.setdefault(event_id, None)
            if field == "budget":
                places[event_id] = (old and old["id"], new and new["id"])
        # A deleted budget and a moved line leave no trace here, so what comes later has to agree with it
        around = {event_id: set(place or ()) for event_id, place in places.items()}
        now = None
        for event_id, place in places.items():
            if place:
                now = place[1]
            else:
                around[event_id].add(now)
        now = self.expense.budget_id and str(self.expense.budget_id)
        for event_id, place in reversed(places.items()):
            if place:
                now = place[0]
            else:
                around[event_id].add(now)
        owned = Budget.all_objects.filter(workspace__slug=self.money.slug, owner=self.money.user)
        fine = {None, *map(str, owned.values_list("id", flat=True))}
        return [event_id for event_id, budget_ids in around.items() if budget_ids <= fine]

    def clean(self, rows) -> None:
        """Every value that's left is theirs to read."""


class ExpenseSaver:
    """Checks and saves expenses for one person. Raises ``CantSave``."""

    def __init__(self, money):
        self.money = money

    def save(self, expense, data, *, keeps_client=False) -> Expense:
        """Call it inside a transaction. ``data`` has the fields that were sent, checked one by one already.

        With ``keeps_client`` an expense that's for one client doesn't go to the budget of another.
        """
        is_new = expense._state.adding
        budget_id = data.get("budget_id", expense.budget_id)
        day = data.get("date", expense.date)
        budgets = hold_budgets([budget_id, expense.budget_id])
        self.open_month(budget_id, day)
        if not is_new:
            expense = self.hold(expense, budgets)
        before = None if is_new else expense_facts(expense)
        old = {name: getattr(expense, name) for name in COUNTS}
        old_client_id = client_of(expense)
        if not is_new:
            self.check_open(expense)
        if "budget_id" in data and budget_id != expense.budget_id:
            saw_billing = sees_billing(self.money, expense)
            old_client = expense.budget.client if expense.budget else expense.client
            self.set_budget(expense, budget_id, budgets)
            if keeps_client and old_client and client_of(expense) != old_client.id:
                raise CantSave(
                    f"This expense is for {old_client.name}. Pick one of their budgets, or open the expense to change "
                    "who it's for.",
                    reason="client",
                )
            if budget_id is None or not (saw_billing and sees_billing(self.money, expense)):
                # A price belongs to the budget it was set for. Going along, it would show up for someone who may not
                # read it, or count on a budget where they may not set one
                expense.markup, expense.show_client = 0, False
        elif is_new and budget_id is None:
            expense.budget = None
        # Who may set these depends on the budget it ends up on
        self.check_billing(expense, data)
        self.set_client(expense, data)
        self.set_person(expense, data)
        for name in ("date", "vendor", "text", "payer", "amount", "tax", "markup", "show_client"):
            if name in data:
                setattr(expense, name, data[name])
        expense.currency = data.get("currency") or expense.currency or self.usual_currency(expense)
        self.set_line(expense, data)
        self.set_amounts(expense, data, old)
        if expense.payer != Payer.CLIENT and sees_billing(self.money, expense):
            # Someone who can't see them doesn't know what they'd throw away. They count for nothing until then
            expense.markup, expense.show_client = 0, False
        if expense.budget is None or (old_client_id and client_of(expense) != old_client_id):
            # Whoever ticked it meant the first client
            expense.show_client = False
        if is_new or any(getattr(expense, name) != old[name] for name in COUNTS):
            if not is_new:
                self.check_draft(expense)
            if not is_new and old["budget_id"]:
                self.check_month(budgets[old["budget_id"]], None, old["date"])
            if expense.budget:
                self.check_month(expense.budget, expense.service, expense.date)
        if is_new:
            expense.number = next_number(expense.workspace, "expense", today_in(expense.workspace))
        expense.save()
        changes = changes_between(before or {}, expense_facts(expense), MONEY_FACTS)
        if is_new:
            changes = [change for change in changes if change.new not in (None, "", False)]
        record_activity(expense, "created" if is_new else "updated", actor=self.money.user, changes=changes)
        return expense

    def place(self, expenses, budget_id, service_id=None) -> tuple[list, list[dict]]:
        """Put these on a budget. One that can't go doesn't hold up the others."""
        placed, refused = [], []
        data = {"budget_id": budget_id, **({"service_id": service_id} if service_id else {})}
        for expense in expenses:
            try:
                with transaction.atomic():
                    self.save(expense, data, keeps_client=True)
            except CantSave as error:
                reason = "currency" if error.field == "net_amount" else error.reason
                refused.append({"id": str(expense.id), "reason": reason, "error": error.text})
            else:
                placed.append(str(expense.id))
        return placed, refused

    def delete(self, expense) -> None:
        budgets = hold_budgets([expense.budget_id])
        expense = self.hold(expense, budgets)
        self.check_open(expense)
        self.check_draft(expense)
        if expense.budget:
            self.check_month(expense.budget, None, expense.date)
        record_activity(expense, "deleted", actor=self.money.user)
        remove_file(expense.receipt_id)
        expense.delete()

    def set_receipt(self, expense, asset) -> None:
        """Give it another receipt, or none. The one before it is gone."""
        expense = self.hold(expense, hold_budgets([expense.budget_id]))
        self.check_open(expense)
        changes = [Change("receipt", expense.receipt_id is not None, asset is not None)]
        remove_file(expense.receipt_id)
        expense.receipt = asset
        if asset and expense.show_client and not sees_billing(self.money, expense):
            # It was ticked for another file, by someone who may
            expense.show_client = False
            changes.append(Change("show_client", True, False))
        expense.save(update_fields=["receipt", "show_client", "updated_at", "updated_by"])
        record_activity(expense, "updated", actor=self.money.user, changes=changes)

    def hold(self, expense, budgets) -> Expense:
        """Read it again with a lock. Someone else can have moved or deleted it since."""
        held = with_all(Expense.objects.select_for_update(of=("self",))).filter(pk=expense.pk).first()
        if held is None or held.budget_id != expense.budget_id:
            raise CantSave(GONE, reason="gone")
        if held.budget_id:
            held.budget = budgets[held.budget_id]
        return held

    def open_month(self, budget_id, day) -> None:
        """A month of a retainer that should have begun by now opens first."""
        budget = Budget.objects.filter(pk=budget_id, kind=BudgetKind.RETAINER).first() if budget_id and day else None
        if budget:
            open_for(self.money.slug, budget.project_id, budget.client_id, day)

    @staticmethod
    def check_open(expense) -> None:
        if invoiced_expenses([expense.id]):
            raise CantSave(ON_AN_INVOICE, reason="invoiced")
        if expense.budget and expense.budget.state != BudgetState.ACTIVE:
            raise CantSave(IS_FINISHED, reason="finished")

    @staticmethod
    def check_draft(expense) -> None:
        """A draft has the expense for what it came to, so that stays until someone takes it off."""
        if draft := draft_with(expense=expense):
            raise CantSave(on_a_draft(draft), reason="draft")

    def set_budget(self, expense, budget_id, budgets) -> None:
        old = expense.budget
        if budget_id is None:
            # It's still for the same client
            expense.budget, expense.service, expense.client = None, None, old.client if old else None
            return
        budget = budgets.get(budget_id)
        if budget is None or not self.money.budgets().filter(pk=budget_id).exists():
            raise CantSave(NOT_HERE, "budget_id")
        if budget.state != BudgetState.ACTIVE:
            raise CantSave(IS_FINISHED, "budget_id")
        expense.budget, expense.client = budget, None

    def check_billing(self, expense, data) -> None:
        if not {"markup", "show_client"} & set(data):
            return
        is_new_own = expense._state.adding and not expense.budget and self.money.sees_some
        if is_new_own or sees_billing(self.money, expense):
            return
        what = "set a markup" if "markup" in data else "show the receipt to the client"
        raise CantSave(f"Only people who see this budget's money can {what}.", is_denied=True)

    def set_client(self, expense, data) -> None:
        """Only an expense without a budget has a client of its own."""
        if expense.budget or "client_id" not in data or data["client_id"] == expense.client_id:
            return
        client = None
        if data["client_id"]:
            client = ClientCompany.objects.filter(workspace=expense.workspace, pk=data["client_id"]).first()
            if client is None or not (self.money.sees_all or self.works_for(client)):
                raise CantSave(NOT_HERE, "client_id")
        expense.client = client

    def works_for(self, client) -> bool:
        projects = ProjectClients(self.money.slug).projects_of
        return bool(projects.get(client.id, set()) & team_project_ids(self.money.user, self.money.slug))

    def set_person(self, expense, data) -> None:
        person_id = data.get("person_id") or (self.money.user.id if expense._state.adding else expense.person_id)
        if person_id == expense.person_id:
            return
        if person_id == self.money.user.id:
            expense.person = self.money.user
            return
        if not self.money.sees_all:
            raise CantSave("Only people who see all money can add an expense for someone else.", is_denied=True)
        members = team_members(self.money.slug).filter(member__is_bot=False)
        expense.person = User.objects.filter(id__in=members.values("member_id"), pk=person_id).first()
        if expense.person is None:
            raise CantSave("Pick someone from your team.", "person_id")

    @staticmethod
    def usual_currency(expense) -> str:
        return expense.budget.currency if expense.budget else expense.workspace.currency

    def set_line(self, expense, data) -> None:
        budget = expense.budget
        if budget is None:
            if data.get("service_id"):
                raise CantSave("Pick a budget first, and then its line.", "service_id")
            expense.service = None
            return
        is_billed = expense.payer == Payer.CLIENT
        if "service_id" in data:
            line = Service.objects.filter(budget=budget, pk=data["service_id"]).first() if data["service_id"] else None
            if data["service_id"] and line is None:
                raise CantSave("Pick a line of this budget.", "service_id")
            if line and line.id != expense.service_id and line.closed_at:
                raise CantSave("This line is closed. Pick one that's open.", "service_id")
            if line and is_billed and line.billing != Billing.COST:
                raise CantSave(NEEDS_COST_LINE, "service_id")
        else:
            line = expense.service
            if line and (line.budget_id != budget.id or (is_billed and line.billing != Billing.COST)):
                line = None
            if line is None and is_billed and ("budget_id" in data or "payer" in data):
                line = self.only_cost_line(budget, expense.date)
        if line:
            line.budget = budget
        expense.service = line

    def only_cost_line(self, budget, day) -> Service | None:
        lines = list(budget.services.filter(billing=Billing.COST, closed_at__isnull=True)[:2])
        if len(lines) != 1:
            return None
        lines[0].budget = budget
        is_retainer = budget.kind == BudgetKind.RETAINER
        return None if is_retainer and not takes(lines[0], day, with_closed=self.money.is_admin) else lines[0]

    @staticmethod
    def set_amounts(expense, data, old) -> None:
        budget = expense.budget
        if expense.tax > expense.amount:
            raise CantSave("Tax can't be more than the amount.", "tax")
        for name in ("amount", "tax"):
            check_cents(getattr(expense, name), expense.currency, name)
        if budget is None or budget.currency == expense.currency:
            expense.net_amount = net_of(expense.amount, expense.tax, expense.currency)
        elif data.get("net_amount") is not None:
            check_cents(data["net_amount"], budget.currency, "net_amount")
            expense.net_amount = data["net_amount"]
        elif any(getattr(expense, name) != old[name] for name in ("budget_id", "amount", "tax", "currency")):
            raise CantSave(
                f"This budget is in {budget.currency}. Type what it came to in {budget.currency}, without tax.",
                "net_amount",
            )
        expense.billable_amount = (
            billed_of(expense.net_amount, expense.markup, expense.payer, budget.currency) if budget else 0
        )

    def check_month(self, budget, line, day: date) -> None:
        """A closed month of a retainer keeps its money. Only admins can still change that."""
        if budget.kind != BudgetKind.RETAINER:
            return
        with_closed = self.money.is_admin
        months = BudgetPeriod.objects.filter(budget=budget, starts_on__lte=day, ends_on__gte=day)
        if not months.filter(state__in=states(with_closed)).exists():
            raise CantSave(
                f"This retainer has no open month for {day_name(day)}. Pick another day, "
                "or save the expense without a budget.",
                "date",
                reason="month",
            )
        if line and not takes(line, day, with_closed):
            raise CantSave(f"{line.name} isn't part of that month. Pick another line or another day.", "service_id")


def remove_file(asset_id) -> None:
    FileAsset.objects.filter(pk=asset_id).update(is_deleted=True, deleted_at=timezone.now())


def client_of(expense):
    return expense.budget.client_id if expense.budget else expense.client_id


def check_cents(amount, currency, field) -> None:
    if not decimals(currency) and amount != amount.to_integral_value():
        raise CantSave(f"{currency} has no cents. Use a whole number.", field)


def has_invoiced(budget) -> bool:
    """Whether an invoice has any of its expenses."""
    return bool(invoiced_expenses(budget.expenses.values_list("id", flat=True)))


def let_go(budget) -> None:
    """Before a budget is deleted: its expenses stay with the client, and wait for another budget. The markup was for
    this one."""
    # The ones that were deleted before it go nowhere, but a line without its budget can't be stored
    Expense.all_objects.filter(budget=budget, deleted_at__isnull=False).update(budget=None, service=None)
    expenses = list(Expense.objects.select_for_update().filter(budget=budget))
    for expense in expenses:
        expense.budget = expense.service = None
        expense.client_id = budget.client_id
        expense.net_amount = net_of(expense.amount, expense.tax, expense.currency)
        expense.markup = expense.billable_amount = 0
        expense.show_client, expense.updated_at = False, timezone.now()
    fields = ["budget", "service", "client", "net_amount", "markup", "billable_amount", "show_client", "updated_at"]
    Expense.objects.bulk_update(expenses, fields, batch_size=500)
