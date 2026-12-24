# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""What can be billed: hours, parts of a fixed price, and expenses. Each way to fill an invoice is an ``InvoiceSource``.

An hour goes to whoever took it first: an invoice that was sent, then the drafts in the order they were made. A
second draft only gets what the first one leaves, also under a ceiling. That's worked out each time from the
hours as they are now, so a draft follows them.
"""

# Python imports
from collections import defaultdict
from dataclasses import dataclass, field, replace
from datetime import date, datetime
from decimal import Decimal
from functools import cached_property
from uuid import UUID

# Django imports
from django.db.models import BooleanField, Count, ExpressionWrapper, F, Max, Min, Q, Sum, Value
from django.db.models.functions import Coalesce

# Module imports
from plane.db.models import (
    Billing,
    Budget,
    BudgetKind,
    BudgetState,
    ClientCompany,
    Expense,
    ExtraHours,
    InvoiceKind,
    InvoiceTime,
    Payer,
    PaymentPlanPart,
    Service,
)
from plane.utils.budget import (
    ZERO,
    LineSums,
    approved_time,
    budget_sums,
    client_price_of,
    live_time,
    round_money,
    unplaced_worth,
)
from plane.utils.budget_periods import MonthSums, PeriodSums, retainer_periods
from plane.utils.invoice_sums import split_amount
from plane.utils.money import Money
from plane.utils.registry import INVOICE_SOURCES, load
from plane.utils.time_tracking import ProjectClients, entries_with_client


@dataclass(frozen=True)
class Entry:
    """Time as it is now, with what was invoiced of it."""

    id: UUID
    service_id: UUID
    date: date
    created_at: datetime
    billed: int
    is_approved: bool
    sent: int
    user_id: UUID
    issue_id: UUID | None
    # In a retainer: how much of it is charged on top of the fee
    extra: int | None = None

    @property
    def free(self):
        chargeable = self.billed if self.extra is None else self.extra
        return max(0, chargeable - self.sent) if self.is_approved else 0


@dataclass(frozen=True)
class Claim:
    """Part of a budget that goes on an invoice. Without an entry or an expense it's a part of a fixed price."""

    # Empty for an expense that's on none of the lines
    service: Service | None
    entry: Entry | None
    minutes: int
    usual: Decimal
    # The first day of the period of a retainer
    month: date | None = None
    # What an hour was sold for. Only when that's settled, because it was invoiced before
    price: Decimal | None = None
    expense: Expense | None = None
    # On the invoice. Empty: the name and the text of the budget line
    text: str = ""
    plan_part: PaymentPlanPart | None = None


@dataclass
class Hold:
    """The entries a draft has of one budget line. ``over`` are those it bills past the ceiling."""

    inside: set = field(default_factory=set)
    over: set = field(default_factory=set)


@dataclass(frozen=True)
class Share:
    """What someone gets of a budget line: minutes by entry, under and past the ceiling, and what they come to."""

    inside: dict[UUID, int]
    over: dict[UUID, int]
    usual: Decimal
    over_usual: Decimal
    # Past the ceiling, and nobody chose to bill them
    unbilled: dict[UUID, int]

    @property
    def minutes(self):
        return sum(self.inside.values())

    @property
    def over_minutes(self):
        return sum(self.over.values())

    def split(self, is_over, currency) -> dict[UUID, tuple[int, Decimal]]:
        """The minutes and the amount of each entry."""
        minutes = self.over if is_over else self.inside
        amounts = split_amount(self.over_usual if is_over else self.usual, list(minutes.values()), currency)
        return {entry_id: (part, usual) for (entry_id, part), usual in zip(minutes.items(), amounts)}


def entry_of(time: InvoiceTime) -> Entry | None:
    """The entry behind a row of an invoice whose hours don't change anymore."""
    entry = time.entry
    if entry is None:
        return None
    return Entry(
        *(entry.id, time.service_id, entry.date, entry.created_at, time.minutes, True, 0),
        *(entry.user_id, entry.issue_id),
    )


class Pot:
    """The hours of one budget line that aren't on a sent invoice, shared out over the drafts."""

    def __init__(self, sums: LineSums, entries: list[Entry], holds: dict[UUID, Hold]):
        self.sums = sums
        self.entries = {entry.id: entry for entry in entries}
        self.room = sums.room
        self.taken = 0
        self.held = set()
        self.shares = {draft_id: self._share_of(hold) for draft_id, hold in holds.items()}

    def _share_of(self, hold):
        """An entry belongs to the first draft that has it."""
        share = self._share(hold.inside - self.held, hold.over - self.held)
        self.room = None if self.room is None else self.room - share.minutes
        self.taken += share.minutes + share.over_minutes
        self.held |= hold.inside | hold.over
        return share

    def _share(self, inside, over):
        """``inside`` are the entries that may take room under the ceiling, and ``over`` those that go past it."""
        left, minutes, over_minutes, unbilled = self.room, {}, {}, {}
        for entry in self.entries.values():
            part = 0
            if entry.id in inside:
                part = minutes[entry.id] = entry.free if left is None else min(entry.free, left)
                left = None if left is None else left - part
            if entry.id in over:
                over_minutes[entry.id] = entry.free - part
            elif entry.id in inside and entry.free > part:
                unbilled[entry.id] = entry.free - part
        everything, everything_over = sum(minutes.values()), sum(over_minutes.values())
        return Share(
            inside=minutes,
            over=over_minutes,
            usual=self.sums.usual_for(everything, after=self.taken),
            over_usual=self.sums.usual_for(everything_over, after=self.taken + everything),
            unbilled=unbilled,
        )

    def offer(self, until: date) -> Share:
        """What nobody took yet."""
        free = {entry.id for entry in self.entries.values() if entry.date <= until and entry.free} - self.held
        return self._share(free, free)

    def unbilled(self, draft_id, until: date) -> dict[UUID, int]:
        """Minutes past the ceiling, by entry, that this draft could bill too."""
        own = self.shares[draft_id].unbilled if draft_id in self.shares else {}
        return {**own, **{entry_id: part for entry_id, part in self.offer(until).over.items() if part}}

    def waiting(self, until: date) -> int:
        return sum(entry.billed for entry in self.entries.values() if not entry.is_approved and entry.date <= until)


def with_extra(sums: PeriodSums, entries: list[Entry]) -> list[Entry]:
    """Say which hours of a period are past what the fee covers: the last ones.

    Hours that are added later can move that point, so together they never offer more than there's still to charge.
    """
    approved = [entry for entry in entries if entry.is_approved]
    left, parts = max(0, sum(entry.billed for entry in approved) - sums.hours.available), {}
    for entry in reversed(approved):
        parts[entry.id] = min(entry.billed, left)
        left -= parts[entry.id]
    found, free = [], sums.free_minutes
    for entry in entries:
        own = min(max(0, parts.get(entry.id, 0) - entry.sent), free)
        free -= own
        found.append(replace(entry, extra=entry.sent + own))
    return found


def find_entries(service_ids, in_full=()) -> list[Entry]:
    """The time on these budget lines that isn't invoiced in full, in order of date. Of the lines in ``in_full`` it's
    all of it."""
    approved = approved_time()
    is_sent = Q(invoice_times__line__invoice__sent_at__isnull=False, invoice_times__deleted_at__isnull=True)
    rows = (
        live_time()
        .filter(service__in=[*service_ids, *in_full])
        .annotate(
            is_approved=ExpressionWrapper(approved, output_field=BooleanField()) if approved else Value(True),
            sent=Coalesce(Sum("invoice_times__minutes", filter=is_sent), 0),
        )
        .filter(Q(billable_minutes__gt=F("sent")) | Q(service__in=in_full))
        .order_by("date", "created_at", "id")
        .values_list(
            *("id", "service_id", "date", "created_at", "billable_minutes", "is_approved", "sent"),
            *("user_id", "issue_id"),
        )
    )
    return [Entry(*row) for row in rows]


def draft_rows(service_ids, budget_ids) -> list[InvoiceTime]:
    """What drafts took from these budget lines, and the expenses of these budgets, in the order they were made.

    A credit note takes nothing, and an invoice that replaces another has the hours of that one.
    """
    return list(
        InvoiceTime.objects.filter(
            Q(service__in=service_ids) | Q(expense__budget__in=budget_ids),
            line__invoice__sent_at__isnull=True,
            line__invoice__kind=InvoiceKind.INVOICE,
            line__invoice__replaces__isnull=True,
        )
        .select_related("line__invoice")
        .order_by("line__invoice__created_at", "line__invoice_id", "created_at", "id")
    )


class Ledger:
    """What these budgets have to bill, and who took what of it. Takes as many queries for one as for all."""

    def __init__(self, budgets, today):
        self.budgets = {budget.id: budget for budget in budgets}
        retainers = [budget for budget in self.budgets.values() if budget.kind == BudgetKind.RETAINER]
        one_offs = [budget for budget in self.budgets.values() if budget.kind == BudgetKind.ONE_OFF]
        # The sums of a one-off budget, and those of each period of a retainer that began
        self.sums = (
            {budget_id: [found] for budget_id, found in budget_sums(one_offs, today).items()} if one_offs else {}
        )
        for budget_id, months in retainer_periods(retainers, today).items() if retainers else ():
            self.sums[budget_id] = [month for month in months if month.period.starts_on <= today]
        lines = [line for found in self.sums.values() for sums in found for line in sums.lines if is_billed(line)]
        # By budget line and the first day of the period
        self.lines = {key_of(line): line for line in lines}
        self.rows = draft_rows({line_id for line_id, _ in self.lines}, set(self.budgets))
        holds = defaultdict(lambda: defaultdict(Hold))
        # What drafts took of each fixed price and fee, before their discounts
        self.on_drafts = defaultdict(lambda: ZERO)
        for row in self.rows:
            if row.expense_id:
                continue
            key = (row.service_id, row.line.month)
            if not row.line.group_by:
                self.on_drafts[key] += row.usual
            elif row.entry_id:
                hold = holds[key][row.line.invoice_id]
                (hold.over if row.line.is_over else hold.inside).add(row.entry_id)
        hours = {key: line for key, line in self.lines.items() if line.line.billing == Billing.HOURS}
        entries = self._entries(hours)
        self.pots = {key: Pot(line, entries.get(key, []), holds[key]) for key, line in hours.items()}

    @staticmethod
    def _entries(hours) -> dict[tuple, list[Entry]]:
        """The time of each line. In a retainer that's only what's charged on top of the fee."""
        if not hours:
            return {}
        months = {key: line for key, line in hours.items() if key[1] and line.line.extra == ExtraHours.BILLED}
        by_line = defaultdict(list)
        in_full = {line_id for line_id, _ in months}
        for entry in find_entries({line_id for line_id, month in hours if not month}, in_full=in_full):
            by_line[entry.service_id].append(entry)
        found = {(line_id, None): rows for line_id, rows in by_line.items()}
        for (line_id, month), sums in months.items():
            last = sums.period.ends_on
            found[line_id, month] = with_extra(sums, [row for row in by_line[line_id] if month <= row.date <= last])
        return found

    @cached_property
    def expenses(self) -> dict[UUID, list[Expense]]:
        """What the client still pays for, by budget: everything that isn't on an invoice or a draft yet."""
        is_sent = Q(invoice_times__line__invoice__sent_at__isnull=False, invoice_times__deleted_at__isnull=True)
        rows = (
            Expense.objects.filter(budget__in=self.budgets, payer=Payer.CLIENT)
            .exclude(billable_amount=0)
            .exclude(id__in=[row.expense_id for row in self.rows if row.expense_id])
            .annotate(sent=Coalesce(Sum("invoice_times__usual", filter=is_sent), ZERO))
            .filter(sent=0)
            .select_related("service")
            .order_by("date", "created_at", "id")
        )
        found = defaultdict(list)
        for expense in rows:
            found[expense.budget_id].append(expense)
        return found

    def left(self, line) -> Decimal:
        """What's left of a fixed price or a fee once the drafts are sent. Below zero, they go past it."""
        left = line.fee_left if isinstance(line, PeriodSums) else line.to_invoice
        return left - self.on_drafts[key_of(line)]

    @cached_property
    def plans(self) -> dict[UUID, list[PaymentPlanPart]]:
        """The payment plans of the fixed prices in these budgets, by budget line."""
        from plane.utils.payment_plans import plans_of

        fixed = [line for line in self.lines.values() if line.line.billing == Billing.FIXED]
        return plans_of([line.line.id for line in fixed if not isinstance(line, PeriodSums)])

    def has_plan(self, line) -> bool:
        """Whether this fixed price is billed by its plan, which it is as long as the parts add up to it."""
        parts = self.plans.get(line.line.id)
        return bool(parts) and sum(part.amount for part in parts) == line.agreed


def key_of(line: LineSums) -> tuple[UUID, date | None]:
    """How the ledger names a budget line. A retainer has it once for each period."""
    return line.line.id, line.period.starts_on if isinstance(line, PeriodSums) else None


@dataclass(frozen=True)
class Work:
    """What there's to bill on one budget, for hours up to and including ``until``."""

    budget: Budget
    ledger: Ledger
    until: date

    @property
    def is_retainer(self):
        return self.budget.kind == BudgetKind.RETAINER

    @property
    def months(self) -> list[MonthSums]:
        """The periods of a retainer that began by then."""
        sums = self.ledger.sums[self.budget.id] if self.is_retainer else []
        return [month for month in sums if month.period.starts_on <= self.until]

    @property
    def lines(self) -> list[LineSums]:
        """The lines of a one-off budget."""
        return [] if self.is_retainer else self.ledger.sums[self.budget.id][0].lines

    @property
    def priced(self) -> list[LineSums]:
        return [line for line in self.lines if is_billed(line) and has_price(line)]

    @property
    def unpriced(self) -> list[str]:
        """The lines that can't be billed, because nobody said what they cost."""
        lines = [line for month in self.months for line in month.lines if line.row.price is None]
        lines += [line for line in self.lines if not has_price(line)]
        return list(dict.fromkeys(line.line.name for line in lines if is_billed(line)))

    @property
    def pots(self) -> list[Pot]:
        return [self.pot(line) for line in self.priced if line.line.billing == Billing.HOURS]

    def pot(self, line) -> Pot | None:
        return self.ledger.pots.get(key_of(line))

    def left(self, line) -> Decimal:
        return max(ZERO, self.ledger.left(line))


def is_billed(line) -> bool:
    return line.line.billing in (Billing.HOURS, Billing.FIXED)


def has_price(line) -> bool:
    return line.line.price is not None or client_price_of(line.line) is not None


def work_of(budgets, today, until) -> dict[UUID, Work]:
    """What there's to bill on each of these budgets."""
    ledger = Ledger(budgets, today)
    return {budget.id: Work(budget, ledger, until) for budget in budgets}


class InvoiceSource:
    """One way to fill an invoice. ``keys`` are the choices it answers to."""

    keys: tuple[str, ...] = ()

    def choices(self, work: Work) -> list[dict]:
        """What someone can pick, each with its amount."""
        return []

    def claim(self, work: Work, choice: dict) -> list[Claim]:
        """What goes on the invoice for a choice they picked."""
        return []

    def rest(self, work: Work) -> list[Claim]:
        """Everything it has left, for a budget that ends."""
        return []


def claim_hours(pot: Pot, until, month=None) -> list[Claim]:
    """The hours nobody took yet, under the ceiling if there is one."""
    parts = pot.offer(until).split(False, pot.sums.currency)
    return [
        Claim(pot.sums.line, pot.entries[entry_id], minutes, usual, month)
        for entry_id, (minutes, usual) in parts.items()
        if minutes
    ]


class Hours(InvoiceSource):
    """Work so far: hours that aren't on an invoice yet. The ones past a ceiling stay on the budget."""

    keys = ("hours",)

    def choices(self, work):
        offers = [(pot, pot.offer(work.until)) for pot in work.pots]
        minutes = sum(offer.minutes for _, offer in offers)
        over_minutes = sum(offer.over_minutes for _, offer in offers)
        waiting = sum(pot.waiting(work.until) for pot in work.pots)
        if not (minutes or over_minutes or waiting):
            return []
        return [
            {
                "key": "hours",
                "minutes": minutes,
                "amount": sum((offer.usual for _, offer in offers), ZERO),
                "waiting_minutes": waiting,
                "over_minutes": over_minutes,
                "over_amount": sum((offer.over_usual for _, offer in offers), ZERO),
            }
        ]

    def claim(self, work, choice):
        work = replace(work, until=choice.get("until") or work.until)
        return [claim for pot in work.pots for claim in claim_hours(pot, work.until)]

    def rest(self, work):
        return self.claim(work, {})


def fixed_lines(work) -> list[LineSums]:
    return [line for line in work.priced if line.line.billing == Billing.FIXED]


class FixedPrice(InvoiceSource):
    """A part of what was agreed: half of it, or an amount. A line with a payment plan has its own parts."""

    keys = ("part",)

    @staticmethod
    def lines(work):
        return [line for line in fixed_lines(work) if not work.ledger.has_plan(line)]

    def choices(self, work):
        lines = self.lines(work)
        agreed = sum((line.agreed for line in lines), ZERO)
        if not agreed:
            return []
        left = sum((work.left(line) for line in lines), ZERO)
        return [{"key": "part", "agreed": agreed, "left": left}]

    def claim(self, work, choice):
        lines, currency = self.lines(work), work.budget.currency
        if choice.get("percent") is not None:
            amounts = [round_money(line.agreed * choice["percent"] / 100, currency) for line in lines]
        else:
            # In proportion to what's left, and to what was agreed once nothing is
            weights = [work.left(line) for line in lines]
            weights = weights if any(weights) else [line.agreed for line in lines]
            amounts = split_amount(choice["amount"], weights, currency)
        return self._claims(lines, amounts)

    def rest(self, work):
        # Of a plan too: whoever picks the rest bills everything
        lines = fixed_lines(work)
        return self._claims(lines, [work.left(line) for line in lines])

    @staticmethod
    def _claims(lines, amounts):
        return [Claim(line.line, None, 0, amount) for line, amount in zip(lines, amounts) if amount]


class Month(InvoiceSource):
    """A period of a retainer: its fee, and the hours past it when those are billed."""

    keys = ("month",)

    def choices(self, work):
        found = []
        for month in work.months:
            lines = [line for line in month.lines if is_billed(line)]
            fee = sum((work.left(line) for line in lines), ZERO)
            offers = [pot.offer(work.until) for line in lines if (pot := work.pot(line))]
            minutes = sum(offer.minutes for offer in offers)
            waiting = sum(line.waiting_to_bill for line in lines)
            if fee or minutes or waiting:
                found.append(
                    {
                        "key": "month",
                        "month": month.period.starts_on,
                        "fee": fee,
                        "extra_minutes": minutes,
                        "extra_amount": sum((offer.usual for offer in offers), ZERO),
                        "waiting_minutes": waiting,
                        "is_suggested": bool(fee or minutes),
                    }
                )
        return found

    def claim(self, work, choice):
        work = replace(work, until=choice.get("until") or work.until)
        month = next((month for month in work.months if month.period.starts_on == choice["month"]), None)
        parts, claims = choice.get("parts", ("fee", "extra")), []
        for line in month.lines if month else ():
            if not is_billed(line):
                continue
            left, pot = work.left(line), work.pot(line)
            if "fee" in parts and left:
                claims.append(Claim(line.line, None, 0, left, choice["month"]))
            if "extra" in parts and pot:
                claims += claim_hours(pot, work.until, choice["month"])
        return claims


class Expenses(InvoiceSource):
    """What the agency bought and the client pays for. Each goes on the invoice whole, on its own line."""

    keys = ("expenses",)

    @staticmethod
    def found(work) -> list[tuple[Expense, date | None]]:
        """With the first day of the period each is in. In a retainer, one from outside its periods stays."""
        expenses = [expense for expense in work.ledger.expenses[work.budget.id] if expense.date <= work.until]
        if not work.is_retainer:
            return [(expense, None) for expense in expenses]
        periods = [month.period for month in work.months]
        return [
            (expense, period.starts_on)
            for expense in expenses
            for period in periods
            if period.starts_on <= expense.date <= period.ends_on
        ]

    def choices(self, work):
        found = [expense for expense, _ in self.found(work)]
        if not found:
            return []
        amount = sum((expense.billable_amount for expense in found), ZERO)
        return [{"key": "expenses", "count": len(found), "minutes": 0, "amount": amount, "is_suggested": True}]

    def claim(self, work, choice):
        work = replace(work, until=choice.get("until") or work.until)
        return [
            Claim(expense.service, None, 0, expense.billable_amount, month, expense=expense)
            for expense, month in self.found(work)
        ]

    def rest(self, work):
        return [] if work.is_retainer else self.claim(work, {})


def sources() -> list[InvoiceSource]:
    return [source() for source in load(INVOICE_SOURCES)]


def choices_of(work: Work) -> list[dict]:
    """What someone can pick on this budget, with what makes sense today marked. ``rest`` joins what all have left."""
    if work.budget.nothing_more_on:
        return []
    found = sources()
    choices = [{"is_suggested": False, **choice} for source in found for choice in source.choices(work)]
    rest = [claim for source in found for claim in source.rest(work)]
    if not rest:
        return choices
    # The rest of a fixed price is for when the work is done. A payment plan says itself what's next
    is_done = work.budget.state == BudgetState.FINISHED and any(
        claim.entry is None and claim.expense is None for claim in rest
    )
    is_done = is_done and not any(choice["key"] == "plan_part" for choice in choices)
    for choice in choices:
        if choice["key"] == "plan_part":
            continue
        has_work = choice["key"] == "expenses" or (choice["key"] == "hours" and bool(choice["minutes"]))
        choice["is_suggested"] = has_work and not is_done
    amount = sum((claim.usual for claim in rest), ZERO)
    minutes = sum(claim.minutes for claim in rest)
    return [*choices, {"key": "rest", "minutes": minutes, "amount": amount, "is_suggested": is_done}]


def claims_of(work: Work, choice: dict) -> list[Claim]:
    if work.budget.nothing_more_on:
        return []
    if choice["key"] == "rest":
        work = replace(work, until=choice.get("until") or work.until)
        return [claim for source in sources() for claim in source.rest(work)]
    source = next(source for source in sources() if choice["key"] in source.keys)
    return source.claim(work, choice)


@dataclass(frozen=True)
class ReadyBudget:
    """A budget with something to bill, and the choices that make sense today."""

    budget: Budget
    choices: list[dict]

    @property
    def amount(self) -> Decimal:
        return sum((choice_amount(choice) for choice in self.choices), ZERO)

    @property
    def minutes(self) -> int:
        return sum(choice_minutes(choice) for choice in self.choices)

    @property
    def waiting_minutes(self) -> int:
        return sum(choice.get("waiting_minutes", 0) for choice in self.choices)


@dataclass(frozen=True)
class Unplaced:
    """Hours for a client that aren't on a budget, so nobody can bill them yet."""

    client: ClientCompany
    minutes: int
    amount: Decimal
    # Where they can go
    budget_ids: list[UUID]


def choice_amount(choice) -> Decimal:
    return choice["fee"] + choice["extra_amount"] if choice["key"] == "month" else choice["amount"]


def choice_minutes(choice) -> int:
    return choice["extra_minutes"] if choice["key"] == "month" else choice["minutes"]


def ready_to_invoice(money: Money, until: date, today: date | None = None) -> list[ReadyBudget]:
    """Every budget this person can bill with something to bill today, by the name of its client."""
    if not money.sees_some:
        return []
    budgets = Budget.objects.filter(workspace__slug=money.slug, client__archived_at__isnull=True)
    # What's only offered in a deal isn't work yet
    budgets = budgets.exclude(state=BudgetState.PROPOSED)
    if not money.sees_all:
        budgets = budgets.filter(owner=money.user)
    budgets = budgets.select_related("client__workspace").order_by("client__name", "client_id", "created_at", "id")
    return ready_budgets(budgets, until, today or until)


def ready_budgets(budgets, until, today) -> list[ReadyBudget]:
    rows = []
    for work in work_of(budgets, today, until).values():
        suggested = [choice for choice in choices_of(work) if choice["is_suggested"]]
        if suggested:
            rows.append(ReadyBudget(work.budget, suggested))
    return rows


def unplaced_hours(slug, until: date) -> list[Unplaced]:
    """By client, with what they come to at the client's own rate."""
    clients = ProjectClients(slug)
    entries = entries_with_client(slug).filter(service__isnull=True, date__lte=until, billable_minutes__gt=0)
    minutes, amounts, days = defaultdict(int), defaultdict(lambda: ZERO), {}
    # Entries of the same length are worth the same, so this stays small in a workspace with years of time
    rows = entries.order_by().values_list("item_client_id", "project_id", "billable_minutes")
    for item_client_id, project_id, billed, count, first, last in rows.annotate(Count("id"), Min("date"), Max("date")):
        client_id = clients.client_id(item_client_id, project_id)
        client = clients.companies.get(client_id)
        if client is None or client.archived_at:
            continue
        minutes[client_id] += billed * count
        amounts[client_id] += unplaced_worth(client, billed) * count
        before = days.get((client_id, project_id), (first, last))
        days[client_id, project_id] = min(first, before[0]), max(last, before[1])
    places = defaultdict(list)
    open_budgets = Budget.objects.filter(client__in=minutes, state=BudgetState.ACTIVE).order_by("created_at")
    for budget in open_budgets:
        first, last = days.get((budget.client_id, budget.project_id), (None, None))
        is_in_time = first and (budget.starts_on or first) <= last and (budget.ends_on or last) >= first
        if is_in_time:
            places[budget.client_id].append(budget.id)
    found = [Unplaced(clients.companies[key], minutes[key], amounts[key], places[key]) for key in minutes]
    return sorted(found, key=lambda row: (row.client.name.lower(), row.client.id))
