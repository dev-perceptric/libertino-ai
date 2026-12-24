# Copyright (c) 2023-present Plane Software, Inc. and contributors
# SPDX-License-Identifier: AGPL-3.0-only
# See the LICENSE file for details.

"""Many people sending, changing and logging at the same moment."""

from collections import Counter
from concurrent.futures import ThreadPoolExecutor
from decimal import Decimal
from threading import Barrier

import pytest
from django.core import mail
from django.db import connection

from plane.bgtasks.invoice_task import deliver_invoice
from plane.db.models import Invoice, InvoiceTime, NumberSeries, SentDocument, Service, TimeEntry
from plane.tests.contract.app.billing.conftest import HOUR, Person, sending, sent, with_details
from plane.tests.contract.app.billing.test_budget_invoiced import HOURS, Books
from plane.tests.contract.app.billing.test_drafts import get, make, pick
from plane.tests.team import while_open
from plane.utils import invoice_sending

pytestmark = [pytest.mark.contract, pytest.mark.django_db(transaction=True)]


def at_once(jobs, threads=40):
    """Run all of these, so many at a time, and return what each came to."""

    def run(job):
        try:
            return job()
        except Exception as error:
            return error
        finally:
            connection.close()

    with ThreadPoolExecutor(threads) as pool:
        return list(pool.map(run, jobs))


def together(count, job):
    """Run the same thing from as many threads, all starting at the same moment."""
    start = Barrier(count)

    def run():
        start.wait(timeout=30)
        return job()

    return at_once([run] * count, count)


@pytest.fixture
def books(admin, item):
    return Books(admin, item)


@pytest.fixture
def draft(books, admin, bakery, ready):
    books.budget(HOURS).work(2 * HOUR)
    return make(admin, bakery, pick(books))


@pytest.fixture
def many(admin, ready, make_client, make_project, make_item):
    """Drafts for clients with ten budgets each."""

    def build(clients, each=10):
        found = []
        for number in range(clients):
            project = make_project(f"PRO{number}")
            client = make_client(f"Client {number}", project)
            with_details(client)
            item = make_item(project)
            for hours in range(1, each + 1):
                books = Books(admin, item)
                books.budget(HOURS, name=f"Budget {hours}").work(hours * HOUR)
                found.append(make(admin, client, pick(books)))
        return found

    return build


def numbers(kind="invoice"):
    return sorted(Invoice.objects.filter(kind=kind).exclude(number="").values_list("number", flat=True))


def next_free(series="invoice"):
    return NumberSeries.objects.get(series=series).next_number


def test_two_people_press_send(admin, draft, person):
    mia = person(money="all", name="Mia")
    answer, other = while_open(lambda: sending(admin, draft), lambda: sending(mia, draft))
    assert answer.status_code == 200
    assert (other.status_code, other.data["code"], other.data["error"]) == (409, "sent", "Tess Hill already sent this.")
    assert (numbers(), next_free()) == (["INV-0001"], 2)
    deliver_invoice(draft["id"])
    assert len(mail.outbox) == 1


def test_ten_people_press_send_on_one(admin, draft):
    answers = together(10, lambda: sending(Person(admin.user), draft))
    assert Counter(answer.status_code for answer in answers) == {200: 1, 409: 9}
    assert {answer.data["code"] for answer in answers if answer.status_code == 409} == {"sent"}
    assert (numbers(), next_free()) == (["INV-0001"], 2)
    assert Invoice.objects.get().emails.count() == 1


def test_a_hundred_invoices_at_once(admin, many, on_its_way):
    drafts = many(10)
    answers = at_once([lambda draft=draft: sending(Person(admin.user), draft) for draft in drafts])
    assert [answer.status_code for answer in answers] == [200] * 100, answers
    assert numbers() == [f"INV-{number:04}" for number in range(1, 101)]
    assert next_free() == 101
    assert [answer.data["total"] for answer in answers] == [draft["total"] for draft in drafts]
    assert sorted(on_its_way) == sorted(draft["id"] for draft in drafts)
    at_once([lambda invoice_id=invoice_id: deliver_invoice(invoice_id) for invoice_id in on_its_way], 10)
    assert len(mail.outbox) == 100
    assert len({message.subject for message in mail.outbox}) == 100


def test_a_send_that_fails_leaves_no_gap(admin, many, monkeypatch):
    drafts = many(4)
    broken = {draft["id"] for draft in drafts[::7]}
    really = invoice_sending.frozen_content

    def freeze(invoice, *args):
        # The number is taken already
        assert invoice.number
        if str(invoice.id) in broken:
            raise RuntimeError("Something broke")
        return really(invoice, *args)

    monkeypatch.setattr(invoice_sending, "frozen_content", freeze)
    answers = at_once([lambda draft=draft: sending(Person(admin.user), draft) for draft in drafts])
    assert Counter(getattr(answer, "status_code", 500) for answer in answers) == {200: 34, 500: 6}
    assert numbers() == [f"INV-{number:04}" for number in range(1, 35)]
    assert next_free() == 35


def test_two_workers_deliver_the_same_invoice(admin, draft):
    everyone = [f"{number}@bakery.test" for number in range(5)]
    sent(admin, draft, emails=everyone)
    together(4, lambda: deliver_invoice(draft["id"]))
    assert sorted(address for message in mail.outbox for address in message.to) == everyone
    first = SentDocument.objects.get(version=1)
    assert get(admin, draft)["emails"][0]["state"] == "sent"
    assert first.record_id == Invoice.objects.get().id


def test_hours_change_while_it_goes_out(admin, books, draft):
    def other():
        TimeEntry.objects.select_for_update().get()
        TimeEntry.objects.update(minutes=300, billable_minutes=300)

    _, answer = while_open(other, lambda: sending(admin, draft))
    assert (answer.status_code, answer.data["code"]) == (409, "changed")
    assert answer.data["invoice"]["total"] == "500.00"
    assert not NumberSeries.objects.filter(series="invoice", next_number__gt=1).exists()


def test_hours_that_go_out_while_they_change(admin, draft):
    entry = TimeEntry.objects.get()
    answer, other = while_open(
        lambda: sending(admin, draft), lambda: admin.call("patch", f"time/entries/{entry.id}/", {"minutes": 300})
    )
    assert answer.status_code == 200
    assert other.status_code == 400
    assert other.data["error"].startswith("These hours are on invoice INV-0001")
    entry.refresh_from_db()
    assert entry.minutes == 120


def test_two_saves_and_a_send_never_wait_for_each_other(admin, books, draft):
    entry, line = TimeEntry.objects.get(), draft["lines"][0]["id"]

    def jobs(person):
        return [
            lambda: person.call("patch", f"time/entries/{entry.id}/", {"minutes": 120, "note": "x"}),
            lambda: person.call(
                "patch", f"invoices/{draft['id']}/lines/{line}/", {"version": 1, "text": "Design work"}
            ),
            lambda: sending(person, draft),
            lambda: person.call("patch", f"budgets/{books.line.budget_id}/", {"name": "New name"}),
        ]

    answers = at_once([job for _ in range(5) for job in jobs(Person(admin.user))], 20)
    assert all(getattr(answer, "status_code", 500) in (200, 204, 400, 409) for answer in answers), answers


def test_a_price_that_changes_while_it_goes_out(admin, books, draft):
    """What was sent is worth what it says, whoever is first."""
    answers = at_once(
        [
            lambda: sending(Person(admin.user), draft),
            lambda: Person(admin.user).call(
                *("patch", f"budgets/{books.line.budget_id}/lines/{books.line.id}/"),
                {"version": Service.objects.get().version, "price": "120", "is_confirmed": True},
            ),
        ]
    )
    assert answers[1].status_code == 200, answers[1].data
    invoice, row = Invoice.objects.get(), InvoiceTime.objects.get()
    if answers[0].status_code == 200:
        assert (invoice.total, row.price) == (Decimal(200), Decimal(100))
    else:
        assert (answers[0].data["code"], invoice.sent_at) == ("changed", None)


def test_everything_at_once(admin, many, ws):
    """Sends, credits, fixes, new number settings and saves of hours, all at the same moment."""
    drafts = many(5, each=8)
    waiting, invoices = drafts[:20], [sent(admin, draft) for draft in drafts[20:30]]
    to_credit = [
        admin.ok(
            *("post", f"invoices/{invoice['id']}/credit/"),
            {"lines": [{"line_id": invoice["lines"][0]["id"], "bill_again": True}]},
        )
        for invoice in invoices[:5]
    ]
    to_fix = [admin.ok("post", f"invoices/{invoice['id']}/fix/") for invoice in invoices[5:]]
    entries = list(TimeEntry.objects.values_list("id", flat=True))[::2]

    def someone():
        return Person(admin.user)

    jobs = [lambda draft=draft: sending(someone(), draft) for draft in [*waiting, *to_credit, *to_fix]]
    saves = [
        lambda entry=entry: someone().call("patch", f"time/entries/{entry}/", {"minutes": 60, "note": "x"})
        for entry in entries
    ]
    series = [
        lambda key=key, has_year=has_year: someone().call(
            "patch", "number-series/", {"series": key, "has_year": has_year}
        )
        for key, has_year in (("invoice", True), ("invoice", False), ("invoice", True))
    ]
    mixed = [job for row in zip(jobs, saves) for job in row] + jobs[len(saves) :] + saves[len(jobs) :] + series
    answers = at_once(mixed)
    assert all(getattr(answer, "status_code", 500) in (200, 204, 400, 409) for answer in answers), answers
    out = Invoice.objects.filter(sent_at__isnull=False)
    # With or without the year in it, they count on
    taken = sorted(int(number.split("-")[-1]) for number in numbers())
    assert taken == list(range(1, out.filter(kind="invoice").count() + 1))
    assert numbers("credit_note") == [f"CN-2026-{number:04}" for number in range(1, len(numbers("credit_note")) + 1)]
    assert len(numbers("credit_note")) == 10
    for invoice in out.prefetch_related("lines__times"):
        rows = [row for line in invoice.lines.all() for row in line.times.all()]
        assert sum(row.amount for row in rows) == invoice.subtotal == sum(line.amount for line in invoice.lines.all())
