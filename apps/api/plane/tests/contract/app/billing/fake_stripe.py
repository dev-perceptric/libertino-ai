# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""A Stripe that lives in memory, with the same ways in as ``StripeGate``. Nothing leaves the machine."""

from dataclasses import replace
from datetime import timedelta
from itertools import count
from threading import Lock

from django.utils import timezone

from plane.utils.stripe_gate import (
    AccountFacts,
    AccountGone,
    BadSignature,
    DisputeFacts,
    GateError,
    MessageFacts,
    PageFacts,
    PaymentFacts,
    RefundFacts,
)


class FakeStripe:
    def __init__(self, keys="connect", is_live=False):
        self.keys, self.is_live = keys, is_live
        self.accounts, self.pages, self.payments, self.refunds, self.disputes = {}, {}, {}, {}, {}
        # What was opened, by the key that keeps Stripe from doing it twice
        self.keys_used, self.made, self.asked = {}, [], []
        # The next call that isn't about an account raises this, once
        self.trouble = None
        # Runs before a page is opened, for what happens meanwhile
        self.meanwhile = None
        self._number, self._lock = count(1), Lock()

    def _new(self, prefix):
        with self._lock:
            return f"{prefix}_{next(self._number)}"

    def _ask(self, name, account=""):
        self.asked.append(name)
        if account and account not in self.accounts:
            raise AccountGone("account_invalid")
        trouble, self.trouble = self.trouble, None
        if trouble is not None:
            raise GateError(trouble)

    # As the real one

    def make_account(self, *, row_id, name, email):
        with self._lock:
            known = self.keys_used.get(row_id)
        if known:
            return known
        account = self._new("acct")
        with self._lock:
            account = self.keys_used.setdefault(row_id, account)
        self.accounts[account] = AccountFacts("details")
        self.made.append({"name": name, "email": email})
        return account

    def onboarding_link(self, account, *, return_url, refresh_url):
        self._ask("link", account)
        self.return_url = return_url
        return f"https://connect.stripe.com/{self._new('link')}"

    def account(self, account):
        self._ask("account", account)
        return self.accounts[account] if account else AccountFacts("ready")

    def open_page(self, account, page, *, title, return_url, cancel_url):
        if self.meanwhile:
            meanwhile, self.meanwhile = self.meanwhile, None
            meanwhile()
        self._ask("open", account)
        session = self.keys_used.setdefault(str(page.id), self._new("cs"))
        self.pages[session] = PageFacts(
            id=session,
            state="open",
            amount=page.amount,
            currency=page.currency,
            url=f"https://checkout.stripe.com/{session}",
            expires_at=timezone.now() + timedelta(hours=1),
        )
        self.opened = {"title": title, "return_url": return_url, "cancel_url": cancel_url, "account": account}
        self.payments[session] = str(page.id)
        return self.pages[session]

    def page(self, account, session_id):
        self._ask("page", account)
        return self.pages[session_id]

    def close_page(self, account, session_id):
        self._ask("close", account)
        if self.pages[session_id].state != "open":
            return self.pages[session_id].state == "expired"
        self.expire(session_id)
        return True

    def payment(self, account, payment_id):
        self._ask("payment", account)
        return PaymentFacts(payment_id, self.payments.get(payment_id))

    def refund(self, account, refund_id):
        self._ask("refund", account)
        return self.refunds[refund_id]

    def dispute(self, account, dispute_id):
        self._ask("dispute", account)
        return self.disputes[dispute_id]

    def read_message(self, body, signature):
        if signature != "fine":
            raise BadSignature
        event, kind, account, about = body.decode().split("|")
        return MessageFacts(event, kind, account, about, self.is_live)

    # What people do over there

    def finish_form(self, account, can_take=("card",), state="ready"):
        self.accounts[account] = AccountFacts(state, tuple(can_take) if state == "ready" else ())

    def forget(self, account):
        """They removed us, or closed it."""
        del self.accounts[account]

    def pay(self, session, how="card", slow=False):
        """The client pays on a page. ``slow``: their bank takes days. Returns the id of the payment."""
        payment = self._new("pi")
        self.payments[payment] = self.payments[session]
        self.pages[session] = replace(
            self.pages[session],
            **{"state": "complete", "is_paid": not slow, "is_processing": slow, "payment_id": payment},
            **{"how": "bank_debit" if slow else how, "paid_at": timezone.now()},
        )
        return payment

    def bank_says(self, session, is_fine):
        self.pages[session] = replace(self.pages[session], is_paid=is_fine, is_processing=False)

    def expire(self, session):
        self.pages[session] = replace(self.pages[session], state="expired")

    def give_back(self, payment, amount, currency="USD", state="done", refund=None):
        refund = refund or self._new("re")
        self.refunds[refund] = RefundFacts(refund, payment, amount, currency, state, timezone.now())
        return refund

    def contest(self, payment, amount, state="open", currency="USD", dispute=None):
        dispute = dispute or self._new("dp")
        self.disputes[dispute] = DisputeFacts(dispute, payment, amount, currency, state)
        return dispute
