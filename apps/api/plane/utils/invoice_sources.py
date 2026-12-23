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
from dataclasses import dataclass, field
from datetime import date, datetime
from decimal import Decimal
from uuid import UUID

# Django imports
from django.db.models import BooleanField, ExpressionWrapper, F, Q, Sum, Value
from django.db.models.functions import Coalesce

# Module imports
from plane.db.models import Billing, BudgetKind, BudgetState, InvoiceKind, InvoiceTime, Service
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

    @property
    def minutes(self):
        return sum(self.inside.values())

    @property
    def over_minutes(self):
        return sum(self.over.values())


class Pot:
    """The hours of one budget line that aren't on a sent invoice, shared out over the drafts."""

    def __init__(self, sums: LineSums, entries: list[Entry], holds: dict[UUID, Hold]):
        self.sums = sums
        self.entries = entries
        self.room = sums.room
        self.taken = 0
        self.held = set()
        self.shares = {draft_id: self._share_of(hold) for draft_id, hold in holds.items()}

    def _share_of(self, hold):
        wanted = (hold.inside | hold.over) - self.held
        entries = [entry for entry in self.entries if entry.id in wanted]
        share = self._share(entries, hold.inside, with_over=bool(hold.over))
        self.room = None if self.room is None else self.room - share.minutes
        self.taken += share.minutes + share.over_minutes
        self.held |= wanted
        return share

    def _share(self, entries, inside, with_over=True):
        """``inside`` are the entries that may take room under the ceiling. The others are billed on top of it."""
        left, under, over = self.room, {}, {}
        for entry in entries:
            part = 0 if entry.id not in inside else entry.free if left is None else min(entry.free, left)
            left = None if left is None else left - part
            under[entry.id] = part
            over[entry.id] = entry.free - part if with_over else 0
        minutes, over_minutes = sum(under.values()), sum(over.values())
        return Share(
            inside=under,
            over=over,
            usual=self.sums.usual_for(minutes, after=self.taken),
            over_usual=self.sums.usual_for(over_minutes, after=self.taken + minutes),
        )

    def offer(self, until: date) -> Share:
        """What nobody took yet."""
        entries = [entry for entry in self.entries if entry.id not in self.held and entry.date <= until and entry.free]
        return self._share(entries, {entry.id for entry in entries})

    def waiting(self, until: date) -> int:
        return sum(entry.billed for entry in self.entries if not entry.is_approved and entry.date <= until)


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
    """What drafts took from these budget lines, in the order the drafts were made. Credit notes take nothing."""
    return list(
        InvoiceTime.objects.filter(
            service__in=service_ids, line__invoice__sent_at__isnull=True, line__invoice__kind=InvoiceKind.INVOICE
        )
        .select_related("line__invoice")
        .order_by("line__invoice__created_at", "line__invoice_id", "created_at", "id")
    )


class Work:
    """What there's to bill on one budget."""

    def __init__(self, budget, sums, pots, on_drafts, until):
        self.budget = budget
        self.sums = sums
        self.pots = pots
        # What drafts took of each fixed price, before their discounts
        self.on_drafts = on_drafts
        self.until = until

    @property
    def unpriced(self) -> list[LineSums]:
        """Lines that can't be billed, because nobody said what they cost."""
        return [line for line in self.sums.lines if is_billed(line) and not has_price(line)]

    def left(self, line) -> Decimal:
        """What's left of a fixed price once the drafts are sent."""
        return max(ZERO, line.to_invoice - self.on_drafts[line.line.id])


def is_billed(line) -> bool:
    return line.line.billing in (Billing.HOURS, Billing.FIXED)


def has_price(line) -> bool:
    return line.line.price is not None or client_price_of(line.line) is not None


def work_of(budgets, today, until) -> dict[UUID, Work]:
    """What there's to bill on each of these budgets. Takes as many queries for one as for all."""
    budgets = [budget for budget in budgets if budget.kind == BudgetKind.ONE_OFF]
    sums = budget_sums(budgets, today)
    lines = [line for found in sums.values() for line in found.lines if is_billed(line) and has_price(line)]
    holds, on_drafts = defaultdict(lambda: defaultdict(Hold)), defaultdict(lambda: ZERO)
    for row in draft_rows([line.line.id for line in lines]):
        if row.entry_id:
            hold = holds[row.service_id][row.line.invoice_id]
            (hold.over if row.line.is_over else hold.inside).add(row.entry_id)
        else:
            on_drafts[row.service_id] += row.usual
    entries = defaultdict(list)
    hours = [line.line.id for line in lines if line.line.billing == Billing.HOURS]
    for entry in find_entries(only_open=True, service__in=hours):
        entries[entry.service_id].append(entry)
    pots = defaultdict(list)
    for line in lines:
        if line.line.billing == Billing.HOURS:
            pots[line.budget.id].append(Pot(line, entries[line.line.id], holds[line.line.id]))
    return {budget.id: Work(budget, sums[budget.id], pots[budget.id], on_drafts, until) for budget in budgets}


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
        work = replace_until(work, choice.get("until"))
        claims = []
        for pot in work.pots:
            offer = pot.offer(work.until)
            entries = {entry.id: entry for entry in pot.entries}
            taken = [(entry_id, minutes) for entry_id, minutes in offer.inside.items() if minutes]
            amounts = split_amount(offer.usual, [minutes for _, minutes in taken], pot.sums.currency)
            claims += [
                Claim(pot.sums.line, entries[entry_id], minutes, usual)
                for (entry_id, minutes), usual in zip(taken, amounts)
            ]
        return claims

    def rest(self, work):
        return self.claim(work, {})


class FixedPrice(InvoiceSource):
    """A part of what was agreed: half of it, or an amount."""

    keys = ("part",)

    @staticmethod
    def lines(work):
        return [line for line in work.sums.lines if line.line.billing == Billing.FIXED and has_price(line)]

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


def replace_until(work, until):
    return Work(work.budget, work.sums, work.pots, work.on_drafts, until) if until else work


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
        work = replace_until(work, choice.get("until"))
        return [claim for source in sources() for claim in source.rest(work)]
    source = next(source for source in sources() if choice["key"] in source.keys)
    return source.claim(work, choice)
