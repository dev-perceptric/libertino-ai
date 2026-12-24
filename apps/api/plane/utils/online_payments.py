# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Paying online: an agency's own Stripe account, the pages clients pay on, and what Stripe tells us afterwards.

A message from Stripe is only a reason to look. Everything here asks Stripe how it is now and stores that, so it can
run any number of times and in any order. Nobody waits for Stripe while they hold a lock.
"""

# Python imports
import logging
import time
from datetime import timedelta
from decimal import Decimal
from uuid import UUID
from zoneinfo import ZoneInfo

# Django imports
from django.conf import settings
from django.db import IntegrityError, transaction
from django.db.models import Q, Sum
from django.utils import timezone

# Third party imports
from rest_framework.exceptions import PermissionDenied

# Module imports
from plane.app.permissions import ROLE
from plane.db.models import (
    AccountKeys,
    AccountState,
    Invoice,
    InvoiceState,
    PageState,
    Payment,
    PaymentAccount,
    PaymentKind,
    PaymentPage,
    PaymentState,
    WorkspaceMember,
)
from plane.license.models import InstanceAdmin
from plane.utils import stripe_gate
from plane.utils.activity import Change, record_activity
from plane.utils.billing import mail_admins, moment_now, who_answers_for
from plane.utils.budget import ZERO, round_money
from plane.utils.budget_periods import today_in
from plane.utils.client_portal import person_name, portal_settings_data
from plane.utils.invoices import InvoiceRefusal, money_words
from plane.utils.notify import notify
from plane.utils.payments import (
    DISPUTES,
    PAGE_IS_OPEN,
    add_payment,
    close_pages,
    drop_credit,
    left_to_pay,
    match_refund,
    money_lock,
    open_question,
    rebalance,
    settled,
    to_ask,
    unanswered_refunds,
)
from plane.utils.stripe_gate import PAGE_MINUTES, AccountGone, GateError

logger = logging.getLogger("plane.api")

NOT_SET_UP = "Online payments aren't set up on this server."
CHANGED = "The amount changed a moment ago. Check it, then press Pay again."
NOT_ONLINE = "This amount can't be paid online. Please pay by bank transfer."
NO_ANSWER = "The payment page didn't open. Try again in a minute, or pay by bank transfer."
OPENING = "The payment page is opening. Try again in a moment."
# Why someone can't pay, for who presses Pay all the same
WHY_NOT = {
    "paid": "This invoice has been paid already.",
    "credited": "This invoice was credited, so there's nothing to pay.",
    "on_its_way": "A payment is on its way. It can take a few days.",
    "refund": "Some of your payment was given back, and that's being looked at. You don't have to pay now.",
    "not_ready": "You can't pay this online right now. Please pay by bank transfer.",
    "currency": "This currency can't be paid online. Please pay by bank transfer.",
    "too_small": NOT_ONLINE,
}
# A page with less time left than this isn't opened again
PAGE_NEEDS = timedelta(minutes=5)
# Longer than Stripe takes, with every try
STARTING_TAKES = timedelta(minutes=2)
SECONDS_TO_WAIT = 5


class PayRefused(Exception):
    def __init__(self, text, status=409, **extra):
        super().__init__(text)
        self.payload, self.status = {"error": text, **extra}, status


def _origin() -> str:
    return (settings.WEB_URL or settings.APP_BASE_URL or "").rstrip("/")


# The account


def account_of(workspace) -> PaymentAccount | None:
    accounts = PaymentAccount.objects.filter(workspace=workspace).exclude(state=AccountState.DISCONNECTED)
    return accounts.select_related("connected_by", "workspace").first()


def _first_account(workspace) -> PaymentAccount | None:
    """The history of every account they had is kept with the first one, so it's one list."""
    return PaymentAccount.objects.filter(workspace=workspace).order_by("created_at", "id").first()


def account_data(workspace) -> dict:
    account, gate = account_of(workspace), stripe_gate.gate()
    first = _first_account(workspace)
    # Whose history to ask for
    about = {"is_offered": gate is not None, "history_id": first and str(first.id)}
    # With other keys on this server they start again
    if account is None or not _fits(account, gate):
        # Whose keys: with their own there's no form at Stripe to talk about
        return {"state": None, **about, **({"keys": gate.keys} if gate else {})}
    return {
        "state": account.state,
        "keys": account.keys,
        **about,
        "is_live": account.is_live,
        "can_take": account.can_take,
        "allows_part": account.allows_part,
        "connected_by": person_name(account.connected_by),
        "connected_at": account.connected_at,
    }


def _fits(account, gate) -> bool:
    """Someone may have put other keys on this server since."""
    return bool(gate) and account.keys == gate.keys and account.is_live == gate.is_live


def connect(workspace, user) -> str | None:
    """Start, or go on. Returns the address of Stripe's form, or None when there's nothing to fill in."""
    gate = stripe_gate.gate()
    if gate is None:
        raise InvoiceRefusal(NOT_SET_UP)
    if gate.is_live and not _origin().startswith("https://"):
        raise InvoiceRefusal("Stripe only works when this server's address starts with https. Change WEB_URL first.")
    if gate.keys == "own" and not InstanceAdmin.objects.filter(user=user).exists():
        raise PermissionDenied("Only the person who runs this server can use its Stripe keys.")
    account = account_of(workspace)
    if account and not _fits(account, gate):
        disconnect(account)
        account = None
    try:
        account = account or _connected_before(workspace, gate, user) or _new_account(workspace, gate, user)
        if gate.keys == "connect" and not account.stripe_account:
            # Pressed twice, Stripe gives both the same account
            made = gate.make_account(row_id=str(account.id), name=workspace.name, email=user.email)
            PaymentAccount.objects.filter(pk=account.pk).update(stripe_account=made)
            account.stripe_account = made
        if not account.was_ready and account.connected_by_id != user.id:
            # Someone else started it. Whoever goes on fills in the form
            PaymentAccount.objects.filter(pk=account.pk).update(connected_by=user)
            account.connected_by = user
        store_facts(account, gate.account(account.stripe_account))
        if gate.keys == "own" or account.state == AccountState.READY:
            return None
        base = f"{_origin()}/{workspace.slug}/settings/online-payments"
        return gate.onboarding_link(
            account.stripe_account, return_url=f"{base}?returned=1", refresh_url=f"{base}?again=1"
        )
    except AccountGone:
        if account:
            disconnect(account)
        raise PayRefused("Stripe doesn't let us use this account anymore. Connect it again.") from None
    except GateError:
        raise PayRefused("Stripe didn't answer. Try again in a minute.", 502) from None


def _connected_before(workspace, gate, user) -> PaymentAccount | None:
    """The account they had, unless they removed us inside Stripe. So nobody collects accounts."""
    rows = PaymentAccount.objects.filter(
        workspace=workspace, state=AccountState.DISCONNECTED, keys=gate.keys, is_live=gate.is_live
    )
    row = rows.order_by("-disconnected_at").first()
    if row is None or (gate.keys == "connect" and not row.stripe_account):
        return None
    try:
        gate.account(row.stripe_account)
    except AccountGone:
        return None
    row.state, row.disconnected_at = AccountState.UNFINISHED, None
    row.connected_by, row.connected_at = user, timezone.now()
    # Everyone hears about it again once it works
    row.was_ready = False
    try:
        with transaction.atomic():
            row.save()
    except IntegrityError:
        return account_of(workspace)
    return row


def _new_account(workspace, gate, user) -> PaymentAccount:
    try:
        with transaction.atomic():
            return PaymentAccount.objects.create(
                workspace=workspace,
                keys=AccountKeys(gate.keys),
                is_live=gate.is_live,
                connected_by=user,
                connected_at=timezone.now(),
            )
    except IntegrityError:
        # Someone else pressed at the same moment
        return account_of(workspace)


def store_facts(account, facts) -> bool:
    """Keep what Stripe says about an account. True: it works for the first time since it was connected."""
    states = {"ready": AccountState.READY, "checking": AccountState.CHECKING, "restricted": AccountState.RESTRICTED}
    needs_details = AccountState.RESTRICTED if account.was_ready else AccountState.UNFINISHED
    account.state = states.get(facts.state, needs_details)
    account.was_ready = account.was_ready or account.state == AccountState.READY
    account.can_take, account.looked_at = list(facts.can_take), timezone.now()
    values = {name: getattr(account, name) for name in ("state", "was_ready", "can_take", "looked_at")}
    values["updated_at"] = timezone.now()
    with transaction.atomic():
        # Someone may have stopped it while Stripe was answering
        rows = PaymentAccount.objects.filter(pk=account.pk).exclude(state=AccountState.DISCONNECTED)
        is_new = account.was_ready and bool(rows.filter(was_ready=False).update(**values))
        if is_new:
            _account_changed(account, True, by=account.connected_by)
        else:
            rows.update(**values)
    return is_new


def _account_changed(account, is_connected, *, by) -> None:
    """Where the money of clients goes is different now. When a person did it, every admin gets a mail."""
    workspace = account.workspace
    change = Change("online_payments", not is_connected, is_connected)
    record_activity(_first_account(workspace), "updated", actor=by, changes=[change])
    if by is None:
        return
    who, when = person_name(by), moment_now(workspace)
    if is_connected:
        title = "Stripe was connected"
        body = (
            f"{who} connected it on {when}. What clients pay online goes to that Stripe account from now on. "
            "If this wasn't agreed, disconnect it and tell your team."
        )
    else:
        title = "Stripe was disconnected"
        body = (
            f"{who} disconnected it on {when}. Clients can't pay online anymore. "
            "If this wasn't agreed, connect it again and tell your team."
        )
    mail_admins(workspace, _account_url(workspace), title, body, "Open settings")


def look_at_account(account) -> None:
    """Ask Stripe how it is, and tell the admins when that's something they were waiting for or have to fix."""
    gate = stripe_gate.gate()
    if account.state == AccountState.DISCONNECTED or not _fits(account, gate):
        return
    before = account.state
    if not account.stripe_account and account.keys == AccountKeys.CONNECT:
        return
    try:
        is_new = store_facts(account, gate.account(account.stripe_account))
    except AccountGone:
        stopped_at_stripe(account)
        return
    if account.state == before or (is_new and before == AccountState.UNFINISHED):
        return
    us = portal_settings_data(account.workspace)["name"]
    if account.state == AccountState.RESTRICTED:
        _tell_admins(account, "needs_details", f"Stripe needs more details before {us} can take payments.")
    elif account.state == AccountState.READY:
        text = "Stripe checked your details. Clients can pay online now."
        # Every admin has a mail about a new one already
        _tell_admins(account, "ready", text, mails=not is_new)


def stopped_at_stripe(account) -> None:
    """They removed us inside Stripe, or closed their account. Told once, and not when it was stopped here before."""
    if disconnect(account):
        _tell_admins(account, "stopped", "Clients can't pay online anymore. Stripe doesn't let us use your account.")


def _account_url(workspace) -> str:
    return f"/{workspace.slug}/settings/online-payments"


def _tell_admins(account, key, text, *, mails=True) -> None:
    workspace = account.workspace
    email = {"subject": text, "heading": text, "body": "You can see it in your settings.", "button": "Open settings"}
    admins = WorkspaceMember.objects.filter(workspace=workspace, role=ROLE.ADMIN.value, is_active=True)
    notify(
        admins.values_list("member_id", flat=True),
        workspace=workspace,
        module="billing",
        record=account,
        text_key=f"payments.notify.account_{key}",
        params={},
        url=_account_url(workspace),
        email=email if mails else None,
    )


def disconnect(account, *, by=None) -> bool:
    """Nobody pays online from now on. The row stays, so a late refund still finds its invoice. ``by`` is empty when
    it stopped at Stripe. False: it was stopped already."""
    now = timezone.now()
    with transaction.atomic():
        rows = PaymentAccount.objects.filter(pk=account.pk).exclude(state=AccountState.DISCONNECTED)
        was_connected = bool(rows.update(state=AccountState.DISCONNECTED, disconnected_at=now, updated_at=now))
        account.state = AccountState.DISCONNECTED
        # One that never worked took no money
        if was_connected and account.was_ready:
            _account_changed(account, False, by=by)
        close_pages(list(PaymentPage.objects.filter(account=account, state__in=PAGE_IS_OPEN)))
    return was_connected


# What a client can pay


def _payments(invoice, **filters):
    return Payment.objects.filter(invoice=invoice, **filters)


def pay_state(invoice) -> dict:
    """Whether this can be paid online now, and what was paid. For the client, so no names, no notes, and no reason
    that's only ours."""
    currency, stand = invoice.currency, settled([invoice])[invoice.id]
    account, least = account_of(invoice.workspace), stripe_gate.smallest(currency)
    tries = list(_payments(invoice, kind=PaymentKind.PAYMENT).order_by("created_at"))
    waiting = next((row for row in tries if row.state == PaymentState.WAITING), None)
    # Only the last one. After another payment it's old news
    failed = tries[-1] if tries and tries[-1].state == PaymentState.FAILED else None
    left = stand.still_to_pay
    if stand.state == InvoiceState.CREDITED:
        why_not = "credited"
    elif not left:
        why_not = "paid"
    elif waiting:
        why_not = "on_its_way"
    elif open_question(invoice):
        why_not = "refund"
    elif not account or account.state != AccountState.READY or not _fits(account, stripe_gate.gate()):
        why_not = "not_ready"
    elif least is None:
        why_not = "currency"
    else:
        why_not = "too_small" if left < least else ""

    def amount(value):
        return None if value is None else str(round_money(value, currency))

    done = _payments(invoice, kind__in=[PaymentKind.PAYMENT, PaymentKind.REFUND], state=PaymentState.DONE)
    return {
        "can_pay": not why_not,
        "why_not": why_not,
        "left": amount(left),
        "currency": currency,
        "allows_part": bool(account and account.allows_part and not why_not),
        "smallest": amount(least),
        "paid": [
            {"date": row.date.isoformat(), "amount": amount(row.amount), "is_refund": row.kind == PaymentKind.REFUND}
            for row in done.order_by("date", "created_at")
        ],
        "on_its_way": waiting and {"amount": amount(waiting.amount), "date": waiting.date.isoformat()},
        "failed": failed and {"amount": amount(failed.amount), "date": failed.date.isoformat()},
        "agency": portal_settings_data(invoice.workspace)["name"],
    }


def payable(workspace, invoices, stands) -> set[UUID]:
    """The ids of the invoices with a Pay button in a list. The same rules as ``pay_state``."""
    account = account_of(workspace)
    if not account or account.state != AccountState.READY or not _fits(account, stripe_gate.gate()):
        return set()
    ids = [invoice.id for invoice in invoices if _is_enough(invoice.currency, stands[invoice.id].still_to_pay)]
    waiting = Payment.objects.filter(invoice__in=ids, kind=PaymentKind.PAYMENT, state=PaymentState.WAITING)
    held = (rows.values_list("invoice_id", flat=True) for rows in (waiting, unanswered_refunds(ids)))
    return set(ids).difference(*held)


def _is_enough(currency, left) -> bool:
    least = stripe_gate.smallest(currency)
    return least is not None and left >= least


def _amount_to_pay(invoice, account, asked) -> Decimal:
    left = left_to_pay(invoice)
    if asked is None or not account.allows_part or asked == left:
        return left
    currency, least = invoice.currency, stripe_gate.smallest(invoice.currency)
    if asked != round_money(asked, currency) or asked < least:
        text = f"Pay {money_words(least, currency)} or more."
        raise PayRefused(text, 400, field="amount")
    if asked > left:
        raise PayRefused(f"There's {money_words(left, currency)} left to pay.", 400, field="amount")
    rest = left - asked
    if rest < least:
        text = f"That leaves {money_words(rest, currency)}, which is too little to pay online. Pay all of it, or a"
        raise PayRefused(f"{text} smaller part.", 400, field="amount")
    return asked


def start_payment(invoice, *, amount: Decimal | None, back_to: str, by=None) -> str:
    """The address of a page at Stripe where this can be paid. Pressed twice, it's the same page."""
    until = time.monotonic() + SECONDS_TO_WAIT
    while True:
        page, before = _claim_page(invoice, amount, back_to, by)
        if page:
            break
        if time.monotonic() > until:
            raise PayRefused(OPENING)
        time.sleep(0.25)
    if page.state == PageState.OPEN:
        return page.url
    gate = stripe_gate.gate()
    if gate is None:
        _give_up(page)
        raise PayRefused(WHY_NOT["not_ready"])
    account = page.account.stripe_account
    try:
        if before and before.stripe_session and not gate.close_page(account, before.stripe_session):
            # Paid a moment ago, on the page that was open
            _give_up(page)
            refresh_page(before)
            raise PayRefused(WHY_NOT.get(pay_state(invoice)["why_not"], CHANGED))
        facts = gate.open_page(
            account,
            page,
            title=f"Invoice {invoice.number}",
            return_url=f"{_origin()}{back_to}?returned=1",
            cancel_url=f"{_origin()}{back_to}",
        )
    except AccountGone:
        _give_up(page)
        disconnect(page.account)
        raise PayRefused(WHY_NOT["not_ready"]) from None
    except GateError as error:
        _give_up(page)
        if error.code in ("amount_too_small", "amount_too_large"):
            _tell_amount_refused(page, error.code)
            raise PayRefused(NOT_ONLINE, 400) from None
        raise PayRefused(NO_ANSWER, 502) from None
    if not _opened(page, facts):
        try:
            gate.close_page(account, facts.id)
        except GateError:
            # Nobody has its address, and it closes by itself within the hour
            pass
        raise PayRefused(CHANGED)
    return facts.url


def _claim_page(invoice, amount, back_to, by) -> tuple[PaymentPage | None, PaymentPage | None]:
    """The page to pay on, and the one it takes the place of. None while someone else is opening one."""
    with money_lock(invoice.client_id):
        invoice = Invoice.objects.select_related("workspace", "client").get(pk=invoice.pk)
        state = pay_state(invoice)
        if not state["can_pay"]:
            raise PayRefused(WHY_NOT[state["why_not"]])
        account, now = account_of(invoice.workspace), timezone.now()
        amount = _amount_to_pay(invoice, account, amount)
        pages = PaymentPage.objects.filter(invoice=invoice, state__in=PAGE_IS_OPEN).select_related("account")
        current = pages.first()
        if current:
            is_same = current.amount == amount and current.account_id == account.id
            if current.state == PageState.STARTING and now - current.created_at < STARTING_TAKES:
                return None, None
            if current.state == PageState.OPEN and is_same and current.expires_at - now > PAGE_NEEDS:
                return current, None
            current.state = PageState.CLOSED
            current.save(update_fields=["state", "updated_at"])
        page = PaymentPage.objects.create(
            workspace=invoice.workspace,
            invoice=invoice,
            account=account,
            amount=amount,
            currency=invoice.currency,
            expires_at=now + timedelta(minutes=PAGE_MINUTES),
            back_to=back_to,
            opened_by=by,
        )
        return page, current


def _give_up(page) -> None:
    """The next click starts again."""
    PaymentPage.objects.filter(pk=page.pk, state=PageState.STARTING).update(state=PageState.CLOSED)


def _opened(page, facts) -> bool:
    """Keep the page, unless the invoice changed while Stripe was making it."""
    with money_lock(page.invoice.client_id):
        page = PaymentPage.objects.select_related("invoice__workspace").get(pk=page.pk)
        page.stripe_session, page.url = facts.id, facts.url
        page.expires_at = facts.expires_at or page.expires_at
        is_fine = page.state == PageState.STARTING and pay_state(page.invoice)["can_pay"]
        is_fine = is_fine and page.amount <= left_to_pay(page.invoice)
        page.state = PageState.OPEN if is_fine else PageState.CLOSED
        page.save()
        return is_fine


def _tell_amount_refused(page, code) -> None:
    size = "too small" if code == "amount_too_small" else "too large"
    amount = money_words(page.amount, page.currency)
    client, number = page.invoice.client.name, page.invoice.number
    _tell_owner(
        page.invoice,
        "amount_refused",
        {"client": client, "number": number},
        f"{client} couldn't pay {number} online",
        f"{amount} is {size} for your Stripe account. We asked them to pay by bank transfer.",
    )


# What Stripe says about a page


def close_at_stripe(page) -> None:
    """Of a page we closed here already. If someone paid on it all the same, that counts."""
    gate = stripe_gate.gate()
    if not page.stripe_session or not _fits(page.account, gate):
        return
    if gate.close_page(page.account.stripe_account, page.stripe_session):
        PaymentPage.objects.filter(pk=page.pk, state=PageState.CLOSED).update(state=PageState.EXPIRED)
    else:
        refresh_page(page)


def refresh_page(page) -> None:
    """Ask Stripe how a page is, and store what was paid on it."""
    gate = stripe_gate.gate()
    if not page.stripe_session or not _fits(page.account, gate):
        return
    facts = gate.page(page.account.stripe_account, page.stripe_session)
    with money_lock(page.invoice.client_id):
        page = PaymentPage.objects.select_for_update(no_key=True, of=("self",)).get(pk=page.pk)
        invoice = _locked(page.invoice_id)
        page.looked_at = timezone.now()
        if facts.state == "expired" and page.state != PageState.COMPLETED:
            page.state = PageState.EXPIRED
        elif facts.state == "complete":
            page.state, page.stripe_payment = PageState.COMPLETED, facts.payment_id
        page.save()
        if facts.state == "complete" and facts.payment_id:
            _store_payment(page, invoice, facts)


def _locked(invoice_id) -> Invoice:
    rows = Invoice.objects.select_for_update(no_key=True, of=("self",)).select_related("workspace", "client", "owner")
    return rows.get(pk=invoice_id)


def _day(invoice, moment):
    """The day of a moment where the workspace is. Without one it's today."""
    return moment.astimezone(ZoneInfo(invoice.workspace.timezone)).date() if moment else today_in(invoice.workspace)


def _store_payment(page, invoice, facts) -> None:
    if (facts.amount, facts.currency) != (page.amount, page.currency):
        logger.error("Stripe took another amount than page %s asked for", page.id)
    state = PaymentState.DONE if facts.is_paid else PaymentState.FAILED
    if not facts.is_paid and facts.is_processing:
        state = PaymentState.WAITING
    row = Payment.objects.filter(stripe_id=facts.payment_id).first()
    # Once it's here it stays. Money that goes back is a refund or a dispute
    if row and (row.state in (state, PaymentState.DONE) or state == PaymentState.WAITING):
        return
    before, today = left_to_pay(invoice), today_in(invoice.workspace)
    if row:
        row.state, row.date = state, today
        row.save(update_fields=["state", "date", "updated_at"])
    else:
        row = add_payment(
            invoice,
            kind=PaymentKind.PAYMENT,
            amount=facts.amount,
            date=_day(invoice, facts.paid_at),
            by=None,
            how=facts.how,
            state=state,
            stripe_id=facts.payment_id,
            page=page,
        )
    if state != PaymentState.WAITING:
        _record(invoice, "payment_recorded" if state == PaymentState.DONE else "failed", row)
    # Of a failed one nothing counted, so there's nothing to take back
    rebalance(invoice)
    if state == PaymentState.DONE:
        _tell_paid(row, invoice, before)
    elif state == PaymentState.FAILED:
        _tell_failed(row, invoice)


# Refunds and disputes


def _page_of(gate, stripe_account, payment_id) -> PaymentPage | None:
    """The page a payment was made on. None for something else they sold through the same account."""
    if not payment_id:
        return None
    pages = PaymentPage.objects.filter(account__stripe_account=stripe_account).select_related("account", "invoice")
    page = pages.filter(stripe_payment=payment_id).first()
    if page:
        return page
    found = gate.payment(stripe_account, payment_id).page_id
    try:
        return pages.filter(pk=UUID(found)).first() if found else None
    except ValueError:
        return None


def _paid_on(gate, stripe_account, payment_id) -> Payment | None:
    """The payment itself. When its own message isn't here yet, it's recorded first."""
    page = _page_of(gate, stripe_account, payment_id)
    if page is None:
        return None
    payments = Payment.objects.filter(stripe_id=payment_id).select_related("invoice")
    if not payments.exists():
        refresh_page(page)
    return payments.first()


def _still_holds(payment, but=None) -> Decimal:
    """What's left of a payment after everything that went back."""
    back = Payment.objects.filter(page=payment.page_id, kind=PaymentKind.REFUND, state=PaymentState.DONE)
    if but:
        back = back.exclude(pk=but.pk)
    return payment.amount - (back.aggregate(Sum("amount"))["amount__sum"] or ZERO)


def apply_refund(stripe_account: str, refund_id: str) -> None:
    gate = stripe_gate.gate()
    if gate is None:
        return
    facts = gate.refund(stripe_account, refund_id)
    payment = _paid_on(gate, stripe_account, facts.payment_id)
    if payment is None:
        return
    with money_lock(payment.invoice.client_id):
        invoice = _locked(payment.invoice_id)
        row = Payment.objects.filter(stripe_id=facts.id).first()
        if row is None:
            _new_refund(payment, invoice, facts)
        elif row.state != facts.state and not (row.state == PaymentState.DONE and facts.state == "waiting"):
            _change_refund(row, payment, invoice, facts)


def _new_refund(payment, invoice, facts) -> None:
    amount = min(facts.amount, _still_holds(payment))
    if amount <= 0:
        logger.error("Stripe gave back more than was paid, refund %s", facts.id)
        return
    _went_back(payment, invoice, facts.id, amount, PaymentState(facts.state), facts.at)


def _went_back(payment, invoice, stripe_id, amount, state, at=None) -> None:
    row = add_payment(
        invoice,
        kind=PaymentKind.REFUND,
        amount=amount,
        date=_day(invoice, at),
        by=None,
        how=payment.how,
        state=state,
        stripe_id=stripe_id,
        page_id=payment.page_id,
    )
    if state == PaymentState.DONE:
        _is_back(row, invoice)
        return
    if state == PaymentState.WAITING:
        match_refund(row, invoice)
    rebalance(invoice)


def _change_refund(row, payment, invoice, facts) -> None:
    was_done = row.state == PaymentState.DONE
    row.state = PaymentState(facts.state)
    if row.state == PaymentState.DONE:
        row.date = today_in(invoice.workspace)
    row.save(update_fields=["state", "date", "updated_at"])
    if row.state == PaymentState.DONE:
        _is_back(row, invoice)
        return
    if was_done:
        _came_back(row, invoice)
        amount = money_words(row.amount, invoice.currency)
        _tell_owner(
            invoice,
            "refund_failed",
            {"number": invoice.number, "amount": str(round_money(row.amount, invoice.currency))},
            f"A refund for {invoice.number} didn't arrive",
            f"The refund of {amount} for {invoice.number} didn't arrive. The money is back in your Stripe account.",
        )


def _came_back(row, invoice) -> None:
    """Money that went back is here after all."""
    drop_credit(row)
    rebalance(invoice)


def apply_dispute(stripe_account: str, dispute_id: str) -> None:
    """While a bank looks at it, the money still counts. It only goes when they lose."""
    gate = stripe_gate.gate()
    if gate is None:
        return
    facts = gate.dispute(stripe_account, dispute_id)
    if facts.state == "question":
        return
    payment = _paid_on(gate, stripe_account, facts.payment_id)
    if payment is None:
        return
    states = {"open": PaymentState.WAITING, "lost": PaymentState.DONE, "won": PaymentState.FAILED}
    state = states[facts.state]
    with money_lock(payment.invoice.client_id):
        invoice = _locked(payment.invoice_id)
        row = Payment.objects.filter(stripe_id=facts.id).first()
        # A message that's late: it was decided already
        is_late = row and (row.state == state or state == PaymentState.WAITING)
        if is_late or (row is None and state == PaymentState.FAILED):
            return
        # A bank can ask for more than was paid. Never more than the payment still holds
        holds = _still_holds(payment, but=row)
        amount = min(facts.amount, holds) if facts.currency == invoice.currency else holds
        if state == PaymentState.DONE and amount <= 0:
            logger.error("There's nothing left to take back for dispute %s", facts.id)
            return
        if row is None:
            waiting = amount if amount > 0 else payment.amount
            _disputed(payment, invoice, facts.id, waiting if state == PaymentState.WAITING else amount, state)
            return
        was_done, row.state = row.state == PaymentState.DONE, state
        if state == PaymentState.DONE:
            row.amount, row.date = amount, today_in(invoice.workspace)
            # They won it before and lost it now, so what it was is a new question
            row.answer, row.answered_by, row.answered_at = "", None, None
        row.save()
        if state == PaymentState.DONE:
            _is_back(row, invoice)
        elif was_done:
            _came_back(row, invoice)
        else:
            rebalance(invoice)


def _disputed(payment, invoice, stripe_id, amount, state) -> None:
    row = add_payment(
        invoice,
        kind=PaymentKind.REFUND,
        amount=amount,
        date=today_in(invoice.workspace),
        by=None,
        how=payment.how,
        state=state,
        stripe_id=stripe_id,
        page_id=payment.page_id,
    )
    if state == PaymentState.DONE:
        _is_back(row, invoice)
        return
    rebalance(invoice)
    client, words = invoice.client.name, money_words(amount, invoice.currency)
    text = f"{client}'s bank asked for {words} back ({invoice.number})"
    _tell_owner(invoice, "disputed", _params(row, invoice), text, f"{text}. Answer it in Stripe.")


# Who hears about it


def _params(row, invoice) -> dict:
    amount = str(round_money(row.amount, invoice.currency))
    return {
        "client": invoice.client.name,
        "number": invoice.number,
        "amount": amount,
        "currency": invoice.currency,
    }


def _tell_owner(invoice, key, params, subject, body) -> None:
    notify(
        who_answers_for(invoice),
        workspace=invoice.workspace,
        module="billing",
        record=invoice,
        text_key=f"payments.notify.{key}",
        params=params,
        url=f"/{invoice.workspace.slug}/invoices/{invoice.id}/",
        email={"subject": subject, "heading": subject, "body": body, "button": "Open the invoice"},
    )


def _record(invoice, verb, row) -> None:
    amount = str(round_money(row.amount, invoice.currency))
    record_activity(invoice, verb, actor=None, changes=[Change("amount", None, amount, is_money=True)])


def _tell_paid(row, invoice, left_before) -> None:
    from plane.bgtasks.stripe_task import send_receipt

    row_id = str(row.id)
    transaction.on_commit(lambda: send_receipt.delay(row_id), robust=True)
    client, number, currency = invoice.client.name, invoice.number, invoice.currency
    params, over = _params(row, invoice), row.amount - left_before
    if over <= 0:
        text = f"{client} paid {money_words(row.amount, currency)} for {number}"
        left = left_to_pay(invoice)
        rest = f"{money_words(left, currency)} is still open." if left else "That's all of it."
        _tell_owner(invoice, "paid_online", params, text, rest)
        return
    words = money_words(over, currency)
    text = f"{client} paid {number} twice" if not left_before else f"{client} paid too much for {number}"
    params["over"] = str(round_money(over, currency))
    _tell_owner(invoice, "paid_too_much", params, text, f"{words} is now their credit.")


def _tell_failed(row, invoice) -> None:
    from plane.bgtasks.stripe_task import send_failure

    row_id = str(row.id)
    transaction.on_commit(lambda: send_failure.delay(row_id), robust=True)
    text = f"The bank payment for {invoice.number} didn't go through"
    words = money_words(row.amount, invoice.currency)
    body = f"{words} from {invoice.client.name} is still open. We told them they can try again."
    _tell_owner(invoice, "payment_failed", _params(row, invoice), text, body)


def _is_back(row, invoice) -> None:
    """Their money went back, because we did that or because their bank did."""
    _record(invoice, "refunded", row)
    is_promised = match_refund(row, invoice)
    rebalance(invoice)
    if is_promised:
        # A credit note said so already
        return
    # Without anything left to pay, that answered the question
    row.refresh_from_db()
    # Only about what's above the promise of a credit note
    amount = to_ask(row)
    words, is_dispute = money_words(amount, invoice.currency), row.stripe_id.startswith(DISPUTES)
    key, text = "refunded", f"{words} went back to {invoice.client.name} for {invoice.number}"
    question = "Is it still to pay?" if is_dispute else "Was it for a credit, or is it still to pay?"
    if is_dispute:
        key, text = "dispute_lost", f"The bank kept {words} for {invoice.number}"
    params = {**_params(row, invoice), "amount": str(round_money(amount, invoice.currency))}
    _tell_owner(invoice, key, params, text, "It was for a credit." if row.answer else question)


# Every 15 minutes


def pages_to_look_at(now):
    """Pages that are over their time, and payments that are on their way, once a day each."""
    pages = PaymentPage.objects.exclude(stripe_session="").select_related("account", "invoice")
    late = pages.filter(state__in=[PageState.OPEN, PageState.CLOSED], expires_at__lt=now)
    waiting = pages.filter(payments__state=PaymentState.WAITING)
    waiting = waiting.filter(Q(looked_at=None) | Q(looked_at__lt=now - timedelta(days=1)))
    return [*late.order_by("expires_at")[:200], *waiting.distinct().order_by("created_at")[:200]]


def look_at_page(page) -> None:
    refresh_page(page)
    waiting = Payment.objects.filter(page=page, kind=PaymentKind.REFUND, state=PaymentState.WAITING)
    for stripe_id in waiting.values_list("stripe_id", flat=True):
        look = apply_dispute if stripe_id.startswith(DISPUTES) else apply_refund
        look(page.account.stripe_account, stripe_id)


def forget_page(page) -> None:
    """Its account is gone, so Stripe can't tell us about it. A payment on its way is asked about tomorrow."""
    now = timezone.now()
    PaymentPage.objects.filter(pk=page.pk).update(looked_at=now, updated_at=now)
    over = PaymentPage.objects.filter(pk=page.pk, state__in=[PageState.OPEN, PageState.CLOSED], expires_at__lt=now)
    over.update(state=PageState.EXPIRED)


def accounts_to_look_at(now):
    busy = Q(state__in=[AccountState.CHECKING, AccountState.UNFINISHED], looked_at__lt=now - timedelta(hours=1))
    others = Q(looked_at__lt=now - timedelta(days=1))
    accounts = PaymentAccount.objects.exclude(state=AccountState.DISCONNECTED).select_related("workspace")
    return accounts.filter(busy | others | Q(looked_at=None)).order_by("looked_at")[:200]
