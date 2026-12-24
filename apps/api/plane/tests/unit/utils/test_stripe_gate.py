# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""What goes to Stripe, exactly. Nothing here opens a connection: a stand-in catches every request."""

import json
import logging
import time
from datetime import UTC, datetime
from decimal import Decimal as D
from types import SimpleNamespace
from urllib.parse import parse_qsl
from uuid import UUID

import pytest
import stripe

from plane.utils.stripe_gate import (
    AccountGone,
    BadSignature,
    GateError,
    StripeGate,
    from_stripe,
    smallest,
    to_stripe,
)

pytestmark = pytest.mark.unit

PAGE_ID = UUID(int=7)
# Made up. It opens nothing
KEY = "made-up-key"
SECRET = "whsec_test"


class Wire(stripe.HTTPClient):
    """Catches what would be sent, and answers what a test says."""

    name = "wire"

    def __init__(self, *answers):
        super().__init__()
        self.answers, self.sent = list(answers), []

    def request(self, method, url, headers, post_data=None):
        self.sent.append(SimpleNamespace(method=method, url=url, headers=headers, body=post_data))
        code, body = self.answers.pop(0)
        return json.dumps(body), code, {"Request-Id": "req_1"}

    def close(self):
        pass


def wired(*answers, keys="connect"):
    wire = Wire(*answers)
    return StripeGate(keys, KEY, SECRET, http_client=wire), wire


def session(**fields):
    return {
        **{"id": "cs_1", "object": "checkout.session", "status": "open", "payment_status": "unpaid"},
        **{"amount_total": 123450, "currency": "usd", "url": "https://checkout.stripe.com/c/1"},
        **{"expires_at": 1798020000, "payment_intent": None, **fields},
    }


@pytest.mark.parametrize(
    "amount, currency, number",
    [
        ("1234.50", "USD", 123450),
        ("500", "JPY", 500),
        ("5", "ISK", 500),
        ("5", "UGX", 500),
        ("175.50", "HUF", 17550),
    ],
)
def test_amounts_to_stripe_and_back(amount, currency, number):
    assert to_stripe(D(amount), currency) == number
    assert from_stripe(number, currency) == D(amount)


def test_what_they_cant_take():
    for currency in ("MGA", "KWD", "XXX"):
        assert smallest(currency) is None
        with pytest.raises(ValueError):
            to_stripe(D(100), currency)
    with pytest.raises(ValueError):
        to_stripe(D("0.5"), "JPY")
    assert (smallest("USD"), smallest("GBP"), smallest("JPY")) == (D("0.50"), D("0.30"), D(50))


def test_what_an_account_is_made_with():
    gate, wire = wired((200, {"id": "acct_1", "object": "v2.core.account"}))
    assert gate.make_account(row_id="row", name="Northside", email="tess@northside.test") == "acct_1"
    [sent] = wire.sent
    assert (sent.method, sent.url) == ("post", "https://api.stripe.com/v2/core/accounts")
    assert json.loads(sent.body) == {
        "contact_email": "tess@northside.test",
        "display_name": "Northside",
        "dashboard": "full",
        "defaults": {"responsibilities": {"fees_collector": "stripe", "losses_collector": "stripe"}},
        # No country and nothing asked for, so they pick their own country
        "configuration": {"merchant": {}},
    }
    assert sent.headers["Idempotency-Key"] == "account-row"
    assert sent.headers["Stripe-Version"] == "2026-12-16.endive"


def test_the_form_asks_everything_at_once():
    gate, wire = wired((200, {"object": "v2.core.account_link", "url": "https://connect.stripe.com/x"}))
    link = gate.onboarding_link("acct_1", return_url="https://us.test/a", refresh_url="https://us.test/b")
    assert link == "https://connect.stripe.com/x"
    body = json.loads(wire.sent[0].body)
    assert body["account"] == "acct_1"
    assert body["use_case"] == {
        "type": "account_onboarding",
        "account_onboarding": {
            "configurations": ["merchant"],
            "collection_options": {"fields": "eventually_due"},
            "return_url": "https://us.test/a",
            "refresh_url": "https://us.test/b",
        },
    }


def opened(keys="connect", account="acct_1"):
    gate, wire = wired((200, session()), keys=keys)
    expires = datetime(2026, 12, 22, 11, tzinfo=UTC)
    page = SimpleNamespace(id=PAGE_ID, amount=D("1234.50"), currency="USD", expires_at=expires)
    facts = gate.open_page(
        account, page, title="Invoice INV-0042", return_url="https://us.test/r", cancel_url="https://us.test/c"
    )
    return facts, wire.sent[0]


def test_what_a_page_is_opened_with():
    facts, sent = opened()
    assert dict(parse_qsl(sent.body)) == {
        "mode": "payment",
        "line_items[0][price_data][currency]": "usd",
        "line_items[0][price_data][unit_amount]": "123450",
        "line_items[0][price_data][product_data][name]": "Invoice INV-0042",
        "line_items[0][quantity]": "1",
        "client_reference_id": str(PAGE_ID),
        "metadata[libertino_page]": str(PAGE_ID),
        "payment_intent_data[metadata][libertino_page]": str(PAGE_ID),
        "submit_type": "pay",
        "locale": "auto",
        "expires_at": "1797937200",
        "adaptive_pricing[enabled]": "false",
        "integration_identifier": "libertino-invoice-qzkwmvtr",
        "success_url": "https://us.test/r",
        "cancel_url": "https://us.test/c",
    }
    assert sent.headers["Stripe-Account"] == "acct_1"
    assert sent.headers["Idempotency-Key"] == f"page-{PAGE_ID}"
    assert (facts.id, facts.state, facts.url) == ("cs_1", "open", "https://checkout.stripe.com/c/1")


def test_own_keys_send_no_account_header():
    _, sent = opened("own", "")
    assert "Stripe-Account" not in sent.headers


CARDS = "card_payments"


@pytest.mark.parametrize(
    "capabilities, state, can_take",
    [
        ({CARDS: {"status": "active"}, "sepa_debit_payments": {"status": "active"}}, "ready", ("card", "sepa_debit")),
        ({CARDS: {"status": "active"}, "sepa_debit_payments": {"status": "pending"}}, "ready", ("card",)),
        ({CARDS: {"status": "pending", "status_details": []}}, "checking", ()),
        (None, "details", ()),
        ({CARDS: {"status": "restricted", "status_details": [{"resolution": "provide_info"}]}}, "details", ()),
        ({CARDS: {"status": "restricted", "status_details": [{"resolution": "contact_stripe"}]}}, "restricted", ()),
        ({CARDS: {"status": "rejected", "status_details": [{"resolution": "no_resolution"}]}}, "restricted", ()),
        ({CARDS: {"status": "unsupported", "status_details": []}}, "restricted", ()),
    ],
)
def test_the_state_of_an_account(capabilities, state, can_take):
    merchant = {"capabilities": capabilities}
    gate, wire = wired((200, {"id": "acct_1", "object": "v2.core.account", "configuration": {"merchant": merchant}}))
    facts = gate.account("acct_1")
    assert (facts.state, facts.can_take) == (state, can_take)
    assert "configuration.merchant" in wire.sent[0].url.replace("%5B", "[")


def test_a_page_that_was_paid():
    charge = {"id": "ch_1", "object": "charge", "created": 1798000000, "payment_method_details": {"type": "sepa_debit"}}
    payment = {"id": "pi_1", "object": "payment_intent", "status": "processing", "latest_charge": charge}
    gate, wire = wired((200, session(status="complete", payment_intent=payment)))
    facts = gate.page("acct_1", "cs_1")
    assert (facts.state, facts.is_paid, facts.is_processing) == ("complete", False, True)
    assert (facts.payment_id, facts.how, facts.amount, facts.currency) == ("pi_1", "bank_debit", D("1234.50"), "USD")
    assert "payment_intent.latest_charge" in wire.sent[0].url


def refusal(code):
    return {"error": {"code": code, "message": f"Something about {KEY}", "type": "invalid_request_error"}}


def test_a_page_that_isnt_open_cant_be_closed():
    gate, _ = wired((400, refusal("resource_already_exists")), (200, session(status="complete")))
    assert gate.close_page("acct_1", "cs_1") is False
    gate, _ = wired((200, session(status="expired")))
    assert gate.close_page("acct_1", "cs_1") is True


def test_errors_are_ours_and_say_nothing_about_the_key(caplog):
    logging.getLogger("plane.api").addHandler(caplog.handler)
    gate, _ = wired((400, refusal("amount_too_small")), (403, refusal("account_invalid")))
    with pytest.raises(GateError) as small:
        gate.page("acct_1", "cs_1")
    assert small.value.code == "amount_too_small"
    with pytest.raises(AccountGone) as gone:
        gate.page("acct_1", "cs_1")
    assert KEY not in f"{caplog.text}{small.value}{gone.value}"
    assert "amount_too_small" in caplog.text and "req_1" in caplog.text


@pytest.mark.parametrize(
    "status, state",
    [
        ("succeeded", "done"),
        ("pending", "waiting"),
        ("requires_action", "waiting"),
        ("failed", "failed"),
        ("canceled", "failed"),
    ],
)
def test_a_refund(status, state):
    refund = {"id": "re_1", "object": "refund", "amount": 500, "currency": "jpy", "payment_intent": "pi_1"}
    gate, _ = wired((200, {**refund, "status": status, "created": 1798000000}))
    facts = gate.refund("acct_1", "re_1")
    assert (facts.payment_id, facts.amount, facts.currency, facts.state) == ("pi_1", D(500), "JPY", state)


@pytest.mark.parametrize(
    "status, state",
    [
        ("warning_needs_response", "question"),
        ("needs_response", "open"),
        ("under_review", "open"),
        ("won", "won"),
        ("lost", "lost"),
    ],
)
def test_a_dispute(status, state):
    dispute = {"id": "du_1", "object": "dispute", "amount": 110000, "currency": "usd", "payment_intent": "pi_1"}
    gate, _ = wired((200, {**dispute, "status": status}))
    assert gate.dispute("acct_1", "du_1").state == state


def signed(body, when=None):
    return stripe.WebhookSignature.generate_signature_header(body, SECRET, timestamp=int(when or time.time()))


def test_messages():
    gate, _ = wired()
    body = json.dumps(
        {
            **{"id": "evt_1", "object": "event", "type": "refund.created", "account": "acct_1", "livemode": False},
            "data": {"object": {"id": "re_1", "object": "refund"}},
        }
    )
    facts = gate.read_message(body.encode(), signed(body))
    assert (facts.id, facts.kind, facts.account, facts.object_id) == ("evt_1", "refund.created", "acct_1", "re_1")
    assert facts.is_live is False
    for payload, signature in (
        (body, ""),
        (body, "nonsense"),
        (body.replace("re_1", "re_2"), signed(body)),
        (body, signed(body, time.time() - 360)),
    ):
        with pytest.raises(BadSignature):
            gate.read_message(payload.encode(), signature)
    with pytest.raises(BadSignature):
        StripeGate("own", KEY, "").read_message(body.encode(), signed(body))
