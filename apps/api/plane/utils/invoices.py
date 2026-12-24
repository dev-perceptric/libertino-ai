# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Draft invoices: making them, changing them, and following the hours behind them.

A draft keeps which entries it has and what people typed. What those come to is worked out on each read, so hours
or a price that change show up right away, next to what they were. Nothing is stored by looking.

Everyone takes locks in the same order: the client, invoices, budgets, their lines, parts of payment plans, time
entries, tax rates and number series. Each kind goes by id.
"""

# Python imports
from collections import defaultdict
from collections.abc import Iterable
from dataclasses import dataclass, field, replace
from datetime import date, timedelta
from decimal import Decimal
from uuid import UUID

# Django imports
from django.db import transaction
from django.db.models import Q, Sum

# Third party imports
from rest_framework import status
from rest_framework.exceptions import APIException

# Module imports
from plane.db.models import (
    Budget,
    ClientCompany,
    Invoice,
    InvoiceKind,
    InvoiceLine,
    InvoiceTime,
    PartTold,
    PriceUnit,
    Service,
    TimeEntry,
)
from plane.utils.activity import Change, record_activity
from plane.utils.billing import billing_settings, rate_for
from plane.utils.budget import ZERO, decimals, round_money, unit_minutes
from plane.utils.budget_periods import day_name, period_name, today_in
from plane.utils.client_portal import person_name, visible_client_items
from plane.utils.invoice_sources import Claim, Entry, Ledger, Work, claims_of, entry_of
from plane.utils.invoice_sums import TaxTotal, credit_tax_totals, discounted, split_amount, tax_totals

GROUPS = ("line", "work_item", "person", "week", "total")
OTHER_WORK = "Other work"
NOTHING_TO_BILL = "There's nothing to bill here yet."
ONE_CLIENT = "Everything on an invoice has the same client and currency."
SIGNS = {"USD": "$", "EUR": "€", "GBP": "£", "JPY": "¥"}


class InvoiceRefusal(APIException):
    """Something about an invoice that can't be, in words for whoever asked."""

    status_code = status.HTTP_400_BAD_REQUEST

    def __init__(self, message, **extra):
        # Not through the base class, which turns numbers and booleans into text
        self.detail = {"error": message, **extra}


class InvoiceConflict(InvoiceRefusal):
    """Someone was first, or has to look before this can go on."""

    status_code = status.HTTP_409_CONFLICT

    def __init__(self, code, message, **extra):
        super().__init__(message, code=code, **extra)


class OverAgreed(InvoiceConflict):
    """More of a fixed price than was agreed. ``is_confirmed`` bills it anyway."""

    def __init__(self, over, currency):
        text = f"This is {money_words(over, currency)} more than you agreed. Bill it anyway?"
        super().__init__("over_agreed", text, over=str(round_money(over, currency)))


class PartDoesNotFit(InvoiceConflict):
    """A part of a payment plan that's more than what's left to invoice of its line."""

    def __init__(self, left, amount, currency):
        text = (
            f"There's {money_words(left, currency)} left to invoice on this line, and this part is "
            f"{money_words(amount, currency)}. Change the plan first."
        )
        super().__init__("does_not_fit", text, left=str(round_money(left, currency)))
        self.left = left


def money_words(amount, currency) -> str:
    """An amount in an English sentence: "$4,840.00", "CHF 4,840.00"."""
    sign = SIGNS.get(currency, f"{currency} ")
    return f"{'-' if amount < 0 else ''}{sign}{abs(amount):,.{decimals(currency)}f}"


@dataclass(frozen=True)
class Pick:
    """What someone wants to bill of one budget. For the ``choices``, see ``plane.utils.invoice_sources``."""

    budget: Budget
    choices: list[dict]
    group_by: str = "line"


@dataclass
class LiveRow:
    """An ``InvoiceTime`` with what it comes to now."""

    row: InvoiceTime
    minutes: int
    usual: Decimal
    # Empty for a part of a fixed price and for an expense
    entry: Entry | None = None
    # The hours were deleted, or are on another budget line now
    is_gone: bool = False


@dataclass
class LiveLine:
    line: InvoiceLine
    minutes: int
    quantity: Decimal | None
    price: Decimal | None
    usual: Decimal
    amount: Decimal
    # What it was when someone last looked, if that's something else
    changed: dict | None = None
    rows: list[LiveRow] = field(default_factory=list)
    # In place of a name the client may not read, see ``hide_names``
    new_text: str | None = None

    @property
    def text(self):
        return self.line.text if self.new_text is None else self.new_text

    @property
    def is_hours(self):
        return bool(self.line.group_by)

    @property
    def is_empty(self):
        """All its hours are gone. It isn't on the document anymore, and counts for nothing."""
        # A credit can give away money and no hours
        return self.is_hours and not self.minutes and not self.line.credits_line_id


@dataclass
class LiveDraft:
    lines: list[LiveLine]
    currency: str
    taxes: list[TaxTotal]
    # Of the budgets on it. Empty for what doesn't follow anything
    ledger: Ledger | None = None

    @property
    def subtotal(self):
        return sum((line.amount for line in self.lines), ZERO)

    @property
    def tax(self):
        return sum((tax.amount for tax in self.taxes), ZERO)

    @property
    def total(self):
        return self.subtotal + self.tax

    @property
    def has_changed(self):
        return any(line.changed for line in self.lines)

    @property
    def rates(self):
        """The tax rate of each line on the document, or None."""
        return [line.line.tax_rate for line in self.lines if not line.is_empty]


def is_fixed_in_place(invoice) -> bool:
    """Whether its lines are what's stored: a sent one, a credit note, or an invoice that replaces another."""
    return bool(invoice.sent_at or invoice.is_credit or invoice.replaces_id)


def stored_line(line, rows=()) -> LiveLine:
    price = None if line.is_custom else line.price
    return LiveLine(line, line.minutes, line.quantity, price, line.usual, line.amount, None, list(rows))


def follow(drafts: Iterable[Invoice]) -> dict[UUID, LiveDraft]:
    """What these invoices of one workspace come to now, by id.

    Takes six queries however many there are, four more with retainers, and never writes.
    """
    drafts = {draft.id: draft for draft in drafts}
    lines = defaultdict(list)
    for line in InvoiceLine.objects.filter(invoice__in=drafts).select_related("tax_rate"):
        line.invoice = drafts[line.invoice_id]
        lines[line.invoice_id].append(line)
    budget_ids = {
        line.budget_id
        for draft_id, own in lines.items()
        if not is_fixed_in_place(drafts[draft_id])
        for line in own
        if line.budget_id
    }
    ledger, rows = None, defaultdict(list)
    fixes = [draft_id for draft_id, draft in drafts.items() if draft.replaces_id and not draft.sent_at]
    for row in _rows_of(fixes):
        rows[row.line_id].append(row)
    if budget_ids:
        budgets = Budget.objects.filter(id__in=budget_ids).select_related("client__workspace")
        ledger = Ledger(budgets, today_in(next(iter(drafts.values())).workspace))
        for row in ledger.rows:
            rows[row.line_id].append(row)
    found, credit_taxes = {}, _credit_taxes(drafts, lines)
    for draft_id, draft in drafts.items():
        if draft_id in fixes:
            live = [_fix_line(line, rows[line.id], draft.currency) for line in lines[draft_id]]
        elif is_fixed_in_place(draft):
            live = [stored_line(line) for line in lines[draft_id]]
        else:
            shares = _Shares(ledger, draft)
            live = [_live_line(line, rows[line.id], shares) for line in lines[draft_id]]
        taxes = credit_taxes.get(draft_id) or tax_totals(_taxed(live), draft.currency)
        found[draft_id] = LiveDraft(live, draft.currency, taxes, None if is_fixed_in_place(draft) else ledger)
    return found


def _taxed(lines: Iterable[LiveLine]) -> list[tuple]:
    """What's on the document, so a rate of nothing else than empty lines isn't on it either."""
    return [(line.line.tax_rate, line.amount) for line in lines if not line.is_empty]


def _credit_taxes(drafts, lines) -> dict[UUID, list[TaxTotal]]:
    """The tax of draft credit notes. The one that completes a rate gives back what's left of it."""
    notes = {draft_id: draft for draft_id, draft in drafts.items() if draft.is_credit and not draft.sent_at}
    if not notes:
        return {}
    about = {note.credits_id for note in notes.values()}
    earlier = InvoiceLine.objects.filter(
        Q(invoice__in=about) | Q(invoice__credits__in=about, invoice__sent_at__isnull=False)
    )
    own, before = defaultdict(list), defaultdict(lambda: defaultdict(list))
    for line in earlier.select_related("tax_rate", "invoice").order_by("invoice__sent_at", "sort_order"):
        if line.invoice.is_credit:
            before[line.invoice.credits_id][line.invoice_id].append((line.tax_rate, -line.amount))
        else:
            own[line.invoice_id].append((line.tax_rate, line.amount))
    found = {}
    for note_id, note in notes.items():
        taxes, credited = tax_totals(own[note.credits_id], note.currency), []
        for rows in before[note.credits_id].values():
            credited += credit_tax_totals(rows, taxes, credited, note.currency)
        rows = [(line.tax_rate, -line.amount) for line in lines[note_id]]
        found[note_id] = [
            replace(tax, subtotal=-tax.subtotal, amount=-tax.amount)
            for tax in credit_tax_totals(rows, taxes, credited, note.currency)
        ]
    return found


def _rows_of(draft_ids) -> list[InvoiceTime]:
    if not draft_ids:
        return []
    rows = InvoiceTime.objects.filter(line__invoice__in=draft_ids).select_related("entry", "service__budget__workspace")
    # As on the budget: in order of date
    return list(rows.order_by("entry__date", "entry__created_at", "created_at", "id"))


def _fix_line(line, rows, currency) -> LiveLine:
    """A line of an invoice that replaces another. It has the hours and prices of that one, whatever changed since."""
    rows = [LiveRow(row, row.minutes, row.usual, entry_of(row)) for row in rows]
    if not line.group_by:
        return stored_line(line, rows)
    minutes, usual = sum(row.minutes for row in rows), sum((row.usual for row in rows), ZERO)
    prices = {(row.row.service_id, row.row.price) for row in rows}
    quantity, price = None, None
    if len(prices) == 1 and not line.is_custom:
        [(_, sold_for)] = prices
        quantity, price = _shown(minutes, rows[0].row.service, sold_for, currency)
    return LiveLine(line, minutes, quantity, price, usual, amount_of(line, minutes, usual, currency), None, rows)


def follow_one(invoice) -> LiveDraft:
    return follow([invoice])[invoice.id]


class _Shares:
    """What a draft gets of each budget line, by entry."""

    def __init__(self, ledger, draft):
        self.ledger = ledger
        self.draft = draft
        self.parts = {}

    def of(self, row, is_over) -> LiveRow:
        key = (row.service_id, row.line.month)
        pot = self.ledger.pots.get(key)
        entry = pot.entries.get(row.entry_id) if pot else None
        if entry is None:
            return LiveRow(row, 0, ZERO, is_gone=True)
        key = (*key, is_over)
        if key not in self.parts:
            self.parts[key] = pot.shares[self.draft.id].split(is_over, self.draft.currency)
        minutes, usual = self.parts[key].get(row.entry_id, (0, ZERO))
        return LiveRow(row, minutes, usual, entry)


def _live_line(line, rows, shares) -> LiveLine:
    currency = shares.draft.currency
    if not line.budget_id:
        return stored_line(line)
    if not line.group_by:
        return stored_line(line, [LiveRow(row, 0, row.usual) for row in rows])
    rows = [shares.of(row, line.is_over) for row in rows]
    minutes, usual = sum(row.minutes for row in rows), sum((row.usual for row in rows), ZERO)
    quantity, price = (None, None) if line.is_custom else _unit_price(rows, shares.ledger)
    live = LiveLine(line, minutes, quantity, price, usual, amount_of(line, minutes, usual, currency), None, rows)
    live.changed = _what_changed(live)
    return live


def amount_of(line, minutes, usual, currency) -> Decimal:
    """After the discount. A typed amount takes the place of what the hours come to, as long as there are any."""
    if line.group_by and not minutes:
        return ZERO
    return discounted(line.price if line.is_custom else usual, line.discount, currency)


def _unit_price(rows, ledger) -> tuple[Decimal | None, Decimal | None]:
    """How many units at what price, when all hours are of one budget line. The document only says both when they
    make the amount, so not for a price with parts of a cent."""
    keys = {(row.row.service_id, row.row.line.month) for row in rows if row.minutes}
    if len(keys) != 1:
        return None, None
    sums = ledger.lines[keys.pop()]
    return _shown(sum(row.minutes for row in rows), sums.line, sums.price, sums.currency)


def _shown(minutes, service, price, currency) -> tuple[Decimal | None, Decimal | None]:
    if round_money(price, currency) != price:
        return None, None
    quantity = Decimal(minutes) / unit_minutes(service.unit, service.budget)
    return quantity.quantize(Decimal("0.0001")), price


def _what_changed(live) -> dict | None:
    line = live.line
    minutes = line.minutes if line.minutes != live.minutes else None
    amount = line.amount if line.amount != live.amount else None
    if line.is_custom:
        return None if minutes is None else {"minutes_before": minutes, "price_before": None, "amount_before": amount}
    if minutes is None and line.price == live.price and line.usual == live.usual:
        return None
    return {
        "minutes_before": minutes,
        "price_before": line.price if line.price != live.price else None,
        "amount_before": amount,
    }


# Names


def hide_names(draft, live: LiveDraft) -> list[LiveLine]:
    """Take names off the lines that the client may not read anymore, and return those lines. Saves nothing.

    A work item can stop being shared, and an admin can switch off the names of people. What someone typed stays, and
    a credit note says what its invoice says.
    """
    if draft.is_credit or draft.sent_at:
        return []
    named = [
        line
        for line in live.lines
        if line.line.group_by in ("work_item", "person")
        and line.line.budget_id
        and not (line.line.is_text_typed or line.is_empty)
    ]
    if not named:
        return []
    issue_ids = {
        line.line.id: {row.entry and row.entry.issue_id for row in line.rows if not row.is_gone} for line in named
    }
    allowed = client_item_names(draft.client_id, set().union(*issue_ids.values()))
    names_people = billing_settings(draft.workspace).names_people
    found = []
    for live_line in named:
        line = live_line.line
        if line.group_by == "work_item":
            is_allowed, text = issue_ids[line.id] <= allowed.keys(), OTHER_WORK
        else:
            is_allowed, text = names_people, (line.service or line.budget).name
        if is_allowed:
            continue
        if line.month:
            text = f"{text}, {period_name(line.month, line.budget.every, with_year=True)}"
        if text != line.text:
            live_line.new_text = text
            found.append(live_line)
    return found


def save_names(draft, renamed: list[LiveLine], *, actor) -> None:
    """Keep what ``hide_names`` found. Whoever had the draft open has to look again."""
    changes = []
    for found in renamed:
        changes.append(Change("line_text", found.line.text, found.text))
        found.line.text = found.text
    InvoiceLine.objects.bulk_update([found.line for found in renamed], ["text"])
    draft.version += 1
    draft.save(disable_auto_set_user=actor is None)
    record_activity(draft, "updated", actor=actor, changes=changes)


# Saving


def save_live(live: LiveDraft, lines: Iterable[LiveLine] | None = None) -> None:
    """Keep what ``follow`` found, so it counts as seen. Hours that are gone leave the draft."""
    lines = live.lines if lines is None else list(lines)
    rows, gone = [], []
    for found in lines:
        line = found.line
        line.minutes, line.usual, line.amount = found.minutes, found.usual, found.amount
        if found.is_hours:
            line.quantity = found.quantity
            if not line.is_custom:
                line.price = found.price
        gone += [row.row.pk for row in found.rows if row.is_gone]
        found.rows = [row for row in found.rows if not row.is_gone]
        amounts = split_amount(found.amount, [row.usual for row in found.rows], live.currency)
        for row, amount in zip(found.rows, amounts):
            row.row.minutes, row.row.usual, row.row.amount = row.minutes, row.usual, amount
            rows.append(row.row)
    if gone:
        InvoiceTime.objects.filter(pk__in=gone).delete(soft=False)
    names = ["minutes", "quantity", "price", "usual", "amount", "discount", "is_custom", "is_over"]
    InvoiceLine.objects.bulk_update([found.line for found in lines], names)
    InvoiceTime.objects.bulk_update(rows, ["minutes", "usual", "amount"])


def share_amounts(lines: Iterable[InvoiceLine], currency) -> None:
    """Give each entry its part of what its line comes to, after a discount. Budgets read it there."""
    lines, rows = {line.id: line for line in lines}, defaultdict(list)
    for row in InvoiceTime.objects.filter(line__in=lines).order_by("created_at", "id"):
        rows[row.line_id].append(row)
    for line_id, own in rows.items():
        for row, amount in zip(own, split_amount(lines[line_id].amount, [row.usual for row in own], currency)):
            row.amount = amount
    InvoiceTime.objects.bulk_update([row for own in rows.values() for row in own], ["amount"])


def lock_budgets(budget_ids) -> dict[UUID, Budget]:
    """Hold these budgets and their lines, so nobody else bills or changes them until this is saved."""
    budgets = (
        Budget.objects.select_for_update(no_key=True, of=("self",))
        .filter(id__in=budget_ids)
        .select_related("client__workspace")
        .order_by("id")
    )
    found = {budget.id: budget for budget in budgets}
    lines = Service.objects.select_for_update(no_key=True, of=("self",)).filter(budget__in=found).order_by("id")
    # Reading them is what takes the locks
    list(lines.values_list("id", flat=True))
    return found


def lock_budgets_of(draft) -> dict[UUID, Budget]:
    return lock_budgets(draft.lines.filter(budget__isnull=False).values_list("budget_id", flat=True))


@transaction.atomic
def make_draft(client, currency, picks: list[Pick], *, by, until=None, is_confirmed=False, source="app") -> Invoice:
    """Make a draft with what was picked. Without picks it's empty, and people type the lines."""
    client = (
        ClientCompany.objects.select_for_update(no_key=True, of=("self",))
        .select_related("workspace", "tax_rate")
        .get(pk=client.pk)
    )
    if client.archived_at:
        raise InvoiceRefusal(f"{client.name} is archived. Restore the client first.", field="client_id")
    budgets = lock_budgets([pick.budget.id for pick in picks])
    owner = by or next((budget.owner for budget in budgets.values()), None)
    draft = Invoice(
        workspace=client.workspace,
        client=client,
        currency=currency,
        owner=owner,
        po_number=", ".join(dict.fromkeys(row.po_number for row in budgets.values() if row.po_number))[:100],
        note=billing_settings(client.workspace).note,
        created_by=by,
    )
    draft.save(disable_auto_set_user=True)
    if picks and not add_picks(draft, picks, budgets, until=until, is_confirmed=is_confirmed):
        raise InvoiceRefusal(NOTHING_TO_BILL)
    record_activity(draft, "created", actor=by, source=source)
    return draft


def add_picks(draft, picks, budgets, *, until=None, is_confirmed=False) -> list[InvoiceLine]:
    """Put what was picked on a draft, as new lines. ``budgets`` are the locked ones."""
    today = today_in(draft.workspace)
    for budget in budgets.values():
        if budget.client_id != draft.client_id or budget.currency != draft.currency:
            raise InvoiceRefusal(ONE_CLIENT, field="budgets")
    ledger = Ledger(budgets.values(), today)
    rate, made = rate_for(draft.client), []
    order = draft.lines.count()
    over, room = ZERO, {}
    for pick in picks:
        work = Work(budgets[pick.budget.id], ledger, until or today)
        claims = [claim for choice in pick.choices for claim in claims_of(work, choice)]
        for month in dict.fromkeys(claim.month for claim in claims):
            own = [claim for claim in claims if claim.month == month]
            hours = [claim for claim in own if claim.entry]
            groups = group_hours(hours, pick.group_by, draft, work.budget)
            parts = [claim for claim in own if not claim.entry and not claim.expense]
            past = []
            for claim in parts:
                key = (claim.service.id, month)
                left = room.get(key, work.left(ledger.lines[key]))
                past.append(max(ZERO, claim.usual - left))
                if past[-1] and claim.plan_part:
                    raise PartDoesNotFit(left, claim.usual, draft.currency)
                room[key] = max(ZERO, left - claim.usual)
            over += sum(past, ZERO)
            fixed = [(_part(claim), more > 0) for claim, more in zip(parts, past)]
            hours = [(group, False) for group in groups]
            # The hours past a fee go below it
            bought = [(_bought(claim, work.budget), False) for claim in own if claim.expense]
            for group, is_over in (fixed + hours if month else hours + fixed) + bought:
                made.append(_new_line(draft, group, rate, order + len(made), is_over=is_over))
    if over and not is_confirmed:
        raise OverAgreed(over, draft.currency)
    if made:
        # With the quantity and price of each, as a reader sees them
        live = follow_one(draft)
        new = {line.id for line in made}
        save_live(live, [line for line in live.lines if line.line.id in new])
    return made


@dataclass
class Group:
    """What makes one line of an invoice."""

    text: str
    budget: Budget
    # Empty: hours of more than one budget line, or an expense on none of them
    service: Service | None
    by: str
    parts: list[Claim]
    month: date | None = None


def _part(claim) -> Group:
    """A line for a part of a fixed price, or for the fee of a month."""
    service = claim.service
    text = claim.text or line_text(service)
    if claim.month:
        text = f"{service.name}, {_month_name(claim)}"
    return Group(text, service.budget, service, "", [claim], claim.month)


def _bought(claim, budget) -> Group:
    """A line for an expense. The day it was bought says more than the month it's in."""
    return Group(claim.expense.text, budget, claim.service, "", [claim], claim.month)


def _month_name(claim) -> str:
    return period_name(claim.month, claim.service.budget.every, with_year=True)


def group_hours(parts, by, draft, budget) -> list[Group]:
    """Put hours together the way people picked. They come in order of date for each budget line."""
    if by == "person" and not billing_settings(draft.workspace).names_people:
        text = "Names are switched off for invoices. An admin can change that in Billing."
        raise InvoiceRefusal(text, field="group_by")
    name_of = _names(parts, by, draft, budget)
    groups = defaultdict(list)
    for part in parts:
        groups[part.month, *name_of(part)].append(part)
    keys = list(groups)
    if by == "week":
        keys.sort(key=lambda key: key[1])
    elif by == "work_item":
        # What has no name goes last
        keys.sort(key=lambda key: key[2] == OTHER_WORK)
    found = []
    for key in keys:
        month, _, text = key
        services = {part.service.id: part.service for part in groups[key]}
        service = next(iter(services.values())) if len(services) == 1 else None
        if month and by != "week":
            extra = "extra hours, " if by in ("line", "total") else ""
            text = f"{text}, {extra}{_month_name(groups[key][0])}"
        found.append(Group(text, budget, service, by, groups[key], month))
    return found


def _names(parts, by, draft, budget):
    """How to tell the groups apart: a key, and the text on the invoice."""
    if by == "work_item":
        names = client_item_names(draft.client_id, {part.entry.issue_id for part in parts})
        return lambda part: (
            (part.entry.issue_id, names[part.entry.issue_id]) if part.entry.issue_id in names else (None, OTHER_WORK)
        )
    if by == "person":
        entries = TimeEntry.objects.filter(id__in=[part.entry.id for part in parts]).select_related("user")
        names = {entry.user_id: person_name(entry.user) for entry in entries}
        return lambda part: (part.entry.user_id, names[part.entry.user_id])
    if by == "week":
        return lambda part: _week(part.entry.date)
    if by == "total":
        return lambda part: (budget.id, budget.name)
    return lambda part: (part.service.id, part.service.name if part.month else line_text(part.service))


def _week(day):
    monday = day - timedelta(days=day.weekday())
    return monday, f"Week of {day_name(monday)}"


def line_text(service) -> str:
    return f"{service.name}\n{service.text}" if service.text else service.name


def client_item_names(client_id, issue_ids) -> dict[UUID, str]:
    """The names of these work items, as far as their client can open them."""
    items = visible_client_items([client_id]).filter(issue__in={pk for pk in issue_ids if pk})
    return {item.issue_id: item.issue.name for item in items}


def _new_line(draft, group, rate, order, is_over=False, discount=ZERO) -> InvoiceLine:
    usual = sum((part.usual for part in group.parts), ZERO)
    line = InvoiceLine.objects.create(
        invoice=draft,
        budget=group.budget,
        service=group.service,
        month=group.month,
        text=group.text,
        minutes=sum(part.minutes for part in group.parts),
        unit=_unit(group),
        discount=discount,
        tax_rate=rate,
        usual=usual,
        amount=discounted(usual, discount, draft.currency),
        is_over=is_over,
        group_by=group.by,
        sort_order=order,
    )
    InvoiceTime.objects.bulk_create(
        InvoiceTime(
            line=line,
            service=part.service,
            entry_id=part.entry.id if part.entry else None,
            expense=part.expense,
            minutes=part.minutes,
            usual=part.usual,
            price=part.price,
        )
        for part in group.parts
    )
    for part in group.parts:
        if part.plan_part:
            put_on_line(part.plan_part, line)
    return line


def put_on_line(part, line) -> None:
    """This part of a payment plan is on this invoice line now."""
    part.invoice_line, part.earlier_line, part.told = line, None, PartTold.BILLED
    part.save(update_fields=["invoice_line", "earlier_line", "told", "updated_at"], disable_auto_set_user=True)


def _unit(group):
    if not group.by:
        return ""
    return group.service.unit if group.service else PriceUnit.HOUR


def regroup(draft, budget, by, *, actor) -> None:
    """Make new lines of the hours of one budget. Texts and amounts that were typed go."""
    live = follow_one(draft)
    old = [
        found for found in live.lines if found.line.budget_id == budget.id and found.is_hours and not found.line.is_over
    ]
    if not old:
        raise InvoiceRefusal("There are no hours of this budget on it.", field="budget_id")
    services = {row.row.service_id: row.row.service for found in old for row in found.rows}
    if live.ledger:
        # With their budget, client and workspace
        services = {service_id: line.line for (service_id, _), line in live.ledger.lines.items()}
    order = list(live.ledger.lines) if live.ledger else [(key, month) for month in _months(old) for key in services]
    parts = [
        Claim(services[row.row.service_id], row.entry, row.minutes, row.usual, found.line.month, row.row.price)
        for found in old
        for row in found.rows
        if not row.is_gone and row.entry
    ]
    parts.sort(
        key=lambda part: (
            order.index((part.service.id, part.month)),
            part.entry.date,
            part.entry.created_at,
            part.entry.id,
        )
    )
    discounts, rates = {found.line.discount for found in old}, {found.line.tax_rate for found in old}
    discount = discounts.pop() if len(discounts) == 1 else ZERO
    rate = rates.pop() if len(rates) == 1 else rate_for(draft.client)
    before = old[0].line.group_by
    groups = group_hours(parts, by, draft, budget)
    gone = {found.line.id for found in old}
    position = next(index for index, found in enumerate(live.lines) if found.line.id in gone)
    InvoiceLine.objects.filter(id__in=gone).delete(soft=False)
    made = [_new_line(draft, group, rate, 0, discount=discount) for group in groups]
    kept = [found.line for found in live.lines if found.line.id not in gone]
    put_in_order([*kept[:position], *made, *kept[position:]])
    live = follow_one(draft)
    new = {line.id for line in made}
    save_live(live, [found for found in live.lines if found.line.id in new])
    record_activity(draft, "updated", actor=actor, changes=[Change("group_by", before, by)] if before != by else [])


def _months(lines):
    return sorted({found.line.month for found in lines}, key=lambda month: month or date.min)


def put_in_order(lines) -> None:
    for position, line in enumerate(lines):
        line.sort_order = position
    InvoiceLine.objects.bulk_update(lines, ["sort_order"])


def bill_over(draft, service, *, actor) -> None:
    """Bill the hours past the ceiling of this line too. More of them later go on the same line."""
    live = follow_one(draft)
    pot = live.ledger.pots.get((service.id, None)) if live.ledger else None
    minutes = pot.unbilled(draft.id, today_in(draft.workspace)) if pot else {}
    if not minutes:
        raise InvoiceRefusal("There are no hours over what was agreed.", field="service_id")
    line = next((row.line for row in live.lines if row.line.is_over and row.line.service_id == service.id), None)
    if line is None or line.is_custom:
        own = next((row.line for row in live.lines if row.line.budget_id == service.budget_id), None)
        rate = own.tax_rate if own else rate_for(draft.client)
        discount = own.discount if own else ZERO
        group = Group(f"{service.name}, extra hours", service.budget, service, "line", [])
        line = _new_line(draft, group, rate, len(live.lines), is_over=True, discount=discount)
    InvoiceTime.objects.bulk_create(
        InvoiceTime(line=line, service=service, entry_id=entry_id, minutes=part) for entry_id, part in minutes.items()
    )
    live = follow_one(draft)
    save_live(live, [found for found in live.lines if found.line.id == line.id])
    change = Change("line_added", None, line.text)
    record_activity(draft, "updated", actor=actor, changes=[change])


def fixed_left(draft, line) -> Decimal:
    """What this line of a draft can bill of a fixed price before it goes past what was agreed."""
    budgets = Budget.objects.filter(pk=line.budget_id).select_related("client__workspace")
    ledger = Ledger(budgets, today_in(draft.workspace))
    key = (line.service_id, line.month)
    left = ledger.left(ledger.lines[key])
    if not draft.replaces_id:
        return max(ZERO, left + line.usual)
    # The old one gives back what it took. This draft isn't among the ones that hold something
    others = InvoiceTime.objects.filter(line__invoice=draft, service=line.service_id, line__month=line.month)
    here = others.exclude(line=line).aggregate(Sum("usual"))["usual__sum"] or ZERO
    return max(ZERO, left + freed_by(draft)[key] - here)


def freed_by(draft) -> dict[tuple, Decimal]:
    """What the invoice that this draft replaces took of each fixed price and fee."""
    rows = InvoiceTime.objects.filter(line__invoice=draft.replaces_id, line__group_by="").order_by()
    freed = defaultdict(lambda: ZERO)
    for service_id, month, usual in rows.values_list("service_id", "line__month").annotate(Sum("usual")):
        freed[service_id, month] = usual
    return freed


def can_take_budgets(draft) -> bool:
    """An invoice that replaces another, and a credit note, have what's on the one they're about."""
    return draft.kind == InvoiceKind.INVOICE and not draft.replaces_id
