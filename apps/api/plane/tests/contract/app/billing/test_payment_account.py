# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""An agency connects its own Stripe account. Stripe is in memory here."""

import logging

import pytest

from plane.db.models import InvoiceState, PaymentAccount, PaymentPage
from plane.license.models import Instance, InstanceAdmin, InstanceConfiguration
from plane.license.utils.encryption import encrypt_data
from plane.tests.contract.app.billing.conftest import Person
from plane.tests.contract.app.billing.test_payments import at_once
from plane.tests.factories import UserFactory, WorkspaceFactory, WorkspaceMemberFactory
from plane.utils.cache import invalidate_cache_directly
from plane.utils.modules import turn_on

pytestmark = [pytest.mark.contract, pytest.mark.django_db]

ACCOUNT = "payment-account/"
CHECK = f"{ACCOUNT}check/"
# Made up. It opens nothing
KEY = "made-up-key-of-nobody"


@pytest.fixture
def southside():
    """Another agency on this server, and its admin."""
    ws = WorkspaceFactory(name="Southside", slug="southside", owner=(owner := UserFactory()))
    WorkspaceMemberFactory(workspace=ws, member=owner, role=20)
    turn_on(ws, "billing")
    return Person(owner, base="/api/workspaces/southside")


@pytest.fixture
def server(db):
    return Instance.objects.create(
        instance_name="Here", instance_id="here", current_version="1", last_checked_at="2026-12-22T00:00Z"
    )


class TestConnecting:
    def test_connect_and_come_back(self, admin, stripe):
        assert admin.ok("get", ACCOUNT) == {"state": None, "is_offered": True}
        url = admin.ok("post", ACCOUNT)["url"]
        assert url.startswith("https://connect.stripe.com/")
        assert stripe.return_url.endswith("/northside/settings/online-payments?returned=1")
        assert stripe.made == [{"name": "Northside", "email": admin.user.email}]
        found = admin.ok("post", CHECK)
        assert (found["state"], found["can_take"]) == ("unfinished", [])
        [stripe_account] = stripe.accounts
        stripe.finish_form(stripe_account)
        found = admin.ok("post", CHECK)
        assert found.pop("connected_at")
        assert found == {
            **{"state": "ready", "keys": "connect", "is_offered": True, "is_live": False},
            **{"can_take": ["card"], "allows_part": False, "connected_by": "Tess Hill"},
        }
        # There's nothing to fill in anymore
        assert admin.ok("post", ACCOUNT) == {"url": None}

    def test_a_new_link_every_time(self, admin, stripe):
        first, second = (admin.ok("post", ACCOUNT)["url"] for _ in range(2))
        assert first != second
        assert len(stripe.accounts) == PaymentAccount.objects.count() == 1

    @pytest.mark.django_db(transaction=True)
    def test_pressing_twice_makes_one_account(self, admin, stripe):
        answers = at_once(*[lambda: Person(admin.user).call("post", ACCOUNT)] * 2)
        assert [answer.status_code for answer in answers] == [200, 200], answers
        assert len(stripe.accounts) == PaymentAccount.objects.count() == 1

    def test_stripe_wants_more_later(self, admin, stripe, account, messages, commit):
        stripe.finish_form(account.stripe_account, state="details")
        assert commit(admin.ok, "post", CHECK)["state"] == "restricted"
        assert [message["subject"] for message in messages] == [
            "Stripe needs more details before Northside can take payments."
        ]
        # They can go on with the form
        assert admin.ok("post", ACCOUNT)["url"]

    def test_parts(self, admin, account):
        assert admin.ok("patch", ACCOUNT, {"allows_part": True})["allows_part"] is True
        assert admin.call("patch", ACCOUNT, {"allows_part": "maybe"}).status_code == 400

    def test_stripe_is_down(self, admin, stripe):
        stripe.trouble = ""
        answer = admin.call("post", ACCOUNT)
        assert (answer.status_code, answer.data["error"]) == (502, "Stripe didn't answer. Try again in a minute.")
        assert admin.ok("post", ACCOUNT)["url"]
        assert len(stripe.accounts) == PaymentAccount.objects.count() == 1

    def test_live_needs_https(self, admin, stripe, settings):
        stripe.is_live, settings.WEB_URL = True, "http://agency.test"
        assert "https" in admin.refused("post", ACCOUNT)[0]
        settings.WEB_URL = "https://agency.test"
        assert admin.ok("post", ACCOUNT)["url"]


class TestStopping:
    def test_open_pages_close(self, admin, stripe, account, sent_invoice, contact, bakery, work, commit):
        invoice, cleo = sent_invoice(), contact(bakery, handles_invoices=True)
        cleo.ok("post", f"invoices/{invoice.id}/pay/")
        assert commit(admin.ok, "delete", ACCOUNT) == {"state": None, "is_offered": True}
        assert PaymentPage.objects.get().state == "closed"
        work()
        assert [page.state for page in stripe.pages.values()] == ["expired"]
        assert cleo.ok("get", f"invoices/{invoice.id}/pay/")["why_not"] == "not_ready"
        assert admin.refused("post", CHECK)[0] == "Connect Stripe first."
        assert admin.refused("delete", ACCOUNT)[0] == "Connect Stripe first."

    def test_connect_again_after_stopping(self, admin, stripe, account):
        admin.ok("delete", ACCOUNT)
        assert admin.ok("post", ACCOUNT) == {"url": None}
        again = PaymentAccount.objects.get()
        assert (again.pk, again.stripe_account, again.state) == (account.pk, account.stripe_account, "ready")

    def test_connect_again_after_removing_us_inside_stripe(self, admin, stripe, account):
        admin.ok("delete", ACCOUNT)
        stripe.forget(account.stripe_account)
        assert admin.ok("post", ACCOUNT)["url"]
        old, new = PaymentAccount.objects.order_by("created_at")
        assert (old.pk, old.state, new.state) == (account.pk, "disconnected", "unfinished")
        assert new.stripe_account != old.stripe_account

    def test_the_account_is_gone(self, admin, stripe, account):
        stripe.forget(account.stripe_account)
        assert admin.ok("post", CHECK) == {"state": None, "is_offered": True}

    def test_another_key_on_this_server(self, admin, stripe, account, sent_invoice, contact, bakery):
        """Someone went from test to live. The old account says nothing about real money."""
        invoice, cleo = sent_invoice(), contact(bakery, handles_invoices=True)
        stripe.is_live = True
        assert cleo.ok("get", f"invoices/{invoice.id}/pay/")["why_not"] == "not_ready"


class TestWho:
    @pytest.mark.parametrize("money, role", [("all", 15), ("own", 15), ("none", 15), ("none", 5)])
    def test_only_admins(self, person, stripe, account, money, role):
        someone = person(money=money, role=role)
        for method, path in (("get", ACCOUNT), ("post", ACCOUNT), ("patch", ACCOUNT), ("delete", ACCOUNT)):
            assert someone.call(method, path, {"allows_part": True}).status_code == 403, method
        assert someone.call("post", CHECK).status_code == 403
        account.refresh_from_db()
        assert (account.state, account.allows_part) == ("ready", False)

    def test_another_workspace(self, admin, southside, stripe, account):
        assert southside.ok("get", ACCOUNT) == {"state": None, "is_offered": True}
        assert southside.refused("delete", ACCOUNT)[0] == "Connect Stripe first."
        southside.ok("post", ACCOUNT)
        assert len(stripe.accounts) == 2
        assert Person(admin.user, base=southside.base).call("get", ACCOUNT).status_code == 403
        assert Person(admin.user, base=southside.base).call("post", ACCOUNT).status_code == 403

    def test_own_keys_need_the_servers_admin(self, admin, stripe, server, person, sent_invoice, contact, bakery):
        stripe.keys = "own"
        answer = admin.call("post", ACCOUNT)
        text = "Only the person who runs this server can use its Stripe keys."
        assert (answer.status_code, answer.data["error"]) == (403, text)
        assert not PaymentAccount.objects.exists()
        InstanceAdmin.objects.create(user=admin.user, instance=server, role=20)
        assert admin.ok("post", ACCOUNT) == {"url": None}
        assert (admin.ok("get", ACCOUNT)["state"], stripe.accounts) == ("ready", {})
        # Running the server isn't enough
        runs_it = person(money="all")
        InstanceAdmin.objects.create(user=runs_it.user, instance=server, role=20)
        assert runs_it.call("post", ACCOUNT).status_code == 403
        invoice, cleo = sent_invoice(), contact(bakery, handles_invoices=True)
        assert cleo.ok("post", f"invoices/{invoice.id}/pay/")["url"]
        assert stripe.opened["account"] == ""

    def test_no_key_on_this_server(self, admin, sent_invoice, contact, bakery, monkeypatch):
        monkeypatch.setattr("plane.utils.stripe_gate.gate", lambda: None)
        assert admin.ok("get", ACCOUNT) == {"state": None, "is_offered": False}
        assert admin.refused("post", ACCOUNT)[0] == "Online payments aren't set up on this server."
        invoice, cleo = sent_invoice(), contact(bakery, handles_invoices=True)
        assert cleo.ok("get", f"invoices/{invoice.id}/pay/")["why_not"] == "not_ready"
        assert InvoiceState.SENT == invoice.state


class TestTheKey:
    @pytest.fixture
    def rows(self, db):
        # The page is kept for hours, also from another test
        invalidate_cache_directly("/api/instances/configurations/", user=False)
        for key, value in {"STRIPE_SECRET_KEY": KEY, "STRIPE_MESSAGE_SECRET": "whsec_test"}.items():
            InstanceConfiguration.objects.create(
                key=key, value=encrypt_data(value), category="STRIPE", is_encrypted=True
            )

    def test_nobody_reads_it_back(self, admin, rows, server, caplog):
        InstanceAdmin.objects.create(user=admin.user, instance=server, role=20)
        with caplog.at_level(logging.DEBUG):
            answer = admin.get("/api/instances/configurations/")
            changed = admin.patch("/api/instances/configurations/", {"STRIPE_SECRET_KEY": KEY}, format="json")
            admin.ok("get", ACCOUNT)
        assert (answer.status_code, changed.status_code) == (200, 200)
        found = {row["key"]: (row["value"], row["is_filled_in"]) for row in answer.data if "STRIPE" in row["key"]}
        assert found == {"STRIPE_SECRET_KEY": ("", True), "STRIPE_MESSAGE_SECRET": ("", True)}
        assert KEY not in answer.content.decode() + changed.content.decode() + caplog.text
        assert "whsec_test" not in answer.content.decode() + caplog.text

    def test_an_empty_form_keeps_it(self, admin, rows, server):
        InstanceAdmin.objects.create(user=admin.user, instance=server, role=20)

        def send(value):
            data = {"STRIPE_SECRET_KEY": value}
            [row] = admin.patch("/api/instances/configurations/", data, format="json").data
            return row["is_filled_in"]

        assert [send(""), send(None)] == [True, False]
