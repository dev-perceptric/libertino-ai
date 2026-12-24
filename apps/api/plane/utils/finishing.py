# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Finishing a budget, and opening it again.

What can still be open are the ``FinishCheck`` classes in ``registry.FINISH_CHECKS``. A feature adds its own there.
"""

# Python imports
from copy import copy
from datetime import date
from decimal import Decimal

# Django imports
from django.db import transaction
from django.db.models import Max

# Third party imports
from rest_framework.exceptions import PermissionDenied

# Module imports
from plane.db.models import Billing, Budget, BudgetKind, BudgetState, Expense, Payer, Timer
from plane.utils import registry
from plane.utils.activity import changes_between, record_activity
from plane.utils.budget import budget_sums, live_time, round_money, usual_price
from plane.utils.budget_history import MONEY_FACTS, budget_facts
from plane.utils.budget_limits import budget_changed
from plane.utils.budget_lines import LinePicker
from plane.utils.budget_periods import arrange_periods, day_name, retainer_periods, today_in
from plane.utils.client_portal import person_name
from plane.utils.expenses import hold_budgets
from plane.utils.invoiced import invoiced_expenses, knows_invoices
from plane.utils.time_tracking import team_project_ids, work_item_label

MAX_ITEMS = 5
NUMBERS = ("One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine", "Ten")
WHAT_ABOUT_BOOKINGS = "Say what happens to the bookings after that day."


class CantFinish(Exception):
    """Why a budget stays open. ``open`` is the list for the screen, when something on it is why.

    ``reason`` is the key of a text for people who finish many at once.
    """

    def __init__(self, text, reason, *, field=None, open=None):
        super().__init__(text)
        self.text = text
        self.reason = f"budget_actions.refused.{reason}"
        self.field = field
        self.open = open

    @property
    def reasons(self) -> list[dict]:
        """As ``{"text_key", "count"}``. Only something that's open has a count."""
        blocking = [{"text_key": row["text_key"], "count": row["count"]} for row in self.open or () if row["blocks"]]
        return blocking or [{"text_key": self.reason}]


class AlreadyFinished(CantFinish):
    def __init__(self):
        super().__init__("This budget is already finished.", "finished")


class FinishCheck:
    """Something that can still be open on a budget. ``money`` is of the person who asks, for ``items``."""

    key = ""
    # Whether it has to be done first
    blocks = False

    def __init__(self, money=None):
        self.money = money

    @property
    def text_key(self) -> str:
        return f"budget_actions.open.{self.key}"

    @property
    def can_resolve(self) -> bool:
        """Whether finishing can take care of it: a check that can has its own ``resolve``."""
        return type(self).resolve is not FinishCheck.resolve

    def count(self, budget, on: date) -> int:
        return 0

    def amount(self, budget, on: date) -> Decimal | None:
        """What it comes to, in the budget's currency, if that says something."""

    def items(self, budget, on: date) -> list[dict]:
        """The first few, as ``{"label", "url"}``."""
        return []

    def url(self, budget) -> str:
        return f"/{budget.workspace.slug}/budgets/{budget.id}/"

    def resolve(self, budget, on: date, actor) -> None:
        """Take care of it. It's asked for, for bookings after that day."""


class RunningTimers(FinishCheck):
    """A timer that's about to become time on this budget. A paused one too."""

    key = "timers"
    blocks = True

    def __init__(self, money=None):
        super().__init__(money)
        self.found = {}

    def timers(self, budget) -> list[Timer]:
        if budget.id not in self.found:
            slug, today = budget.workspace.slug, today_in(budget.workspace)
            picker = LinePicker(slug)
            project_ids = {budget.project_id} if budget.project_id else picker.clients.projects_of[budget.client_id]
            timers = Timer.objects.filter(workspace=budget.workspace, project__in=project_ids).order_by("created_at")
            lines = [
                (timer, picker.pick(timer.issue, timer.user, today, timer.project_id))
                for timer in timers.select_related("issue__project", "user")
            ]
            self.found[budget.id] = [timer for timer, line in lines if line and line.budget_id == budget.id]
        return self.found[budget.id]

    def count(self, budget, on):
        return len(self.timers(budget))

    def items(self, budget, on):
        slug = budget.workspace.slug
        timers = self.timers(budget)[:MAX_ITEMS]
        mine = {timer.project_id for timer in timers}
        if self.money and not self.money.is_admin:
            mine &= team_project_ids(self.money.user, slug)
        return [
            {
                "label": f"{person_name(timer.user)}, {work_item_label(timer.issue)}",
                "url": f"/{slug}/projects/{timer.project_id}/issues/{timer.issue_id}",
            }
            if timer.issue and timer.project_id in mine
            # What the work is stays in its project
            else {"label": person_name(timer.user), "url": None}
            for timer in timers
        ]


class ExpensesToBill(FinishCheck):
    """What the client still has to pay. Nobody can say so without invoices."""

    key = "expenses"

    def expenses(self, budget) -> list[Expense]:
        if not knows_invoices(budget.workspace.slug):
            return []
        expenses = list(budget.expenses.filter(payer=Payer.CLIENT).order_by("date", "created_at"))
        invoiced = invoiced_expenses([expense.id for expense in expenses])
        return [expense for expense in expenses if expense.id not in invoiced]

    def count(self, budget, on):
        return len(self.expenses(budget))

    def amount(self, budget, on):
        return sum((expense.billable_amount for expense in self.expenses(budget)), Decimal(0))

    def items(self, budget, on):
        return [{"label": expense.text, "url": self.url(budget)} for expense in self.expenses(budget)[:MAX_ITEMS]]

    def url(self, budget):
        return f"/{budget.workspace.slug}/expenses/?budget={budget.id}&state=to_bill"


class MoneyToInvoice(FinishCheck):
    """Hours, fixed prices and fees that aren't on an invoice yet. They can still go on one after it's finished."""

    key = "money"

    def amount(self, budget, on):
        if not knows_invoices(budget.workspace.slug):
            return Decimal(0)
        lines = [line for sums in _when_finished(budget, on) for line in sums.lines if not line.is_cost]
        return sum((line.to_invoice for line in lines), Decimal(0))

    def count(self, budget, on):
        return int(self.amount(budget, on) > 0)

    def url(self, budget):
        return f"{super().url(budget)}?tab=invoices"


def open_checks(budget, on, money=None) -> list[FinishCheck]:
    checks = [check(money) for check in registry.load(registry.FINISH_CHECKS)]
    return [check for check in checks if check.count(budget, on)]


def open_things(budget, on, checks) -> list[dict]:
    """What's still open, for the screen."""
    rows = []
    for check in checks:
        amount, items = check.amount(budget, on), check.items(budget, on)
        links = [item["url"] for item in items if item["url"]]
        rows.append(
            {
                "key": check.key,
                "text_key": check.text_key,
                "blocks": check.blocks,
                "can_resolve": check.can_resolve,
                "count": check.count(budget, on),
                "amount": None if amount is None else str(round_money(amount, budget.currency)),
                "url": links[0] if len(links) == 1 else check.url(budget),
                "items": items,
            }
        )
    return rows


def hold(budget_id) -> Budget:
    """This budget, while nobody else can change what's on it."""
    budget = hold_budgets([budget_id]).get(budget_id)
    if budget is None:
        raise Budget.DoesNotExist
    return budget


def check_day(budget, on: date) -> None:
    today = today_in(budget.workspace)
    if on > today:
        raise CantFinish("Pick today or an earlier day.", "day", field="on")
    days = [
        live_time().filter(service__budget=budget).aggregate(last=Max("date"))["last"],
        budget.expenses.aggregate(last=Max("date"))["last"],
    ]
    # It can be tomorrow already for someone on the other side of the world
    last = min(max((day for day in days if day), default=on), today)
    if on < last:
        raise CantFinish(
            f"There's time or an expense on {day_name(last)}. Pick that day or a later one.", "day", field="on"
        )


def _when_finished(budget, on: date, *, nothing_more=False) -> list:
    """The sums as if it was finished on this day. A retainer has one for each month."""
    budget = copy(budget)
    budget.state, budget.finished_on = BudgetState.FINISHED, on
    if nothing_more:
        budget.nothing_more_on = on
    if budget.kind == BudgetKind.RETAINER:
        return retainer_periods([budget], on)[budget.id]
    return [budget_sums([budget], on)[budget.id]]


def rest_of(budget, on: date) -> Decimal:
    """What would be earned on this day by finishing the budget then."""
    return sum((sums.earned_at_finish for sums in _when_finished(budget, on)), Decimal(0))


def total_without_more(budget, on: date) -> Decimal:
    """What it comes to when nothing more is invoiced: what's on invoices already."""
    return sum((sums.earned for sums in _when_finished(budget, on, nothing_more=True)), Decimal(0))


def finish_budget(
    budget_id,
    *,
    money,
    on: date | None = None,
    remove_bookings=None,
    nothing_more=False,
    note="",
    source="app",
    depth=0,
) -> Budget:
    """``remove_bookings`` says what happens to what a check can take care of. None: nobody said so yet.

    ``source`` and ``depth`` are the ones of ``record_activity``, for a rule.
    """
    with transaction.atomic():
        budget = hold(budget_id)
        if not money.sees(budget):
            raise PermissionDenied("Only the owner of this budget and admins can finish it.")
        if budget.state == BudgetState.FINISHED:
            raise AlreadyFinished()
        on = on or today_in(budget.workspace)
        check_day(budget, on)
        if nothing_more and not knows_invoices(budget.workspace.slug):
            raise CantFinish("There are no invoices here, so leave this out.", "invoices", field="nothing_more")
        if nothing_more and not note.strip():
            raise CantFinish("Add a note, so people know why.", "note", field="note")
        checks = open_checks(budget, on, money)
        if blocking := sum(check.count(budget, on) for check in checks if check.blocks):
            raise CantFinish(still_open(blocking), "open", open=open_things(budget, on, checks))
        resolvable = [check for check in checks if check.can_resolve]
        if resolvable and remove_bookings is None:
            raise CantFinish(
                WHAT_ABOUT_BOOKINGS, "bookings", field="remove_bookings", open=open_things(budget, on, checks)
            )
        before = budget_facts(budget)
        budget.state, budget.finished_on = BudgetState.FINISHED, on
        if nothing_more:
            budget.nothing_more_on, budget.nothing_more_note = on, note.strip()
        save_state(budget)
        keep_prices(budget)
        arrange_periods(budget)
        if remove_bookings:
            for check in resolvable:
                check.resolve(budget, on, money.user)
        record_state(budget, "closed", before, money.user, source=source, depth=depth)
    return budget


def reopen_budget(budget_id, *, money) -> Budget:
    with transaction.atomic():
        budget = hold(budget_id)
        if not money.sees(budget):
            raise PermissionDenied("Only the owner of this budget and admins can reopen it.")
        if budget.state == BudgetState.FINISHED:
            before = budget_facts(budget)
            budget.state, budget.finished_on = BudgetState.ACTIVE, None
            budget.nothing_more_on, budget.nothing_more_note = None, ""
            save_state(budget)
            arrange_periods(budget, skip_missed=True)
            record_state(budget, "reopened", before, money.user)
    return budget


def save_state(budget) -> None:
    fields = ["state", "finished_on", "nothing_more_on", "nothing_more_note", "updated_at", "updated_by"]
    budget.save(update_fields=fields)


def record_state(budget, verb, before, actor, *, source="app", depth=0) -> None:
    changes = changes_between(before, budget_facts(budget), MONEY_FACTS)
    record_activity(budget, verb, actor=actor, changes=changes, source=source, depth=depth)
    budget_changed(budget.id)


def still_open(count: int) -> str:
    if count == 1:
        return "One thing is still open. Close it first."
    many = NUMBERS[count - 1] if count <= len(NUMBERS) else str(count)
    return f"{many} things are still open. Close them first."


def keep_prices(budget) -> None:
    """A finished budget stays as it is, so lines that followed the client's rate get today's as their own."""
    for line in budget.services.filter(billing=Billing.HOURS, price__isnull=True):
        line.price = usual_price(budget, line.unit)
        line.version += 1
        line.save(update_fields=["price", "version", "updated_at", "updated_by"])
