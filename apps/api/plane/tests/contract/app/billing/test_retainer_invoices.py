# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Retainers that make their invoices by themselves: which month goes on which one, when, and what stops them."""

from datetime import date
from decimal import Decimal as D

import pytest

from plane.bgtasks.budget_task import run_retainers
from plane.bgtasks.planned_invoices_task import make_planned_invoices
from plane.db.models import (
    Budget,
    BudgetPeriod,
    ClientCompany,
    ClientContact,
    Invoice,
    InvoiceLine,
    RecordActivity,
    TimeEntry,
)
from plane.tests.contract.app.billing.conftest import send_draft
from plane.tests.contract.app.billing.test_drafts import change, get, make
from plane.tests.contract.app.billing.test_invoice_month import CARE, HOSTING, Retainer
from plane.tests.contract.app.billing.test_payment_account import southside  # noqa: F401 -- a fixture
from plane.tests.contract.app.billing.test_payments import at_once
from plane.utils.budget_periods import close_periods
from plane.utils.modules import turn_off, turn_on

pytestmark = [pytest.mark.contract, pytest.mark.django_db]

ALL = {"bills_at": "end", "bills_from": "2026-06-01"}


class Care(Retainer):
    """The care plan, with short ways to let time pass and to look at what was made."""

    def __init__(self, admin, item, clock, commit):
        super().__init__(admin, item)
        self.clock, self.commit = clock, commit

    @property
    def path(self):
        return f"budgets/{self.id}/invoicing/"

    def bills(self, person=None, **fields):
        return (person or self.admin).ok("patch", self.path, fields)

    def page(self):
        return self.admin.ok("get", self.path)

    def morning(self, day, hour="10:00"):
        """Everything that runs by itself on this day."""
        self.clock(f"{day}T{hour}")
        self.commit(run_retainers)
        self.commit(make_planned_invoices)

    @property
    def made(self):
        """What each invoice comes to line by line, the oldest first."""
        return [self.lines(invoice) for invoice in Invoice.objects.order_by("created_at")]

    def lines(self, invoice):
        rows = get(self.admin, {"id": invoice.id})["lines"]
        return [(line["text"], line["amount"]) for line in rows]

    def approve(self, *entries):
        self.waiting -= {entry.id for entry in entries}

    waiting = frozenset()


@pytest.fixture
def care(admin, item, clock, commit, ready):
    clock("2026-06-01T10:00")
    return Care(admin, item, clock, commit)


@pytest.fixture
def approvals(monkeypatch, care):
    """Hours have to be approved. ``care.waiting`` has the ones that weren't yet."""
    from django.db.models import Q

    def approved():
        return ~Q(id__in=list(care.waiting))

    for place in ("budget", "budget_periods", "invoice_sources"):
        monkeypatch.setattr(f"plane.utils.{place}.approved_time", approved)
    care.waiting = set()
    return care.waiting


FEE_JUNE, FEE_JULY = ("Care, June 2026", "4000.00"), ("Care, July 2026", "4000.00")


def extra(amount, month="June"):
    return (f"Care, extra hours, {month} 2026", amount)


class TestWhichMonth:
    def test_at_the_end(self, care):
        care.start().bills(**ALL)
        care.work(45, "06-10")
        care.morning("2026-06-30")
        assert care.made == []
        care.morning("2026-07-01")
        care.morning("2026-07-01", "10:15")
        care.morning("2026-07-20")
        assert care.made == [[FEE_JUNE, extra("500.00")]]
        invoice = Invoice.objects.get()
        assert (invoice.total or get(care.admin, {"id": invoice.id})["total"]) == "4500.00"
        assert (invoice.state, invoice.created_by, invoice.owner) == ("draft", None, care.admin.user)
        assert RecordActivity.objects.get(record_id=invoice.id, verb="created").source == "schedule"

    def test_at_the_start(self, care):
        care.start().bills(**{**ALL, "bills_at": "start"})
        care.morning("2026-06-01")
        assert care.made == [[FEE_JUNE]]
        care.work(45, "06-10")
        care.morning("2026-06-30")
        care.morning("2026-07-01")
        assert care.made == [[FEE_JUNE], [FEE_JULY, extra("500.00")]]

    def test_hours_that_come_late(self, care):
        care.start().bills(**ALL)
        care.work(45, "06-10")
        care.morning("2026-07-01")
        care.work(2, "06-28")
        for day in ("2026-07-20", "2026-08-01"):
            care.morning(day)
        assert care.made[1:] == [[FEE_JULY, extra("200.00")]]

    def test_waiting_for_a_yes(self, care, approvals):
        care.start().bills(**ALL)
        care.work(43, "06-10")
        approvals.add(care.work(2, "06-20").id)
        for day in range(1, 6):
            care.morning(f"2026-07-0{day}")
            assert care.made == []
        assert care.page()["next"]["waits_until"] == "2026-07-06"
        care.morning("2026-07-06")
        assert care.made == [[FEE_JUNE, extra("300.00")]]
        approvals.clear()
        care.morning("2026-07-20")
        care.morning("2026-08-01")
        assert care.made[1:] == [[FEE_JULY, extra("200.00")]]

    def test_the_yes_came_sooner(self, care, approvals):
        care.start().bills(**ALL)
        care.work(43, "06-10")
        approvals.add(care.work(2, "06-20").id)
        care.morning("2026-07-01")
        approvals.clear()
        care.morning("2026-07-03")
        assert care.made == [[FEE_JUNE, extra("500.00")]]

    def test_three_entries_of_a_third(self, care, admin):
        """$33.33 each, and together $100.00."""
        care.start().bills(**ALL)
        care.work(40, "06-01")
        for month, day in (("07", "06-10"), ("08", "06-11"), ("09", "06-12")):
            care.work(1 / 3, day)
            care.morning(f"2026-{month}-01")
        found = [amount for lines in care.made for text, amount in lines if "extra" in text]
        assert found == ["33.33", "33.34", "33.33"]

    def test_by_the_day(self, care):
        care.start(starts_on="2026-06-15", is_first_by_day=True).bills(**ALL)
        care.morning("2026-07-01")
        assert care.made == [[("Care, June 2026", "2133.00")]]

    def test_a_pause(self, care, admin):
        care.start().bills(**{**ALL, "bills_at": "start"})
        care.morning("2026-06-01")
        fields = {"paused_from": "2026-07-01", "paused_until": "2026-07-31"}
        admin.ok("patch", f"budgets/{care.id}/", fields)
        care.morning("2026-07-01")
        care.morning("2026-07-15")
        assert len(care.made) == 1
        care.morning("2026-08-01")
        assert care.made[1:] == [[("Care, August 2026", "4000.00")]]

    def test_three_months_down(self, care):
        care.start().bills(**ALL)
        care.work(45, "06-10")
        care.work(41, "08-10")
        care.morning("2026-09-01")
        assert care.made == [
            [FEE_JUNE],
            [FEE_JULY],
            [("Care, August 2026", "4000.00"), extra("100.00", "August"), extra("500.00")],
        ]

    def test_turning_it_on_bills_nothing_old(self, care):
        care.start(starts_on="2026-01-01")
        care.clock("2026-07-10T10:00")
        care.work(45, "06-10")
        care.bills(**{**ALL, "bills_from": "2026-07-01"})
        care.morning("2026-07-10")
        assert care.made == []
        care.morning("2026-08-01")
        assert care.made == [[FEE_JULY]]

    @pytest.mark.parametrize(
        "every, starts_on, bills_at, before, on, text",
        [
            ("week", "2026-06-01", "start", None, "2026-06-01", "Care, the week of June 1, 2026"),
            ("week", "2026-06-01", "end", "2026-06-07", "2026-06-08", "Care, the week of June 1, 2026"),
            ("quarter", "2026-04-01", "end", "2026-06-30", "2026-07-01", "Care, April to June 2026"),
            ("year", "2026-01-01", "end", "2026-12-31", "2027-01-01", "Care, 2026"),
        ],
    )
    def test_other_rhythms(self, care, every, starts_on, bills_at, before, on, text):
        care.start(every=every, starts_on=starts_on).bills(bills_at=bills_at, bills_from=starts_on)
        if before:
            care.morning(before)
            assert care.made == []
        care.morning(on)
        assert care.made == [[(text, "4000.00")]]

    def test_the_last_one(self, care, admin):
        """A retainer that's over still bills its last month, and the hours that came on top of it."""
        care.start().bills(**{**ALL, "bills_at": "start"})
        care.morning("2026-06-01")
        care.work(42, "06-10")
        admin.ok("patch", f"budgets/{care.id}/", {"ends_on": "2026-06-30"})
        care.morning("2026-06-30")
        assert len(care.made) == 1
        care.morning("2026-07-01")
        care.morning("2026-07-02")
        assert care.made[1:] == [[extra("200.00")]]

    def test_a_finished_and_an_archived_one(self, care, bakery):
        care.start().bills(**ALL)
        Budget.objects.filter(pk=care.id).update(state="finished")
        ClientCompany.objects.filter(pk=bakery.pk).update(archived_at="2026-06-20")
        care.morning("2026-07-01")
        assert not Invoice.objects.exists()
        ClientCompany.objects.filter(pk=bakery.pk).update(archived_at=None)
        care.morning("2026-07-01")
        assert care.made == [[FEE_JUNE]]


class TestOnce:
    def test_billed_by_hand_first(self, care, admin, bakery):
        care.start().bills(**{**ALL, "bills_at": "start", "bills_from": "2026-07-01"})
        care.clock("2026-07-01T05:00")
        run_retainers()
        make(admin, bakery, care.pick("07"))
        care.morning("2026-07-01")
        assert care.made == [[FEE_JULY]]

    def test_deleting_the_draft(self, care, admin):
        care.start().bills(**ALL)
        care.morning("2026-07-01")
        admin.ok("delete", f"invoices/{Invoice.objects.get().id}/")
        care.morning("2026-07-01", "11:00")
        assert care.made == []
        care.morning("2026-07-02")
        assert care.made == [[FEE_JUNE]]

    def test_credited_in_full(self, care, admin):
        care.start().bills(**ALL)
        care.work(45, "06-10")
        care.morning("2026-07-01")
        invoice = send_draft(Invoice.objects.get(), by=admin.user, total=D(4500), due_date="2026-08-01")
        lines = [{"line_id": str(line.id), "bill_again": True} for line in invoice.lines.all()]
        credit = admin.ok("post", f"invoices/{invoice.id}/credit/", {"lines": lines})
        send_draft(Invoice.objects.get(pk=credit["id"]), by=admin.user, total=D(-4500), due_date="2026-07-01")
        care.morning("2026-07-02")
        assert not Invoice.objects.filter(sent_at__isnull=True).exists()
        june = {"period_id": care.page()["months"][-1]["period_id"]}
        made = admin.ok("post", f"{care.path}draft/", june)["invoice_id"]
        assert care.lines(Invoice.objects.get(pk=made)) == [FEE_JUNE, extra("500.00")]
        assert admin.refused("post", f"{care.path}draft/", june)[0] == "There's nothing to bill here yet."
        admin.ok("delete", f"invoices/{made}/")
        # Neither its fee nor its hours come along with the next month
        care.morning("2026-08-01")
        assert care.lines(Invoice.objects.latest("created_at")) == [FEE_JULY]

    def test_a_typed_amount_is_not_offered_again(self, care, admin):
        care.start().bills(**ALL)
        care.work(45, "06-10")
        care.morning("2026-07-01")
        draft = get(admin, {"id": Invoice.objects.get().id})
        draft = change(admin, draft, f"lines/{draft['lines'][1]['id']}/", amount="400")
        send_draft(Invoice.objects.get(), by=admin.user, total=D(4400), due_date="2026-08-01")
        care.morning("2026-08-01")
        assert care.made[1:] == [[FEE_JULY]]

    @pytest.mark.django_db(transaction=True)
    def test_two_workers(self, care):
        care.start().bills(**ALL)
        care.clock("2026-07-01T10:00")
        run_retainers()
        assert at_once(make_planned_invoices, make_planned_invoices) == [None, None]
        assert care.made == [[FEE_JUNE]]

    def test_midnight_is_the_workspaces(self, care, ws):
        type(ws).objects.filter(pk=ws.pk).update(timezone="America/New_York")
        care.start().bills(**ALL)
        care.morning("2026-07-01", "03:59")
        care.morning("2026-07-01", "09:59")
        assert care.made == []
        care.morning("2026-07-01", "10:01")
        assert care.made == [[FEE_JUNE]]

    def test_one_that_fails_stops_no_other(self, care, admin, item, clock, commit, monkeypatch):
        Care(admin, item, clock, commit).start(name="Other").bills(**ALL)
        care.start().bills(**ALL)
        from plane.utils import planned_invoices

        real = planned_invoices.make_retainer_invoice

        def broken(budget, *args, **fields):
            if str(budget.id) != care.id:
                raise RuntimeError("Broken")
            return real(budget, *args, **fields)

        monkeypatch.setattr(planned_invoices, "make_retainer_invoice", broken)
        care.morning("2026-07-01")
        assert care.made == [[FEE_JUNE]]


class TestSending:
    @pytest.fixture
    def sends(self, care):
        care.start().bills(**ALL, bills_as="send")
        return care

    def test_first_one_is_never_sent_by_itself(self, sends, admin, messages, on_its_way):
        assert sends.page()["problems"] == [{"key": "first_by_hand", "url": None}]
        sends.morning("2026-07-01")
        invoice = Invoice.objects.get()
        assert (invoice.state, on_its_way) == ("draft", [])
        [message] = messages
        assert message["subject"] == "Care plan's June invoice is a draft"
        assert message["body"] == "Send the first one yourself. After that they go out by themselves."
        assert message["url"] == f"/northside/invoices/{invoice.id}/"
        send_draft(invoice, by=admin.user, due_date="2026-08-01")
        assert sends.page()["problems"] == []
        sends.morning("2026-08-01")
        second = Invoice.objects.latest("created_at")
        assert (second.state, second.sent_by, second.number) == ("sent", None, "INV-0002")
        assert on_its_way == [str(second.id)]
        assert len(messages) == 1

    @pytest.fixture
    def second(self, sends, admin, messages):
        """The first one went out by hand."""
        sends.morning("2026-07-01")
        send_draft(Invoice.objects.get(), by=admin.user, due_date="2026-08-01")
        messages.clear()
        return sends

    def test_a_client_without_an_address(self, second, bakery, messages):
        ClientCompany.objects.filter(pk=bakery.pk).update(billing_address={})
        assert [problem["key"] for problem in second.page()["problems"]] == ["client_address"]
        second.morning("2026-08-01")
        assert Invoice.objects.latest("created_at").state == "draft"
        assert messages[0]["subject"] == "Care plan's July invoice is a draft"
        assert messages[0]["body"] == "Bakery has no billing address."

    def test_a_client_without_anyone_to_send_it_to(self, second, messages):
        ClientContact.objects.update(handles_invoices=False)
        second.morning("2026-08-01")
        assert messages[0]["body"] == "Nobody at Bakery gets invoices yet."

    def test_something_changed_in_that_moment(self, second, messages, monkeypatch):
        from plane.utils.invoices import InvoiceConflict

        def refuse(*args, **fields):
            raise InvoiceConflict("changed", "The total is now $4,100.00, because hours changed.")

        monkeypatch.setattr("plane.utils.planned_invoices.send", refuse)
        second.morning("2026-08-01")
        assert Invoice.objects.latest("created_at").state == "draft"
        assert messages[0]["body"] == "The total is now $4,100.00, because hours changed."

    def test_as_a_draft_it_only_says_so_in_the_app(self, care, messages):
        from plane.db.models import Notification

        care.start().bills(**ALL)
        care.morning("2026-07-01")
        note = Notification.objects.get()
        assert messages == [] and note.title == "payments.notify.retainer_draft"
        # The app writes the month in the reader's language
        days = {"starts_on": "2026-06-01", "ends_on": "2026-06-30", "every": "month"}
        assert note.data["params"] == {"budget": "Care plan", "why": "", **days}


class TestTooMuch:
    def test_hours_that_are_not_extra_anymore(self, care, admin, messages):
        care.start().bills(**ALL)
        first = care.work(2, "06-01")
        care.work(43, "06-10")
        care.morning("2026-07-01")
        invoice = send_draft(Invoice.objects.get(), by=admin.user, total=D(4500), due_date="2026-08-01")
        messages.clear()
        TimeEntry.objects.filter(pk=first.pk).delete()
        for day in ("2026-07-02", "2026-07-03"):
            care.morning(day)
        [message] = messages
        assert message["subject"] == "$200.00 of June's extra hours on Care plan aren't extra anymore"
        assert message["url"] == f"/northside/invoices/{invoice.id}/"
        assert Invoice.objects.count() == 1


class TestClosing:
    def closes(self, care, month="06"):
        periods = BudgetPeriod.objects.filter(budget=care.id, starts_on=f"2026-{month}-01")
        periods.update(state="open", created_at="2026-01-01T00:00Z")
        close_periods(Budget.objects.get(pk=care.id).workspace)
        return periods.get().state == "closed"

    def test_a_month_closes_after_its_fee(self, care, admin, ws):
        care.start()
        care.clock("2026-07-31T10:00")
        assert self.closes(care)
        care.bills(**ALL)
        # Also before the very first one was sent
        assert not self.closes(care)
        care.morning("2026-07-31")
        assert not self.closes(care)
        send_draft(Invoice.objects.get(), by=admin.user, due_date="2026-08-31")
        assert self.closes(care)

    def test_with_billing_off(self, care, ws):
        care.start().bills(**ALL)
        care.clock("2026-07-31T10:00")
        turn_off(ws, "billing")
        assert self.closes(care)
        care.morning("2026-07-31")
        assert not Invoice.objects.exists()
        turn_on(ws, "billing")
        assert not self.closes(care)

    def test_months_from_before_do_not_wait(self, care):
        care.start(starts_on="2026-05-01")
        care.morning("2026-08-31")
        care.bills(**{**ALL, "bills_from": "2026-07-01"})
        assert [self.closes(care, month) for month in ("05", "06", "07")] == [True, True, False]


class TestThePage:
    def test_what_it_says(self, care, admin):
        care.start(CARE, HOSTING)
        page = care.page()
        assert (page["bills_at"], page["bills_from"], page["next"]) == ("", None, None)
        assert (page["bills_as"], page["approval_wait_days"], page["can_send"]) == ("draft", 5, True)
        care.bills(**ALL)
        care.work(45, "06-10")
        care.clock("2026-06-20T10:00")
        assert care.page()["next"] == {
            **{"on": "2026-07-01", "amount": "4550.00", "extra": "500.00", "is_estimate": True, "waits_until": None},
            "month": "2026-06-01",
        }
        care.morning("2026-07-01")
        page = care.page()
        assert (page["next"]["on"], page["next"]["amount"]) == ("2026-08-01", "4050.00")
        july, june = page["months"]
        invoice = Invoice.objects.get()
        assert {name: june[name] for name in june if name != "period_id"} == {
            **{"starts_on": "2026-06-01", "fee": "4050.00", "extra": "500.00", "invoiced": "0.00", "open": "4550.00"},
            "invoices": [{"id": str(invoice.id), "number": "", "state": "draft"}],
        }
        assert july["invoices"] == []

    def test_the_next_one_at_the_start(self, care):
        care.start().bills(**{**ALL, "bills_at": "start"})
        care.morning("2026-06-01")
        assert (care.page()["next"]["on"], care.page()["next"]["amount"]) == ("2026-07-01", "4000.00")
        care.bills(bills_from="2026-09-01")
        assert care.page()["next"]["on"] == "2026-09-01"
        Budget.objects.filter(pk=care.id).update(ends_on="2026-07-31")
        assert care.page()["next"] is None

    def test_what_can_be_filled_in(self, care, admin, web):
        care.start()
        assert admin.refused("patch", care.path, {"bills_at": "end"})[0] == "Pick the first month."
        assert admin.call("patch", care.path, {**ALL, "approval_wait_days": 31}).status_code == 400
        # Any day of a month means that month
        assert care.bills(bills_at="end", bills_from="2026-06-17")["bills_from"] == "2026-06-01"
        assert care.bills(bills_at="")["next"] is None
        site = admin.make_budget([], project_id=str(web.id))
        assert admin.refused("patch", f"budgets/{site['id']}/invoicing/", ALL)[0] == "Only a retainer has this."
        assert admin.call("get", f"budgets/{site['id']}/invoicing/").status_code == 400
        assert "bills_at" in str(admin.ok("get", f"activity/budget/{care.id}/"))

    def test_sending_needs_everything(self, care, person, web):
        care.start()
        mia = person(money="own", projects=[web], name="Mia")
        assert mia.call("get", care.path).status_code == 404
        Budget.objects.filter(pk=care.id).update(owner=mia.user)
        assert care.bills(mia, **ALL)["can_send"] is False
        assert mia.call("patch", care.path, {"bills_as": "send"}).status_code == 403
        care.bills(bills_as="send")
        # Another first month would send other invoices. Turning it off is fine
        assert mia.call("patch", care.path, {"bills_from": "2026-05-01"}).status_code == 403
        assert care.bills(mia, bills_at="")["bills_at"] == ""
        for money, role in (("none", 15), ("none", 5)):
            someone = person(money=money, role=role, projects=[web])
            period = {"period_id": care.page()["months"][0]["period_id"]}
            for method, path, data in (
                ("get", care.path, None),
                ("patch", care.path, ALL),
                ("post", f"{care.path}draft/", period),
            ):
                assert someone.call(method, path, data).status_code == 403

    def test_another_workspace(self, care, admin, item, clock, commit, southside):  # noqa: F811
        care.start()
        period = {"period_id": care.page()["months"][0]["period_id"]}
        for method, path, data in (
            ("get", care.path, None),
            ("patch", care.path, ALL),
            ("post", f"{care.path}draft/", period),
        ):
            assert southside.call(method, path, data).status_code == 404
        other = Care(admin, item, clock, commit).start(name="Other")
        assert admin.call("post", f"{other.path}draft/", period).status_code == 404
        assert not InvoiceLine.objects.exists()

    def test_a_month_that_did_not_begin(self, care, admin):
        care.start()
        period = BudgetPeriod.objects.create(
            budget_id=care.id, starts_on=date(2026, 7, 1), ends_on=date(2026, 7, 31), state="open"
        )
        path, data = f"{care.path}draft/", {"period_id": str(period.id)}
        assert admin.refused("post", path, data)[0] == "There's nothing to bill here yet."
