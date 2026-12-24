# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Sending an invoice: it gets its number, and from then on nothing on it changes.

Everything between the locks and the commit is sums and saves. The PDF is made and mailed afterwards, see
``plane.bgtasks.invoice_task``, so a slow mail server never holds anybody's invoice.
"""

# Python imports
import re
import secrets
from collections import defaultdict
from dataclasses import asdict, dataclass
from datetime import date, timedelta
from decimal import Decimal

# Django imports
from django.db import transaction
from django.utils import timezone

# Module imports
from plane.bgtasks.invoice_task import TEMPLATE, deliver_invoice
from plane.db.models import (
    Budget,
    ClientCompany,
    ClientContact,
    Invoice,
    InvoiceEmail,
    InvoiceKind,
    InvoiceLine,
    InvoiceState,
    InvoiceTime,
    PaymentKind,
    TaxRate,
    TimeEntry,
)
from plane.utils.activity import Change, record_activity
from plane.utils.billing import billing_settings, missing_for
from plane.utils.budget import ZERO, decimals, round_money
from plane.utils.budget_limits import budget_changed
from plane.utils.budget_periods import day_name, today_in
from plane.utils.client_portal import person_name
from plane.utils.documents import DocumentError, UnsupportedLetters, render_pdf
from plane.utils.invoice_content import credit_for, draft_content, frozen_content
from plane.utils.invoice_credits import pair_of
from plane.utils.invoice_sources import Ledger
from plane.utils.invoices import (
    InvoiceConflict,
    InvoiceRefusal,
    LiveDraft,
    OverAgreed,
    follow_one,
    freed_by,
    hide_names,
    lock_budgets,
    money_words,
    save_live,
    save_names,
)
from plane.utils.numbers import lock_series, next_number
from plane.utils.payments import add_payment, promise_refund, rebalance, settle, settled, use_credit
from plane.utils.reminders import plan_reminders

CHANGED = "Someone changed this draft while you were working. Here's the newest version."
NAME_GONE = "A name on it isn't for this client anymore"
NAMES_CHANGED = f"{NAME_GONE}, so we changed that line. Check it, and send it again."
MOST_RECIPIENTS = 10


@dataclass(frozen=True)
class Recipient:
    email: str
    name: str = ""
    # Of a contact. Empty for an address that was typed
    contact_id: str = ""
    handles_invoices: bool = False


@dataclass(frozen=True)
class Plan:
    """What someone chose in the Send window."""

    version: int
    total: Decimal
    # "email", or "self" for who sends it themselves
    how: str
    recipients: tuple[Recipient, ...] = ()
    message: str = ""
    on: date | None = None
    due_date: date | None = None
    # More of a fixed price than was agreed is fine
    is_confirmed: bool = False
    # What was paid too much, once something is credited: "refund" or "credit"
    money_over: str | None = None


def send(
    invoice_id,
    *,
    by,
    version,
    total,
    how,
    recipients=(),
    message="",
    on=None,
    due_date=None,
    is_confirmed=False,
    money_over=None,
) -> Invoice:
    """Send a draft. ``version`` and ``total`` are what the sender saw. Without ``by`` it goes out by itself."""
    plan = Plan(version, total, how, tuple(recipients), message.strip(), on, due_date, is_confirmed, money_over)
    check_letters(invoice_id)
    with transaction.atomic():
        held = hold(invoice_id)
        draft = held.draft
        if draft.state == InvoiceState.SCHEDULED:
            raise InvoiceConflict("scheduled", f"This goes out by itself on {day_name(draft.send_on)}.")
        if draft.is_credit and held.pair:
            text = "This goes out together with the new invoice. Send that one."
            raise InvoiceConflict("goes_together", text, id=str(held.pair.id))
        if not _took_names_off(draft, by):
            live = _checked(draft, plan, today_in(draft.workspace))
            return _send(held, live, plan, by)
    # The new texts are saved by now
    raise InvoiceConflict("changed", NAMES_CHANGED, about="names")


def check_letters(invoice_id) -> None:
    """Find letters the PDF can't show before there's a number. That takes seconds, so nothing is locked yet."""
    draft = _with_related(Invoice.objects).filter(pk=invoice_id, sent_at__isnull=True).first()
    if draft is None:
        return
    live = follow_one(draft)
    hide_names(draft, live)
    content = draft_content(draft, live)
    try:
        render_pdf(draft.workspace, TEMPLATE, content, language=content["language"])
    except UnsupportedLetters as error:
        raise InvoiceRefusal(str(error))
    except DocumentError:
        # Nobody can tell just now. The invoice goes out, and its PDF is tried again after that
        pass


def _with_related(invoices):
    return invoices.select_related("workspace", "client__workspace", "client__tax_rate", "owner", "credits", "replaces")


@dataclass
class Held:
    """A draft that nobody else can change until this is saved, with the ones it belongs to."""

    draft: Invoice
    # Of a fix: the other draft, which goes out together with this one
    pair: Invoice | None = None

    @property
    def about(self) -> Invoice | None:
        """The sent invoice that this credits or replaces."""
        return self.draft.credits or self.draft.replaces


def hold(invoice_id) -> Held:
    """Lock a draft with everything it's made from, in the order everyone takes them."""
    client_id = Invoice.objects.values_list("client_id", flat=True).get(pk=invoice_id)
    ClientCompany.objects.select_for_update(no_key=True, of=("self",)).get(pk=client_id)
    draft = Invoice.objects.get(pk=invoice_id)
    pair = pair_of(draft)
    ids = {draft.id, draft.credits_id, draft.replaces_id, pair.id if pair else None} - {None}
    rows = _with_related(Invoice.objects.select_for_update(no_key=True, of=("self",))).filter(id__in=ids)
    rows = {row.id: row for row in rows.order_by("id")}
    if draft.id not in rows:
        raise Invoice.DoesNotExist
    held = Held(rows[draft.id], rows.get(pair.id) if pair else None)
    for row in rows.values():
        # The same object everywhere, so what's saved on one shows on the other
        row.credits, row.replaces = rows.get(row.credits_id, row.credits), rows.get(row.replaces_id, row.replaces)
    draft = held.draft
    if draft.sent_at:
        who = person_name(draft.sent_by) if draft.sent_by else ""
        raise InvoiceConflict("sent", f"{who} already sent this." if who else "This went out already.")
    lines = InvoiceLine.objects.filter(invoice__in=[row for row in (draft, held.pair) if row])
    times = InvoiceTime.objects.filter(line__in=lines)
    lock_budgets(set(lines.filter(budget__isnull=False).values_list("budget_id", flat=True)))
    entries = TimeEntry.objects.filter(id__in=times.filter(entry__isnull=False).values("entry_id"))
    rates = TaxRate.objects.filter(id__in=lines.filter(tax_rate__isnull=False).values("tax_rate_id"))
    for found in (entries, rates):
        list(found.select_for_update(no_key=True, of=("self",)).order_by("id").values_list("id", flat=True))
    return held


# Before it goes


def _took_names_off(draft, by) -> bool:
    """Whether there was a name on it that the client may not read anymore. It's saved without."""
    renamed = hide_names(draft, follow_one(draft))
    if renamed:
        save_names(draft, renamed, actor=by)
    return bool(renamed)


def _checked(draft, plan, today) -> LiveDraft:
    """What it comes to now, or why it can't go out."""
    live = follow_one(draft)
    if draft.version != plan.version:
        raise InvoiceConflict("changed", CHANGED)
    if live.total != plan.total:
        total = money_words(live.total, draft.currency)
        text = f"The total is now {total}, because hours changed. Check it, and send it again."
        raise InvoiceConflict("changed", text)
    settings = billing_settings(draft.workspace)
    missing = what_is_missing(draft, live, settings, has_recipient=plan.how == "self" or bool(plan.recipients))
    if missing:
        raise InvoiceConflict("missing", "Something's still missing. Fill it in, and send it again.", missing=missing)
    check_message(plan.message, settings.bank)
    if not plan.is_confirmed:
        check_agreed(draft, live)
    sent_on = plan.on or draft.date or today
    due_date = plan.due_date or draft.due_date
    if due_date and due_date < sent_on:
        raise InvoiceRefusal("It can't be due before its own date.", field="due_date")
    return live


def what_is_missing(draft, live, settings, has_recipient=None) -> list[dict]:
    """``has_recipient`` None: whether the client has someone who handles invoices."""
    missing = missing_for(draft.client, settings, live.rates, with_recipient=has_recipient is None)
    if has_recipient is False:
        missing.append({"key": "recipient", "url": None})
    if all(line.is_empty for line in live.lines):
        missing.append({"key": "lines", "url": None})
    return missing


def _only_characters(text) -> str:
    return re.sub(r"[^A-Z0-9]", "", text.upper())


def check_message(message, bank) -> None:
    """Keep the bank account out of an email, however it's spaced."""
    written = _only_characters(message)
    iban = _only_characters(bank.get("iban", ""))
    # Also the account inside the IBAN, without its country and check digits
    numbers = [iban, iban[4:], iban[8:], _only_characters(bank.get("account_number", ""))]
    if any(len(number) >= 5 and number in written for number in numbers):
        text = "Leave your bank details out of the message. They're on the invoice, so a fake email is easier to spot."
        raise InvoiceRefusal(text, field="message")


def check_agreed(draft, live) -> None:
    """Another invoice may have gone out since, with a part of the same fixed price."""
    here, confirmed, budget_ids = defaultdict(lambda: ZERO), set(), set()
    for line in live.lines:
        for row in line.rows if line.line.budget_id and not line.is_hours else ():
            key = (row.row.service_id, line.line.month)
            here[key] += row.usual
            budget_ids.add(line.line.budget_id)
            if line.line.is_over:
                confirmed.add(key)
    if not here:
        return
    ledger, freed = live.ledger, {}
    if draft.replaces_id:
        budgets = Budget.objects.filter(id__in=budget_ids).select_related("client__workspace")
        ledger, freed = Ledger(budgets, today_in(draft.workspace)), freed_by(draft)
    if ledger is None:
        return
    over = ZERO
    for key, usual in here.items():
        sums = ledger.lines.get(key)
        if sums and key not in confirmed:
            left = sums.fee_left if key[1] else sums.to_invoice
            over += max(ZERO, usual - left - freed.get(key, ZERO))
    if over:
        raise OverAgreed(over, draft.currency)


# Going


def _send(held, live, plan, by) -> Invoice:
    """The caller holds the draft, and checked it."""
    draft, settings = held.draft, billing_settings(held.draft.workspace)
    sent_on = plan.on or draft.date or today_in(draft.workspace)
    if not draft.is_credit:
        draft.due_date = plan.due_date or draft.due_date or _due(draft.client, settings, sent_on)
    # The credit note goes first, so the new invoice comes after it
    going = [(held.pair, follow_one(held.pair))] if held.pair else []
    going.append((draft, live))
    for _, found in going:
        _freeze_lines(found)
    InvoiceEmail.objects.bulk_create(
        InvoiceEmail(invoice=draft, email=row.email, name=row.name, message=plan.message)
        for row in (plan.recipients if plan.how == "email" else ())
    )
    # As late as it can be: whoever sends another invoice waits for its number until this is saved
    if held.pair:
        lock_series(draft.workspace, *(row.kind for row, _ in going))
    for row, found in going:
        row.date = sent_on
        row.number = next_number(draft.workspace, row.kind, on=sent_on)
        # The client is locked, so nobody uses this credit in between
        credit = credit_for(row, found.total)
        used = credit or _taken_over(held, row, found.total)
        row.content = frozen_content(row, found, row.number, row.date, row.due_date, settings, used)
        _save_sent(row, found, by)
        if credit:
            use_credit(row, credit, by=by)
            rebalance(row)
    _move_money(held, plan, by)
    plan_reminders(draft)
    budget_changed(*{line.line.budget_id for _, found in going for line in found.lines})
    transaction.on_commit(lambda: deliver_invoice.delay(str(draft.id)), robust=True)
    return draft


def _taken_over(held, row, total) -> Decimal:
    """What was paid on the invoice that this one takes the place of, up to its own ``total``. The credit note went
    before it."""
    if row.is_credit or not row.replaces_id:
        return ZERO
    return min(settled([held.about])[held.about.id].money_over, total)


def _move_money(held, plan, by) -> None:
    """What was paid too much once an invoice is credited: back to the client, or kept for another invoice."""
    draft, about = held.draft, held.about
    if about is None:
        return
    credit = draft if draft.is_credit else held.pair
    over, today = settle(about).money_over, today_in(draft.workspace)
    record_activity(about, "credited", actor=by, changes=[Change("credit_note", None, credit.number)])
    # The invoice that takes its place uses it first
    used = _taken_over(held, draft, draft.total)
    left = over - used
    if left and plan.money_over is None:
        amount = money_words(left, draft.currency)
        text = f"{draft.client.name} paid {amount} too much then. Send it back, or keep it for a next invoice?"
        raise InvoiceConflict("money_over", text, amount=str(round_money(left, draft.currency)))
    kept = used + (left if plan.money_over == "credit" else ZERO)
    if kept:
        add_payment(about, kind=PaymentKind.MOVED_TO_CREDIT, amount=kept, date=today, by=by)
    if over - kept:
        promise_refund(about, over - kept, by=by)
    if used:
        add_payment(draft, kind=PaymentKind.CREDIT_USED, amount=used, date=today, by=by)
    for invoice in (about, draft):
        if not invoice.is_credit:
            rebalance(invoice)


def _due(client, settings, sent_on) -> date:
    days = client.payment_days if client.payment_days is not None else settings.payment_days
    return sent_on + timedelta(days=days or 0)


def _freeze_lines(live) -> None:
    """Keep what each line takes, at the price it has today."""
    empty = [line for line in live.lines if line.is_empty]
    live.lines = [line for line in live.lines if not line.is_empty]
    if empty:
        InvoiceLine.objects.filter(id__in=[line.line.id for line in empty]).delete(soft=False)
    save_live(live)
    priced = []
    for line in live.lines:
        # Someone typed the amount, so there's no price to show
        if line.is_hours and line.line.is_custom:
            line.line.price = None
        for row in line.rows if line.is_hours else ():
            if row.row.price is None:
                row.row.price = live.ledger.lines[row.row.service_id, line.line.month].price
                priced.append(row.row)
    InvoiceTime.objects.bulk_update(priced, ["price"])
    InvoiceLine.objects.bulk_update([line.line for line in live.lines], ["price"])


def new_token() -> str:
    """Whoever has it opens the invoice, so nobody can guess it."""
    return secrets.token_urlsafe(32)


def _save_sent(draft, live, by) -> None:
    draft.subtotal, draft.tax, draft.total = live.subtotal, live.tax, live.total
    draft.link_token = new_token()
    draft.send_on, draft.send_plan = None, {}
    draft.sent_by, draft.sent_at = by, timezone.now()
    draft.state = InvoiceState.SENT
    draft.version += 1
    draft.save(disable_auto_set_user=by is None)
    if draft.kind == InvoiceKind.INVOICE:
        settle(draft)
    record_activity(draft, "sent", actor=by, changes=[Change("number", None, draft.number)])


# On another day


def _snapshot(live) -> list:
    """What the sender saw of each line."""
    return [
        [str(line.line.id), line.minutes, str(line.price) if line.price is not None else None, str(line.usual)]
        for line in live.lines
        if not line.is_empty
    ]


def _looks_the_same(before, now, currency) -> bool:
    """Whether the hours and prices are still what the sender saw. A cent from rounding isn't a change."""
    cent = Decimal(1).scaleb(-decimals(currency))
    return len(before) == len(now) and all(
        old[:3] == new[:3] and abs(Decimal(old[3]) - Decimal(new[3])) <= cent for old, new in zip(before, now)
    )


def schedule(
    invoice_id, *, by, send_on, version, total, how, recipients=(), message="", due_date=None, is_confirmed=False
):
    """Let a draft go out by itself, in the morning of a day that's still to come."""
    plan = Plan(version, total, how, tuple(recipients), message.strip(), send_on, due_date, is_confirmed)
    check_letters(invoice_id)
    with transaction.atomic():
        draft = hold(invoice_id).draft
        if draft.state == InvoiceState.SCHEDULED:
            raise InvoiceConflict("scheduled", f"This goes out by itself on {day_name(draft.send_on)}.")
        if send_on <= today_in(draft.workspace):
            raise InvoiceRefusal("Pick a day that's still to come.", field="send_on")
        if draft.is_credit or draft.replaces_id:
            raise InvoiceRefusal("This one goes out right away. Leave the day empty.", field="send_on")
        if not _took_names_off(draft, by):
            _plan(draft, plan, by)
            return draft
    raise InvoiceConflict("changed", NAMES_CHANGED, about="names")


def _plan(draft, plan, by) -> None:
    live = _checked(draft, plan, today_in(draft.workspace))
    # The document has the hours and prices of today, so they count as seen
    save_live(live)
    draft.state, draft.send_on = InvoiceState.SCHEDULED, plan.on
    draft.send_plan = {
        "how": plan.how,
        "recipients": [asdict(row) for row in plan.recipients],
        "message": plan.message,
        "due_date": plan.due_date.isoformat() if plan.due_date else None,
        "is_confirmed": plan.is_confirmed,
        "by": str(by.id) if by else None,
        "lines": _snapshot(live),
    }
    draft.version += 1
    draft.save()
    record_activity(draft, "scheduled", actor=by, changes=[Change("send_on", None, plan.on)])


def _who_stopped(client, recipients) -> str | None:
    """The first contact who shouldn't get this anymore: they're gone, or have another address, or someone else
    handles the invoices since."""
    ids = [row.contact_id for row in recipients if row.contact_id]
    contacts = {str(contact.id): contact for contact in ClientContact.objects.filter(company=client, id__in=ids)}
    for row in recipients:
        contact = contacts.get(row.contact_id)
        is_same = contact and contact.email == row.email and (contact.handles_invoices or not row.handles_invoices)
        if row.contact_id and not is_same:
            return row.name or row.email
    return None


def unschedule(invoice_id, *, by) -> Invoice:
    """Make it a draft again."""
    with transaction.atomic():
        draft = hold(invoice_id).draft
        if draft.state == InvoiceState.SCHEDULED:
            _back_to_draft(draft, by)
    return draft


def _back_to_draft(draft, by):
    before = draft.send_on
    draft.state, draft.send_on, draft.send_plan = InvoiceState.DRAFT, None, {}
    draft.version += 1
    draft.save(disable_auto_set_user=by is None)
    record_activity(draft, "updated", actor=by, changes=[Change("send_on", before, None)])


@transaction.atomic
def send_planned(invoice_id) -> tuple[Invoice, str] | None:
    """Send one that was planned for today. When something changed since, it's a draft again.

    Returns that draft and why, in words for its owner, or None when it went out.
    """
    held = hold(invoice_id)
    draft = held.draft
    if draft.state != InvoiceState.SCHEDULED:
        return None
    today, planned = today_in(draft.workspace), draft.send_plan
    recipients = tuple(Recipient(**row) for row in planned["recipients"])
    live, reason = follow_one(draft), None
    if today - draft.send_on > timedelta(days=2):
        reason = "It's more than two days late"
    elif not _looks_the_same(planned["lines"], _snapshot(live), draft.currency):
        reason = f"The hours or prices on {draft.client.name}'s invoice changed"
    elif _took_names_off(draft, None):
        reason = NAME_GONE
    elif name := _who_stopped(draft.client, recipients):
        reason = f"{name} doesn't get {draft.client.name}'s invoices anymore"
    due_date = date.fromisoformat(planned["due_date"]) if planned["due_date"] else None
    plan = Plan(
        *(draft.version, live.total, planned["how"], recipients, planned["message"], draft.send_on, due_date),
        is_confirmed=planned["is_confirmed"],
    )
    if reason is None:
        try:
            live = _checked(draft, plan, today)
        except InvoiceConflict as conflict:
            reason = "Something's still missing on it" if conflict.detail["code"] == "missing" else None
            reason = reason or "It bills more than you agreed"
        except InvoiceRefusal as refusal:
            reason = refusal.detail["error"].rstrip(".")
    if reason:
        _back_to_draft(draft, None)
        return draft, reason
    _send(held, live, plan, None)
    return None
