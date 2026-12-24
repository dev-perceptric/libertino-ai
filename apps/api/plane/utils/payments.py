# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""The money that came in for invoices, what's still to pay, and the credit a client keeps.

Every ``Payment`` is written here or in ``plane.utils.online_payments``. Whoever changes something holds
``money_lock``, so two payments at once are both counted. Afterwards ``rebalance`` puts everything right: an invoice is
never below zero, and neither is the credit of a client. What's paid too much becomes credit right away.
"""

# Python imports
from collections import defaultdict
from contextlib import contextmanager
from datetime import timedelta
from decimal import Decimal
from uuid import UUID, uuid4

# Django imports
from django.db import connection, transaction
from django.db.models import Q, Sum
from django.utils import timezone

# Module imports
from plane.db.models import (
    AccountState,
    ClientCompany,
    Invoice,
    InvoiceKind,
    InvoiceState,
    PageState,
    Payment,
    PaymentAccount,
    PaymentHow,
    PaymentKind,
    PaymentPage,
    PaymentState,
    RecordActivity,
    RefundAnswer,
    RemindersPaused,
)
from plane.utils.activity import Change, changes_between, record_activity
from plane.utils.budget import ZERO, decimals, round_money
from plane.utils.budget_periods import today_in
from plane.utils.client_portal import person_name
from plane.utils.invoice_sums import Settled
from plane.utils.invoices import InvoiceRefusal, money_words

# What brings an invoice closer to paid
COMES_IN = (PaymentKind.PAYMENT, PaymentKind.CREDIT_USED, PaymentKind.WRITTEN_OFF)
# What people type. The rest follows from it
TYPED = (PaymentKind.PAYMENT, PaymentKind.REFUND, PaymentKind.WRITTEN_OFF)
ONLINE = (PaymentHow.CARD, PaymentHow.BANK_DEBIT)
FROM_STRIPE = "This payment came through Stripe. Refund it there, and it shows up here."
FOLLOWS = "This follows from the payments. Change the payment it came from."
NOT_ASKED = "This is the money of a credit note, so there's nothing to answer."
SAY_WHY = "Say why you're writing this off."
DISPUTES = ("dp_", "du_")
PAGE_IS_OPEN = (PageState.STARTING, PageState.OPEN)


def settled(invoices) -> dict[UUID, Settled]:
    """Where each of these sent invoices stands. Takes two queries."""
    invoices = {invoice.id: invoice for invoice in invoices}
    credited = dict(
        Invoice.objects.filter(credits__in=invoices, kind=InvoiceKind.CREDIT_NOTE, sent_at__isnull=False)
        .order_by()
        .values_list("credits_id")
        .annotate(Sum("total"))
    )
    amounts = defaultdict(dict)
    payments = Payment.objects.filter(invoice__in=invoices, state=PaymentState.DONE)
    for invoice_id, kind, amount in payments.order_by().values_list("invoice_id", "kind").annotate(Sum("amount")):
        amounts[invoice_id][kind] = amount
    return {
        # The total of a credit note is below zero
        invoice_id: Settled(invoice.total, -credited.get(invoice_id, ZERO), amounts[invoice_id])
        for invoice_id, invoice in invoices.items()
    }


def settle(invoice) -> Settled:
    """Work out where a sent invoice stands, and keep it on the invoice. The caller holds the lock on it."""
    found = settled([invoice])[invoice.id]
    if invoice.state != found.state:
        invoice.state = found.state
        invoice.save(update_fields=["state", "updated_at"])
    return found


def add_payment(
    invoice, *, kind, amount: Decimal, date, by, how="", note="", state=PaymentState.DONE, **more
) -> Payment:
    """The caller holds the lock on the invoice. Without ``by`` it came in by itself."""
    payment = Payment(
        workspace_id=invoice.workspace_id,
        invoice=invoice,
        kind=kind,
        amount=amount,
        date=date,
        how=how,
        note=note,
        state=state,
        created_by=by,
        **more,
    )
    payment.save(disable_auto_set_user=True)
    settle(invoice)
    return payment


def client_credit(client_ids) -> dict[tuple[UUID, str], Decimal]:
    """What each client can still use for a next invoice, by client and currency. Takes one query."""
    credit = defaultdict(lambda: ZERO)
    payments = Payment.objects.filter(
        invoice__client__in=client_ids,
        kind__in=(PaymentKind.MOVED_TO_CREDIT, PaymentKind.CREDIT_USED),
        state=PaymentState.DONE,
    )
    rows = payments.order_by().values_list("invoice__client_id", "invoice__currency", "kind").annotate(Sum("amount"))
    for client_id, currency, kind, amount in rows:
        credit[client_id, currency] += amount if kind == PaymentKind.MOVED_TO_CREDIT else -amount
    return {key: amount for key, amount in credit.items() if amount}


def credit_of(client_id, currency) -> Decimal:
    return client_credit([client_id]).get((client_id, currency), ZERO)


def left_to_pay(invoice) -> Decimal:
    return settled([invoice])[invoice.id].still_to_pay


# Changing it


@contextmanager
def money_lock(client_id):
    """Nobody else changes money of this client until this is saved. Sending an invoice waits for it too."""
    with transaction.atomic():
        ClientCompany.objects.select_for_update(no_key=True, of=("self",)).get(pk=client_id)
        yield


def _read_again(invoice) -> None:
    """What's kept on the invoice may have changed since the caller read it."""
    rows = Invoice.objects.select_for_update(no_key=True)
    invoice.refresh_from_db(fields=["state", "paid_on", "reminders_paused"], from_queryset=rows)


def _done(invoice, *kinds):
    return Payment.objects.filter(invoice=invoice, state=PaymentState.DONE, kind__in=kinds)


def rebalance(invoice, *, take_back=False) -> Settled:
    """Put a sent invoice right after its money changed. The caller holds ``money_lock``.

    With ``take_back`` a payment got smaller, so credit that came from this invoice and isn't used yet pays for it.
    """
    _read_again(invoice)
    was_paid, found = invoice.paid_on is not None, settle(invoice)
    if found.money_over:
        today = today_in(invoice.workspace)
        add_payment(invoice, kind=PaymentKind.MOVED_TO_CREDIT, amount=found.money_over, date=today, by=None)
        found = settled([invoice])[invoice.id]
    elif take_back and found.still_to_pay:
        _take_back(invoice, found.still_to_pay)
        found = settle(invoice)
    if not found.still_to_pay:
        _unanswered(invoice).update(answer=RefundAnswer.CREDIT, answered_at=timezone.now(), updated_at=timezone.now())
    _keep(invoice, found)
    # A page for more than what's left would take too much
    pages = PaymentPage.objects.filter(invoice=invoice, state__in=PAGE_IS_OPEN, amount__gt=found.still_to_pay)
    close_pages(list(pages))
    if invoice.paid_on and not was_paid:
        _turned_paid(invoice)
    return found


def close_pages(pages) -> None:
    """Nobody can pay on these pages anymore. Stripe hears it once this is saved."""
    from plane.bgtasks.stripe_task import close_page

    for page in pages:
        page.state = PageState.CLOSED
        page.save(update_fields=["state", "updated_at"])
        if page.stripe_session:
            page_id = str(page.id)
            transaction.on_commit(lambda page_id=page_id: close_page.delay(page_id), robust=True)


def _take_back(invoice, left) -> None:
    credit = credit_of(invoice.client_id, invoice.currency)
    for row in _done(invoice, PaymentKind.MOVED_TO_CREDIT).order_by("-created_at", "-id"):
        amount = min(row.amount, left, credit)
        if amount <= 0:
            return
        left, credit = left - amount, credit - amount
        if amount == row.amount:
            row.delete()
        else:
            row.amount -= amount
            row.save(update_fields=["amount", "updated_at"])


def _keep(invoice, found) -> None:
    """The day it was paid, and that reminders wait for an answer."""
    paid_on = None
    if found.state == InvoiceState.PAID:
        paid_on = _done(invoice, *COMES_IN).order_by("-date").values_list("date", flat=True).first()
    paused = invoice.reminders_paused
    if paused != RemindersPaused.PERSON:
        paused = RemindersPaused.REFUND if open_question(invoice) else ""
        paused = RemindersPaused.DISPUTE if _open_disputes(invoice).exists() else paused
    if (paid_on, paused) != (invoice.paid_on, invoice.reminders_paused):
        invoice.paid_on, invoice.reminders_paused = paid_on, paused
        invoice.save(update_fields=["paid_on", "reminders_paused", "updated_at"])


def _turned_paid(invoice) -> None:
    """Say so, unless it was paid before and no money came in since. Then someone answered what a refund was."""
    said = RecordActivity.objects.filter(
        workspace=invoice.workspace_id, record_type=Invoice.RECORD_TYPE, record_id=invoice.id, verb="paid"
    )
    before = said.order_by("-created_at").first()
    if before and not _done(invoice, *COMES_IN).filter(created_at__gt=before.created_at, refund=None).exists():
        return
    record_activity(invoice, "paid", actor=None)


def use_credit(invoice, amount, *, by, refund=None) -> Payment | None:
    """Pay with the client's credit, up to what's left and what they have. The caller holds ``money_lock``.

    With ``refund`` it's credit that went back to the client as money.
    """
    amount = min(amount, left_to_pay(invoice), credit_of(invoice.client_id, invoice.currency))
    if amount <= 0:
        return None
    today = today_in(invoice.workspace)
    row = add_payment(invoice, kind=PaymentKind.CREDIT_USED, amount=amount, date=today, by=by, refund=refund)
    if refund is None:
        _record(invoice, "credit_used", None, amount, by)
    return row


def unanswered_refunds(invoice_ids):
    """Money that went back, and nobody said yet what it was for."""
    refunds = Payment.objects.filter(
        invoice__in=invoice_ids, kind=PaymentKind.REFUND, state=PaymentState.DONE, answer=""
    )
    # Without a way it went back, the credit note already said what it was for
    return refunds.exclude(stripe_id="", how="")


def _unanswered(invoice):
    return unanswered_refunds([invoice.pk])


def _is_dispute_q() -> Q:
    return Q(stripe_id__startswith=DISPUTES[0]) | Q(stripe_id__startswith=DISPUTES[1])


def _open_disputes(invoice):
    """Money their bank asked back, and nobody knows yet who gets it."""
    rows = Payment.objects.filter(invoice=invoice, kind=PaymentKind.REFUND, state=PaymentState.WAITING)
    return rows.filter(_is_dispute_q())


def open_question(invoice) -> Payment | None:
    """The oldest refund that nobody said yet what it was for."""
    return _unanswered(invoice).order_by("date", "created_at").first()


# What a credit note gives back


def promise_refund(invoice, amount, *, by) -> None:
    """A credit note says this goes back to the client. It counts right away, and is matched with the real refund later.

    What was paid online, someone gives back in Stripe. The rest goes another way, so that has no ``how`` yet.
    """
    online = min(amount, _online_money(invoice))
    today = today_in(invoice.workspace)
    for part, how in ((online, _way_back(invoice)), (amount - online, "")):
        if part:
            fields = {"how": how, "answer": RefundAnswer.CREDIT, "date": today, "by": by}
            add_payment(invoice, kind=PaymentKind.REFUND, amount=part, **fields)
    # Refunds that are on their way in Stripe already are the first to count for it
    waiting = Payment.objects.filter(invoice=invoice, kind=PaymentKind.REFUND, state=PaymentState.WAITING)
    for refund in waiting.exclude(_is_dispute_q()).order_by("created_at", "id"):
        match_refund(refund, invoice)


def _online_money(invoice) -> Decimal:
    """What Stripe can still give back of this invoice."""
    came_in = _done(invoice, PaymentKind.PAYMENT).exclude(stripe_id="")
    went_back = _done(invoice, PaymentKind.REFUND).filter(Q(page__isnull=False) | Q(how__in=ONLINE))
    came_in, went_back = (rows.aggregate(Sum("amount"))["amount__sum"] or ZERO for rows in (came_in, went_back))
    return max(came_in - went_back, ZERO)


def _way_back(invoice) -> str:
    """The way it was paid online last. Other ways than these two aren't told apart, and go back like a card."""
    paid = _done(invoice, PaymentKind.PAYMENT).exclude(stripe_id="").order_by("-date", "-created_at")
    how = paid.values_list("how", flat=True).first()
    return how if how in ONLINE else PaymentHow.CARD


def is_promised(payment) -> bool:
    """A refund someone still has to make in Stripe."""
    is_open = _is_from_credit_note(payment) and payment.how in ONLINE
    return is_open and payment.answer == RefundAnswer.CREDIT and payment.answered_at is None


def _is_from_credit_note(payment) -> bool:
    """Nothing says yet that this money went back, only a credit note that it will."""
    is_ours = payment.kind == PaymentKind.REFUND and not payment.stripe_id and not payment.page_id
    is_unanswered = payment.answer == RefundAnswer.CREDIT and payment.answered_at is None
    return is_ours and (not payment.how or (payment.how in ONLINE and is_unanswered))


def _promises(invoice, *, online_only=False):
    """The refunds of ``_is_from_credit_note``."""
    in_stripe = Q(how__in=ONLINE, answer=RefundAnswer.CREDIT, answered_at=None)
    rows = _done(invoice, PaymentKind.REFUND).filter(stripe_id="", page=None)
    return rows.filter(in_stripe if online_only else in_stripe | Q(how="")).order_by("created_at", "id")


def _taken(refund, **filters):
    """What this refund took the place of. Those rows are deleted, and come back when the refund doesn't count."""
    rows = Payment.all_objects.filter(refund=refund, kind=PaymentKind.REFUND, deleted_at__isnull=False)
    return rows.filter(**filters)


def to_ask(refund) -> Decimal:
    """How much of a refund nobody knows the reason of by itself: what's above the promise of a credit note."""
    matched = _taken(refund, answered_at=None).aggregate(Sum("amount"))["amount__sum"] or ZERO
    return refund.amount - matched


def match_refund(refund, invoice) -> bool:
    """Stripe gave money back, so a credit note that promised it is done. The caller calls ``rebalance``.

    True when that's all of it. While it's on its way, a refund only counts for a promise when it fits in there.
    """
    promises = list(_promises(invoice, online_only=True))
    is_all = refund.amount <= sum(row.amount for row in promises)
    if not is_all and refund.state != PaymentState.DONE:
        return False
    _take(refund, promises, refund.amount)
    if is_all:
        refund.state, refund.answer = PaymentState.DONE, RefundAnswer.CREDIT
        refund.save(update_fields=["state", "answer", "updated_at"])
    return is_all


def _take(refund, promises, amount, at=None) -> Decimal:
    """Let a refund take the place of promises, so nothing counts twice. Returns how much that was.

    ``at`` is when someone said that it was for a credit.
    """
    left = amount
    for row in promises:
        part = min(row.amount, left)
        if not part:
            break
        left -= part
        if part < row.amount:
            row.amount -= part
            row.save(update_fields=["amount", "updated_at"])
            # The part that's taken gets a row of its own
            row.pk, row._state.adding, row.amount = uuid4(), True, part
        row.refund, row.answered_at, row.deleted_at = refund, at, timezone.now()
        row.save(disable_auto_set_user=True)
    return amount - left


def _record(invoice, verb, old, new, by) -> None:
    amounts = [None if value is None else str(round_money(value, invoice.currency)) for value in (old, new)]
    record_activity(invoice, verb, actor=by, changes=[Change("amount", *amounts, is_money=True)])


# By hand


@contextmanager
def _held(invoice):
    """The invoice as it is now, with its money. Nobody else changes either."""
    with money_lock(invoice.client_id):
        rows = Invoice.objects.select_for_update(no_key=True, of=("self",)).select_related("workspace", "client")
        fresh = rows.get(pk=invoice.pk)
        check_takes_money(fresh)
        yield fresh


def check_takes_money(invoice) -> None:
    if invoice.is_credit:
        raise InvoiceRefusal("A credit note isn't paid. Record it on the invoice.")
    if not invoice.sent_at:
        raise InvoiceRefusal("Send this invoice first.")


def check_amount(amount, currency) -> None:
    if amount <= 0:
        raise InvoiceRefusal("Fill in an amount above 0.", field="amount")
    if amount != round_money(amount, currency):
        name = "Yen" if currency == "JPY" else currency
        cents = decimals(currency)
        text = f"{name} has {cents or 'no'} {'decimals' if cents else 'cents'}."
        raise InvoiceRefusal(f"{text} Fill in {'fewer' if cents else 'a whole amount'}.", field="amount")


def _check_row(row, invoice) -> None:
    """Whether a typed payment can be like this. ``row`` isn't counted yet."""
    check_amount(row.amount, invoice.currency)
    # People ahead of the workspace are in tomorrow already
    if row.date > today_in(invoice.workspace) + timedelta(days=1):
        raise InvoiceRefusal("The date can't be in the future.", field="date")
    if row.kind == PaymentKind.WRITTEN_OFF:
        if not row.note:
            raise InvoiceRefusal(SAY_WHY, field="note")
    elif not row.how:
        raise InvoiceRefusal("Say how it was paid.", field="how")
    rows = Payment.objects.filter(invoice=invoice, state=PaymentState.DONE).exclude(pk=row.pk)
    amounts = dict(rows.order_by().values_list("kind").annotate(Sum("amount")))
    paid, refunded = (amounts.get(kind, ZERO) for kind in (PaymentKind.PAYMENT, PaymentKind.REFUND))
    can_go = paid - refunded
    if row.answer != RefundAnswer.TO_PAY and not _is_from_credit_note(row):
        # It can be what a credit note promised, and then it takes the place of that
        can_go += sum(promise.amount for promise in _promises(invoice).exclude(pk=row.pk))
    if row.kind == PaymentKind.REFUND and row.amount > can_go:
        words = money_words(can_go, invoice.currency)
        text = f"{invoice.client.name} paid {words}, so you can't give back more than that."
        raise InvoiceRefusal(text, field="amount")
    if row.kind == PaymentKind.PAYMENT and paid + row.amount < refunded:
        raise _went_back(invoice, refunded - paid)
    if row.kind == PaymentKind.WRITTEN_OFF:
        left = Settled(invoice.total, settled([invoice])[invoice.id].credited, amounts).still_to_pay
        if row.amount > left:
            text = f"There's {money_words(left, invoice.currency)} left. You can't write off more."
            raise InvoiceRefusal(text, field="amount")


def _went_back(invoice, amount) -> InvoiceRefusal:
    words = money_words(amount, invoice.currency)
    text = f"{words} of it went back to {invoice.client.name} already, so it can't be less than that."
    return InvoiceRefusal(text, field="amount")


def record_payment(
    invoice, *, kind, amount, date, how, by, note="", write_off_rest=False, answer="", bank_line="", bank_amount=ZERO
) -> Payment:
    """Money that came in or went back, or what nobody has to pay anymore.

    ``bank_line`` is the ``fingerprint`` of a line on a bank statement, and ``bank_amount`` how much came in with it.
    """
    with _held(invoice) as invoice:
        if bank_line:
            _check_bank_line(invoice, amount, bank_line, bank_amount)
        row = Payment(kind=kind, amount=amount, date=date, how=how, note=note.strip(), answer=answer)
        if kind == PaymentKind.WRITTEN_OFF:
            row.how = ""
        _check_row(row, invoice)
        if write_off_rest and not row.note:
            raise InvoiceRefusal(SAY_WHY, field="note")
        fields = {"date": date, "note": row.note, "by": by}
        payment = add_payment(invoice, kind=kind, amount=amount, how=row.how, bank_line=bank_line, **fields)
        verbs = {PaymentKind.REFUND: "refunded", PaymentKind.WRITTEN_OFF: "written_off"}
        _record(invoice, verbs.get(kind, "payment_recorded"), None, amount, by)
        rest = left_to_pay(invoice) if write_off_rest and kind == PaymentKind.PAYMENT else ZERO
        if rest:
            add_payment(invoice, kind=PaymentKind.WRITTEN_OFF, amount=rest, **fields)
            _record(invoice, "written_off", None, rest, by)
        if kind == PaymentKind.REFUND:
            stand = settled([invoice])[invoice.id].amounts
            if not answer and stand[PaymentKind.REFUND] > stand.get(PaymentKind.PAYMENT, ZERO):
                # More than was paid can't go back, so this is what a credit note promised
                answer = RefundAnswer.CREDIT
            if answer:
                _answer(payment, invoice, answer, by)
        rebalance(invoice)
    return payment


def _check_bank_line(invoice, amount, bank_line, bank_amount) -> None:
    """One line can be for more than one invoice, but never for more than came in."""
    # Those invoices can be of different clients, so the lock on the client isn't enough
    with connection.cursor() as cursor:
        cursor.execute("SELECT pg_advisory_xact_lock(hashtextextended(%s, 0))", [f"{invoice.workspace_id}{bank_line}"])
    before = Payment.objects.filter(workspace=invoice.workspace_id, bank_line=bank_line)
    if amount + (before.aggregate(Sum("amount"))["amount__sum"] or ZERO) > bank_amount:
        raise InvoiceRefusal("This line was recorded already.")


def _to_change(payment, invoice) -> Payment:
    """As it is now, or why nobody changes it."""
    payment = Payment.objects.get(pk=payment.pk, invoice=invoice)
    if payment.stripe_id or payment.page_id:
        raise InvoiceRefusal(FROM_STRIPE)
    if not can_change(payment, invoice):
        raise InvoiceRefusal(FOLLOWS)
    return payment


def can_change(payment, invoice) -> bool:
    if payment.stripe_id or payment.page_id:
        return False
    if payment.kind == PaymentKind.CREDIT_USED:
        # What was used when it was sent is on the document
        return payment.refund_id is None and not _is_on_document(payment, invoice)
    return payment.kind in TYPED


def _is_on_document(payment, invoice) -> bool:
    if not invoice.replaces_id and "credit_used" not in invoice.content:
        return False
    first = _done(invoice, PaymentKind.CREDIT_USED).order_by("created_at", "id").first()
    return first is not None and first.pk == payment.pk


def correct_payment(payment, changes: dict, *, by) -> Payment:
    """``changes`` can have an amount, date, how and note."""
    with _held(payment.invoice) as invoice:
        payment, left = _to_change(payment, invoice), left_to_pay(invoice)
        if payment.kind == PaymentKind.CREDIT_USED:
            raise InvoiceRefusal("Remove this credit, and use the amount you want.")
        before = {name: getattr(payment, name) for name in changes}
        was_promised = _is_from_credit_note(payment)
        for name, value in changes.items():
            setattr(payment, name, value.strip() if name == "note" else value)
        if payment.kind == PaymentKind.WRITTEN_OFF:
            payment.how = ""
        _check_row(payment, invoice)
        if was_promised and not _is_from_credit_note(payment):
            # It went back another way after all. If that's less, the rest is still to do
            _went_another_way(payment, invoice, by)
        else:
            payment.save()
        after = {name: getattr(payment, name) for name in changes}
        if "amount" in changes:
            before["amount"], after["amount"] = (
                str(round_money(amounts["amount"], invoice.currency)) for amounts in (before, after)
            )
        found = [
            Change(change.field, change.old, change.new, is_money=change.field == "amount")
            for change in changes_between(before, after)
        ]
        if found:
            record_activity(invoice, "payment_changed", actor=by, changes=found)
        if was_promised:
            if rebalance(invoice, take_back=True).still_to_pay > left:
                raise InvoiceRefusal("That's more than the credit notes give back.", field="amount")
            return payment
        if payment.kind == PaymentKind.REFUND and payment.answer == RefundAnswer.CREDIT:
            _answer(payment, invoice, RefundAnswer.CREDIT, by)
        rebalance(invoice, take_back=payment.kind != PaymentKind.REFUND)
    return payment


def _went_another_way(payment, invoice, by) -> None:
    """``payment`` is the promise of a credit note, with what someone typed about how it went back."""
    promise = Payment.objects.get(pk=payment.pk)
    typed = {name: getattr(payment, name) for name in ("amount", "date", "how", "note")}
    made = add_payment(invoice, kind=PaymentKind.REFUND, by=by, **typed)
    _answer(made, invoice, RefundAnswer.CREDIT, by, first=promise)


def remove_payment(payment, *, by) -> None:
    with _held(payment.invoice) as invoice:
        payment = _to_change(payment, invoice)
        if payment.kind == PaymentKind.PAYMENT:
            stand = settled([invoice])[invoice.id].amounts
            refunded = stand.get(PaymentKind.REFUND, ZERO)
            if stand.get(PaymentKind.PAYMENT, ZERO) - payment.amount < refunded:
                raise _went_back(invoice, refunded - stand[PaymentKind.PAYMENT] + payment.amount)
        take_off(payment)
        _record(invoice, "payment_removed", payment.amount, None, by)
        rebalance(invoice, take_back=payment.kind in (PaymentKind.PAYMENT, PaymentKind.WRITTEN_OFF))


def take_off(payment) -> None:
    """A payment doesn't count anymore, nor what followed from it. The caller calls ``rebalance``."""
    drop_credit(payment)
    payment.delete()


def drop_credit(refund) -> None:
    """A refund doesn't count anymore, so neither does what it was for. What a credit note promised is open again."""
    for row in Payment.objects.filter(refund=refund):
        row.delete()
    _open_again(_taken(refund))


def _open_again(taken) -> None:
    taken.update(deleted_at=None, refund=None, answered_at=None, updated_at=timezone.now())


def answer_refund(payment, answer: str, *, by) -> None:
    """Say what a refund was for: a credit, or an invoice that's to pay again."""
    with _held(payment.invoice) as invoice:
        payment = Payment.objects.get(pk=payment.pk, invoice=invoice)
        if payment.kind != PaymentKind.REFUND or payment.state != PaymentState.DONE:
            raise InvoiceRefusal("Only money that went back needs an answer.")
        if not can_answer(payment):
            raise InvoiceRefusal(NOT_ASKED)
        before = payment.answer
        _answer(payment, invoice, answer, by)
        if before != answer:
            changes = [Change("refund_answer", before or None, answer)]
            record_activity(invoice, "refund_answered", actor=by, changes=changes)
        rebalance(invoice)


def can_answer(payment) -> bool:
    """Whether someone can say what a refund was for. Of what a credit note promised, everybody knows."""
    if payment.kind != PaymentKind.REFUND or payment.state != PaymentState.DONE:
        return False
    return not _is_from_credit_note(payment) and to_ask(payment) > 0


def _answer(payment, invoice, answer, by, first=None) -> None:
    """``first``: the promise of a credit note that this is about."""
    now = timezone.now()
    for row in Payment.objects.filter(refund=payment):
        row.delete()
    _open_again(_taken(payment, answered_at__isnull=False))
    payment.answer, payment.answered_by, payment.answered_at = answer, by, now
    payment.save(update_fields=["answer", "answered_by", "answered_at", "updated_at"])
    if answer != RefundAnswer.CREDIT:
        return
    # A credit note that still waits for its refund goes before credit they kept
    is_online = payment.how in ONLINE
    promises = sorted(_promises(invoice), key=lambda row: (row != first, (row.how in ONLINE) != is_online))
    left = to_ask(payment)
    left -= _take(payment, promises, left, at=now)
    if left:
        use_credit(invoice, left, by=by, refund=payment)


def pay_with_credit(invoice, amount, *, by) -> None:
    """Someone takes credit off an invoice that went out already."""
    with _held(invoice) as invoice:
        check_amount(amount, invoice.currency)
        left, credit = left_to_pay(invoice), credit_of(invoice.client_id, invoice.currency)
        words = money_words(credit, invoice.currency)
        if amount > credit:
            text = f"{invoice.client.name} has {f'{words} in' if credit else 'no'} credit."
            raise InvoiceRefusal(text, field="amount")
        if amount > left:
            text = f"There's {money_words(left, invoice.currency)} left to pay."
            raise InvoiceRefusal(text, field="amount")
        use_credit(invoice, amount, by=by)
        rebalance(invoice)


# Reading it


def payments_data(invoice, money) -> dict:
    """The payments of a sent invoice, for the team. ``money`` is what the reader may see."""
    currency, stand = invoice.currency, settled([invoice])[invoice.id]

    def amount(value):
        return str(round_money(value, currency))

    rows = Payment.objects.filter(invoice=invoice).select_related("created_by", "page__account")
    rows = list(rows.order_by("date", "created_at"))
    account = PaymentAccount.objects.filter(workspace=invoice.workspace_id).exclude(state=AccountState.DISCONNECTED)
    account = account.first()
    waiting = next((row for row in rows if row.kind == PaymentKind.PAYMENT and row.state == PaymentState.WAITING), None)
    credit = credit_of(invoice.client_id, currency) if money.sees_all else None
    return {
        "currency": currency,
        "total": amount(stand.total),
        "credited": amount(stand.credited),
        "left": amount(stand.still_to_pay),
        "state": invoice.state,
        # It can come from invoices they can't open
        "client_credit": None if credit is None else amount(credit),
        "can_record": money.sees_all,
        "online": {
            "is_ready": bool(account and account.state == AccountState.READY),
            "is_open": PaymentPage.objects.filter(invoice=invoice, state=PageState.OPEN).exists(),
            "on_its_way": waiting and {"amount": amount(waiting.amount), "date": waiting.date.isoformat()},
        },
        "question": _question_data(invoice, stand, credit, amount) if money.sees_all else None,
        "payments": [_payment_data(row, invoice, money, amount) for row in rows],
    }


def _question_data(invoice, stand, credit, amount) -> dict | None:
    refund = open_question(invoice)
    if refund is None:
        return None
    left, asked = stand.still_to_pay, to_ask(refund)
    # What a credit note promised covers it too
    credit += sum(row.amount for row in _promises(invoice))
    used = min(asked, left, credit)
    return {
        "payment_id": str(refund.id),
        "amount": amount(asked),
        "is_dispute": refund.stripe_id.startswith(DISPUTES),
        "credit": amount(credit),
        "left_after_credit": amount(left - used),
        "left_after_to_pay": amount(left),
    }


def _payment_data(row, invoice, money, amount) -> dict:
    is_ours = not row.stripe_id and row.created_by
    return {
        "id": str(row.id),
        "kind": row.kind,
        "amount": amount(row.amount),
        "date": row.date.isoformat(),
        "how": row.how,
        "state": row.state,
        "note": row.note,
        "typed_by": person_name(row.created_by) if is_ours else None,
        "answer": row.answer,
        "can_change": money.sees_all and can_change(row, invoice),
        "can_answer": money.sees_all and can_answer(row),
        "is_promised": is_promised(row),
        "is_dispute": row.stripe_id.startswith(DISPUTES),
        "stripe_url": _stripe_url(row) if money.sees_all else None,
    }


def _stripe_url(row) -> str | None:
    """Where this is in their own Stripe account."""
    is_test = row.page is not None and not row.page.account.is_live
    base = f"https://dashboard.stripe.com/{'test/' if is_test else ''}"
    if row.stripe_id.startswith(DISPUTES):
        return f"{base}disputes/{row.stripe_id}"
    payment = row.stripe_id if row.stripe_id.startswith("pi_") else row.page.stripe_payment if row.page else ""
    return f"{base}payments/{payment}" if payment else None
