# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Who we are, where the money goes, tax rates, and what goes on a client's invoices."""

import json

import pytest

from plane.bgtasks import notify_task
from plane.db.models import (
    BillingSettings,
    ClientContact,
    NotificationSwitch,
    RecordActivity,
    TaxRate,
)
from plane.tests.contract.app.billing.conftest import Person
from plane.tests.contract.app.billing.test_invoice_records import make_invoice
from plane.utils.billing import check_iban, rate_for
from plane.utils.modules import turn_off

pytestmark = [pytest.mark.contract, pytest.mark.django_db]

IBAN = "NL91ABNA0417164300"
ADDRESS = {"line1": "Kade 1", "postal_code": "1011 AB", "city": "Amsterdam", "country": "NL"}
ONE_LINE = "Kade 1, 1011 AB, Amsterdam, NL"
OURS = {
    "legal_name": "Northside BV",
    "address": ADDRESS,
    "payment_days": 30,
    "bank": {"holder": "Northside BV", "iban": IBAN},
    "answered_tax": True,
}


@pytest.fixture
def sent(monkeypatch, django_capture_on_commit_callbacks):
    """Do something, and get the messages it mails to the team."""

    def run(change):
        mails = []
        monkeypatch.setattr(
            notify_task,
            "_send",
            lambda emails, workspace, path, subject, heading, body, button, quote="": mails.append(
                {"to": sorted(emails), "path": path, "subject": subject, "body": body, "button": button}
            ),
        )
        monkeypatch.setattr(notify_task.send_record_emails, "delay", notify_task.send_record_emails)
        with django_capture_on_commit_callbacks(execute=True):
            change()
        return mails

    return run


@pytest.mark.parametrize(
    "iban, ok",
    [
        ("NL91 ABNA 0417 1643 00", True),
        ("nl91abna0417164300", True),
        ("NL92ABNA0417164300", False),
        ("GB82WEST12345698765432", True),
        ("NL91", False),
        ("NL91ABNA04171643000", False),
        ("ZZ91ABNA0417164300", False),
        ("", False),
        ("NL91ABNA041716430é", False),
    ],
)
def test_iban(admin, iban, ok):
    if ok:
        assert check_iban(iban) == iban.replace(" ", "").upper()
        return
    with pytest.raises(ValueError):
        check_iban(iban)
    if iban:
        answer = admin.refused("patch", "billing-settings/", {"bank": {"holder": "Northside", "iban": iban}})
        assert answer == ("This IBAN isn't right. Check it for a typo.", "iban")
        assert not BillingSettings.objects.exists()


class TestOurDetails:
    def test_the_first_time(self, admin):
        found = admin.ok("get", "billing-settings/")
        assert found == {
            "legal_name": "",
            "address": {"line1": "", "line2": "", "postal_code": "", "city": "", "region": "", "country": ""},
            "tax_number": "",
            "company_number": "",
            "payment_days": None,
            "language": "en",
            "names_people": False,
            "note": "",
            "email_text": "",
            "bank": {},
            "answered_tax": False,
            "missing": ["legal_name", "address", "bank", "payment_days", "tax"],
            "can_edit": True,
            "is_set_up": False,
            "id": None,
            "style": {"name": "Northside", "logo": "", "accent_color": "#006399", "font": "inter", "footer": ""},
        }
        assert not BillingSettings.objects.exists()

    def test_each_step_is_kept(self, admin):
        admin.ok("patch", "billing-settings/", {"legal_name": "Northside BV", "address": ADDRESS})
        found = admin.ok("patch", "billing-settings/", {"payment_days": 30, "note": "Thanks!", "names_people": True})
        assert (found["legal_name"], found["payment_days"]) == ("Northside BV", 30)
        assert RecordActivity.objects.get(field="address").new_value == ONE_LINE
        assert found["missing"] == ["bank", "tax"]
        assert found["address"] == {**ADDRESS, "line2": "", "region": ""}
        found = admin.ok(
            "patch", "billing-settings/", {"bank": {"holder": "Northside BV", "iban": "NL91 ABNA 0417 1643 00"}}
        )
        assert (found["bank"], found["missing"]) == ({"holder": "Northside BV", "iban": IBAN}, ["tax"])
        assert admin.ok("patch", "billing-settings/", {"answered_tax": True})["missing"] == []
        assert found["is_set_up"] is True
        assert BillingSettings.objects.count() == 1

    def test_a_tax_number_is_needed_once_there_is_a_rate(self, ws, admin):
        admin.ok("patch", "billing-settings/", OURS)
        rate = TaxRate.objects.create(workspace=ws, name="VAT 21%", percent=21)
        assert admin.ok("get", "billing-settings/")["missing"] == ["tax_number"]
        rate.delete()
        assert admin.ok("get", "billing-settings/")["missing"] == []

    @pytest.mark.parametrize(
        "bank, is_missing",
        [
            ({"iban": IBAN}, True),
            ({"holder": "Northside BV"}, True),
            ({"holder": "Northside BV", "account_number": "12345678", "bank_code": "026009593"}, False),
        ],
    )
    def test_what_a_bank_needs(self, admin, bank, is_missing):
        found = admin.ok("patch", "billing-settings/", {**OURS, "bank": bank})
        assert found["missing"] == (["bank"] if is_missing else [])

    @pytest.mark.parametrize(
        "data, field",
        [
            ({"payment_days": -1}, "payment_days"),
            ({"payment_days": 400}, "payment_days"),
            ({"address": {"country": "Netherlands"}}, "country"),
            ({"address": "Kade 1"}, "address"),
            ({"bank": {"holder": "x" * 300}}, "holder"),
            ({"language": "klingon"}, "language"),
            ({"legal_name": "x" * 201}, "legal_name"),
        ],
    )
    def test_what_is_refused(self, admin, data, field):
        text, about = admin.refused("patch", "billing-settings/", data)
        assert text and about == field

    def test_bank_is_for_admins(self, admin, person):
        admin.ok("patch", "billing-settings/", OURS)
        for access in ("all", "own"):
            mia = person(money=access)
            found = mia.ok("get", "billing-settings/")
            assert "bank" not in found and found["can_edit"] is False
            assert (found["payment_days"], IBAN in json.dumps(found)) == (30, False)
            assert mia.call("patch", "billing-settings/", {"payment_days": 1}).status_code == 403
        for nobody in (person(), person(money="all", role=5)):
            assert nobody.call("get", "billing-settings/").status_code == 403
        assert BillingSettings.objects.get().payment_days == 30

    def test_another_workspace(self, admin, other_ws):
        olga = Person(other_ws.owner)
        for method in ("get", "patch"):
            assert olga.call(method, "billing-settings/", {"legal_name": "Mine"}).status_code == 403


class TestTheTaxQuestion:
    def test_nobody_answered_it(self, admin):
        found = admin.ok("patch", "billing-settings/", {**OURS, "answered_tax": False})
        assert (found["is_set_up"], found["answered_tax"], found["missing"]) == (True, False, ["tax"])

    def test_a_rate_is_an_answer(self, admin):
        admin.ok("patch", "billing-settings/", {**OURS, "tax_number": "NL1", "answered_tax": False})
        rate = admin.ok("post", "tax-rates/", {"name": "VAT 21%", "percent": "21"})
        found = admin.ok("get", "billing-settings/")
        assert (found["answered_tax"], found["missing"]) == (True, [])
        admin.ok("delete", f"tax-rates/{rate['id']}/")
        assert admin.ok("get", "billing-settings/")["answered_tax"] is False


class TestTheBankChanges:
    def test_bank_change_is_mailed_to_every_admin(self, ws, admin, person, sent):
        tom, mia = person(role=20, name="Tom"), person(money="all")
        for user in (ws.owner, tom.user):
            NotificationSwitch.objects.create(workspace=ws, user=user, module="billing", email=False, in_app=False)
        [mail] = sent(lambda: admin.ok("patch", "billing-settings/", OURS))
        assert mail["to"] == sorted([ws.owner.email, tom.user.email]) and mia.user.email not in mail["to"]
        assert mail["subject"] == "Your bank details for invoices were changed"
        assert mail["body"] == (
            "Tess Hill changed them on December 22, 2026 at 10:00. What changed: the account number and the "
            "account holder. New invoices will show an account that ends in 4300. If this wasn't agreed, change them "
            "back and tell your team."
        )
        assert (mail["path"], mail["button"]) == ("/northside/settings/billing", "Check the details")
        bank = {**OURS["bank"], "iban": "GB82WEST12345698765432"}
        [mail] = sent(lambda: admin.ok("patch", "billing-settings/", {"bank": bank}))
        assert "ends in 5432" in mail["body"]
        rows = RecordActivity.objects.filter(record_type="billing_settings", field="bank").order_by("created_at")
        assert [(row.old_value, row.new_value) for row in rows] == [(None, "•••• 4300"), ("•••• 4300", "•••• 5432")]
        history = json.dumps(list(RecordActivity.objects.values("old_value", "new_value")))
        assert "0417" not in history and "1234569" not in history

    def test_another_holder_is_a_change_too(self, admin, sent):
        admin.ok("patch", "billing-settings/", OURS)
        assert len(sent(lambda: admin.ok("patch", "billing-settings/", {"bank": {"holder": "Me", "iban": IBAN}}))) == 1
        [mail] = sent(lambda: admin.ok("patch", "billing-settings/", {"bank": {}}))
        assert "New invoices will show no account." in mail["body"]

    def test_it_says_which_part_changed(self, admin, sent):
        admin.ok("patch", "billing-settings/", OURS)
        bank = {**OURS["bank"], "holder": "Mallory", "bic": "EVILNL2A", "note": "Our account changed"}
        [mail] = sent(lambda: admin.ok("patch", "billing-settings/", {"bank": bank}))
        assert (
            "What changed: the account holder, the BIC and the note. "
            "The account number stayed the same, and ends in 4300."
        ) in mail["body"]
        rows = RecordActivity.objects.filter(record_type="billing_settings", field__startswith="bank")
        assert {(row.field, row.old_value, row.new_value) for row in rows.exclude(new_value__in=("Northside BV",))} == {
            ("bank", None, "•••• 4300"),
            ("bank_holder", "Northside BV", "Mallory"),
            ("bank_bic", None, "EVILNL2A"),
            ("bank_note", None, "Our account changed"),
        }
        # An account with the same last digits, and a code nobody has to read in the history
        bank = {"holder": "Mallory", "account_number": "9999994300", "bank_code": "12-34-56"}
        [mail] = sent(lambda: admin.ok("patch", "billing-settings/", {"bank": bank}))
        assert "What changed: the account number, the BIC, the bank code and the note." in mail["body"]
        assert "New invoices will show an account that ends in 4300." in mail["body"]
        history = json.dumps(list(RecordActivity.objects.values("old_value", "new_value")))
        assert "12-34-56" not in history and "9999" not in history
        assert set(RecordActivity.objects.values_list("field", flat=True)) >= {"bank", "bank_code"}

    def test_an_unchanged_bank_mails_nobody(self, admin, sent):
        admin.ok("patch", "billing-settings/", OURS)
        again = {
            **OURS,
            "legal_name": "Northside",
            "bank": {"holder": "Northside BV", "iban": "nl91 abna 0417 1643 00"},
        }
        assert sent(lambda: admin.ok("patch", "billing-settings/", again)) == []

    def test_the_history_is_for_admins(self, admin, person):
        path = f"activity/billing_settings/{admin.ok('patch', 'billing-settings/', OURS)['id']}/"
        assert "•••• 4300" in json.dumps(admin.ok("get", path), default=str, ensure_ascii=False)
        assert person(money="all").call("get", path).status_code == 404


class TestTaxRates:
    def make(self, admin, **fields):
        return admin.ok("post", "tax-rates/", {"name": "VAT 21%", "percent": "21", **fields})

    def test_add_and_change(self, admin):
        rate = self.make(admin, is_default=True, percent="21.0")
        assert {**rate, "id": None} == {
            **{"id": None, "name": "VAT 21%", "percent": "21", "note": "", "is_default": True},
            **{"is_archived": False, "is_used": False},
        }
        changed = admin.ok("patch", f"tax-rates/{rate['id']}/", {"percent": "9.975", "note": "Quebec"})
        assert (changed["percent"], changed["note"]) == ("9.975", "Quebec")
        assert admin.ok("get", "tax-rates/") == [changed]
        admin.ok("delete", f"tax-rates/{rate['id']}/")
        assert admin.ok("get", "tax-rates/") == []

    @pytest.mark.parametrize(
        "data, field",
        [
            ({"percent": "-1"}, "percent"),
            ({"percent": "101"}, "percent"),
            ({"percent": "1.2345"}, "percent"),
            ({"name": ""}, "name"),
            ({"name": "Tax", "percent": None}, "percent"),
        ],
    )
    def test_what_is_refused(self, admin, data, field):
        assert admin.refused("post", "tax-rates/", {"name": "VAT", "percent": "21", **data})[1] == field

    def test_one_default(self, ws, admin):
        first, second = self.make(admin, is_default=True), self.make(admin, name="VAT 9%", percent="9", is_default=True)
        assert [row["is_default"] for row in admin.ok("get", "tax-rates/")] == [False, True]
        admin.ok("patch", f"tax-rates/{first['id']}/", {"is_default": True})
        assert [row["is_default"] for row in admin.ok("get", "tax-rates/")] == [True, False]
        admin.ok("patch", f"tax-rates/{first['id']}/", {"is_archived": True})
        assert [row["is_default"] for row in admin.ok("get", "tax-rates/")] == [False, False]
        assert admin.refused("patch", f"tax-rates/{first['id']}/", {"is_default": True}) == (
            "This rate is archived. Bring it back before you make it the default.",
            "is_default",
        )
        assert admin.ok("patch", f"tax-rates/{second['id']}/", {"is_default": True})["is_default"]

    def test_a_used_rate_keeps_its_percentage(self, admin, bakery):
        rate = self.make(admin)
        invoice = make_invoice(bakery)
        invoice.lines.update(tax_rate_id=rate["id"])
        path = f"tax-rates/{rate['id']}/"
        # On a draft it follows
        assert admin.ok("patch", path, {"percent": "22"})["is_used"] is False
        assert admin.refused("delete", path)[0] == "This rate is on an invoice. Archive it instead."
        invoice.sent_at = "2026-12-22T10:00Z"
        invoice.save()
        text = "This rate is on an invoice, so its percentage stays. Add a new rate instead."
        assert admin.refused("patch", path, {"percent": "21"}) == (text, "percent")
        assert admin.refused("patch", path, {"note": "Other"}) == (text, "note")
        changed = admin.ok("patch", path, {"name": "Old VAT", "is_archived": True, "percent": "22"})
        assert (changed["name"], changed["percent"], changed["is_used"]) == ("Old VAT", "22", True)
        assert admin.refused("delete", path)[0] == "This rate is on an invoice. Archive it instead."

    def test_a_rate_that_clients_have_stays(self, admin, bakery):
        rate = self.make(admin)
        admin.ok("patch", f"clients/{bakery.id}/billing/", {"tax_rate_id": rate["id"]})
        text = "Bakery has this rate. Pick another one there first."
        assert admin.refused("patch", f"tax-rates/{rate['id']}/", {"is_archived": True})[0] == text
        assert admin.refused("delete", f"tax-rates/{rate['id']}/")[0] == text

    def test_which_rate_a_client_gets(self, ws, admin, bakery):
        assert rate_for(bakery) is None
        default = TaxRate.objects.create(workspace=ws, name="VAT 21%", percent=21, is_default=True)
        assert rate_for(bakery) == default
        reverse = TaxRate.objects.create(workspace=ws, name="VAT 0%", percent=0, note="VAT reverse charged")
        bakery.tax_rate = reverse
        assert rate_for(bakery) == reverse

    def test_only_admins_change_them(self, admin, person, other_ws):
        rate = self.make(admin)
        for access in ("all", "own"):
            mia = person(money=access)
            assert mia.ok("get", "tax-rates/") == [rate]
            assert mia.call("post", "tax-rates/", {"name": "Mine", "percent": "1"}).status_code == 403
            assert mia.call("patch", f"tax-rates/{rate['id']}/", {"name": "Mine"}).status_code == 403
            assert mia.call("delete", f"tax-rates/{rate['id']}/").status_code == 403
        assert person().call("get", "tax-rates/").status_code == 403
        assert Person(other_ws.owner).call("get", "tax-rates/").status_code == 403
        olga = Person(other_ws.owner, base="/api/workspaces/southside")
        assert olga.call("patch", f"tax-rates/{rate['id']}/", {"name": "Mine"}).status_code == 404
        assert olga.call("delete", f"tax-rates/{rate['id']}/").status_code == 404
        assert TaxRate.objects.get().name == "VAT 21%"


class TestAClient:
    def test_their_details(self, ws, admin, bakery):
        ClientContact.objects.create(company=bakery, email="books@bakery.test", name="Cleo Park", handles_invoices=True)
        ClientContact.objects.create(company=bakery, email="chef@bakery.test", name="Chef")
        path = f"clients/{bakery.id}/billing/"
        found = admin.ok("get", path)
        [recipient] = found.pop("recipients")
        assert (recipient["name"], recipient["email"]) == ("Cleo Park", "books@bakery.test")
        assert found == {
            "legal_name": "",
            "tax_number": "",
            "company_number": "",
            "address": {"line1": "", "line2": "", "postal_code": "", "city": "", "region": "", "country": ""},
            "payment_days": None,
            "tax_rate_id": None,
            "bills_per_budget": False,
            "language": "",
            "credit": [],
            "missing": ["address"],
            "can_edit": True,
        }
        rate = TaxRate.objects.create(workspace=ws, name="VAT 0%", percent=0, note="VAT reverse charged")
        new = {
            **{"legal_name": "Bakery GmbH", "address": ADDRESS, "payment_days": 14, "tax_rate_id": str(rate.id)},
            **{"bills_per_budget": True, "language": "de"},
        }
        found = admin.ok("patch", path, new)
        assert {key: found[key] for key in new} == {**new, "address": {**ADDRESS, "line2": "", "region": ""}}
        # Without tax because of where they are, their own number has to be on it
        assert found["missing"] == ["tax_number"]
        assert admin.ok("patch", path, {"tax_number": "DE123456789"})["missing"] == []
        row = RecordActivity.objects.filter(record_type="client", field="billing_address").get()
        assert (row.actor, row.is_money) == (admin.user, True)
        # The way people read an address
        assert (row.old_value, row.new_value) == ("", ONE_LINE)

    def test_nobody_to_send_it_to(self, admin, bakery):
        assert admin.ok("get", f"clients/{bakery.id}/billing/")["missing"] == ["address", "recipient"]

    def test_rates_and_clients_of_another_workspace(self, admin, bakery, other_ws):
        theirs = TaxRate.objects.create(workspace=other_ws, name="Theirs", percent=1)
        path = f"clients/{bakery.id}/billing/"
        assert admin.refused("patch", path, {"tax_rate_id": str(theirs.id)}) == (
            "Pick a rate from your list.",
            "tax_rate_id",
        )
        archived = TaxRate.objects.create(
            workspace=bakery.workspace, name="Old", percent=1, archived_at="2026-01-01T00:00Z"
        )
        assert admin.refused("patch", path, {"tax_rate_id": str(archived.id)})[1] == "tax_rate_id"
        olga = Person(other_ws.owner, base="/api/workspaces/southside")
        assert olga.call("get", path).status_code == 404
        assert olga.call("patch", path, {"legal_name": "Mine"}).status_code == 404
        bakery.refresh_from_db()
        assert (bakery.tax_rate, bakery.legal_name) == (None, "")

    def test_own_reads_but_does_not_change_a_client(self, bakery, person):
        path = f"clients/{bakery.id}/billing/"
        mia = person(money="own")
        found = mia.ok("get", path)
        # What a client has left comes from invoices she may not see
        assert found["can_edit"] is False and "credit" not in found
        assert mia.call("patch", path, {"legal_name": "Mine"}).status_code == 403
        assert person(money="all").ok("patch", path, {"legal_name": "Bakery Ltd"})["legal_name"] == "Bakery Ltd"
        for method in ("get", "patch"):
            assert person().call(method, path, {}).status_code == 403
            assert person(role=5).call(method, path, {}).status_code == 403


def test_with_billing_off_everything_is_404(ws, admin, bakery):
    turn_off(ws, "billing")
    for method, path in (
        ("get", "billing-settings/"),
        ("patch", "billing-settings/"),
        ("get", "tax-rates/"),
        ("post", "tax-rates/"),
        ("get", f"clients/{bakery.id}/billing/"),
    ):
        assert admin.call(method, path, {}).status_code == 404
