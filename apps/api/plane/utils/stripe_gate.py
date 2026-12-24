# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""The only file that talks to Stripe. Everyone else asks ``gate()``, and gets plain facts back.

Payments are made on the agency's own account, and Stripe pays out to them. Nothing here takes a fee, moves money
between accounts, or charges on our own account.

Without a key on this server there is no gate. The key is never logged: of an error only its code and the id of the
request are kept, since the text can hold a part of the key.
"""

# Python imports
import logging
from dataclasses import dataclass
from datetime import UTC, datetime
from decimal import Decimal

# Third party imports
import stripe

# Module imports
from plane.license.utils.instance_value import get_configuration_value
from plane.utils.budget import decimals, round_money

logger = logging.getLogger("plane.api")

VERSION = "2026-12-16.endive"
SECONDS = 10
RETRIES = 2
# How long a page stays open
PAGE_MINUTES = 60
INTEGRATION = "libertino-invoice-qzkwmvtr"

# https://docs.stripe.com/currencies
CURRENCIES = set(
    "USD AED AFN ALL AMD ANG AOA ARS AUD AWG AZN BAM BBD BDT BIF BMD BND BOB BRL BSD BWP BYN BZD CAD CDF CHF CLP CNY "
    "COP CRC CVE CZK DJF DKK DOP DZD EGP ETB EUR FJD FKP GBP GEL GIP GMD GNF GTQ GYD HKD HNL HTG HUF IDR ILS INR ISK "
    "JMD JPY KES KGS KHR KMF KRW KYD KZT LAK LBP LKR LRD LSL MAD MDL MKD MMK MNT MOP MUR MVR MWK MXN MYR MZN NAD NGN "
    "NIO NOK NPR NZD PAB PEN PGK PHP PKR PLN PYG QAR RON RSD RUB RWF SAR SBD SCR SEK SGD SHP SLE SOS SRD STD SZL THB "
    "TJS TOP TRY TTD TWD TZS UAH UGX UYU UZS VND VUV WST XAF XCD XCG XOF XPF YER ZAR ZMW".split()
)
# They have no cents, and Stripe still wants them times a hundred
TIMES_HUNDRED = {"ISK", "UGX"}
SMALLEST = {
    **{"AED": "2.00", "CZK": "15.00", "DKK": "2.50", "GBP": "0.30", "HKD": "4.00", "HUF": "175.00", "JPY": "50"},
    **{"KRW": "50", "MXN": "10.00", "MYR": "2.00", "NOK": "3.00", "PLN": "2.00", "RON": "2.00", "SEK": "3.00"},
    "THB": "10.00",
}
DEBITS = {"sepa_debit", "us_bank_account", "bacs_debit", "acss_debit", "au_becs_debit", "nz_bank_account"}


class GateError(Exception):
    """Stripe said no, or nothing. ``code`` is Stripe's own word for it, empty when it didn't answer."""

    def __init__(self, code="", request_id=""):
        super().__init__(f"Stripe: {code or 'no answer'} ({request_id or 'no request'})")
        self.code = code


class AccountGone(GateError):
    """We lost access to this account, or it was closed."""


class BadSignature(Exception):
    """A message that isn't from Stripe, or an old one."""


@dataclass(frozen=True)
class AccountFacts:
    # ready, checking, details when they have to fill something in, or restricted
    state: str
    can_take: tuple[str, ...] = ()


@dataclass(frozen=True)
class PageFacts:
    id: str
    # open, complete or expired
    state: str
    is_paid: bool = False
    # The bank still has to say something about it
    is_processing: bool = False
    payment_id: str = ""
    amount: Decimal = Decimal(0)
    currency: str = ""
    how: str = ""
    url: str = ""
    expires_at: datetime | None = None
    paid_at: datetime | None = None


@dataclass(frozen=True)
class PaymentFacts:
    id: str
    # Of ours. None: something else they sold through the same account
    page_id: str | None


@dataclass(frozen=True)
class RefundFacts:
    id: str
    payment_id: str
    amount: Decimal
    currency: str
    # done, waiting or failed
    state: str
    at: datetime | None = None


@dataclass(frozen=True)
class DisputeFacts:
    id: str
    payment_id: str
    amount: Decimal
    currency: str
    # question, open, won or lost
    state: str


@dataclass(frozen=True)
class MessageFacts:
    id: str
    kind: str
    account: str
    object_id: str
    is_live: bool


# Amounts


def _factor(currency) -> int:
    if currency not in CURRENCIES:
        raise ValueError(f"Stripe doesn't take {currency}")
    return 100 if decimals(currency) or currency in TIMES_HUNDRED else 1


def to_stripe(amount: Decimal, currency: str) -> int:
    """An amount the way Stripe wants it: "12.34" is 1234. ValueError for a currency they can't take."""
    found = amount * _factor(currency)
    if found != found.to_integral_value() or amount != round_money(amount, currency):
        raise ValueError(f"{amount} is too precise for {currency}")
    return int(found)


def from_stripe(amount: int, currency: str) -> Decimal:
    return round_money(Decimal(amount) / _factor(currency), currency)


def smallest(currency: str) -> Decimal | None:
    """The least that can be paid online. None when this currency can't be.

    Stripe looks at the currency of the agency's own bank account too, so it may still say no.
    """
    if currency not in CURRENCIES:
        return None
    return Decimal(SMALLEST.get(currency, "0.50" if decimals(currency) else "1"))


# Reading answers


def _get(found, *names):
    """A field of an answer, however deep. None when any of them isn't there."""
    for name in names:
        if found is None or isinstance(found, str):
            return None
        found = found.get(name) if isinstance(found, dict) else getattr(found, name, None)
    return found


def _id(found) -> str:
    """Stripe sends a whole object, or only its id."""
    return found if isinstance(found, str) else _get(found, "id") or ""


def _moment(seconds) -> datetime | None:
    return datetime.fromtimestamp(seconds, UTC) if seconds else None


def _money(found) -> dict:
    currency = found.currency.upper()
    return {"amount": from_stripe(found.amount, currency), "currency": currency}


def _account_facts(account) -> AccountFacts:
    if _get(account, "closed"):
        raise AccountGone("account_closed")
    capabilities = _get(account, "configuration", "merchant", "capabilities")
    capabilities = capabilities.to_dict() if hasattr(capabilities, "to_dict") else capabilities or {}
    states = {name: value for name, value in capabilities.items() if isinstance(value, dict) and "status" in value}
    can_take = [name.removesuffix("_payments") for name, value in states.items() if value["status"] == "active"]
    cards = states.get("card_payments")
    if cards is None:
        state = "details"
    elif cards["status"] == "active":
        state = "ready"
    elif cards["status"] == "pending":
        state = "checking"
    else:
        ways_out = {detail.get("resolution") for detail in cards.get("status_details") or []}
        can_fix = cards["status"] == "restricted" and "provide_info" in ways_out
        state = "details" if can_fix else "restricted"
    return AccountFacts(state, tuple(sorted(can_take)))


def _page_facts(session) -> PageFacts:
    payment = _get(session, "payment_intent")
    charge = _get(payment, "latest_charge")
    kind = _get(charge, "payment_method_details", "type")
    currency = session.currency.upper()
    return PageFacts(
        id=session.id,
        state=session.status,
        is_paid=session.payment_status == "paid",
        is_processing=_get(payment, "status") == "processing",
        payment_id=_id(payment),
        amount=from_stripe(session.amount_total, currency),
        currency=currency,
        how="bank_debit" if kind in DEBITS else "card" if kind == "card" else "other",
        url=_get(session, "url") or "",
        expires_at=_moment(_get(session, "expires_at")),
        paid_at=_moment(_get(charge, "created")),
    )


class StripeGate:
    def __init__(self, keys, secret_key, message_secret="", http_client=None):
        self.keys = keys
        self.is_live = "_live_" in secret_key
        self._message_secret = message_secret
        self._stripe = stripe.StripeClient(
            secret_key,
            stripe_version=VERSION,
            max_network_retries=RETRIES,
            http_client=http_client or stripe.RequestsClient(timeout=SECONDS),
        )

    def _ask(self, call, *args, account="", key="", **kwargs):
        """One call. Errors come back as ours, without what Stripe wrote."""
        options = {"stripe_account": account} if account else {}
        if key:
            options["idempotency_key"] = key
        try:
            return call(*args, options=options, **kwargs)
        except stripe.StripeError as error:
            # A payment on a page can have its reason one level deeper
            code = error.code or _get(error.error, "code") or type(error).__name__
            if isinstance(error, stripe.APIConnectionError):
                code = ""
            trouble = AccountGone if code == "account_invalid" else GateError
            logger.warning("Stripe refused a call: %s, request %s", code or "no answer", error.request_id)
            raise trouble(code, error.request_id) from None

    # Accounts

    def make_account(self, *, row_id, name, email) -> str:
        """An account of their own, which they run themselves. Stripe charges them its fees, and carries the losses.

        Without a country or what it should be able to do: once either is given, they can't pick their country.
        """
        account = self._ask(
            self._stripe.v2.core.accounts.create,
            {
                "contact_email": email,
                "display_name": name,
                "dashboard": "full",
                "defaults": {"responsibilities": {"fees_collector": "stripe", "losses_collector": "stripe"}},
                "configuration": {"merchant": {}},
            },
            key=f"account-{row_id}",
        )
        return account.id

    def onboarding_link(self, account: str, *, return_url, refresh_url) -> str:
        """Stripe's own form. The link works once, for a few minutes."""
        form = {
            "configurations": ["merchant"],
            "collection_options": {"fields": "eventually_due"},
            "return_url": return_url,
            "refresh_url": refresh_url,
        }
        link = self._ask(
            self._stripe.v2.core.account_links.create,
            {"account": account, "use_case": {"type": "account_onboarding", "account_onboarding": form}},
        )
        return link.url

    def account(self, account: str) -> AccountFacts:
        """What it can take now. Raises ``AccountGone`` when we lost access."""
        if not account:
            # The server's own key. It works when it can read pages
            try:
                self._ask(self._stripe.v1.checkout.sessions.list, {"limit": 1})
            except GateError as error:
                if error.code == "AuthenticationError":
                    raise AccountGone(error.code) from None
                raise
            return AccountFacts("ready")
        try:
            found = self._ask(
                self._stripe.v2.core.accounts.retrieve, account, {"include": ["configuration.merchant", "requirements"]}
            )
        except GateError as error:
            if error.code in ("PermissionError", "not_found", "resource_missing"):
                raise AccountGone(error.code) from None
            raise
        return _account_facts(found)

    # Pages

    def open_page(self, account: str, page, *, title, return_url, cancel_url) -> PageFacts:
        """A page for one amount. It says nothing about the client."""
        about = {"libertino_page": str(page.id)}
        price = {
            "currency": page.currency.lower(),
            "unit_amount": to_stripe(page.amount, page.currency),
            "product_data": {"name": title},
        }
        session = self._ask(
            self._stripe.v1.checkout.sessions.create,
            {
                "mode": "payment",
                "line_items": [{"price_data": price, "quantity": 1}],
                "client_reference_id": str(page.id),
                "metadata": about,
                "payment_intent_data": {"metadata": about},
                "submit_type": "pay",
                "locale": "auto",
                "expires_at": int(page.expires_at.timestamp()),
                "adaptive_pricing": {"enabled": False},
                "integration_identifier": INTEGRATION,
                "success_url": return_url,
                "cancel_url": cancel_url,
            },
            account=account,
            key=f"page-{page.id}",
        )
        return _page_facts(session)

    def page(self, account: str, session_id: str) -> PageFacts:
        more = {"expand": ["payment_intent.latest_charge"]}
        return _page_facts(self._ask(self._stripe.v1.checkout.sessions.retrieve, session_id, more, account=account))

    def close_page(self, account: str, session_id: str) -> bool:
        """False when it isn't open anymore, such as when someone paid on it meanwhile."""
        try:
            self._ask(self._stripe.v1.checkout.sessions.expire, session_id, account=account)
        except AccountGone:
            raise
        except GateError as error:
            if not error.code or error.code in ("RateLimitError", "APIError", "AuthenticationError"):
                raise
            return self.page(account, session_id).state == "expired"
        return True

    # What happened to a payment

    def payment(self, account: str, payment_id: str) -> PaymentFacts:
        found = self._ask(self._stripe.v1.payment_intents.retrieve, payment_id, account=account)
        return PaymentFacts(found.id, _get(found, "metadata", "libertino_page"))

    def refund(self, account: str, refund_id: str) -> RefundFacts:
        found = self._ask(self._stripe.v1.refunds.retrieve, refund_id, account=account)
        state = {"succeeded": "done", "failed": "failed", "canceled": "failed"}.get(found.status, "waiting")
        at = _moment(_get(found, "created"))
        return RefundFacts(found.id, _id(_get(found, "payment_intent")), **_money(found), state=state, at=at)

    def dispute(self, account: str, dispute_id: str) -> DisputeFacts:
        found = self._ask(self._stripe.v1.disputes.retrieve, dispute_id, account=account)
        # A bank that only asks has a status of its own. No money moves then
        is_question = found.status.startswith("warning_") or found.status == "prevented"
        state = "question" if is_question else found.status if found.status in ("won", "lost") else "open"
        return DisputeFacts(found.id, _id(_get(found, "payment_intent")), **_money(found), state=state)

    # Messages

    def read_message(self, body: bytes, signature: str) -> MessageFacts:
        if not self._message_secret or not signature:
            raise BadSignature
        try:
            event = self._stripe.construct_event(body, signature, self._message_secret)
        except (stripe.SignatureVerificationError, ValueError, KeyError, IndexError):
            raise BadSignature from None
        return MessageFacts(
            id=event.id,
            kind=event.type,
            account=_get(event, "account") or "",
            object_id=_id(_get(event, "data", "object")),
            is_live=bool(event.livemode),
        )


def gate() -> StripeGate | None:
    """None when this server has no key."""
    keys, secret_key, message_secret = get_configuration_value(
        [
            {"key": "STRIPE_KEYS", "default": "connect"},
            {"key": "STRIPE_SECRET_KEY", "default": ""},
            {"key": "STRIPE_MESSAGE_SECRET", "default": ""},
        ]
    )
    if not secret_key:
        return None
    return StripeGate("own" if keys == "own" else "connect", secret_key, message_secret or "")
