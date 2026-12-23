# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""What can be billed: hours, and parts of a fixed price. Each way to fill an invoice is an ``InvoiceSource``.

An hour goes to whoever took it first: an invoice that was sent, then the drafts in the order they were made. A
second draft only gets what the first one leaves, also under a ceiling. That's worked out each time from the
hours as they are now, so a draft follows them.
"""

# Python imports
from collections import defaultdict
from dataclasses import dataclass, field, replace
from datetime import date, datetime
from decimal import Decimal
from uuid import UUID

# Django imports
from django.db.models import BooleanField, ExpressionWrapper, F, Q, Sum, Value
from django.db.models.functions import Coalesce

# Module imports
from plane.db.models import Billing, Budget, BudgetKind, BudgetState, InvoiceKind, InvoiceTime, Service
from plane.utils.budget import ZERO, LineSums, approved_time, budget_sums, client_price_of, live_time, round_money
from plane.utils.invoice_sums import split_amount
from plane.utils.registry import INVOICE_SOURCES, load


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

    @property
    def free(self):
        return max(0, self.billed - self.sent) if self.is_approved else 0


@dataclass(frozen=True)
class Claim:
    """Part of a budget line that goes on an invoice. Without an entry it's a part of a fixed price."""

    service: Service
    entry: Entry | None
    minutes: int
    usual: Decimal
    is_over: bool = False
    month: date | None = None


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


def find_entries(only_open=False, **fields) -> list[Entry]:
    """Time with what was invoiced of it, in order of date. ``only_open`` leaves out what's invoiced in full."""
    approved = approved_time()
    is_sent = Q(invoice_times__line__invoice__sent_at__isnull=False, invoice_times__deleted_at__isnull=True)
    rows = (
        live_time()
        .filter(**fields)
        .annotate(
            is_approved=ExpressionWrapper(approved, output_field=BooleanField()) if approved else Value(True),
            sent=Coalesce(Sum("invoice_times__minutes", filter=is_sent), 0),
        )
        .filter(**({"billable_minutes__gt": F("sent")} if only_open else {}))
        .order_by("date", "created_at", "id")
        .values_list(
            *("id", "service_id", "date", "created_at", "billable_minutes", "is_approved", "sent"),
            *("user_id", "issue_id"),
        )
    )
    return [Entry(*row) for row in rows]


def draft_rows(service_ids) -> list[InvoiceTime]:
    """What drafts took from these budget lines, in the order the drafts were made.

    A credit note takes nothing, and an invoice that replaces another has the hours of that one.
    """
    return list(
        InvoiceTime.objects.filter(
            service__in=service_ids,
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
        self.sums = budget_sums(budgets, today)
        lines = [line for found in self.sums.values() for line in found.lines if is_billed(line)]
        self.lines = {line.line.id: line for line in lines}
        self.rows = draft_rows(self.lines)
        holds = defaultdict(lambda: defaultdict(Hold))
        # What drafts took of each fixed price, before their discounts
        self.on_drafts = defaultdict(lambda: ZERO)
        for row in self.rows:
            if row.line.group_by and row.entry_id:
                hold = holds[row.service_id][row.line.invoice_id]
                (hold.over if row.line.is_over else hold.inside).add(row.entry_id)
            elif not row.line.group_by:
                self.on_drafts[row.service_id] += row.usual
        hours = [line_id for line_id, line in self.lines.items() if line.line.billing == Billing.HOURS]
        entries = defaultdict(list)
        for entry in find_entries(only_open=True, service__in=hours) if hours else ():
            entries[entry.service_id].append(entry)
        self.pots = {line_id: Pot(self.lines[line_id], entries[line_id], holds[line_id]) for line_id in hours}

    def left(self, line) -> Decimal:
        """What's left of a fixed price once the drafts are sent. Below zero, they go past it."""
        return line.to_invoice - self.on_drafts[line.line.id]


@dataclass(frozen=True)
class Work:
    """What there's to bill on one budget, for hours up to and including ``until``."""

    budget: Budget
    ledger: Ledger
    until: date

    @property
    def sums(self):
        return self.ledger.sums[self.budget.id]

    @property
    def priced(self) -> list[LineSums]:
        return [line for line in self.sums.lines if is_billed(line) and has_price(line)]

    @property
    def unpriced(self) -> list[LineSums]:
        """Lines that can't be billed, because nobody said what they cost."""
        return [line for line in self.sums.lines if is_billed(line) and not has_price(line)]

    @property
    def pots(self) -> list[Pot]:
        return [self.ledger.pots[line.line.id] for line in self.priced if line.line.billing == Billing.HOURS]

    def left(self, line) -> Decimal:
        return max(ZERO, self.ledger.left(line))


def is_billed(line) -> bool:
    return line.line.billing in (Billing.HOURS, Billing.FIXED)


def has_price(line) -> bool:
    return line.line.price is not None or client_price_of(line.line) is not None


def work_of(budgets, today, until) -> dict[UUID, Work]:
    """What there's to bill on each of these budgets."""
    budgets = [budget for budget in budgets if budget.kind == BudgetKind.ONE_OFF]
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
        """Everything it has left."""
        return []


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
        claims = []
        for pot in work.pots:
            parts = pot.offer(work.until).split(False, pot.sums.currency)
            claims += [
                Claim(pot.sums.line, pot.entries[entry_id], minutes, usual)
                for entry_id, (minutes, usual) in parts.items()
                if minutes
            ]
        return claims

    def rest(self, work):
        return self.claim(work, {})


class FixedPrice(InvoiceSource):
    """A part of what was agreed: half of it, or an amount."""

    keys = ("part",)

    @staticmethod
    def lines(work):
        return [line for line in work.priced if line.line.billing == Billing.FIXED]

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
        lines = self.lines(work)
        return self._claims(lines, [work.left(line) for line in lines])

    @staticmethod
    def _claims(lines, amounts):
        return [Claim(line.line, None, 0, amount) for line, amount in zip(lines, amounts) if amount]


def sources() -> list[InvoiceSource]:
    return [source() for source in load(INVOICE_SOURCES)]


def choices_of(work: Work) -> list[dict]:
    """What someone can pick on this budget, with what makes sense today marked. ``rest`` joins what all have left."""
    found = sources()
    choices = [{**choice, "is_suggested": False} for source in found for choice in source.choices(work)]
    rest = [claim for source in found for claim in source.rest(work)]
    if not rest:
        return choices
    # The rest of a fixed price is for when the work is done
    is_done = work.budget.state == BudgetState.FINISHED and any(claim.entry is None for claim in rest)
    for choice in choices:
        choice["is_suggested"] = choice["key"] == "hours" and bool(choice["minutes"]) and not is_done
    amount = sum((claim.usual for claim in rest), ZERO)
    minutes = sum(claim.minutes for claim in rest)
    return [*choices, {"key": "rest", "minutes": minutes, "amount": amount, "is_suggested": is_done}]


def claims_of(work: Work, choice: dict) -> list[Claim]:
    if choice["key"] == "rest":
        work = replace(work, until=choice.get("until") or work.until)
        return [claim for source in sources() for claim in source.rest(work)]
    source = next(source for source in sources() if choice["key"] in source.keys)
    return source.claim(work, choice)
