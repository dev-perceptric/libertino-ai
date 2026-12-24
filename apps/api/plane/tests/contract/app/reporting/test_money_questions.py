# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""The questions about money: what they say, for whom, and that Billing says the same."""

import json
import re
from datetime import date

import pytest

from plane.db.models import ApprovalSetting, Budget, ClientContact, Invoice, Payment, TimeEntry
from plane.tests.contract.app.billing.conftest import ready, with_details  # noqa: F401
from plane.tests.contract.app.budget.conftest import Person
from plane.tests.contract.app.reporting.conftest import HOUR
from plane.utils.modules import turn_off

pytestmark = [pytest.mark.contract, pytest.mark.django_db]

QUESTIONS = "reports/questions/"


def ask(who, key):
    return who.ok("get", f"{QUESTIONS}{key}/")


def usd(amount):
    return {"amount": amount, "currency": "USD"}


def says(answer):
    return answer["sentence"]["key"], answer["sentence"]["params"]


class TestBudgets:
    @pytest.fixture
    def shop(self, admin, agency):
        """Nearly used up, and one that ended."""
        fields = {"project_id": str(agency.web.id), "client_id": str(agency.bakery.id)}
        nearly = admin.make_budget([{"name": "Photos", "quantity": "10", "price": "50"}], name="Shop", **fields)
        line = Budget.objects.get(pk=nearly["id"]).services.get()
        TimeEntry.objects.create(
            user=admin.user, project=agency.web, date=date(2026, 12, 3), minutes=540, billable_minutes=540, service=line
        )
        days = {"starts_on": "2026-11-01", "ends_on": "2026-12-20"}
        admin.make_budget([{"name": "Copy", "quantity": "10", "price": "50"}], name="Old site", **fields, **days)

    def test_worst_first(self, admin, shop, agency):
        answer = ask(admin, "budgets")
        assert says(answer) == ("budgets.over", {"count": 3, "name": "Care plan", "hours": 4 * HOUR})
        care, nearly, old = answer["rows"]
        assert care == {
            **{"key": agency.care_plan["id"], "url": f"/northside/budgets/{agency.care_plan['id']}/", "flag": "over"},
            "cells": {
                **{"budget": "Care plan", "client": "Lumen", "used_minutes": 44 * HOUR, "planned_minutes": 40 * HOUR},
                **{"left_minutes": -4 * HOUR, "reason": "over", "total": usd("4400.00"), "used": usd("4400.00")},
            },
        }
        assert (nearly["cells"]["budget"], nearly["cells"]["reason"]) == ("Shop", "nearly")
        assert (old["cells"]["budget"], old["cells"]["reason"]) == ("Old site", "past_end")
        assert (answer["is_now"], answer["period"]) == (True, None)
        assert [point["value"] for point in answer["chart"]["series"][0]["points"]] == [110, 90]

    def test_the_other_sentences(self, admin, shop, agency):
        Budget.objects.filter(pk=agency.care_plan["id"]).update(state="finished")
        assert says(ask(admin, "budgets")) == ("budgets.nearly", {"count": 2, "name": "Shop"})
        Budget.objects.filter(name="Shop").update(state="finished")
        assert says(ask(admin, "budgets")) == (
            *("budgets.past_end", {"count": 1, "name": "Old site", "date": "2026-12-20"}),
        )
        Budget.objects.filter(name="Old site").update(state="finished")
        assert says(ask(admin, "budgets")) == ("budgets.fine", {})

    def test_no_budgets_yet(self, admin, person, agency):
        """That isn't good news, so it says what to do first."""
        nothing = person("none")
        Budget.objects.filter(pk=agency.website["id"]).update(state="finished")
        for who, actions in ((admin, [{"key": "make_budget", "url": "/northside/budgets/"}]), (nothing, [])):
            Budget.objects.update(state="finished")
            answer = ask(who, "budgets")
            assert (says(answer), answer["actions"]) == (("budgets.no_budgets", {}), actions)

    def test_without_money_there_are_hours_only(self, person, shop, agency):
        nothing = person("none", projects=[agency.web, agency.care])
        answer = ask(nothing, "budgets")
        assert "total" not in {column["key"] for column in answer["columns"]}
        assert len(answer["rows"]) == 3
        # An id can have any number in it
        shown = re.sub(r"[0-9a-f]{8}-[0-9a-f-]{27}", "", json.dumps(answer))
        assert not re.search(r"USD|4400|500", shown)

    def test_their_budgets(self, person, shop, agency):
        """Amounts of their own one, hours of the others in their projects, and nothing of the rest."""
        own = person("own", projects=[agency.web])
        Budget.objects.filter(name="Shop").update(owner=own.user)
        rows = {row["cells"]["budget"]: row["cells"] for row in ask(own, "budgets")["rows"]}
        assert set(rows) == {"Shop", "Old site"}
        assert rows["Shop"]["total"] == usd("500.00")
        assert "total" not in rows["Old site"]


class TestReady:
    def test_it_is_what_billing_says(self, admin, agency, ready):  # noqa: F811
        theirs = admin.ok("get", "invoices/ready/")["clients"]
        answer = ask(admin, "ready")
        assert [
            (row["cells"]["client"], row["cells"]["amount"], row["cells"].get("problem")) for row in answer["rows"]
        ] == [
            (row["client_name"], usd(row["amount"]), row["problem"])
            for row in sorted(theirs, key=lambda row: row["client_name"])
        ]
        [total] = answer["totals"]
        assert says(answer) == ("ready.some", {"amount": [total["amount"]], "count": len(theirs)})
        chart = admin.ok("get", "dashboards/chart/?measure=to_invoice")
        assert float(total["amount"]["amount"]) == chart["total"] > 0
        assert answer["actions"] == [{"key": "make_invoices", "url": "/northside/invoices/?tab=ready"}]

    def test_notes(self, ws, admin, agency, ready, log):  # noqa: F811
        draft = admin.ok(
            "post",
            "invoices/",
            {
                **{"client_id": str(agency.bakery.id), "currency": "USD"},
                "budgets": [{"budget_id": agency.website["id"], "choices": [{"key": "hours"}]}],
            },
        )
        log(admin, None, 14, date(2026, 12, 9), project=agency.web)
        TimeEntry.objects.update(approval="approved")
        ApprovalSetting.objects.create(workspace=ws, kind="time", is_on=True)
        log(admin, agency.lines["care"], 8, date(2026, 12, 11))
        notes = {note["key"]: note for note in ask(admin, "ready")["notes"]}
        assert notes["drafts"]["params"] == {"amount": [usd(draft["subtotal"])], "count": 1}
        assert notes["no_budget"]["params"] == {"minutes": 14 * HOUR}
        assert notes["waiting"]["params"] == {"minutes": 8 * HOUR}

    def test_nothing(self, admin, bakery):
        answer = ask(admin, "ready")
        assert (says(answer), answer["rows"], answer["chart"]) == (("ready.none", {}), [], None)


class TestOwes:
    @pytest.fixture
    def table_d(self, bakery, make_client, make_invoice, clock):
        mill = make_client("Mill")
        made = [
            make_invoice(client, f"INV-{number}", "2026-12-01", total=total, subtotal=total, tax="0", due_date=due)
            for number, (client, total, due) in enumerate(
                (
                    *((bakery, "1000.00", date(2026, 12, 16)), (bakery, "2000.00", date(2027, 1, 16))),
                    *((mill, "1250.00", date(2027, 2, 14)), (mill, "600.00", date(2027, 2, 20))),
                )
            )
        ]
        clock("2027-02-15T12:00")
        return made

    def test_table_d(self, admin, table_d):
        answer = ask(admin, "owes")
        params = {"count": 3, "amount": [usd("4250.00")], "client": "Bakery", "days": 61}
        assert says(answer) == ("owes.late", params)
        assert [(row["cells"]["number"], row["cells"]["days_late"], row["flag"]) for row in answer["rows"]] == [
            *(("INV-0", 61, "late"), ("INV-1", 30, "late"), ("INV-2", 1, "late"), ("INV-3", 0, None)),
        ]
        assert answer["totals"] == [{"left": usd("4850.00"), "late": usd("4250.00")}]
        assert answer["chart"]["others"] == []
        assert answer["actions"] == [{"key": "see_late", "url": "/northside/invoices/?tab=overdue"}]
        ages = {"not_late": "600.00", "up_to_30": "3250.00", "31_to_60": "0.00", "more_than_60": "1000.00"}
        assert answer["ages"] == [{"currency": "USD", **ages}]

    def test_payments(self, ws, admin, table_d):
        """Money that's on its way isn't there yet."""
        for invoice, state in zip(table_d, ("waiting", "done")):
            Payment.objects.create(
                workspace=ws, invoice=invoice, kind="payment", amount=500, date=date(2027, 2, 1), state=state
            )
        left = {row["cells"]["number"]: row["cells"]["left"]["amount"] for row in ask(admin, "owes")["rows"]}
        assert (left["INV-0"], left["INV-1"]) == ("1000.00", "1500.00")

    def test_money_on_its_way(self, ws, admin, bakery, make_invoice):
        """A bank payment takes a few days. Until it's there, the invoice is as late as it was."""
        late = make_invoice(bakery, "INV-1", "2026-12-05", due_date=date(2026, 12, 19))
        without = ask(admin, "owes")
        assert "on_its_way" not in str(without)
        coming = Payment.objects.create(
            workspace=ws, invoice=late, kind="payment", amount="4840.00", date=date(2026, 12, 30), state="waiting"
        )
        answer = ask(admin, "owes")
        assert [column["key"] for column in answer["columns"]][-2:] == ["left", "on_its_way"]
        assert answer["rows"][0]["cells"] == {**without["rows"][0]["cells"], "on_its_way": usd("4840.00")}
        assert answer["rows"][0]["cells"]["left"] == usd("4840.00")
        [note] = answer["notes"]
        assert (note["key"], note["params"]) == ("on_its_way", {"amount": [usd("4840.00")], "count": 1})
        assert (answer["totals"], answer["sentence"]) == (without["totals"], without["sentence"])
        Payment.objects.filter(pk=coming.pk).update(state="done")
        assert ask(admin, "owes")["rows"] == []

    def test_two_currencies(self, admin, table_d, make_client, make_invoice):
        fjord = make_client("Fjord", currency="EUR")
        make_invoice(fjord, "INV-9", "2026-12-01", total="800.00", currency="EUR", due_date=date(2027, 2, 1))
        answer = ask(admin, "owes")
        assert answer["sentence"]["params"]["amount"] == [usd("4250.00"), {"amount": "800.00", "currency": "EUR"}]
        assert [row["left"]["currency"] for row in answer["totals"]] == ["USD", "EUR"]
        assert answer["chart"]["currency"] == "USD"
        # Who pays in another currency has no bar, so that's said below it
        assert answer["chart"]["others"] == [{"amount": "800.00", "currency": "EUR"}]

    def test_the_other_sentences(self, admin, bakery, make_invoice):
        answer = ask(admin, "owes")
        assert says(answer) == ("owes.no_invoices", {})
        assert answer["actions"] == [{"key": "make_invoices", "url": "/northside/invoices/?tab=ready"}]
        invoice = make_invoice(bakery, "INV-1", "2026-12-22", due_date=date(2027, 1, 21))
        assert says(ask(admin, "owes")) == ("owes.on_time", {"amount": [usd("4840.00")]})
        Invoice.objects.filter(pk=invoice.pk).update(state="paid")
        assert says(ask(admin, "owes")) == ("owes.none", {})


class TestAccess:
    def keys(self, who):
        return [row["key"] for row in who.ok("get", QUESTIONS)]

    def test_the_list_follows_access_and_modules(self, ws, admin, person):
        own, nothing = person("own"), person("none")
        assert self.keys(admin)[:4] == ["profit", "budgets", "ready", "owes"]
        assert [len(self.keys(who)) for who in (admin, own, nothing)] == [12, 10, 8]
        turn_off(ws, "billing")
        assert len(self.keys(admin)) == 10

    @pytest.mark.parametrize("key", ["ready", "owes"])
    def test_a_question_they_cannot_open(self, person, agency, key):
        refused = person("none", projects=[agency.web]).call("get", f"{QUESTIONS}{key}/")
        assert (refused.status_code, refused.data["error"]) == (403, "You don't have access to this number.")
        guest = person("all", role=5)
        assert guest.call("get", f"{QUESTIONS}{key}/").status_code == 403

    def test_two_workspaces(self, agency, make_invoice, bakery, stranger):
        make_invoice(bakery, "INV-1", "2026-12-22")
        for key, sentence in (("budgets", "no_budgets"), ("ready", "none"), ("owes", "no_invoices")):
            assert says(ask(stranger, key)) == (f"{key}.{sentence}", {})
            assert Person(stranger.user).call("get", f"{QUESTIONS}{key}/").status_code in (403, 404)

    def test_someone_with_their_budgets(self, person, agency, ready):  # noqa: F811
        """Nothing of the others, in a sum or a chart either."""
        own = person("own", projects=[agency.web])
        Budget.objects.filter(pk=agency.website["id"]).update(owner=own.user)
        answer = ask(own, "ready")
        assert [row["cells"]["client"] for row in answer["rows"]] == ["Bakery"]
        assert "Lumen" not in json.dumps(answer)
        assert not ClientContact.objects.filter(company=agency.lumen).exists()
